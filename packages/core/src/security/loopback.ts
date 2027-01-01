import dns from 'node:dns/promises';
import net from 'node:net';
import { SecurityError } from './errors.js';

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

function stripIpv6Brackets(hostname: string): string {
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

function expandIpv6Groups(address: string): number[] | null {
  let working = address;
  const lastColon = working.lastIndexOf(':');
  if (lastColon !== -1 && working.includes('.')) {
    const v4Part = working.slice(lastColon + 1);
    if (net.isIP(v4Part) !== 4) {
      return null;
    }
    const octets = v4Part.split('.').map((o) => Number.parseInt(o, 10));
    const g6 = (((octets[0] ?? 0) << 8) | (octets[1] ?? 0)).toString(16);
    const g7 = (((octets[2] ?? 0) << 8) | (octets[3] ?? 0)).toString(16);
    working = `${working.slice(0, lastColon)}:${g6}:${g7}`;
  }

  const halves = working.split('::');
  if (halves.length > 2) {
    return null;
  }

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 0)) {
    return null;
  }

  const full =
    halves.length === 2
      ? [...left, ...Array<string>(missing).fill('0'), ...right]
      : [...left, ...right];

  if (full.length !== 8) {
    return null;
  }

  const groups: number[] = [];
  for (const part of full) {
    const val = Number.parseInt(part, 16);
    if (!Number.isFinite(val) || val < 0 || val > 0xffff) {
      return null;
    }
    groups.push(val);
  }
  return groups;
}

export function isLoopbackIp(address: string): boolean {
  const normalized = stripIpv6Brackets(address.trim()).toLowerCase();
  const family = net.isIP(normalized);
  if (family === 4) {
    return normalized.startsWith('127.');
  }
  if (family === 6) {
    const groups = expandIpv6Groups(normalized);
    if (!groups) {
      return false;
    }
    const prefixZero =
      groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0;
    if (!prefixZero) {
      return false;
    }
    // ::1
    if (groups[5] === 0 && groups[6] === 0 && groups[7] === 1) {
      return true;
    }
    // IPv4-mapped loopback ::ffff:127.0.0.0/8 (dotted or hex form)
    if (groups[5] === 0xffff && (groups[6] ?? 0) >> 8 === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that `urlStr` uses `http:` or `https:` and targets strictly a
 * loopback host (`127.0.0.0/8`, `::1`, IPv4-mapped loopback, or `localhost`).
 */
export function validateLoopbackHost(urlStr: string): URL {
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(urlStr)) {
    throw new SecurityError('INVALID_LOOPBACK', 'Credentials are not allowed in loopback URLs');
  }

  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new SecurityError('INVALID_LOOPBACK', `Invalid URL: ${urlStr}`);
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new SecurityError(
      'INVALID_LOOPBACK',
      `Disallowed protocol for loopback URL: ${parsed.protocol}`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new SecurityError('INVALID_LOOPBACK', 'Credentials are not allowed in loopback URLs');
  }

  const host = stripIpv6Brackets(parsed.hostname.toLowerCase());
  if (host !== 'localhost' && !isLoopbackIp(host)) {
    throw new SecurityError(
      'INVALID_LOOPBACK',
      `Host is not an allowed loopback address: ${parsed.hostname}`,
    );
  }

  return parsed;
}

/**
 * Validates loopback host and additionally verifies via DNS lookup that the
 * hostname resolves exclusively to `127.0.0.0/8` or `::1`.
 */
export async function validateLoopbackWithDns(urlStr: string): Promise<URL> {
  const parsed = validateLoopbackHost(urlStr);
  const host = stripIpv6Brackets(parsed.hostname.toLowerCase());

  if (net.isIP(host) !== 0) {
    if (!isLoopbackIp(host)) {
      throw new SecurityError('INVALID_LOOPBACK', `IP is not loopback: ${host}`);
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (records.length === 0) {
    throw new SecurityError('INVALID_LOOPBACK', `DNS returned no records for ${host}`);
  }
  for (const record of records) {
    if (!isLoopbackIp(record.address)) {
      throw new SecurityError(
        'INVALID_LOOPBACK',
        `Hostname ${host} resolved to non-loopback address ${record.address}`,
      );
    }
  }
  return parsed;
}

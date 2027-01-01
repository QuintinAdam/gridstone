import dns from 'node:dns/promises';
import net from 'node:net';
import { SecurityError } from './errors.js';

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);
const ALLOWED_LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', '::1', 'localhost']);

function stripIpv6Brackets(hostname: string): string {
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

export function isLoopbackIp(address: string): boolean {
  const normalized = stripIpv6Brackets(address.trim()).toLowerCase();
  const family = net.isIP(normalized);
  if (family === 4) {
    return normalized.startsWith('127.');
  }
  if (family === 6) {
    if (normalized === '::1') {
      return true;
    }
    // Check IPv4-mapped loopback ::ffff:127.0.0.0/8
    if (normalized.startsWith('::ffff:')) {
      const v4Part = normalized.slice('::ffff:'.length);
      if (net.isIP(v4Part) === 4 && v4Part.startsWith('127.')) {
        return true;
      }
      // Hex form ::ffff:7f00:0001
      const hexMatch = /^7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.exec(v4Part);
      if (hexMatch) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Validates that `urlStr` uses `http:` or `https:` and targets strictly a
 * loopback host (`127.0.0.1`, `::1`, or `localhost`).
 */
export function validateLoopbackHost(urlStr: string): URL {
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
  if (!ALLOWED_LOOPBACK_HOSTNAMES.has(host)) {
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

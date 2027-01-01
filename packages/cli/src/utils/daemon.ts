import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getGridstoneHome } from '@gridstone/core';

export interface DaemonLockInfo {
  readonly pid: number;
  readonly host: string;
  readonly port: number;
  readonly token: string;
  readonly url: string;
  readonly startedAt?: number | string;
}

export function formatHttpUrl(host: string, port: number): string {
  const hostPart = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `http://${hostPart}:${port}`;
}

export function resolveHomeDir(explicitHome?: string): string {
  return explicitHome ? path.resolve(explicitHome) : getGridstoneHome();
}

export function getDaemonLockPath(homeDir: string): string {
  return path.join(homeDir, 'daemon.lock');
}

export function readDaemonLock(homeDir: string): DaemonLockInfo | null {
  const lockPath = getDaemonLockPath(homeDir);
  if (!fs.existsSync(lockPath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const pid = typeof parsed.pid === 'number' ? parsed.pid : 0;
    const host = typeof parsed.host === 'string' && parsed.host ? parsed.host : '127.0.0.1';
    const port = typeof parsed.port === 'number' && parsed.port > 0 ? parsed.port : 4370;
    const token =
      typeof parsed.token === 'string'
        ? parsed.token
        : typeof parsed.localToken === 'string'
          ? parsed.localToken
          : '';
    const url =
      typeof parsed.url === 'string' && parsed.url ? parsed.url : formatHttpUrl(host, port);
    if (!token) {
      return null;
    }
    return {
      pid,
      host,
      port,
      token,
      url,
      startedAt:
        typeof parsed.startedAt === 'number' || typeof parsed.startedAt === 'string'
          ? parsed.startedAt
          : undefined,
    };
  } catch {
    return null;
  }
}

export function writeDaemonLock(homeDir: string, info: DaemonLockInfo): string {
  fs.mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  const lockPath = getDaemonLockPath(homeDir);
  const tmpPath = `${lockPath}.tmp.${process.pid}.${Date.now()}`;
  const payload = {
    pid: info.pid,
    host: info.host,
    port: info.port,
    token: info.token,
    url: info.url,
    startedAt: info.startedAt ?? new Date().toISOString(),
  };
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, lockPath);
  fs.chmodSync(lockPath, 0o600);
  return lockPath;
}

export function removeDaemonLockIfOwned(homeDir: string, pid: number): void {
  const current = readDaemonLock(homeDir);
  if (current && current.pid === pid) {
    try {
      fs.unlinkSync(getDaemonLockPath(homeDir));
    } catch {
      // Already removed.
    }
  }
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Checks whether an IPv4 address belongs to the Tailscale CGNAT range
 * `100.64.0.0/10` (`100.64.0.0` – `100.127.255.255`).
 */
export function isTailscaleIpv4(address: string): boolean {
  const parts = address.trim().split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p))) {
    return false;
  }
  const octets = parts.map((p) => Number(p));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = octets;
  return a === 100 && b !== undefined && b >= 64 && b <= 127;
}

/**
 * Detects the local Tailscale IPv4 address from network interfaces without
 * invoking any subprocess.
 */
export function detectTailscaleIp(): string | null {
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) {
      continue;
    }
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal && isTailscaleIpv4(entry.address)) {
        return entry.address;
      }
    }
  }
  return null;
}

/**
 * Opens a validated loopback/local URL in the system default browser using
 * `shell: false`. Never throws if no GUI opener is available.
 */
export function openInBrowser(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return;
  }

  const urlStr = parsed.toString();
  try {
    const child =
      process.platform === 'darwin'
        ? spawn('open', ['--', urlStr], { shell: false, stdio: 'ignore', detached: true })
        : process.platform === 'win32'
          ? spawn('cmd', ['/c', 'start', '', urlStr], {
              shell: false,
              stdio: 'ignore',
              detached: true,
            })
          : spawn('xdg-open', [urlStr], { shell: false, stdio: 'ignore', detached: true });
    child.on('error', () => {
      // Non-fatal in headless environments.
    });
    child.unref();
  } catch {
    // Non-fatal.
  }
}

export function extractSessionCookie(response: Response): string | null {
  const getSetCookie = (response.headers as unknown as { getSetCookie?: () => string[] })
    .getSetCookie;
  const rawCookies =
    typeof getSetCookie === 'function'
      ? getSetCookie.call(response.headers)
      : (() => {
          const single = response.headers.get('set-cookie');
          return single ? [single] : [];
        })();
  if (rawCookies.length === 0) {
    return null;
  }
  return rawCookies
    .map((line) => line.split(';')[0]?.trim())
    .filter((pair): pair is string => Boolean(pair))
    .join('; ');
}

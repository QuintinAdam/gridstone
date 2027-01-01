import QRCode from 'qrcode';
import { getBooleanFlag, getNumberFlag, getStringFlag } from '../utils/args.js';
import {
  detectTailscaleIp,
  extractSessionCookie,
  formatHttpUrl,
  isProcessAlive,
  readDaemonLock,
  resolveHomeDir,
} from '../utils/daemon.js';
import type { CliIo } from '../utils/format.js';
import { createStyler } from '../utils/format.js';

export async function runPairCommand(
  flags: Map<string, string | boolean>,
  io: CliIo,
): Promise<number> {
  const s = createStyler(io.isTty);
  const homeDir = resolveHomeDir(getStringFlag(flags, 'home'));
  const lock = readDaemonLock(homeDir);

  if (!lock || !isProcessAlive(lock.pid)) {
    io.stderr(
      'error: no running Gridstone daemon found. Start it first with "gridstone start" (or "gridstone start --tailscale").\n',
    );
    return 1;
  }

  const overridePort = getNumberFlag(flags, 'port');
  const useTailscale = getBooleanFlag(flags, 'tailscale', false);
  const baseUrl = overridePort ? formatHttpUrl(lock.host, overridePort) : lock.url;
  const publicHost = useTailscale ? detectTailscaleIp() : null;

  if (useTailscale) {
    const normalizedHost = lock.host.trim().toLowerCase();
    if (
      normalizedHost === '127.0.0.1' ||
      normalizedHost === 'localhost' ||
      normalizedHost === '::1'
    ) {
      io.stderr(
        'error: daemon is bound to loopback. Restart it with "gridstone start --tailscale" before pairing over Tailscale.\n',
      );
      return 1;
    }
    if (!publicHost) {
      io.stderr(
        'error: --tailscale requested, but no local Tailscale IPv4 (100.64.0.0/10) found.\n',
      );
      return 1;
    }
  }

  let cookie: string | null = null;
  try {
    const authRes = await fetch(`${baseUrl}/auth/local`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: baseUrl,
      },
      body: JSON.stringify({ token: lock.token }),
    });
    if (!authRes.ok) {
      const body = await authRes.text().catch(() => '');
      io.stderr(
        `error: daemon authentication failed (HTTP ${authRes.status})${body ? `: ${body}` : ''}\n`,
      );
      return 1;
    }
    cookie = extractSessionCookie(authRes);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    io.stderr(`error: failed to reach daemon at ${baseUrl}: ${message}\n`);
    return 1;
  }

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    origin: baseUrl,
  };
  if (cookie) {
    headers.cookie = cookie;
  } else {
    headers.authorization = `Bearer ${lock.token}`;
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/pair/create`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ip: publicHost ?? undefined,
      }),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    io.stderr(`error: failed to call /api/pair/create: ${message}\n`);
    return 1;
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    io.stderr(
      `error: pairing request failed (HTTP ${response.status})${body ? `: ${body}` : ''}\n`,
    );
    return 1;
  }

  const data = (await response.json()) as {
    url?: string;
    pairUrl?: string;
    code?: string;
    expiresInSeconds?: number;
    expiresAt?: number;
  };

  let pairUrl = data.pairUrl ?? data.url ?? '';
  if (!pairUrl && data.code) {
    const targetHost = publicHost ?? lock.host;
    const targetPort = overridePort ?? lock.port;
    pairUrl = `${formatHttpUrl(targetHost, targetPort)}/m/pair#code=${encodeURIComponent(data.code)}`;
  }

  if (!pairUrl) {
    io.stderr('error: daemon did not return a pairing URL.\n');
    return 1;
  }

  const expiresIn =
    typeof data.expiresInSeconds === 'number'
      ? data.expiresInSeconds
      : typeof data.expiresAt === 'number'
        ? Math.max(0, Math.round((data.expiresAt - Date.now()) / 1000))
        : 60;

  const qr = await QRCode.toString(pairUrl, { type: 'terminal', small: true });
  io.stdout(`\n${s.bold(s.gold('Pair Mobile Device'))}\n\n`);
  io.stdout(`${qr}\n`);
  io.stdout(`URL:     ${s.cyan(pairUrl)}\n`);
  io.stdout(`Expires: ${expiresIn}s\n\n`);
  return 0;
}

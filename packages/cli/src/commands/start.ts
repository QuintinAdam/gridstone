import { startServerFromCli } from '../server-adapter.js';
import { getBooleanFlag, getNumberFlag, getStringFlag } from '../utils/args.js';
import {
  detectTailscaleIp,
  isProcessAlive,
  openInBrowser,
  readDaemonLock,
  removeDaemonLockIfOwned,
  resolveHomeDir,
  writeDaemonLock,
} from '../utils/daemon.js';
import type { CliIo } from '../utils/format.js';
import { createStyler } from '../utils/format.js';

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 4370;

export interface StartCommandOptions {
  readonly forceDemo?: boolean;
  readonly flags: Map<string, string | boolean>;
  readonly io: CliIo;
}

export async function runStartCommand(options: StartCommandOptions): Promise<number> {
  const { flags, io, forceDemo = false } = options;
  const s = createStyler(io.isTty);

  const port = getNumberFlag(flags, 'port') ?? DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    io.stderr(`error: invalid --port value (${String(port)}). Expected 1–65535.\n`);
    return 1;
  }

  const useTailscale = getBooleanFlag(flags, 'tailscale', false);
  const explicitHost = getStringFlag(flags, 'host');
  let host = explicitHost ?? DEFAULT_HOST;

  if (useTailscale) {
    const tsIp = detectTailscaleIp();
    if (!tsIp) {
      io.stderr(
        'error: --tailscale requested, but no local Tailscale IPv4 (100.64.0.0/10) interface was found.\n',
      );
      return 1;
    }
    host = tsIp;
  }

  const desktop = getBooleanFlag(flags, 'desktop', false);
  const stealth = getBooleanFlag(flags, 'stealth', false);
  const demo = forceDemo || getBooleanFlag(flags, 'demo', false);
  const noOpen =
    desktop ||
    getBooleanFlag(flags, 'open', true) === false ||
    getBooleanFlag(flags, 'no-open', false);
  const gridstoneHome = resolveHomeDir(getStringFlag(flags, 'home'));

  const existingLock = readDaemonLock(gridstoneHome);
  if (existingLock) {
    if (isProcessAlive(existingLock.pid)) {
      io.stderr(
        `error: Gridstone daemon is already running (pid ${existingLock.pid}) at ${existingLock.url}.\n`,
      );
      return 1;
    }
    removeDaemonLockIfOwned(gridstoneHome, existingLock.pid);
  }

  let server: Awaited<ReturnType<typeof startServerFromCli>>;
  try {
    server = await startServerFromCli({
      host,
      port,
      gridstoneHome,
      seedDemo: demo,
      stealthMode: stealth,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    io.stderr(`error: failed to start Gridstone daemon: ${message}\n`);
    return 1;
  }

  if (server.token) {
    writeDaemonLock(gridstoneHome, {
      pid: process.pid,
      host: server.host,
      port: server.port,
      token: server.token,
      url: server.url,
    });
  }

  if (desktop) {
    const readyPayload = JSON.stringify({
      port: server.port,
      url: server.url,
      token: server.token,
    });
    io.stdout(`GRIDSTONE_READY ${readyPayload}\n`);
  } else {
    io.stdout(`\n${s.bold(s.gold('Gridstone'))} daemon listening at ${s.cyan(server.url)}\n`);
    if (forceDemo || demo) {
      io.stdout(
        `${s.dim('Demo mode enabled — mock runtime runs and sample progression data seeded.')}\n`,
      );
    }
    if (stealth) {
      io.stdout(`${s.dim('Stealth mode active — neutral engineering terminology enabled.')}\n`);
    }
    io.stdout(`${s.dim(`State dir: ${gridstoneHome}`)}\n`);
    io.stdout(`${s.dim('Press Ctrl+C to stop.')}\n\n`);
  }

  if (!noOpen) {
    openInBrowser(stealth ? `${server.url}/?stealth=1` : server.url);
  }

  await new Promise<void>((resolve) => {
    let closing = false;
    const shutdown = () => {
      if (closing) {
        return;
      }
      closing = true;
      void server.close().finally(() => {
        removeDaemonLockIfOwned(gridstoneHome, process.pid);
        process.off('SIGINT', shutdown);
        process.off('SIGTERM', shutdown);
        resolve();
      });
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });

  return 0;
}

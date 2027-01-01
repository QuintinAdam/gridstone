import { spawn } from 'node:child_process';
import { SecurityError } from './errors.js';

const DEFAULT_ENV_ALLOWLIST = new Set([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TERM',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TMPDIR',
  'TMP',
  'TEMP',
  'COLORTERM',
  'NO_COLOR',
  'FORCE_COLOR',
  'CI',
  'EDITOR',
  'VISUAL',
  'NODE_ENV',
  'SSH_AUTH_SOCK',
  'GIT_AUTHOR_NAME',
  'GIT_AUTHOR_EMAIL',
  'GIT_COMMITTER_NAME',
  'GIT_COMMITTER_EMAIL',
]);

const DEFAULT_ENV_PREFIXES = ['XDG_', 'LC_'];

export interface SafeSpawnOptions {
  cwd?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  input?: string | Buffer;
  signal?: AbortSignal;
  envAllowlist?: readonly string[];
  extraEnv?: Readonly<Record<string, string>>;
  baseEnv?: NodeJS.ProcessEnv;
}

export interface SafeSpawnResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

/**
 * Produces a minimal sanitized environment for child processes, stripping all
 * `GRIDSTONE_*` variables (including secrets).
 */
export function sanitizeChildEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  extraAllowlist: readonly string[] = [],
): Record<string, string> {
  const allowed = new Set<string>(extraAllowlist);
  const clean: Record<string, string> = {};

  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) {
      continue;
    }
    if (key.toUpperCase().startsWith('GRIDSTONE_')) {
      continue;
    }
    if (
      DEFAULT_ENV_ALLOWLIST.has(key) ||
      allowed.has(key) ||
      DEFAULT_ENV_PREFIXES.some((prefix) => key.startsWith(prefix))
    ) {
      clean[key] = value;
    }
  }

  return clean;
}

/**
 * Executes a binary strictly with `shell: false` and explicit `argv: string[]`.
 * Captures bounded stdout/stderr, enforces optional timeouts and AbortSignal,
 * and sanitizes child environment variables.
 */
export function safeSpawn(
  bin: string,
  argv: readonly string[],
  options: SafeSpawnOptions = {},
): Promise<SafeSpawnResult> {
  if (typeof bin !== 'string' || bin.length === 0) {
    return Promise.reject(new SecurityError('INVALID_SPAWN', 'Binary path must be non-empty'));
  }
  if (bin.includes('\0')) {
    return Promise.reject(new SecurityError('NULL_BYTE', 'Binary path contains null byte'));
  }
  for (const arg of argv) {
    if (typeof arg !== 'string') {
      return Promise.reject(new SecurityError('INVALID_SPAWN', 'All argv entries must be strings'));
    }
    if (arg.includes('\0')) {
      return Promise.reject(new SecurityError('NULL_BYTE', 'argv entry contains null byte'));
    }
  }

  const maxOutputBytes = options.maxOutputBytes ?? 10 * 1024 * 1024;
  const startedAt = Date.now();
  const env: Record<string, string> = {
    ...sanitizeChildEnv(options.baseEnv, options.envAllowlist),
    ...(options.extraEnv ?? {}),
  };

  return new Promise<SafeSpawnResult>((resolve, reject) => {
    const child = spawn(bin, [...argv], {
      cwd: options.cwd,
      env,
      shell: false,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdin.on('error', () => {});

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let settled = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    let killHandle: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = undefined;
      }
      if (killHandle) {
        clearTimeout(killHandle);
        killHandle = undefined;
      }
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const killProcess = (sig: NodeJS.Signals) => {
      const pid = child.pid;
      if (process.platform !== 'win32' && pid) {
        try {
          process.kill(-pid, sig);
          return;
        } catch {
          // Fall back to direct child kill when process group is unavailable.
        }
      }
      try {
        child.kill(sig);
      } catch {
        // Already exited.
      }
    };

    const terminate = () => {
      if (child.exitCode !== null || child.signalCode !== null) {
        return;
      }
      killProcess('SIGTERM');
      killHandle = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          killProcess('SIGKILL');
        }
      }, 1000);
      killHandle.unref();
    };

    const onAbort = () => {
      terminate();
    };

    if (options.signal) {
      if (options.signal.aborted) {
        terminate();
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
      timeoutHandle = setTimeout(() => {
        timedOut = true;
        terminate();
      }, options.timeoutMs);
      timeoutHandle.unref();
    }

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdoutBytes >= maxOutputBytes) {
        return;
      }
      const remaining = maxOutputBytes - stdoutBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stdoutChunks.push(slice);
      stdoutBytes += slice.length;
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrBytes >= maxOutputBytes) {
        return;
      }
      const remaining = maxOutputBytes - stderrBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stderrChunks.push(slice);
      stderrBytes += slice.length;
    });

    child.on('error', (err) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(err);
    });

    child.on('close', (exitCode, signal) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve({
        exitCode,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        timedOut,
        durationMs: Date.now() - startedAt,
      });
    });

    if (!child.stdin.destroyed && child.stdin.writable) {
      if (options.input !== undefined) {
        child.stdin.write(options.input);
      }
      child.stdin.end();
    }
  });
}

import { type ChildProcess, type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { sanitizeChildEnv } from '@gridstone/core';
import { getAugmentedPath } from './binary.js';
import { sanitizeIronmanEnv } from './ironman.js';

export interface CancellationTimings {
  readonly protocolWaitMs: number;
  readonly sigintWaitMs: number;
  readonly sigtermWaitMs: number;
  readonly sigkillWaitMs: number;
}

export const DEFAULT_CANCELLATION_TIMINGS: CancellationTimings = {
  protocolWaitMs: 500,
  sigintWaitMs: 3000,
  sigtermWaitMs: 2000,
  sigkillWaitMs: 1000,
};

export interface SafeSpawnOptions {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly envAllowlist?: readonly string[];
  readonly envOverrides?: Readonly<Record<string, string>>;
  readonly ironmanMode?: boolean;
}

export function buildChildEnv(options?: {
  env?: NodeJS.ProcessEnv;
  envAllowlist?: readonly string[];
  envOverrides?: Readonly<Record<string, string>>;
  ironmanMode?: boolean;
}): NodeJS.ProcessEnv {
  const rawEnv: NodeJS.ProcessEnv = { ...(options?.env ?? process.env) };
  rawEnv.PATH = getAugmentedPath(rawEnv.PATH);
  if (options?.envOverrides) {
    for (const [key, val] of Object.entries(options.envOverrides)) {
      rawEnv[key] = val;
    }
  }
  if (options?.ironmanMode) {
    // Allowlist minimal runtime vars via core sanitizeChildEnv, then enforce Ironman secret/proxy stripping.
    const overrideKeys = options.envOverrides ? Object.keys(options.envOverrides) : [];
    const allowlist = [...(options.envAllowlist ?? []), ...overrideKeys];
    return sanitizeIronmanEnv(sanitizeChildEnv(rawEnv, allowlist));
  }
  // Outside Ironman mode, preserve CLI auth/runtime env vars while reusing core's GRIDSTONE_* stripping.
  return sanitizeChildEnv(rawEnv, Object.keys(rawEnv));
}

export function safeSpawn(
  command: string,
  argv: readonly string[],
  options: SafeSpawnOptions = {},
): ChildProcessWithoutNullStreams {
  const env = buildChildEnv(options);
  const child = spawn(command, [...argv], {
    cwd: options.cwd,
    env,
    shell: false,
    detached: process.platform !== 'win32',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => {});
  return child;
}

function isProcessExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (isProcessExited(child)) {
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const onExit = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(
      () => {
        if (settled) return;
        settled = true;
        child.off('exit', onExit);
        resolve(isProcessExited(child));
      },
      Math.max(0, timeoutMs),
    );
    timer.unref?.();
    child.once('exit', onExit);
  });
}

export function signalProcessGroup(child: ChildProcess, signal: NodeJS.Signals): boolean {
  const pid = child.pid;
  if (!pid || isProcessExited(child)) return false;

  if (process.platform !== 'win32') {
    try {
      process.kill(-pid, signal);
      return true;
    } catch {
      // Fall back to direct child kill when process group is unavailable.
    }
  }

  try {
    return child.kill(signal);
  } catch {
    return false;
  }
}

export interface CancelProcessGroupOptions {
  readonly timings?: Partial<CancellationTimings>;
  readonly onProtocolCancel?: () => Promise<void> | void;
  readonly onSignal?: (signal: NodeJS.Signals) => void;
}

export async function cancelProcessGroup(
  child: ChildProcess,
  options: CancelProcessGroupOptions = {},
): Promise<void> {
  if (isProcessExited(child)) return;

  const timings: CancellationTimings = {
    ...DEFAULT_CANCELLATION_TIMINGS,
    ...options.timings,
  };

  if (options.onProtocolCancel) {
    try {
      await options.onProtocolCancel();
    } catch {
      // Protocol cancel best effort; fall through to OS signal ladder.
    }
    if (await waitForExit(child, timings.protocolWaitMs)) {
      return;
    }
  }

  options.onSignal?.('SIGINT');
  signalProcessGroup(child, 'SIGINT');
  if (await waitForExit(child, timings.sigintWaitMs)) {
    return;
  }

  options.onSignal?.('SIGTERM');
  signalProcessGroup(child, 'SIGTERM');
  if (await waitForExit(child, timings.sigtermWaitMs)) {
    return;
  }

  options.onSignal?.('SIGKILL');
  signalProcessGroup(child, 'SIGKILL');
  await waitForExit(child, timings.sigkillWaitMs);
}

export interface ExecCommandOptions extends SafeSpawnOptions {
  readonly timeoutMs?: number;
  readonly stdin?: string;
  readonly maxBufferBytes?: number;
  readonly signal?: AbortSignal;
}

export interface ExecCommandResult {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly durationMs: number;
}

export async function execCommand(
  command: string,
  argv: readonly string[],
  options: ExecCommandOptions = {},
): Promise<ExecCommandResult> {
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxBufferBytes = options.maxBufferBytes ?? 1024 * 1024;

  let child: ChildProcessWithoutNullStreams;
  try {
    child = safeSpawn(command, argv, options);
  } catch (err) {
    return {
      exitCode: null,
      signal: null,
      stdout: '',
      stderr: err instanceof Error ? err.message : String(err),
      timedOut: false,
      durationMs: Date.now() - startedAt,
    };
  }

  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let timedOut = false;

  child.stdout.on('data', (chunk: Buffer) => {
    if (stdoutBytes >= maxBufferBytes) return;
    const remaining = maxBufferBytes - stdoutBytes;
    const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
    stdoutChunks.push(slice);
    stdoutBytes += slice.length;
  });

  child.stderr.on('data', (chunk: Buffer) => {
    if (stderrBytes >= maxBufferBytes) return;
    const remaining = maxBufferBytes - stderrBytes;
    const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
    stderrChunks.push(slice);
    stderrBytes += slice.length;
  });

  if (!child.stdin.destroyed && child.stdin.writable) {
    if (options.stdin !== undefined) {
      child.stdin.write(options.stdin);
    }
    child.stdin.end();
  }

  return await new Promise<ExecCommandResult>((resolve) => {
    let settled = false;

    const killTimings = {
      protocolWaitMs: 0,
      sigintWaitMs: 250,
      sigtermWaitMs: 250,
      sigkillWaitMs: 250,
    };

    const onAbort = () => {
      void cancelProcessGroup(child, { timings: killTimings });
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      void cancelProcessGroup(child, { timings: killTimings });
    }, timeoutMs);
    timer.unref?.();

    const finish = (exitCode: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve({
        exitCode,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        timedOut,
        durationMs: Date.now() - startedAt,
      });
    };

    child.once('error', (err) => {
      stderrChunks.push(Buffer.from(err.message));
      finish(null, null);
    });

    child.once('close', (code, signal) => {
      finish(code, signal);
    });
  });
}

export class AsyncEventQueue<T> implements AsyncIterable<T> {
  private readonly items: T[] = [];
  private readonly waiters: Array<{
    resolve: (result: IteratorResult<T>) => void;
    reject: (err: unknown) => void;
  }> = [];
  private closed = false;
  private failure: unknown;

  push(item: T): void {
    if (this.closed) return;
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter.resolve({ value: item, done: false });
    } else {
      this.items.push(item);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter.resolve({ value: undefined, done: true });
    }
  }

  fail(err: unknown): void {
    if (this.closed) return;
    this.closed = true;
    this.failure = err;
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter.reject(err);
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.items.length > 0) {
          const item = this.items.shift()!;
          return Promise.resolve({ value: item, done: false });
        }
        if (this.failure !== undefined) {
          const err = this.failure;
          this.failure = undefined;
          return Promise.reject(err);
        }
        if (this.closed) {
          return Promise.resolve({ value: undefined, done: true });
        }
        return new Promise<IteratorResult<T>>((resolve, reject) => {
          this.waiters.push({ resolve, reject });
        });
      },
    };
  }
}

export function previewText(value: unknown, maxLen = 400): string {
  const raw =
    typeof value === 'string'
      ? value
      : value === undefined || value === null
        ? ''
        : JSON.stringify(value);
  if (raw.length <= maxLen) return raw;
  return `${raw.slice(0, maxLen)}…`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function inferToolRiskLevel(
  toolName: string,
  input: Record<string, unknown>,
): 'low' | 'medium' | 'high' {
  const lower = toolName.toLowerCase();
  if (/(read|list|glob|grep|search|view|cat|stat|find)/.test(lower)) {
    return 'low';
  }
  if (/(bash|shell|exec|run_command|command|terminal|delete|rm|git_push)/.test(lower)) {
    const cmd = typeof input.command === 'string' ? input.command : '';
    if (/\b(rm\s+-rf|sudo|mkfs|dd\s+|curl\s+.*\|\s*sh|git\s+push\s+--force)\b/i.test(cmd)) {
      return 'high';
    }
    return 'high';
  }
  if (/(write|edit|patch|replace|create|modify)/.test(lower)) {
    return 'medium';
  }
  return 'medium';
}

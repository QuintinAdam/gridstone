import type {
  ApprovalMode,
  AuthStatus,
  HealthPingResult,
  NormalizedAgentEvent,
  PermissionDecision,
  RuntimeAdapter,
  RuntimeCapabilities,
  TurnHandle,
  TurnRequest,
} from '@gridstone/core';
import { DEFAULT_PROBE_TIMEOUT_MS, probeBinaryVersion, resolveBinary } from '../utils/binary.js';
import { IronmanViolationError, assertIronmanAllowed } from '../utils/ironman.js';
import { NdjsonLineSplitter, StderrCollector, parseJsonLine } from '../utils/ndjson.js';
import { estimateUsage } from '../utils/pricing.js';
import { redactDiagnosticText, redactSecrets } from '../utils/redact.js';
import {
  AsyncEventQueue,
  type CancellationTimings,
  cancelProcessGroup,
  execCommand,
  nowIso,
  previewText,
  safeSpawn,
} from '../utils/spawn.js';
import { assertSafeFlagValue } from './pi-base.js';

export interface AgyAdapterOptions {
  readonly binaryPath?: string;
  readonly cancelTimings?: Partial<CancellationTimings>;
  readonly env?: NodeJS.ProcessEnv;
}

const AGY_CAPABILITIES: RuntimeCapabilities = {
  id: 'agy',
  displayName: 'Antigravity CLI',
  isLocalOnly: false,
  supportsIronmanMode: false,
  supportsStreamingDeltas: true,
  supportsThinkingStream: true,
  supportsSessionResume: true,
  supportsNativeFork: false,
  supportsInteractivePermissions: false,
  permissionTransport: 'none',
  supportsMidTurnSteering: false,
  supportsNativeCostUsd: false,
  supportsNativeWorktree: false,
};

function mapAgyMode(mode: ApprovalMode): string {
  switch (mode) {
    case 'plan':
    case 'ask':
      return 'plan';
    case 'accept_edits':
      return 'accept-edits';
    case 'yolo':
      return 'auto';
    default:
      return 'plan';
  }
}

export function buildAgyArgs(req: TurnRequest): string[] {
  const args: string[] = [
    '--print',
    '--output-format',
    'stream-json',
    '--input-format',
    'stream-json',
    '--mode',
    mapAgyMode(req.approvalMode),
    '--no-server',
  ];

  if (req.resume && req.sessionId) {
    args.push('--conversation', assertSafeFlagValue('--conversation', req.sessionId));
  }
  if (req.model) {
    args.push('--model', assertSafeFlagValue('--model', req.model));
  }
  if (req.timeoutMs && req.timeoutMs > 0) {
    args.push('--print-timeout', `${Math.max(1, Math.ceil(req.timeoutMs / 1000))}s`);
  }

  return args;
}

export function buildAgyAcpArgs(options?: { model?: string; conversationId?: string }): string[] {
  const args = ['acp', '--stdio'];
  if (options?.model) {
    args.push('--model', assertSafeFlagValue('--model', options.model));
  }
  if (options?.conversationId) {
    args.push('--conversation', assertSafeFlagValue('--conversation', options.conversationId));
  }
  return args;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export class AgyAdapter implements RuntimeAdapter {
  public readonly id = 'agy' as const;
  public readonly capabilities = AGY_CAPABILITIES;

  private readonly customBinaryPath?: string;
  private readonly cancelTimings?: Partial<CancellationTimings>;
  private readonly env?: NodeJS.ProcessEnv;

  constructor(options: AgyAdapterOptions = {}) {
    this.customBinaryPath = options.binaryPath;
    this.cancelTimings = options.cancelTimings;
    this.env = options.env;
  }

  private resolve(): string | undefined {
    return resolveBinary('agy', {
      customPath: this.customBinaryPath,
      envPath: this.env?.PATH,
    });
  }

  async checkAuth(options?: { timeoutMs?: number; redact?: boolean }): Promise<AuthStatus> {
    const checkedAt = nowIso();
    const timeoutMs = options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    const redact = options?.redact ?? true;
    const binaryPath = this.resolve();

    if (!binaryPath) {
      return {
        runtimeId: this.id,
        state: 'not_installed',
        loginCommand: ['agy', 'login'],
        warnings: [],
        error: 'agy binary not found on PATH.',
        checkedAt,
      };
    }

    const [versionRes, authRes] = await Promise.all([
      probeBinaryVersion(binaryPath, { timeoutMs, env: this.env }),
      execCommand(binaryPath, ['login', '--status'], { timeoutMs, env: this.env }),
    ]);

    const warnings = [...versionRes.warnings];
    if (authRes.stderr.trim()) {
      warnings.push(redactDiagnosticText(authRes.stderr.trim(), redact, this.env));
    }

    if (authRes.timedOut) {
      return {
        runtimeId: this.id,
        state: 'misconfigured',
        binaryPath,
        version: versionRes.version,
        loginCommand: ['agy', 'login'],
        warnings,
        error: 'agy login --status timed out.',
        checkedAt,
      };
    }

    const combined = `${authRes.stdout}\n${authRes.stderr}`;
    const lower = combined.toLowerCase();
    const authenticated =
      authRes.exitCode === 0 &&
      !lower.includes('not logged in') &&
      !lower.includes('unauthenticated');

    const accountMatch = /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/.exec(combined);
    const accountLabel = accountMatch?.[1]
      ? redactDiagnosticText(accountMatch[1], redact, this.env)
      : undefined;

    return {
      runtimeId: this.id,
      state: authenticated ? 'authenticated' : 'unauthenticated',
      binaryPath,
      version: versionRes.version,
      authMethod: authenticated ? 'oauth' : undefined,
      accountLabel,
      loginCommand: ['agy', 'login'],
      warnings,
      error: authenticated
        ? undefined
        : redactDiagnosticText(
            authRes.stderr || authRes.stdout || 'Not signed in to Antigravity CLI.',
            redact,
            this.env,
          ),
      checkedAt,
    };
  }

  async listModels(options?: { timeoutMs?: number }): Promise<readonly string[]> {
    const binaryPath = this.resolve();
    if (!binaryPath) return [];
    const timeoutMs = options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    const res = await execCommand(binaryPath, ['models'], { timeoutMs, env: this.env });
    if (res.exitCode !== 0 || res.timedOut) return [];

    const parsed = parseJsonLine<unknown>(res.stdout);
    if (parsed.ok) {
      if (Array.isArray(parsed.value)) {
        return parsed.value
          .map((item) => (typeof item === 'string' ? item : String(asRecord(item).id ?? '')))
          .filter(Boolean);
      }
      const obj = asRecord(parsed.value);
      if (Array.isArray(obj.models)) {
        return obj.models
          .map((item) => (typeof item === 'string' ? item : String(asRecord(item).id ?? '')))
          .filter(Boolean);
      }
    }

    return res.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter(
        (line) =>
          line.length > 0 &&
          !line.startsWith('#') &&
          !line.toLowerCase().startsWith('available models'),
      );
  }

  async healthPing(options?: {
    mode?: 'control_plane' | 'minimal_inference';
    timeoutMs?: number;
    redact?: boolean;
    authStatus?: AuthStatus;
  }): Promise<HealthPingResult> {
    const mode = options?.mode ?? 'control_plane';
    const startedAt = Date.now();
    const checkedAt = nowIso();
    const auth =
      options?.authStatus ??
      (await this.checkAuth({ timeoutMs: options?.timeoutMs, redact: options?.redact }));

    if (mode === 'minimal_inference') {
      return {
        runtimeId: this.id,
        mode,
        ok: false,
        latencyMs: Date.now() - startedAt,
        version: auth.version,
        warnings: auth.warnings,
        errorCode: 'UNSUPPORTED',
        errorMessage: 'minimal_inference ping is not implemented for agy.',
        checkedAt,
      };
    }

    const availableModels =
      auth.state === 'authenticated'
        ? await this.listModels({ timeoutMs: options?.timeoutMs })
        : [];

    const errorCode =
      auth.state === 'not_installed'
        ? 'NOT_INSTALLED'
        : auth.state === 'unauthenticated' || auth.state === 'expired'
          ? 'AUTH_REQUIRED'
          : auth.state === 'misconfigured'
            ? 'CONFIG_INVALID'
            : undefined;

    return {
      runtimeId: this.id,
      mode,
      ok: auth.state === 'authenticated',
      latencyMs: Date.now() - startedAt,
      version: auth.version,
      availableModels,
      warnings: auth.warnings,
      errorCode,
      errorMessage: auth.error,
      checkedAt,
    };
  }

  async startTurn(req: TurnRequest): Promise<TurnHandle> {
    const queue = new AsyncEventQueue<NormalizedAgentEvent>();
    const startedAt = Date.now();

    try {
      assertIronmanAllowed(this.id, req);
    } catch (err) {
      if (err instanceof IronmanViolationError) {
        queue.push({
          type: 'error',
          timestamp: nowIso(),
          code: 'IRONMAN_VIOLATION',
          message: err.message,
          recoverable: false,
        });
        queue.push({
          type: 'turn_complete',
          timestamp: nowIso(),
          stopReason: 'error',
          durationMs: Date.now() - startedAt,
        });
        queue.close();
        return {
          turnId: req.turnId,
          events: queue,
          async respondToPermission() {},
          async cancel() {},
        };
      }
      throw err;
    }

    const binaryPath = this.resolve();
    if (!binaryPath) {
      queue.push({
        type: 'error',
        timestamp: nowIso(),
        code: 'PROCESS_CRASH',
        message: 'agy binary not found on PATH.',
        recoverable: false,
      });
      queue.push({
        type: 'turn_complete',
        timestamp: nowIso(),
        stopReason: 'error',
        durationMs: Date.now() - startedAt,
      });
      queue.close();
      return {
        turnId: req.turnId,
        events: queue,
        async respondToPermission() {},
        async cancel() {},
      };
    }

    const args = buildAgyArgs(req);
    const child = safeSpawn(binaryPath, args, {
      cwd: req.worktreePath,
      env: this.env,
      envOverrides: req.envOverrides,
      ironmanMode: req.ironmanMode,
    });

    const stdoutSplitter = new NdjsonLineSplitter();
    const stderrCollector = new StderrCollector({ env: this.env });
    let sessionId = req.sessionId;
    let currentModel = req.model ?? 'agy';
    let finalText = '';
    let turnCompleted = false;
    let cancelled = false;
    let timedOut = false;

    const emitComplete = (stopReason: 'completed' | 'cancelled' | 'timeout' | 'error') => {
      if (turnCompleted) return;
      turnCompleted = true;
      queue.push({
        type: 'turn_complete',
        timestamp: nowIso(),
        sessionId,
        stopReason,
        finalText: finalText || undefined,
        durationMs: Date.now() - startedAt,
      });
    };

    const handleLine = (line: string) => {
      const parsed = parseJsonLine<Record<string, unknown>>(line);
      if (!parsed.ok) {
        queue.push({
          type: 'error',
          timestamp: nowIso(),
          code: 'PARSE_ERROR',
          message: redactSecrets(`Invalid JSON from agy: ${parsed.error}`, this.env),
          recoverable: true,
        });
        return;
      }

      const raw = parsed.value;
      const type = raw.type;
      if (type === 'init' || (type === 'system' && raw.subtype === 'init')) {
        sessionId =
          typeof raw.conversation_id === 'string'
            ? raw.conversation_id
            : typeof raw.session_id === 'string'
              ? raw.session_id
              : req.turnId;
        currentModel = typeof raw.model === 'string' ? raw.model : currentModel;
        queue.push({
          type: 'session_init',
          timestamp: nowIso(),
          runtimeId: this.id,
          sessionId,
          model: currentModel,
          resumed: Boolean(req.resume),
        });
      } else if (type === 'text_delta' || (type === 'text' && typeof raw.text === 'string')) {
        const text = typeof raw.text === 'string' ? raw.text : String(raw.delta ?? '');
        if (text) {
          finalText += text;
          queue.push({ type: 'text_delta', timestamp: nowIso(), text });
        }
      } else if (type === 'thinking_delta' || type === 'thinking') {
        const text = typeof raw.text === 'string' ? raw.text : String(raw.thinking ?? '');
        if (text) {
          queue.push({ type: 'thinking_delta', timestamp: nowIso(), text });
        }
      } else if (type === 'tool_use' || type === 'tool_start') {
        queue.push({
          type: 'tool_start',
          timestamp: nowIso(),
          toolCallId:
            typeof raw.id === 'string' ? raw.id : String(raw.toolCallId ?? `agy-${Date.now()}`),
          toolName: typeof raw.name === 'string' ? raw.name : String(raw.toolName ?? 'tool'),
          input: asRecord(raw.input),
        });
      } else if (type === 'tool_result' || type === 'tool_end') {
        queue.push({
          type: 'tool_end',
          timestamp: nowIso(),
          toolCallId:
            typeof raw.tool_use_id === 'string'
              ? raw.tool_use_id
              : String(raw.toolCallId ?? 'unknown'),
          toolName: typeof raw.name === 'string' ? raw.name : String(raw.toolName ?? 'tool'),
          isError: raw.is_error === true || raw.isError === true,
          outputPreview: redactSecrets(previewText(raw.output ?? raw.content), this.env),
        });
      } else if (type === 'result') {
        const usageObj = asRecord(raw.usage);
        const usage = estimateUsage({
          runtimeId: this.id,
          model: currentModel,
          inputTokens: Number(usageObj.input_tokens ?? 0),
          outputTokens: Number(usageObj.output_tokens ?? 0),
        });
        queue.push({ type: 'usage_update', timestamp: nowIso(), usage });
        if (typeof raw.result === 'string') {
          finalText = raw.result;
        }
        turnCompleted = true;
        queue.push({
          type: 'turn_complete',
          timestamp: nowIso(),
          sessionId,
          stopReason: raw.is_error === true ? 'error' : 'completed',
          finalText: finalText || undefined,
          usage,
          durationMs: Date.now() - startedAt,
        });
        child.stdin.end();
      }
    };

    child.stdout.on('data', (chunk: Buffer) => {
      for (const line of stdoutSplitter.push(chunk)) {
        handleLine(line);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrCollector.push(chunk);
    });

    let timeoutTimer: NodeJS.Timeout | undefined;
    if (req.timeoutMs && req.timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        void cancelProcessGroup(child, { timings: this.cancelTimings });
      }, req.timeoutMs);
      timeoutTimer.unref?.();
    }

    child.once('error', (err) => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      queue.push({
        type: 'error',
        timestamp: nowIso(),
        code: 'PROCESS_CRASH',
        message: redactSecrets(`Failed to spawn agy: ${err.message}`, this.env),
        recoverable: false,
      });
      emitComplete('error');
      queue.close();
    });

    child.once('close', (code) => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      for (const line of stdoutSplitter.flush()) {
        handleLine(line);
      }
      stderrCollector.flush();
      if (!turnCompleted) {
        if (cancelled) {
          emitComplete('cancelled');
        } else if (timedOut) {
          emitComplete('timeout');
        } else if (code === 0) {
          emitComplete('completed');
        } else {
          queue.push({
            type: 'error',
            timestamp: nowIso(),
            code: 'PROCESS_CRASH',
            message: stderrCollector.getCombined() || `agy exited with code ${String(code)}`,
            recoverable: false,
            rawExitCode: code ?? undefined,
          });
          emitComplete('error');
        }
      }
      queue.close();
    });

    if (!child.stdin.destroyed && child.stdin.writable) {
      child.stdin.write(`${JSON.stringify({ type: 'user', text: req.prompt })}\n`);
    }

    return {
      turnId: req.turnId,
      events: queue,
      async respondToPermission(_decision: PermissionDecision): Promise<void> {
        if (child.stdin.destroyed || !child.stdin.writable) return;
        child.stdin.write(`${JSON.stringify({ type: 'permission_response', ..._decision })}\n`);
      },
      cancel: async (): Promise<void> => {
        cancelled = true;
        await cancelProcessGroup(child, { timings: this.cancelTimings });
      },
    };
  }
}

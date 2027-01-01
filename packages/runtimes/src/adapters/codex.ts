import type {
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

export interface CodexAdapterOptions {
  readonly binaryPath?: string;
  readonly cancelTimings?: Partial<CancellationTimings>;
  readonly env?: NodeJS.ProcessEnv;
}

const CODEX_CAPABILITIES: RuntimeCapabilities = {
  id: 'codex',
  displayName: 'OpenAI Codex CLI',
  isLocalOnly: false,
  supportsIronmanMode: false,
  supportsStreamingDeltas: true,
  supportsThinkingStream: true,
  supportsSessionResume: true,
  supportsNativeFork: false,
  supportsInteractivePermissions: false,
  permissionTransport: 'pty_fallback',
  supportsMidTurnSteering: false,
  supportsNativeCostUsd: false,
  supportsNativeWorktree: false,
};

const DEFAULT_CODEX_MODELS = ['o4-mini', 'o3', 'gpt-4.1', 'codex-mini-latest'] as const;

export function buildCodexArgs(req: TurnRequest): string[] {
  const args: string[] = ['exec'];

  if (req.resume && req.sessionId) {
    args.push('resume', assertSafeFlagValue('resume', req.sessionId));
  }

  args.push('--json');

  if (req.model) {
    args.push('--model', assertSafeFlagValue('--model', req.model));
  }

  if (req.approvalMode === 'plan' || req.approvalMode === 'ask') {
    args.push('--sandbox', 'read-only');
  } else if (req.approvalMode === 'yolo') {
    args.push('--dangerously-bypass-approvals-and-sandbox');
  } else if (req.approvalMode === 'accept_edits') {
    args.push('--full-auto');
  }

  args.push('--', req.prompt);
  return args;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export class CodexAdapter implements RuntimeAdapter {
  public readonly id = 'codex' as const;
  public readonly capabilities = CODEX_CAPABILITIES;

  private readonly customBinaryPath?: string;
  private readonly cancelTimings?: Partial<CancellationTimings>;
  private readonly env?: NodeJS.ProcessEnv;

  constructor(options: CodexAdapterOptions = {}) {
    this.customBinaryPath = options.binaryPath;
    this.cancelTimings = options.cancelTimings;
    this.env = options.env;
  }

  private resolve(): string | undefined {
    return resolveBinary('codex', {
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
        loginCommand: ['codex', 'login'],
        warnings: [],
        error: 'codex binary not found on PATH.',
        checkedAt,
      };
    }

    const [versionRes, authRes] = await Promise.all([
      probeBinaryVersion(binaryPath, { timeoutMs, env: this.env }),
      execCommand(binaryPath, ['login', 'status'], { timeoutMs, env: this.env }),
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
        loginCommand: ['codex', 'login'],
        warnings,
        error: 'codex login status timed out.',
        checkedAt,
      };
    }

    const combined = `${authRes.stdout}\n${authRes.stderr}`;
    const lower = combined.toLowerCase();
    const authenticated =
      authRes.exitCode === 0 && !lower.includes('not logged in') && !lower.includes('logged out');

    const authMethod: AuthStatus['authMethod'] = authenticated
      ? lower.includes('api key')
        ? 'api_key'
        : 'oauth'
      : undefined;

    const emailMatch = /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/.exec(combined);
    const accountLabel = emailMatch?.[1]
      ? redactDiagnosticText(emailMatch[1], redact, this.env)
      : undefined;

    return {
      runtimeId: this.id,
      state: authenticated ? 'authenticated' : 'unauthenticated',
      binaryPath,
      version: versionRes.version,
      authMethod,
      accountLabel,
      loginCommand: ['codex', 'login'],
      warnings,
      error: authenticated
        ? undefined
        : redactDiagnosticText(
            authRes.stderr || authRes.stdout || 'Not signed in to Codex CLI.',
            redact,
            this.env,
          ),
      checkedAt,
    };
  }

  async listModels(_options?: { timeoutMs?: number }): Promise<readonly string[]> {
    return DEFAULT_CODEX_MODELS;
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
        errorMessage: 'minimal_inference ping is not implemented for codex.',
        checkedAt,
      };
    }

    const availableModels = await this.listModels({ timeoutMs: options?.timeoutMs });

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
        message: 'codex binary not found on PATH.',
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

    const args = buildCodexArgs(req);
    const child = safeSpawn(binaryPath, args, {
      cwd: req.worktreePath,
      env: this.env,
      envOverrides: req.envOverrides,
      ironmanMode: req.ironmanMode,
    });
    child.stdin.end();

    const stdoutSplitter = new NdjsonLineSplitter();
    const stderrCollector = new StderrCollector({ env: this.env });
    let sessionId = req.sessionId;
    const currentModel = req.model ?? 'codex';
    let finalText = '';
    let turnCompleted = false;
    let cancelled = false;
    let timedOut = false;

    const emitComplete = (
      stopReason: 'completed' | 'cancelled' | 'timeout' | 'error',
      usage?: Extract<NormalizedAgentEvent, { type: 'turn_complete' }>['usage'],
    ) => {
      if (turnCompleted) return;
      turnCompleted = true;
      queue.push({
        type: 'turn_complete',
        timestamp: nowIso(),
        sessionId,
        stopReason,
        finalText: finalText || undefined,
        usage,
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
          message: redactSecrets(`Invalid JSONL from codex: ${parsed.error}`, this.env),
          recoverable: true,
        });
        return;
      }

      const raw = parsed.value;
      const type = raw.type;

      if (type === 'thread.started') {
        sessionId = typeof raw.thread_id === 'string' ? raw.thread_id : (sessionId ?? req.turnId);
        queue.push({
          type: 'session_init',
          timestamp: nowIso(),
          runtimeId: this.id,
          sessionId,
          model: currentModel,
          resumed: Boolean(req.resume),
        });
        return;
      }

      if (type === 'item.started') {
        const item = asRecord(raw.item);
        const itemType = String(item.type ?? '');
        const itemId = typeof item.id === 'string' ? item.id : `codex-${Date.now()}`;
        if (
          itemType === 'command_execution' ||
          itemType === 'mcp_tool_call' ||
          itemType === 'file_change'
        ) {
          queue.push({
            type: 'tool_start',
            timestamp: nowIso(),
            toolCallId: itemId,
            toolName:
              itemType === 'command_execution'
                ? 'shell'
                : itemType === 'mcp_tool_call'
                  ? String(item.tool ?? 'mcp_tool')
                  : 'file_change',
            input: item,
          });
        }
        return;
      }

      if (type === 'item.completed') {
        const item = asRecord(raw.item);
        const itemType = String(item.type ?? '');
        const itemId = typeof item.id === 'string' ? item.id : `codex-${Date.now()}`;

        if (itemType === 'agent_message' && typeof item.text === 'string') {
          finalText += item.text;
          queue.push({
            type: 'text_delta',
            timestamp: nowIso(),
            text: item.text,
          });
        } else if (itemType === 'reasoning' && typeof item.text === 'string') {
          queue.push({
            type: 'thinking_delta',
            timestamp: nowIso(),
            text: item.text,
          });
        } else if (
          itemType === 'command_execution' ||
          itemType === 'mcp_tool_call' ||
          itemType === 'file_change'
        ) {
          const isError =
            item.status === 'failed' ||
            (typeof item.exit_code === 'number' && item.exit_code !== 0);
          queue.push({
            type: 'tool_end',
            timestamp: nowIso(),
            toolCallId: itemId,
            toolName:
              itemType === 'command_execution'
                ? 'shell'
                : itemType === 'mcp_tool_call'
                  ? String(item.tool ?? 'mcp_tool')
                  : 'file_change',
            isError,
            outputPreview: redactSecrets(
              previewText(item.aggregated_output ?? item.output ?? item.changes ?? ''),
              this.env,
            ),
          });
        }
        return;
      }

      if (type === 'turn.completed') {
        const usageObj = asRecord(raw.usage);
        const usage = estimateUsage({
          runtimeId: this.id,
          model: currentModel,
          inputTokens: Number(usageObj.input_tokens ?? 0),
          outputTokens: Number(usageObj.output_tokens ?? 0),
          cacheReadTokens:
            usageObj.cached_input_tokens !== undefined
              ? Number(usageObj.cached_input_tokens)
              : undefined,
        });
        queue.push({ type: 'usage_update', timestamp: nowIso(), usage });
        emitComplete('completed', usage);
        return;
      }

      if (type === 'turn.failed' || type === 'error') {
        const errObj = asRecord(raw.error);
        const message = redactSecrets(
          typeof raw.message === 'string'
            ? raw.message
            : typeof errObj.message === 'string'
              ? errObj.message
              : 'Codex turn error',
          this.env,
        );
        queue.push({
          type: 'error',
          timestamp: nowIso(),
          code: /auth|login|api key/i.test(message)
            ? 'AUTH_REQUIRED'
            : /rate/i.test(message)
              ? 'RATE_LIMITED'
              : 'UNKNOWN',
          message,
          recoverable: false,
        });
        if (type === 'turn.failed') {
          emitComplete('error');
        }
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
        message: redactSecrets(`Failed to spawn codex: ${err.message}`, this.env),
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
          const stderr = stderrCollector.getCombined();
          queue.push({
            type: 'error',
            timestamp: nowIso(),
            code: /auth|login|unauthorized/i.test(stderr) ? 'AUTH_REQUIRED' : 'PROCESS_CRASH',
            message: stderr || `codex exited with code ${String(code)}`,
            recoverable: false,
            rawExitCode: code ?? undefined,
          });
          emitComplete('error');
        }
      }
      queue.close();
    });

    return {
      turnId: req.turnId,
      events: queue,
      async respondToPermission(_decision: PermissionDecision): Promise<void> {
        // Codex exec mode relies on PTY fallback / approval flags.
      },
      cancel: async (): Promise<void> => {
        cancelled = true;
        await cancelProcessGroup(child, { timings: this.cancelTimings });
      },
    };
  }
}

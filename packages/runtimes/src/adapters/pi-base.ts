import type {
  AuthStatus,
  HealthPingResult,
  NormalizedAgentEvent,
  PermissionDecision,
  RuntimeAdapter,
  RuntimeCapabilities,
  RuntimeId,
  TokenUsage,
  TurnHandle,
  TurnRequest,
} from '@gridstone/core';
import { DEFAULT_PROBE_TIMEOUT_MS, probeBinaryVersion, resolveBinary } from '../utils/binary.js';
import { IronmanViolationError, assertIronmanAllowed } from '../utils/ironman.js';
import { NdjsonLineSplitter, StderrCollector, parseJsonLine } from '../utils/ndjson.js';
import { estimateUsage } from '../utils/pricing.js';
import { redactSecrets } from '../utils/redact.js';
import {
  AsyncEventQueue,
  type CancellationTimings,
  cancelProcessGroup,
  execCommand,
  inferToolRiskLevel,
  nowIso,
  previewText,
  safeSpawn,
} from '../utils/spawn.js';

export interface PiFamilyAdapterOptions {
  readonly binaryPath?: string;
  readonly cancelTimings?: Partial<CancellationTimings>;
  readonly env?: NodeJS.ProcessEnv;
}

export interface PiTurnExitContext {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;
  readonly sessionId?: string;
  readonly finalText?: string;
  readonly lastUsage?: TokenUsage;
  readonly durationMs: number;
  readonly emit: (event: NormalizedAgentEvent) => void;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function escapePositionalPrompt(prompt: string): readonly ['--', string] {
  return ['--', prompt];
}

export function assertSafeFlagValue(flagName: string, value: string): string {
  if (value.includes('\0') || value.startsWith('-')) {
    throw new Error(
      `Invalid value for ${flagName}: must not start with '-' or contain null bytes.`,
    );
  }
  return value;
}

export abstract class BasePiFamilyAdapter implements RuntimeAdapter {
  public abstract readonly id: RuntimeId;
  public abstract readonly capabilities: RuntimeCapabilities;

  protected readonly binaryName: string;
  protected readonly customBinaryPath?: string;
  protected readonly cancelTimings?: Partial<CancellationTimings>;
  protected readonly env?: NodeJS.ProcessEnv;

  constructor(binaryName: string, options: PiFamilyAdapterOptions = {}) {
    this.binaryName = binaryName;
    this.customBinaryPath = options.binaryPath;
    this.cancelTimings = options.cancelTimings;
    this.env = options.env;
  }

  protected resolve(): string | undefined {
    return resolveBinary(this.binaryName, {
      customPath: this.customBinaryPath,
      envPath: this.env?.PATH,
    });
  }

  protected abstract buildTurnArgs(req: TurnRequest): string[];
  protected abstract getLoginCommand(): readonly string[];
  protected abstract probeAuth(
    binaryPath: string,
    version: string | undefined,
    versionWarnings: readonly string[],
    options: { timeoutMs: number; redact: boolean },
  ): Promise<AuthStatus>;

  protected buildAbortCommand(turnId: string): Record<string, unknown> {
    return { type: 'abort', id: turnId };
  }

  protected buildSteerCommand(message: string): Record<string, unknown> {
    return { type: 'steer', message };
  }

  protected buildPermissionResponseCommand(decision: PermissionDecision): Record<string, unknown> {
    const allowed = decision.decision === 'allow_once' || decision.decision === 'allow_session';
    return {
      type: 'extension_ui_response',
      id: decision.requestId,
      confirmed: allowed,
      reason: decision.reason,
      modifiedInput: decision.modifiedInput,
    };
  }

  protected shouldEmitExitErrorAfterComplete(_exitCode: number | null): boolean {
    return false;
  }

  protected handleNonZeroExit(ctx: PiTurnExitContext): boolean {
    if (ctx.exitCode === null || ctx.exitCode === 0) return false;
    const isAuth = /auth|unauthorized|not logged in|api key/i.test(ctx.stderr);
    ctx.emit({
      type: 'error',
      timestamp: nowIso(),
      code: isAuth ? 'AUTH_REQUIRED' : 'PROCESS_CRASH',
      message: ctx.stderr || `${this.binaryName} exited with code ${ctx.exitCode}`,
      recoverable: false,
      rawExitCode: ctx.exitCode,
    });
    ctx.emit({
      type: 'turn_complete',
      timestamp: nowIso(),
      sessionId: ctx.sessionId,
      stopReason: 'error',
      finalText: ctx.finalText || undefined,
      usage: ctx.lastUsage,
      durationMs: ctx.durationMs,
    });
    return true;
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
        loginCommand: this.getLoginCommand(),
        warnings: [],
        error: `${this.binaryName} binary not found on PATH.`,
        checkedAt,
      };
    }

    const versionRes = await probeBinaryVersion(binaryPath, { timeoutMs, env: this.env });
    return this.probeAuth(binaryPath, versionRes.version, versionRes.warnings, {
      timeoutMs,
      redact,
    });
  }

  async listModels(options?: { timeoutMs?: number }): Promise<readonly string[]> {
    const binaryPath = this.resolve();
    if (!binaryPath) return [];
    const timeoutMs = options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    const res = await execCommand(binaryPath, ['models', '--json'], { timeoutMs, env: this.env });
    if (res.exitCode !== 0 || res.timedOut) return [];
    const parsed = parseJsonLine<unknown>(res.stdout);
    if (!parsed.ok) return [];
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
    return [];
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
        errorMessage: `minimal_inference ping is not implemented for ${this.id}.`,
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
          async steer() {},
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
        message: `${this.binaryName} binary not found on PATH.`,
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
        async steer() {},
        async cancel() {},
      };
    }

    const args = this.buildTurnArgs(req);
    const dashDashIdx = args.indexOf('--');
    const flagArgs = dashDashIdx === -1 ? args : args.slice(0, dashDashIdx);
    const isPrintMode = flagArgs.includes('-p') || flagArgs.includes('--print');
    const child = safeSpawn(binaryPath, args, {
      cwd: req.worktreePath,
      env: this.env,
      envOverrides: req.envOverrides,
      ironmanMode: req.ironmanMode,
    });
    if (isPrintMode && !child.stdin.destroyed && child.stdin.writable) {
      child.stdin.end();
    }

    const stdoutSplitter = new NdjsonLineSplitter();
    const stderrCollector = new StderrCollector({ env: this.env });
    let sessionId = req.sessionId;
    let currentModel = req.model ?? this.binaryName;
    let finalText = '';
    let lastUsage: TokenUsage | undefined;
    let turnCompleted = false;
    let pendingAgentEnd: Extract<NormalizedAgentEvent, { type: 'turn_complete' }> | undefined;
    let cancelled = false;
    let timedOut = false;

    const emit = (event: NormalizedAgentEvent) => {
      if (event.type === 'turn_complete') {
        if (turnCompleted) return;
        turnCompleted = true;
      }
      queue.push(event);
    };

    const parseUsageFromObj = (
      usageObj: Record<string, unknown>,
      costObj?: unknown,
    ): TokenUsage => {
      const costRecord = asRecord(costObj);
      const reportedCost =
        typeof usageObj.costUsd === 'number'
          ? usageObj.costUsd
          : typeof costRecord.total === 'number'
            ? costRecord.total
            : typeof usageObj.total_cost_usd === 'number'
              ? usageObj.total_cost_usd
              : undefined;

      return estimateUsage({
        runtimeId: this.id,
        model: currentModel,
        inputTokens: Number(usageObj.input ?? usageObj.inputTokens ?? usageObj.input_tokens ?? 0),
        outputTokens: Number(
          usageObj.output ?? usageObj.outputTokens ?? usageObj.output_tokens ?? 0,
        ),
        cacheReadTokens:
          usageObj.cacheRead !== undefined
            ? Number(usageObj.cacheRead)
            : usageObj.cache_read_tokens !== undefined
              ? Number(usageObj.cache_read_tokens)
              : undefined,
        cacheWriteTokens:
          usageObj.cacheWrite !== undefined
            ? Number(usageObj.cacheWrite)
            : usageObj.cache_write_tokens !== undefined
              ? Number(usageObj.cache_write_tokens)
              : undefined,
        reportedCostUsd: reportedCost,
      });
    };

    const handleParsedEvent = (raw: Record<string, unknown>) => {
      const type = raw.type;

      if (type === 'session' || type === 'session_init') {
        sessionId =
          typeof raw.id === 'string'
            ? raw.id
            : typeof raw.sessionId === 'string'
              ? raw.sessionId
              : req.turnId;
        currentModel = typeof raw.model === 'string' ? raw.model : currentModel;
        emit({
          type: 'session_init',
          timestamp: nowIso(),
          runtimeId: this.id,
          sessionId,
          model: currentModel,
          resumed: Boolean(req.resume || req.forkFromSessionId),
        });
        return;
      }

      if (type === 'message_update') {
        const evt = asRecord(raw.assistantMessageEvent ?? raw.event ?? raw);
        const evtType = evt.type;
        if ((evtType === 'text_delta' || evtType === 'delta') && typeof evt.delta === 'string') {
          finalText += evt.delta;
          emit({ type: 'text_delta', timestamp: nowIso(), text: evt.delta });
        } else if (evtType === 'thinking_delta' && typeof evt.delta === 'string') {
          emit({ type: 'thinking_delta', timestamp: nowIso(), text: evt.delta });
        }
        return;
      }

      if (type === 'text_delta' && typeof raw.text === 'string') {
        finalText += raw.text;
        emit({ type: 'text_delta', timestamp: nowIso(), text: raw.text });
        return;
      }

      if (type === 'thinking_delta' && typeof raw.text === 'string') {
        emit({ type: 'thinking_delta', timestamp: nowIso(), text: raw.text });
        return;
      }

      if (type === 'tool_execution_start' || type === 'tool_start') {
        emit({
          type: 'tool_start',
          timestamp: nowIso(),
          toolCallId: String(raw.toolCallId ?? raw.id ?? `tool-${Date.now()}`),
          toolName: String(raw.toolName ?? raw.name ?? 'tool'),
          input: asRecord(raw.args ?? raw.input),
        });
        return;
      }

      if (type === 'tool_execution_end' || type === 'tool_end') {
        emit({
          type: 'tool_end',
          timestamp: nowIso(),
          toolCallId: String(raw.toolCallId ?? raw.id ?? 'unknown'),
          toolName: String(raw.toolName ?? raw.name ?? 'tool'),
          isError: raw.isError === true || raw.is_error === true,
          outputPreview: redactSecrets(previewText(raw.result ?? raw.output), this.env),
          durationMs: typeof raw.durationMs === 'number' ? raw.durationMs : undefined,
        });
        return;
      }

      if (type === 'extension_ui_request' || type === 'permission_request') {
        const requestId = String(raw.id ?? raw.requestId ?? `perm-${Date.now()}`);
        const toolName = String(raw.toolName ?? raw.method ?? 'tool');
        const input = asRecord(raw.input ?? raw.args);
        emit({
          type: 'permission_request',
          timestamp: nowIso(),
          requestId,
          toolName,
          summary: redactSecrets(
            String(raw.title ?? raw.message ?? `Permission for ${toolName}`),
            this.env,
          ),
          input,
          riskLevel: inferToolRiskLevel(toolName, input),
        });
        return;
      }

      if (type === 'message_end' || type === 'turn_end') {
        const msg = asRecord(raw.message ?? raw);
        if (msg.usage && typeof msg.usage === 'object') {
          lastUsage = parseUsageFromObj(asRecord(msg.usage), asRecord(msg.usage).cost);
          emit({ type: 'usage_update', timestamp: nowIso(), usage: lastUsage });
        }
        return;
      }

      if (type === 'agent_end' || type === 'turn_complete' || type === 'result') {
        if (raw.usage && typeof raw.usage === 'object') {
          lastUsage = parseUsageFromObj(asRecord(raw.usage), asRecord(raw.usage).cost);
          emit({ type: 'usage_update', timestamp: nowIso(), usage: lastUsage });
        }
        if (typeof raw.finalText === 'string') {
          finalText = raw.finalText;
        }
        const stopReason =
          raw.stopReason === 'budget_exceeded'
            ? 'budget_exceeded'
            : raw.stopReason === 'cancelled'
              ? 'cancelled'
              : raw.stopReason === 'error'
                ? 'error'
                : 'completed';
        const completeEvent: Extract<NormalizedAgentEvent, { type: 'turn_complete' }> = {
          type: 'turn_complete',
          timestamp: nowIso(),
          sessionId,
          stopReason,
          finalText: finalText || undefined,
          usage: lastUsage,
          durationMs: Date.now() - startedAt,
        };
        if (isPrintMode) {
          // Defer terminal emission until process close so exit code 3 (budget exceeded) wins.
          pendingAgentEnd = completeEvent;
        } else {
          emit(completeEvent);
        }
        return;
      }

      if (type === 'error') {
        emit({
          type: 'error',
          timestamp: nowIso(),
          code: raw.code === 'BUDGET_EXCEEDED' ? 'BUDGET_EXCEEDED' : 'UNKNOWN',
          message: redactSecrets(String(raw.message ?? 'Unknown runtime error'), this.env),
          recoverable: raw.recoverable === true,
        });
      }
    };

    const processStdoutLines = (lines: string[]) => {
      for (const line of lines) {
        const parsed = parseJsonLine<Record<string, unknown>>(line);
        if (!parsed.ok) {
          emit({
            type: 'error',
            timestamp: nowIso(),
            code: 'PARSE_ERROR',
            message: redactSecrets(
              `Invalid JSON from ${this.binaryName}: ${parsed.error}`,
              this.env,
            ),
            recoverable: true,
          });
          continue;
        }
        handleParsedEvent(parsed.value);
      }
    };

    child.stdout.on('data', (chunk: Buffer) => {
      processStdoutLines(stdoutSplitter.push(chunk));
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
      emit({
        type: 'error',
        timestamp: nowIso(),
        code: 'PROCESS_CRASH',
        message: redactSecrets(`Failed to spawn ${this.binaryName}: ${err.message}`, this.env),
        recoverable: false,
      });
      emit({
        type: 'turn_complete',
        timestamp: nowIso(),
        sessionId,
        stopReason: 'error',
        durationMs: Date.now() - startedAt,
      });
      queue.close();
    });

    child.once('close', (code, signal) => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      processStdoutLines(stdoutSplitter.flush());
      stderrCollector.flush();

      if (!turnCompleted) {
        if (cancelled) {
          emit({
            type: 'turn_complete',
            timestamp: nowIso(),
            sessionId,
            stopReason: 'cancelled',
            finalText: finalText || undefined,
            usage: lastUsage,
            durationMs: Date.now() - startedAt,
          });
        } else if (timedOut) {
          emit({
            type: 'turn_complete',
            timestamp: nowIso(),
            sessionId,
            stopReason: 'timeout',
            finalText: finalText || undefined,
            usage: lastUsage,
            durationMs: Date.now() - startedAt,
          });
        } else if (code !== null && code !== 0) {
          this.handleNonZeroExit({
            exitCode: code,
            signal,
            stderr: stderrCollector.getCombined(),
            sessionId,
            finalText,
            lastUsage,
            durationMs: Date.now() - startedAt,
            emit,
          });
        } else if (pendingAgentEnd) {
          emit(pendingAgentEnd);
        } else if (code === 0) {
          emit({
            type: 'turn_complete',
            timestamp: nowIso(),
            sessionId,
            stopReason: 'completed',
            finalText: finalText || undefined,
            usage: lastUsage,
            durationMs: Date.now() - startedAt,
          });
        } else {
          this.handleNonZeroExit({
            exitCode: code,
            signal,
            stderr: stderrCollector.getCombined(),
            sessionId,
            finalText,
            lastUsage,
            durationMs: Date.now() - startedAt,
            emit,
          });
        }
      } else if (
        !cancelled &&
        !timedOut &&
        code !== null &&
        code !== 0 &&
        this.shouldEmitExitErrorAfterComplete(code)
      ) {
        this.handleNonZeroExit({
          exitCode: code,
          signal,
          stderr: stderrCollector.getCombined(),
          sessionId,
          finalText,
          lastUsage,
          durationMs: Date.now() - startedAt,
          emit,
        });
      }
      queue.close();
    });

    return {
      turnId: req.turnId,
      events: queue,
      respondToPermission: async (decision: PermissionDecision): Promise<void> => {
        if (child.stdin.destroyed || !child.stdin.writable) return;
        const cmd = this.buildPermissionResponseCommand(decision);
        child.stdin.write(`${JSON.stringify(cmd)}\n`);
      },
      steer: async (message: string): Promise<void> => {
        if (child.stdin.destroyed || !child.stdin.writable) return;
        const cmd = this.buildSteerCommand(message);
        child.stdin.write(`${JSON.stringify(cmd)}\n`);
      },
      cancel: async (): Promise<void> => {
        cancelled = true;
        await cancelProcessGroup(child, {
          timings: this.cancelTimings,
          onProtocolCancel: () => {
            if (!child.stdin.destroyed && child.stdin.writable) {
              child.stdin.write(`${JSON.stringify(this.buildAbortCommand(req.turnId))}\n`);
            }
          },
        });
      },
    };
  }
}

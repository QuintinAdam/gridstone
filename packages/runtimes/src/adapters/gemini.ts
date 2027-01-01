import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

export interface GeminiAdapterOptions {
  readonly binaryPath?: string;
  readonly cancelTimings?: Partial<CancellationTimings>;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
}

const GEMINI_CAPABILITIES: RuntimeCapabilities = {
  id: 'gemini',
  displayName: 'Gemini CLI',
  isLocalOnly: false,
  supportsIronmanMode: false,
  supportsStreamingDeltas: true,
  supportsThinkingStream: true,
  supportsSessionResume: true,
  supportsNativeFork: false,
  supportsInteractivePermissions: false,
  permissionTransport: 'flags_only',
  supportsMidTurnSteering: false,
  supportsNativeCostUsd: false,
  supportsNativeWorktree: false,
};

const DEFAULT_GEMINI_MODELS = ['gemini-2.5-pro', 'gemini-2.5-flash'] as const;

function mapGeminiApprovalMode(mode: ApprovalMode): string {
  switch (mode) {
    case 'plan':
      return 'plan';
    case 'accept_edits':
      return 'auto_edit';
    case 'yolo':
      return 'yolo';
    default:
      return 'default';
  }
}

export function buildGeminiArgs(req: TurnRequest): string[] {
  const args: string[] = [
    '-p',
    '',
    '--output-format',
    'stream-json',
    '--approval-mode',
    mapGeminiApprovalMode(req.approvalMode),
  ];

  if (req.model) {
    args.push('--model', assertSafeFlagValue('--model', req.model));
  }

  if (req.resume && req.sessionId) {
    args.push('--resume', assertSafeFlagValue('--resume', req.sessionId));
  }

  return args;
}

export function isGeminiSchemaWarning(line: string): boolean {
  return /settings\.json|schema|deprecated|warning/i.test(line);
}

export function isGeminiFatalAuthError(text: string): boolean {
  return /FatalAuthenticationError|invalid_grant|UNAUTHENTICATED|Please set an Auth method/i.test(
    text,
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export class GeminiAdapter implements RuntimeAdapter {
  public readonly id = 'gemini' as const;
  public readonly capabilities = GEMINI_CAPABILITIES;

  private readonly customBinaryPath?: string;
  private readonly cancelTimings?: Partial<CancellationTimings>;
  private readonly env: NodeJS.ProcessEnv;
  private readonly homeDir: string;

  constructor(options: GeminiAdapterOptions = {}) {
    this.customBinaryPath = options.binaryPath;
    this.cancelTimings = options.cancelTimings;
    this.env = options.env ?? process.env;
    this.homeDir = options.homeDir ?? os.homedir();
  }

  private resolve(): string | undefined {
    return resolveBinary('gemini', {
      customPath: this.customBinaryPath,
      envPath: this.env.PATH,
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
        loginCommand: ['gemini'],
        warnings: [],
        error: 'gemini binary not found on PATH.',
        checkedAt,
      };
    }

    const versionRes = await probeBinaryVersion(binaryPath, { timeoutMs, env: this.env });
    const warnings = versionRes.warnings.map((w) => redactDiagnosticText(w, redact, this.env));

    // Only validate env var presence and credential file structure/expiry — NEVER expose token content.
    const hasGeminiApiKey = Boolean(
      this.env.GEMINI_API_KEY?.trim() || this.env.GOOGLE_API_KEY?.trim(),
    );
    const hasVertex = Boolean(this.env.GOOGLE_GENAI_USE_VERTEXAI?.trim());
    const oauthFile = path.join(this.homeDir, '.gemini', 'oauth_creds.json');

    if (hasVertex) {
      return {
        runtimeId: this.id,
        state: 'authenticated',
        binaryPath,
        version: versionRes.version,
        authMethod: 'vertex',
        loginCommand: ['gemini'],
        warnings,
        checkedAt,
      };
    }

    if (hasGeminiApiKey) {
      return {
        runtimeId: this.id,
        state: 'authenticated',
        binaryPath,
        version: versionRes.version,
        authMethod: 'api_key',
        loginCommand: ['gemini'],
        warnings,
        checkedAt,
      };
    }

    if (fs.existsSync(oauthFile)) {
      try {
        const raw = fs.readFileSync(oauthFile, 'utf8');
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return {
            runtimeId: this.id,
            state: 'misconfigured',
            binaryPath,
            version: versionRes.version,
            loginCommand: ['gemini'],
            warnings,
            error: 'Gemini OAuth credentials file is not a valid JSON object.',
            checkedAt,
          };
        }
        const obj = parsed as Record<string, unknown>;
        if (Object.keys(obj).length === 0) {
          return {
            runtimeId: this.id,
            state: 'unauthenticated',
            binaryPath,
            version: versionRes.version,
            loginCommand: ['gemini'],
            warnings,
            error: 'Gemini OAuth credentials file is empty.',
            checkedAt,
          };
        }
        if (typeof obj.expiry_date === 'number' && Number.isFinite(obj.expiry_date)) {
          const expiresAtIso = new Date(obj.expiry_date).toISOString();
          if (obj.expiry_date <= Date.now()) {
            return {
              runtimeId: this.id,
              state: 'expired',
              binaryPath,
              version: versionRes.version,
              authMethod: 'oauth',
              expiresAt: expiresAtIso,
              loginCommand: ['gemini'],
              warnings: [...warnings, `Gemini OAuth credentials expired at ${expiresAtIso}.`],
              error: 'Gemini OAuth credentials have expired.',
              checkedAt,
            };
          }
          return {
            runtimeId: this.id,
            state: 'authenticated',
            binaryPath,
            version: versionRes.version,
            authMethod: 'oauth',
            expiresAt: expiresAtIso,
            loginCommand: ['gemini'],
            warnings,
            checkedAt,
          };
        }
        return {
          runtimeId: this.id,
          state: 'authenticated',
          binaryPath,
          version: versionRes.version,
          authMethod: 'oauth',
          loginCommand: ['gemini'],
          warnings,
          checkedAt,
        };
      } catch {
        return {
          runtimeId: this.id,
          state: 'misconfigured',
          binaryPath,
          version: versionRes.version,
          loginCommand: ['gemini'],
          warnings,
          error: 'Gemini OAuth credentials file could not be parsed as JSON.',
          checkedAt,
        };
      }
    }

    return {
      runtimeId: this.id,
      state: 'unauthenticated',
      binaryPath,
      version: versionRes.version,
      loginCommand: ['gemini'],
      warnings,
      error: 'No Gemini API key env var or OAuth credentials file detected.',
      checkedAt,
    };
  }

  async listModels(options?: { timeoutMs?: number }): Promise<readonly string[]> {
    const binaryPath = this.resolve();
    if (!binaryPath) return [];
    const timeoutMs = options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    const res = await execCommand(binaryPath, ['--list-models'], { timeoutMs, env: this.env });
    if (res.exitCode !== 0 || res.timedOut) {
      return DEFAULT_GEMINI_MODELS;
    }
    const parsed = parseJsonLine<unknown>(res.stdout);
    if (parsed.ok) {
      const list = Array.isArray(parsed.value)
        ? parsed.value
        : Array.isArray(asRecord(parsed.value).models)
          ? (asRecord(parsed.value).models as unknown[])
          : [];
      const ids = list
        .map((item) => (typeof item === 'string' ? item : String(asRecord(item).id ?? '')))
        .filter(Boolean);
      if (ids.length > 0) return ids;
    }
    const models = res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(
        (line) =>
          line.length > 0 &&
          !line.startsWith('#') &&
          !/^available models/i.test(line) &&
          !/^warning/i.test(line),
      )
      .map((line) => line.split(/\s+/)[0] ?? '')
      .filter(Boolean);
    return models.length > 0 ? models : DEFAULT_GEMINI_MODELS;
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
        errorMessage: 'minimal_inference ping is not implemented for gemini.',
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

  async startTurn(
    req: TurnRequest,
  ): Promise<TurnHandle & { readonly warnings: readonly string[] }> {
    const queue = new AsyncEventQueue<NormalizedAgentEvent>();
    const warnings: string[] = [];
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
          warnings,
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
        message: 'gemini binary not found on PATH.',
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
        warnings,
        async respondToPermission() {},
        async cancel() {},
      };
    }

    const args = buildGeminiArgs(req);
    const child = safeSpawn(binaryPath, args, {
      cwd: req.worktreePath,
      env: this.env,
      envOverrides: req.envOverrides,
      ironmanMode: req.ironmanMode,
    });
    if (!child.stdin.destroyed && child.stdin.writable) {
      child.stdin.write(req.prompt);
      child.stdin.end();
    }

    const stdoutSplitter = new NdjsonLineSplitter();
    const stderrCollector = new StderrCollector({
      env: this.env,
      onLine: (line) => {
        if (isGeminiSchemaWarning(line)) {
          warnings.push(line);
        }
      },
    });
    let sessionId = req.sessionId;
    let currentModel = req.model ?? 'gemini';
    let finalText = '';
    let authErrorEmitted = false;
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
      if (isGeminiFatalAuthError(line)) {
        authErrorEmitted = true;
        queue.push({
          type: 'error',
          timestamp: nowIso(),
          code: 'AUTH_REQUIRED',
          message: redactSecrets(line, this.env),
          recoverable: false,
        });
        return;
      }

      const parsed = parseJsonLine<Record<string, unknown>>(line);
      if (!parsed.ok) {
        if (isGeminiSchemaWarning(line)) {
          warnings.push(redactSecrets(line, this.env));
          return;
        }
        queue.push({
          type: 'error',
          timestamp: nowIso(),
          code: 'PARSE_ERROR',
          message: redactSecrets(`Invalid JSON from gemini: ${parsed.error}`, this.env),
          recoverable: true,
        });
        return;
      }

      const raw = parsed.value;
      const type = raw.type;

      if (type === 'init') {
        sessionId = typeof raw.session_id === 'string' ? raw.session_id : (sessionId ?? req.turnId);
        currentModel = typeof raw.model === 'string' ? raw.model : currentModel;
        queue.push({
          type: 'session_init',
          timestamp: nowIso(),
          runtimeId: this.id,
          sessionId,
          model: currentModel,
          resumed: Boolean(req.resume),
        });
      } else if (type === 'message' && raw.role === 'assistant') {
        const text = typeof raw.content === 'string' ? raw.content : '';
        if (text) {
          finalText += text;
          queue.push({ type: 'text_delta', timestamp: nowIso(), text });
        }
      } else if (type === 'thought' || type === 'thinking_delta') {
        const text = typeof raw.content === 'string' ? raw.content : String(raw.text ?? '');
        if (text) {
          queue.push({ type: 'thinking_delta', timestamp: nowIso(), text });
        }
      } else if (type === 'tool_use') {
        queue.push({
          type: 'tool_start',
          timestamp: nowIso(),
          toolCallId: String(raw.tool_id ?? raw.id ?? `gemini-${Date.now()}`),
          toolName: String(raw.tool_name ?? raw.name ?? 'tool'),
          input: asRecord(raw.parameters ?? raw.input),
        });
      } else if (type === 'tool_result') {
        queue.push({
          type: 'tool_end',
          timestamp: nowIso(),
          toolCallId: String(raw.tool_id ?? raw.tool_use_id ?? 'unknown'),
          toolName: String(raw.tool_name ?? 'tool'),
          isError: raw.status === 'error' || raw.is_error === true,
          outputPreview: redactSecrets(previewText(raw.output), this.env),
        });
      } else if (type === 'error') {
        const message = redactSecrets(String(raw.message ?? 'Gemini error'), this.env);
        const isAuth = isGeminiFatalAuthError(message);
        if (isAuth) authErrorEmitted = true;
        queue.push({
          type: 'error',
          timestamp: nowIso(),
          code: isAuth ? 'AUTH_REQUIRED' : 'UNKNOWN',
          message,
          recoverable: false,
        });
      } else if (type === 'result') {
        const stats = asRecord(raw.stats);
        const usage = estimateUsage({
          runtimeId: this.id,
          model: currentModel,
          inputTokens: Number(stats.input_tokens ?? stats.prompt_tokens ?? 0),
          outputTokens: Number(stats.output_tokens ?? stats.candidates_tokens ?? 0),
          cacheReadTokens: stats.cached !== undefined ? Number(stats.cached) : undefined,
        });
        queue.push({ type: 'usage_update', timestamp: nowIso(), usage });
        emitComplete(raw.status === 'error' ? 'error' : 'completed', usage);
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
        message: redactSecrets(`Failed to spawn gemini: ${err.message}`, this.env),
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

      const stderrText = stderrCollector.getCombined();
      if (!turnCompleted) {
        if (cancelled) {
          emitComplete('cancelled');
        } else if (timedOut) {
          emitComplete('timeout');
        } else if (code === 0) {
          emitComplete('completed');
        } else {
          if (!authErrorEmitted && isGeminiFatalAuthError(stderrText)) {
            queue.push({
              type: 'error',
              timestamp: nowIso(),
              code: 'AUTH_REQUIRED',
              message: stderrText,
              recoverable: false,
              rawExitCode: code ?? undefined,
            });
          } else if (!authErrorEmitted) {
            queue.push({
              type: 'error',
              timestamp: nowIso(),
              code: 'PROCESS_CRASH',
              message: stderrText || `gemini exited with code ${String(code)}`,
              recoverable: false,
              rawExitCode: code ?? undefined,
            });
          }
          emitComplete('error');
        }
      }
      queue.close();
    });

    return {
      turnId: req.turnId,
      events: queue,
      warnings,
      async respondToPermission(_decision: PermissionDecision): Promise<void> {
        // Headless stream-json uses approval-mode flags; interactive uses --acp.
      },
      cancel: async (): Promise<void> => {
        cancelled = true;
        await cancelProcessGroup(child, { timings: this.cancelTimings });
      },
    };
  }
}

import type {
  ApprovalMode,
  AuthStatus,
  HealthPingResult,
  NormalizedAgentEvent,
  PermissionDecision,
  RuntimeAdapter,
  RuntimeCapabilities,
  ThinkingLevel,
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
  inferToolRiskLevel,
  nowIso,
  previewText,
  safeSpawn,
} from '../utils/spawn.js';

export interface ClaudeAdapterOptions {
  readonly binaryPath?: string;
  readonly cancelTimings?: Partial<CancellationTimings>;
  readonly env?: NodeJS.ProcessEnv;
}

const CLAUDE_CAPABILITIES: RuntimeCapabilities = {
  id: 'claude',
  displayName: 'Claude Code',
  isLocalOnly: false,
  supportsIronmanMode: false,
  supportsStreamingDeltas: true,
  supportsThinkingStream: true,
  supportsSessionResume: true,
  supportsNativeFork: true,
  supportsInteractivePermissions: true,
  permissionTransport: 'stdio_json',
  supportsMidTurnSteering: true,
  supportsNativeCostUsd: true,
  supportsNativeWorktree: true,
};

const DEFAULT_CLAUDE_MODELS = ['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-haiku-4-5'] as const;

function mapPermissionMode(mode: ApprovalMode): string {
  switch (mode) {
    case 'plan':
      return 'plan';
    case 'accept_edits':
      return 'acceptEdits';
    case 'yolo':
      return 'bypassPermissions';
    default:
      return 'default';
  }
}

function mapEffort(level: ThinkingLevel | undefined): string | undefined {
  switch (level) {
    case 'low':
    case 'minimal':
      return 'low';
    case 'medium':
      return 'medium';
    case 'high':
    case 'xhigh':
    case 'max':
      return 'high';
    default:
      return undefined;
  }
}

export function buildClaudeArgs(req: TurnRequest): string[] {
  const args: string[] = [
    '-p',
    '--output-format',
    'stream-json',
    '--input-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-prompts',
    'host',
    '--permission-mode',
    mapPermissionMode(req.approvalMode),
  ];

  if (req.forkFromSessionId) {
    args.push('--resume', req.forkFromSessionId, '--fork-session');
  } else if (req.resume && req.sessionId) {
    args.push('--resume', req.sessionId);
  }

  if (req.model) {
    args.push('--model', req.model);
  }

  const effort = mapEffort(req.thinkingLevel);
  if (effort) {
    args.push('--effort', effort);
  }

  if (req.maxBudgetUsd !== undefined && Number.isFinite(req.maxBudgetUsd)) {
    args.push('--max-budget-usd', String(req.maxBudgetUsd));
  }

  if (req.appendSystemPrompt) {
    args.push('--append-system-prompt', req.appendSystemPrompt);
  }

  if (req.allowedTools && req.allowedTools.length > 0) {
    args.push('--allowedTools', req.allowedTools.join(','));
  }

  if (req.disallowedTools && req.disallowedTools.length > 0) {
    args.push('--disallowedTools', req.disallowedTools.join(','));
  }

  if (req.addDirs) {
    for (const dir of req.addDirs) {
      args.push('--add-dir', dir);
    }
  }

  return args;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function buildUserMessageLine(text: string): string {
  return `${JSON.stringify({
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'text', text }],
    },
  })}\n`;
}

export class ClaudeAdapter implements RuntimeAdapter {
  public readonly id = 'claude' as const;
  public readonly capabilities = CLAUDE_CAPABILITIES;

  private readonly customBinaryPath?: string;
  private readonly cancelTimings?: Partial<CancellationTimings>;
  private readonly env?: NodeJS.ProcessEnv;

  constructor(options: ClaudeAdapterOptions = {}) {
    this.customBinaryPath = options.binaryPath;
    this.cancelTimings = options.cancelTimings;
    this.env = options.env;
  }

  private resolve(): string | undefined {
    return resolveBinary('claude', {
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
        loginCommand: ['claude', 'auth', 'login'],
        warnings: [],
        error: 'Claude CLI binary not found on PATH.',
        checkedAt,
      };
    }

    const [versionRes, authRes] = await Promise.all([
      probeBinaryVersion(binaryPath, { timeoutMs, env: this.env }),
      execCommand(binaryPath, ['auth', 'status', '--json'], { timeoutMs, env: this.env }),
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
        loginCommand: ['claude', 'auth', 'login'],
        warnings,
        error: 'claude auth status timed out.',
        checkedAt,
      };
    }

    const parsed = parseJsonLine<Record<string, unknown>>(authRes.stdout);
    if (!parsed.ok) {
      const lower = `${authRes.stdout}\n${authRes.stderr}`.toLowerCase();
      if (lower.includes('logged in') || lower.includes('authenticated')) {
        return {
          runtimeId: this.id,
          state: 'authenticated',
          binaryPath,
          version: versionRes.version,
          authMethod: 'oauth',
          loginCommand: ['claude', 'auth', 'login'],
          warnings,
          checkedAt,
        };
      }
      return {
        runtimeId: this.id,
        state: authRes.exitCode === 0 ? 'authenticated' : 'unauthenticated',
        binaryPath,
        version: versionRes.version,
        loginCommand: ['claude', 'auth', 'login'],
        warnings,
        error:
          authRes.exitCode === 0
            ? undefined
            : redactDiagnosticText(
                authRes.stderr || authRes.stdout || 'Unauthenticated',
                redact,
                this.env,
              ),
        checkedAt,
      };
    }

    const data = parsed.value;
    const loggedIn = data.loggedIn === true || data.authenticated === true;
    const rawMethod = typeof data.authMethod === 'string' ? data.authMethod.toLowerCase() : '';
    const authMethod: AuthStatus['authMethod'] =
      rawMethod === 'api_key' || rawMethod === 'apikey'
        ? 'api_key'
        : rawMethod === 'vertex'
          ? 'vertex'
          : rawMethod === 'bedrock'
            ? 'bedrock'
            : rawMethod === 'foundry'
              ? 'foundry'
              : loggedIn
                ? 'oauth'
                : undefined;

    const rawLabel =
      typeof data.email === 'string'
        ? data.email
        : typeof data.account === 'string'
          ? data.account
          : typeof data.accountLabel === 'string'
            ? data.accountLabel
            : undefined;
    const accountLabel = rawLabel ? redactDiagnosticText(rawLabel, redact, this.env) : undefined;
    const planTier =
      typeof data.subscriptionType === 'string'
        ? data.subscriptionType
        : typeof data.planTier === 'string'
          ? data.planTier
          : undefined;

    return {
      runtimeId: this.id,
      state: loggedIn ? 'authenticated' : 'unauthenticated',
      binaryPath,
      version: versionRes.version,
      authMethod,
      accountLabel,
      planTier,
      loginCommand: ['claude', 'auth', 'login'],
      warnings,
      error: loggedIn ? undefined : 'Not signed in to Claude CLI.',
      checkedAt,
    };
  }

  async listModels(_options?: { timeoutMs?: number }): Promise<readonly string[]> {
    return DEFAULT_CLAUDE_MODELS;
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
    const redact = options?.redact ?? true;

    if (mode === 'control_plane') {
      const auth =
        options?.authStatus ?? (await this.checkAuth({ timeoutMs: options?.timeoutMs, redact }));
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

    const timeoutMs = options?.timeoutMs ?? 10_000;
    const binaryPath = this.resolve();
    if (!binaryPath) {
      return {
        runtimeId: this.id,
        mode,
        ok: false,
        latencyMs: Date.now() - startedAt,
        warnings: [],
        errorCode: 'NOT_INSTALLED',
        errorMessage: 'Claude CLI binary not found on PATH.',
        checkedAt,
      };
    }

    const res = await execCommand(
      binaryPath,
      [
        '-p',
        '--output-format',
        'json',
        '--max-budget-usd',
        '0.01',
        '--disallowedTools',
        'Bash,Edit,Write,MultiEdit,WebFetch,WebSearch',
        '--',
        'Reply with exactly: OK',
      ],
      { timeoutMs, env: this.env },
    );

    const warnings = res.stderr.trim()
      ? [redactDiagnosticText(res.stderr.trim(), redact, this.env)]
      : [];
    if (res.timedOut) {
      return {
        runtimeId: this.id,
        mode,
        ok: false,
        latencyMs: Date.now() - startedAt,
        warnings,
        errorCode: 'TIMEOUT',
        errorMessage: 'Minimal inference ping timed out.',
        checkedAt,
      };
    }
    const ok = res.exitCode === 0 && res.stdout.includes('OK');
    return {
      runtimeId: this.id,
      mode,
      ok,
      latencyMs: Date.now() - startedAt,
      warnings,
      errorCode: ok ? undefined : 'RUNTIME_ERROR',
      errorMessage: ok
        ? undefined
        : redactDiagnosticText(res.stderr || res.stdout || 'Ping failed', redact, this.env),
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
        message: 'Claude CLI binary not found on PATH.',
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

    const args = buildClaudeArgs(req);
    const child = safeSpawn(binaryPath, args, {
      cwd: req.worktreePath,
      env: this.env,
      envOverrides: req.envOverrides,
      ironmanMode: req.ironmanMode,
    });

    const stdoutSplitter = new NdjsonLineSplitter();
    const stderrCollector = new StderrCollector({ env: this.env });
    const toolNames = new Map<string, string>();
    const seenToolStarts = new Set<string>();
    let streamedText = false;
    let streamedThinking = false;
    let sessionId = req.sessionId;
    let currentModel = req.model ?? 'claude';
    let finalText = '';
    let turnCompleted = false;
    let cancelled = false;
    let timedOut = false;

    const emitTurnComplete = (
      stopReason: 'completed' | 'cancelled' | 'budget_exceeded' | 'timeout' | 'error',
      extra?: {
        finalText?: string;
        usage?: Extract<NormalizedAgentEvent, { type: 'turn_complete' }>['usage'];
      },
    ) => {
      if (turnCompleted) return;
      turnCompleted = true;
      queue.push({
        type: 'turn_complete',
        timestamp: nowIso(),
        sessionId,
        stopReason,
        finalText: extra?.finalText ?? (finalText || undefined),
        usage: extra?.usage,
        durationMs: Date.now() - startedAt,
      });
    };

    const handleParsedEvent = (raw: Record<string, unknown>) => {
      const type = raw.type;
      const subtype = raw.subtype;

      if (type === 'system' && subtype === 'init') {
        sessionId = typeof raw.session_id === 'string' ? raw.session_id : (sessionId ?? req.turnId);
        currentModel = typeof raw.model === 'string' ? raw.model : currentModel;
        const tools = Array.isArray(raw.tools)
          ? raw.tools.filter((t): t is string => typeof t === 'string')
          : undefined;
        queue.push({
          type: 'session_init',
          timestamp: nowIso(),
          runtimeId: this.id,
          sessionId,
          model: currentModel,
          resumed: Boolean(req.resume || req.forkFromSessionId),
          availableTools: tools,
        });
        return;
      }

      if (type === 'stream_event') {
        const evt = asRecord(raw.event);
        const parentToolUseId =
          typeof raw.parent_tool_use_id === 'string' ? raw.parent_tool_use_id : undefined;

        if (evt.type === 'content_block_delta') {
          const delta = asRecord(evt.delta);
          if (delta.type === 'text_delta' && typeof delta.text === 'string') {
            streamedText = true;
            finalText += delta.text;
            queue.push({
              type: 'text_delta',
              timestamp: nowIso(),
              text: delta.text,
              parentToolUseId,
            });
          } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
            streamedThinking = true;
            queue.push({
              type: 'thinking_delta',
              timestamp: nowIso(),
              text: delta.thinking,
              parentToolUseId,
            });
          }
        }
        return;
      }

      if (type === 'assistant') {
        const msg = asRecord(raw.message);
        const parentToolUseId =
          typeof raw.parent_tool_use_id === 'string' ? raw.parent_tool_use_id : undefined;
        const content = Array.isArray(msg.content) ? msg.content : [];
        for (const item of content) {
          const block = asRecord(item);
          if (block.type === 'text' && typeof block.text === 'string' && !streamedText) {
            finalText += block.text;
            queue.push({
              type: 'text_delta',
              timestamp: nowIso(),
              text: block.text,
              parentToolUseId,
            });
          } else if (
            block.type === 'thinking' &&
            typeof block.thinking === 'string' &&
            !streamedThinking
          ) {
            queue.push({
              type: 'thinking_delta',
              timestamp: nowIso(),
              text: block.thinking,
              parentToolUseId,
            });
          } else if (block.type === 'tool_use') {
            const toolCallId =
              typeof block.id === 'string' ? block.id : `tool-${seenToolStarts.size + 1}`;
            if (seenToolStarts.has(toolCallId)) continue;
            seenToolStarts.add(toolCallId);
            const toolName = typeof block.name === 'string' ? block.name : 'unknown_tool';
            const input = asRecord(block.input);
            toolNames.set(toolCallId, toolName);
            queue.push({
              type: 'tool_start',
              timestamp: nowIso(),
              toolCallId,
              toolName,
              input,
              parentToolUseId,
            });
          }
        }
        streamedText = false;
        streamedThinking = false;
        return;
      }

      if (type === 'user') {
        const msg = asRecord(raw.message);
        const content = Array.isArray(msg.content) ? msg.content : [];
        for (const item of content) {
          const block = asRecord(item);
          if (block.type === 'tool_result') {
            const toolCallId =
              typeof block.tool_use_id === 'string' ? block.tool_use_id : 'unknown';
            const toolName = toolNames.get(toolCallId) ?? 'unknown_tool';
            const isError = block.is_error === true;
            const outputPreview = redactSecrets(previewText(block.content), this.env);
            queue.push({
              type: 'tool_end',
              timestamp: nowIso(),
              toolCallId,
              toolName,
              isError,
              outputPreview,
            });
          }
        }
        return;
      }

      if (type === 'control_request') {
        const requestId =
          typeof raw.request_id === 'string' ? raw.request_id : `perm-${Date.now()}`;
        const request = asRecord(raw.request);
        const toolName =
          typeof request.tool_name === 'string'
            ? request.tool_name
            : typeof request.subtype === 'string'
              ? request.subtype
              : 'tool';
        const input = asRecord(request.input);
        queue.push({
          type: 'permission_request',
          timestamp: nowIso(),
          requestId,
          toolName,
          summary: redactSecrets(
            typeof request.description === 'string'
              ? request.description
              : `Permission requested for ${toolName}`,
            this.env,
          ),
          input,
          riskLevel: inferToolRiskLevel(toolName, input),
        });
        return;
      }

      if (type === 'result') {
        const usageObj = asRecord(raw.usage);
        const usage = estimateUsage({
          runtimeId: this.id,
          model: currentModel,
          inputTokens: Number(usageObj.input_tokens ?? 0),
          outputTokens: Number(usageObj.output_tokens ?? 0),
          cacheReadTokens:
            usageObj.cache_read_input_tokens !== undefined
              ? Number(usageObj.cache_read_input_tokens)
              : undefined,
          cacheWriteTokens:
            usageObj.cache_creation_input_tokens !== undefined
              ? Number(usageObj.cache_creation_input_tokens)
              : undefined,
          reportedCostUsd: typeof raw.total_cost_usd === 'number' ? raw.total_cost_usd : undefined,
        });
        queue.push({
          type: 'usage_update',
          timestamp: nowIso(),
          usage,
        });

        if (typeof raw.session_id === 'string') {
          sessionId = raw.session_id;
        }

        const resultText = typeof raw.result === 'string' ? raw.result : undefined;
        const isBudget = subtype === 'error_max_budget_usd' || subtype === 'budget_exceeded';
        const isError =
          raw.is_error === true || (typeof subtype === 'string' && subtype.startsWith('error'));

        if (isBudget) {
          queue.push({
            type: 'error',
            timestamp: nowIso(),
            code: 'BUDGET_EXCEEDED',
            message: redactSecrets(resultText ?? 'Budget limit reached.', this.env),
            recoverable: false,
          });
          emitTurnComplete('budget_exceeded', { finalText: resultText, usage });
        } else if (isError) {
          queue.push({
            type: 'error',
            timestamp: nowIso(),
            code: 'UNKNOWN',
            message: redactSecrets(resultText ?? 'Claude turn ended with error.', this.env),
            recoverable: false,
          });
          emitTurnComplete('error', { finalText: resultText, usage });
        } else {
          emitTurnComplete('completed', { finalText: resultText, usage });
        }

        child.stdin.end();
      }
    };

    const processStdoutLines = (lines: string[]) => {
      for (const line of lines) {
        const parsed = parseJsonLine<Record<string, unknown>>(line);
        if (!parsed.ok) {
          queue.push({
            type: 'error',
            timestamp: nowIso(),
            code: 'PARSE_ERROR',
            message: redactSecrets(`Invalid JSON from claude: ${parsed.error}`, this.env),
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
      queue.push({
        type: 'error',
        timestamp: nowIso(),
        code: 'PROCESS_CRASH',
        message: redactSecrets(`Failed to spawn claude: ${err.message}`, this.env),
        recoverable: false,
      });
      emitTurnComplete('error');
      queue.close();
    });

    child.once('close', (code) => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      processStdoutLines(stdoutSplitter.flush());
      stderrCollector.flush();

      if (!turnCompleted) {
        if (cancelled) {
          emitTurnComplete('cancelled');
        } else if (timedOut) {
          emitTurnComplete('timeout');
        } else if (code === 0) {
          emitTurnComplete('completed');
        } else {
          const stderrText = stderrCollector.getCombined();
          queue.push({
            type: 'error',
            timestamp: nowIso(),
            code: /auth|login|unauthorized/i.test(stderrText) ? 'AUTH_REQUIRED' : 'PROCESS_CRASH',
            message: stderrText || `claude exited with code ${String(code)}`,
            recoverable: false,
            rawExitCode: code ?? undefined,
          });
          emitTurnComplete('error');
        }
      }
      queue.close();
    });

    // Write initial prompt into stream-json stdin
    if (!child.stdin.destroyed && child.stdin.writable) {
      child.stdin.write(buildUserMessageLine(req.prompt));
    }

    return {
      turnId: req.turnId,
      events: queue,
      async respondToPermission(decision: PermissionDecision): Promise<void> {
        if (child.stdin.destroyed || !child.stdin.writable) return;
        const allow = decision.decision === 'allow_once' || decision.decision === 'allow_session';
        const payload = {
          type: 'control_response',
          response: {
            subtype: 'success',
            request_id: decision.requestId,
            response: allow
              ? {
                  behavior: 'allow',
                  ...(decision.modifiedInput ? { updatedInput: decision.modifiedInput } : {}),
                }
              : {
                  behavior: 'deny',
                  message: decision.reason ?? 'Denied by user',
                },
          },
        };
        child.stdin.write(`${JSON.stringify(payload)}\n`);
      },
      async steer(message: string): Promise<void> {
        if (child.stdin.destroyed || !child.stdin.writable) return;
        child.stdin.write(buildUserMessageLine(message));
      },
      cancel: async (_reason?: string): Promise<void> => {
        cancelled = true;
        await cancelProcessGroup(child, {
          timings: this.cancelTimings,
          onProtocolCancel: () => {
            if (!child.stdin.destroyed && child.stdin.writable) {
              child.stdin.write(
                `${JSON.stringify({
                  type: 'control_request',
                  request_id: `cancel-${req.turnId}`,
                  request: { subtype: 'interrupt' },
                })}\n`,
              );
            }
          },
        });
      },
    };
  }
}

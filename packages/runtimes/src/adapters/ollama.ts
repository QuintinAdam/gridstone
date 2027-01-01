import fs from 'node:fs';
import path from 'node:path';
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
import { DEFAULT_PROBE_TIMEOUT_MS } from '../utils/binary.js';
import { type HostLookupFn, IronmanViolationError, assertLoopbackUrl } from '../utils/ironman.js';
import { NdjsonLineSplitter, parseJsonLine } from '../utils/ndjson.js';
import { estimateUsage } from '../utils/pricing.js';
import { redactSecrets } from '../utils/redact.js';
import {
  AsyncEventQueue,
  execCommand,
  inferToolRiskLevel,
  nowIso,
  previewText,
} from '../utils/spawn.js';

export interface OllamaAdapterOptions {
  readonly baseUrl?: string;
  readonly defaultModel?: string;
  readonly maxToolIterations?: number;
  readonly hostLookup?: HostLookupFn;
}

const OLLAMA_CAPABILITIES: RuntimeCapabilities = {
  id: 'ollama',
  displayName: 'Ollama (Local)',
  isLocalOnly: true,
  supportsIronmanMode: true,
  supportsStreamingDeltas: true,
  supportsThinkingStream: true,
  supportsSessionResume: true,
  supportsNativeFork: false,
  supportsInteractivePermissions: true,
  permissionTransport: 'in_process',
  supportsMidTurnSteering: false,
  supportsNativeCostUsd: true,
  supportsNativeWorktree: false,
};

interface OllamaToolCall {
  readonly function?: {
    readonly name?: string;
    readonly arguments?: Record<string, unknown> | string;
  };
}

interface OllamaMessage {
  readonly role: 'system' | 'user' | 'assistant' | 'tool';
  readonly content: string;
  readonly tool_calls?: readonly OllamaToolCall[];
}

const OLLAMA_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a UTF-8 text file inside the worktree.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Write UTF-8 text content to a file inside the worktree.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List entries in a directory inside the worktree.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Execute a command binary with an argv array inside the worktree (no shell).',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          args: { type: 'array', items: { type: 'string' } },
        },
        required: ['command'],
      },
    },
  },
] as const;

const FORBIDDEN_GIT_SUBPATHS = new Set(['hooks', 'config', 'config.lock']);

function isForbiddenGitSubpath(relativePath: string): boolean {
  if (!relativePath) {
    return false;
  }
  const parts = relativePath.split(path.sep).map((p) => p.toLowerCase());
  if (parts[0] !== '.git') {
    return false;
  }
  const second = parts[1];
  if (!second) {
    return false;
  }
  if (FORBIDDEN_GIT_SUBPATHS.has(second)) {
    return true;
  }
  return second === 'info' && parts[2] === 'attributes';
}

function resolveContainedPath(
  worktreePath: string,
  relativeOrAbs: string,
  allowMissing = false,
): string {
  if (worktreePath.includes('\0') || relativeOrAbs.includes('\0')) {
    throw new Error('Path contains null byte.');
  }
  if (relativeOrAbs.length === 0) {
    throw new Error('Path must not be empty.');
  }
  const realRoot = fs.realpathSync(worktreePath);
  const normalizedRoot = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
  const candidate = path.resolve(realRoot, relativeOrAbs);

  // Check lexical containment before touching the filesystem so escaping paths never leak ENOENT.
  if (candidate !== realRoot && !candidate.startsWith(normalizedRoot)) {
    throw new Error(`Path "${relativeOrAbs}" escapes the assigned worktree.`);
  }

  let probe = candidate;
  const suffixParts: string[] = [];

  if (allowMissing) {
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      suffixParts.unshift(path.basename(probe));
      probe = parent;
    }
  }

  const realExisting = fs.realpathSync(probe);
  const finalResolved =
    suffixParts.length > 0 ? path.join(realExisting, ...suffixParts) : realExisting;

  if (finalResolved !== realRoot && !finalResolved.startsWith(normalizedRoot)) {
    throw new Error(`Path "${relativeOrAbs}" escapes the assigned worktree.`);
  }
  const relative = path.relative(realRoot, finalResolved);
  if (isForbiddenGitSubpath(relative)) {
    throw new Error(`Access to protected git path is forbidden: ${relative}`);
  }
  return finalResolved;
}

function normalizeBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, '');
}

export class OllamaAdapter implements RuntimeAdapter {
  public readonly id = 'ollama' as const;
  public readonly capabilities = OLLAMA_CAPABILITIES;

  private readonly baseUrl: string;
  private readonly defaultModel?: string;
  private readonly maxToolIterations: number;
  private readonly hostLookup?: HostLookupFn;

  constructor(options: OllamaAdapterOptions = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl ?? 'http://127.0.0.1:11434');
    this.defaultModel = options.defaultModel;
    this.maxToolIterations = options.maxToolIterations ?? 8;
    this.hostLookup = options.hostLookup;
  }

  private async validatedUrl(endpointPath: string): Promise<string> {
    const parsed = await assertLoopbackUrl(`${this.baseUrl}${endpointPath}`, {
      lookup: this.hostLookup,
    });
    return parsed.toString();
  }

  async checkAuth(options?: { timeoutMs?: number; redact?: boolean }): Promise<AuthStatus> {
    const checkedAt = nowIso();
    const timeoutMs = Math.min(
      options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
      DEFAULT_PROBE_TIMEOUT_MS,
    );

    let versionUrl: string;
    let tagsUrl: string;
    try {
      versionUrl = await this.validatedUrl('/api/version');
      tagsUrl = await this.validatedUrl('/api/tags');
    } catch (err) {
      return {
        runtimeId: this.id,
        state: 'misconfigured',
        authMethod: 'local_none',
        warnings: [],
        error: err instanceof Error ? err.message : String(err),
        checkedAt,
      };
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      timer.unref?.();
      try {
        const versionRes = await fetch(versionUrl, {
          redirect: 'error',
          signal: controller.signal,
        });
        if (!versionRes.ok) {
          return {
            runtimeId: this.id,
            state: 'daemon_stopped',
            authMethod: 'local_none',
            warnings: [],
            error: `Ollama returned HTTP ${versionRes.status}`,
            checkedAt,
          };
        }
        const versionData = (await versionRes.json()) as { version?: string };
        const tagsRes = await fetch(tagsUrl, {
          redirect: 'error',
          signal: controller.signal,
        });
        const tagsData = tagsRes.ok
          ? ((await tagsRes.json()) as { models?: Array<{ name?: string }> })
          : { models: [] };
        const modelCount = Array.isArray(tagsData.models) ? tagsData.models.length : 0;

        return {
          runtimeId: this.id,
          state: modelCount > 0 ? 'authenticated' : 'needs_model',
          version: versionData.version,
          authMethod: 'local_none',
          accountLabel: `local (${modelCount} models)`,
          warnings:
            modelCount > 0 ? [] : ['No Ollama models installed. Run: ollama pull qwen2.5-coder'],
          checkedAt,
        };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      return {
        runtimeId: this.id,
        state: 'daemon_stopped',
        authMethod: 'local_none',
        warnings: [],
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
        checkedAt,
      };
    }
  }

  async listModels(options?: { timeoutMs?: number }): Promise<readonly string[]> {
    const timeoutMs = Math.min(
      options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
      DEFAULT_PROBE_TIMEOUT_MS,
    );
    const url = await this.validatedUrl('/api/tags');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const res = await fetch(url, { redirect: 'error', signal: controller.signal });
      if (!res.ok) return [];
      const data = (await res.json()) as { models?: Array<{ name?: string; model?: string }> };
      return (data.models ?? []).map((m) => m.name ?? m.model ?? '').filter(Boolean);
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  async healthPing(options?: {
    mode?: 'control_plane' | 'minimal_inference';
    timeoutMs?: number;
  }): Promise<HealthPingResult> {
    const mode = options?.mode ?? 'control_plane';
    const startedAt = Date.now();
    const checkedAt = nowIso();
    const auth = await this.checkAuth({ timeoutMs: options?.timeoutMs });
    let availableModels: readonly string[] = [];
    if (auth.state === 'authenticated' || auth.state === 'needs_model') {
      try {
        availableModels = await this.listModels({ timeoutMs: options?.timeoutMs });
      } catch {
        availableModels = [];
      }
    }

    const errorCode =
      auth.state === 'misconfigured'
        ? 'NETWORK_BLOCKED'
        : auth.state === 'daemon_stopped'
          ? 'NOT_INSTALLED'
          : auth.state === 'needs_model'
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
    const abortController = new AbortController();
    const pendingPermissions = new Map<string, (decision: PermissionDecision) => void>();
    let cancelled = false;

    const waitForPermission = (
      requestId: string,
      toolName: string,
      summary: string,
      input: Record<string, unknown>,
    ): Promise<PermissionDecision> => {
      if (cancelled) {
        return Promise.resolve({ requestId, decision: 'deny', reason: 'Turn cancelled' });
      }
      queue.push({
        type: 'permission_request',
        timestamp: nowIso(),
        requestId,
        toolName,
        summary,
        input,
        riskLevel: inferToolRiskLevel(toolName, input),
      });
      return new Promise<PermissionDecision>((resolve) => {
        pendingPermissions.set(requestId, resolve);
      });
    };

    const run = async () => {
      let chatUrl: string;
      try {
        chatUrl = await this.validatedUrl('/api/chat');
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        queue.push({
          type: 'error',
          timestamp: nowIso(),
          code: err instanceof IronmanViolationError ? 'IRONMAN_VIOLATION' : 'UNKNOWN',
          message,
          recoverable: false,
        });
        queue.push({
          type: 'turn_complete',
          timestamp: nowIso(),
          stopReason: 'error',
          durationMs: Date.now() - startedAt,
        });
        queue.close();
        return;
      }

      const model = req.model ?? this.defaultModel ?? 'llama3.2';
      const sessionId = req.sessionId ?? `ollama-${req.turnId}`;
      const allowedForSession = new Set<string>();

      queue.push({
        type: 'session_init',
        timestamp: nowIso(),
        runtimeId: this.id,
        sessionId,
        model,
        resumed: Boolean(req.resume),
        availableTools: OLLAMA_TOOLS.map((t) => t.function.name),
      });

      const messages: OllamaMessage[] = [];
      if (req.appendSystemPrompt) {
        messages.push({ role: 'system', content: req.appendSystemPrompt });
      }
      messages.push({ role: 'user', content: req.prompt });

      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      let finalText = '';

      const executeTool = async (
        toolCallId: string,
        toolName: string,
        args: Record<string, unknown>,
      ): Promise<string> => {
        queue.push({
          type: 'tool_start',
          timestamp: nowIso(),
          toolCallId,
          toolName,
          input: args,
        });

        const isWrite = toolName === 'write_file';
        const isCmd = toolName === 'run_command';
        const needsPrompt =
          !allowedForSession.has(toolName) &&
          ((req.approvalMode === 'ask' && (isWrite || isCmd)) ||
            (req.approvalMode === 'accept_edits' && isCmd));

        if (req.approvalMode === 'plan' && (isWrite || isCmd)) {
          const denied = `Denied in plan mode: ${toolName}`;
          queue.push({
            type: 'tool_end',
            timestamp: nowIso(),
            toolCallId,
            toolName,
            isError: true,
            outputPreview: denied,
          });
          return denied;
        }

        if (needsPrompt) {
          const decision = await waitForPermission(
            `perm-${toolCallId}`,
            toolName,
            `Allow Ollama to execute ${toolName}?`,
            args,
          );
          if (decision.decision === 'deny') {
            const msg = decision.reason ?? `Permission denied for ${toolName}`;
            queue.push({
              type: 'tool_end',
              timestamp: nowIso(),
              toolCallId,
              toolName,
              isError: true,
              outputPreview: msg,
            });
            return msg;
          }
          if (decision.decision === 'allow_session') {
            allowedForSession.add(toolName);
          }
        }

        const toolStart = Date.now();
        try {
          let result = '';
          if (toolName === 'read_file') {
            const target = resolveContainedPath(req.worktreePath, String(args.path ?? ''));
            result = fs.readFileSync(target, 'utf8');
          } else if (toolName === 'write_file') {
            const target = resolveContainedPath(req.worktreePath, String(args.path ?? ''), true);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, String(args.content ?? ''), 'utf8');
            result = `Wrote ${String(args.path ?? '')}`;
          } else if (toolName === 'list_files') {
            const target = resolveContainedPath(req.worktreePath, String(args.path ?? '.'));
            result = fs.readdirSync(target).join('\n');
          } else if (toolName === 'run_command') {
            const cmd = String(args.command ?? '');
            const cmdArgs = Array.isArray(args.args)
              ? args.args.filter((a): a is string => typeof a === 'string')
              : [];
            const res = await execCommand(cmd, cmdArgs, {
              cwd: req.worktreePath,
              timeoutMs: 15_000,
              ironmanMode: req.ironmanMode,
            });
            result = `${res.stdout}${res.stderr ? `\n${res.stderr}` : ''}`.trim();
          } else {
            throw new Error(`Unsupported tool "${toolName}"`);
          }

          const preview = redactSecrets(previewText(result));
          queue.push({
            type: 'tool_end',
            timestamp: nowIso(),
            toolCallId,
            toolName,
            isError: false,
            outputPreview: preview,
            durationMs: Date.now() - toolStart,
          });
          return redactSecrets(result);
        } catch (err) {
          const message = redactSecrets(err instanceof Error ? err.message : String(err));
          queue.push({
            type: 'tool_end',
            timestamp: nowIso(),
            toolCallId,
            toolName,
            isError: true,
            outputPreview: message,
            durationMs: Date.now() - toolStart,
          });
          return `Error: ${message}`;
        }
      };

      try {
        for (let iter = 0; iter < this.maxToolIterations; iter++) {
          if (cancelled) {
            queue.push({
              type: 'turn_complete',
              timestamp: nowIso(),
              sessionId,
              stopReason: 'cancelled',
              finalText: finalText || undefined,
              durationMs: Date.now() - startedAt,
            });
            queue.close();
            return;
          }

          const res = await fetch(chatUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              model,
              messages,
              tools: OLLAMA_TOOLS,
              stream: true,
            }),
            redirect: 'error',
            signal: abortController.signal,
          });

          if (!res.ok || !res.body) {
            const errText = redactSecrets(await res.text().catch(() => ''));
            queue.push({
              type: 'error',
              timestamp: nowIso(),
              code: 'UNKNOWN',
              message: errText || `Ollama HTTP ${res.status}`,
              recoverable: false,
            });
            queue.push({
              type: 'turn_complete',
              timestamp: nowIso(),
              sessionId,
              stopReason: 'error',
              durationMs: Date.now() - startedAt,
            });
            queue.close();
            return;
          }

          const splitter = new NdjsonLineSplitter();
          let assistantContent = '';
          const toolCalls: OllamaToolCall[] = [];

          const handleChunkLine = (line: string) => {
            const parsed = parseJsonLine<Record<string, unknown>>(line);
            if (!parsed.ok) return;
            const data = parsed.value;
            const msg = data.message as Record<string, unknown> | undefined;

            if (msg) {
              if (typeof msg.thinking === 'string' && msg.thinking.length > 0) {
                queue.push({
                  type: 'thinking_delta',
                  timestamp: nowIso(),
                  text: msg.thinking,
                });
              }
              if (typeof msg.content === 'string' && msg.content.length > 0) {
                assistantContent += msg.content;
                finalText += msg.content;
                queue.push({
                  type: 'text_delta',
                  timestamp: nowIso(),
                  text: msg.content,
                });
              }
              if (Array.isArray(msg.tool_calls)) {
                for (const tc of msg.tool_calls) {
                  toolCalls.push(tc as OllamaToolCall);
                }
              }
            }

            if (data.done === true) {
              totalInputTokens += Number(data.prompt_eval_count ?? 0);
              totalOutputTokens += Number(data.eval_count ?? 0);
            }
          };

          const reader = res.body.getReader();
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            for (const line of splitter.push(value)) {
              handleChunkLine(line);
            }
          }
          for (const line of splitter.flush()) {
            handleChunkLine(line);
          }

          messages.push({
            role: 'assistant',
            content: assistantContent,
            tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
          });

          if (toolCalls.length === 0) {
            break;
          }

          for (let i = 0; i < toolCalls.length; i++) {
            const tc = toolCalls[i]!;
            const fnName = tc.function?.name ?? 'unknown';
            const rawArgs = tc.function?.arguments;
            const args =
              typeof rawArgs === 'string'
                ? ((parseJsonLine<Record<string, unknown>>(rawArgs).ok
                    ? (
                        parseJsonLine<Record<string, unknown>>(rawArgs) as {
                          ok: true;
                          value: Record<string, unknown>;
                        }
                      ).value
                    : {}) as Record<string, unknown>)
                : (rawArgs ?? {});
            const output = await executeTool(`ollama-${iter}-${i}`, fnName, args);
            messages.push({ role: 'tool', content: output });
          }
        }

        const usage = estimateUsage({
          runtimeId: this.id,
          model,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
        });
        queue.push({ type: 'usage_update', timestamp: nowIso(), usage });
        queue.push({
          type: 'turn_complete',
          timestamp: nowIso(),
          sessionId,
          stopReason: cancelled ? 'cancelled' : 'completed',
          finalText: finalText || undefined,
          usage,
          durationMs: Date.now() - startedAt,
        });
      } catch (err) {
        if (cancelled) {
          queue.push({
            type: 'turn_complete',
            timestamp: nowIso(),
            sessionId,
            stopReason: 'cancelled',
            finalText: finalText || undefined,
            durationMs: Date.now() - startedAt,
          });
        } else {
          queue.push({
            type: 'error',
            timestamp: nowIso(),
            code: 'UNKNOWN',
            message: redactSecrets(err instanceof Error ? err.message : String(err)),
            recoverable: false,
          });
          queue.push({
            type: 'turn_complete',
            timestamp: nowIso(),
            sessionId,
            stopReason: 'error',
            durationMs: Date.now() - startedAt,
          });
        }
      } finally {
        queue.close();
      }
    };

    void run();

    return {
      turnId: req.turnId,
      events: queue,
      async respondToPermission(decision: PermissionDecision): Promise<void> {
        const resolver = pendingPermissions.get(decision.requestId);
        if (resolver) {
          pendingPermissions.delete(decision.requestId);
          resolver(decision);
        }
      },
      async cancel(reason?: string): Promise<void> {
        cancelled = true;
        abortController.abort(reason);
        for (const [reqId, resolver] of pendingPermissions) {
          pendingPermissions.delete(reqId);
          resolver({ requestId: reqId, decision: 'deny', reason: reason ?? 'Cancelled' });
        }
      },
    };
  }
}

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
import { SseParser, parseJsonLine } from '../utils/ndjson.js';
import { estimateUsage } from '../utils/pricing.js';
import { redactSecrets } from '../utils/redact.js';
import { AsyncEventQueue, nowIso } from '../utils/spawn.js';

export interface LocalOpenAiAdapterOptions {
  readonly baseUrl?: string;
  readonly defaultModel?: string;
  readonly hostLookup?: HostLookupFn;
}

const LOCAL_OPENAI_CAPABILITIES: RuntimeCapabilities = {
  id: 'local-openai',
  displayName: 'MLX / Local OpenAI',
  isLocalOnly: true,
  supportsIronmanMode: true,
  supportsStreamingDeltas: true,
  supportsThinkingStream: true,
  supportsSessionResume: false,
  supportsNativeFork: false,
  supportsInteractivePermissions: false,
  permissionTransport: 'in_process',
  supportsMidTurnSteering: false,
  supportsNativeCostUsd: true,
  supportsNativeWorktree: false,
};

function normalizeBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, '').replace(/\/v1$/i, '');
}

function formatOpenAiFetchError(url: string, err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET/i.test(message)) {
    return `Cannot reach OpenAI-compatible server at ${url}: ${message}`;
  }
  return message;
}

export class LocalOpenAiAdapter implements RuntimeAdapter {
  public readonly id = 'local-openai' as const;
  public readonly capabilities = LOCAL_OPENAI_CAPABILITIES;

  private readonly baseUrl: string;
  private readonly defaultModel?: string;
  private readonly hostLookup?: HostLookupFn;

  constructor(options: LocalOpenAiAdapterOptions = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl ?? 'http://127.0.0.1:8080');
    this.defaultModel = options.defaultModel;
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
    const timeoutMs = options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;

    let modelsUrl: string;
    try {
      modelsUrl = await this.validatedUrl('/v1/models');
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

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const res = await fetch(modelsUrl, { redirect: 'error', signal: controller.signal });
      if (!res.ok) {
        return {
          runtimeId: this.id,
          state: 'daemon_stopped',
          authMethod: 'local_none',
          warnings: [],
          error: `Local OpenAI endpoint returned HTTP ${res.status}`,
          checkedAt,
        };
      }
      let data: { data?: Array<{ id?: string }> };
      try {
        data = (await res.json()) as { data?: Array<{ id?: string }> };
      } catch {
        return {
          runtimeId: this.id,
          state: 'misconfigured',
          authMethod: 'local_none',
          warnings: [],
          error: `Local OpenAI endpoint at ${modelsUrl} returned non-JSON HTTP ${res.status}.`,
          checkedAt,
        };
      }
      const count = Array.isArray(data.data) ? data.data.length : 0;
      return {
        runtimeId: this.id,
        state: count > 0 ? 'authenticated' : 'needs_model',
        authMethod: 'local_none',
        accountLabel: `local-openai (${count} models)`,
        warnings: count > 0 ? [] : ['No models reported by /v1/models.'],
        checkedAt,
      };
    } catch (err) {
      return {
        runtimeId: this.id,
        state: 'daemon_stopped',
        authMethod: 'local_none',
        warnings: [],
        error: redactSecrets(formatOpenAiFetchError(modelsUrl, err)),
        checkedAt,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async listModels(options?: { timeoutMs?: number }): Promise<readonly string[]> {
    const timeoutMs = options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    let url: string;
    try {
      url = await this.validatedUrl('/v1/models');
    } catch {
      return [];
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const res = await fetch(url, { redirect: 'error', signal: controller.signal });
      if (!res.ok) return [];
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      return (data.data ?? []).map((m) => m.id ?? '').filter(Boolean);
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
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
        errorMessage: 'minimal_inference ping is not implemented for local-openai.',
        checkedAt,
      };
    }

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
    let cancelled = false;
    let timedOut = false;

    let timeoutTimer: NodeJS.Timeout | undefined;
    if (req.timeoutMs && req.timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        abortController.abort('Timeout');
      }, req.timeoutMs);
      timeoutTimer.unref?.();
    }

    const run = async () => {
      let completionsUrl: string;
      try {
        completionsUrl = await this.validatedUrl('/v1/chat/completions');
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

      const model = req.model ?? this.defaultModel ?? 'local-model';
      const sessionId = req.sessionId ?? `local-openai-${req.turnId}`;

      queue.push({
        type: 'session_init',
        timestamp: nowIso(),
        runtimeId: this.id,
        sessionId,
        model,
        resumed: false,
      });

      const messages: Array<{ role: string; content: string }> = [];
      if (req.appendSystemPrompt) {
        messages.push({ role: 'system', content: req.appendSystemPrompt });
      }
      messages.push({ role: 'user', content: req.prompt });

      let finalText = '';
      let inputTokens = 0;
      let outputTokens = 0;

      try {
        const res = await fetch(completionsUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            model,
            messages,
            stream: true,
            stream_options: { include_usage: true },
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
            message: errText || `Local OpenAI endpoint HTTP ${res.status}`,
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

        let streamError = false;
        const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
        if (contentType.includes('application/json')) {
          const rawBody = await res.text();
          const parsed = parseJsonLine<Record<string, unknown>>(rawBody);
          if (!parsed.ok) {
            queue.push({
              type: 'error',
              timestamp: nowIso(),
              code: 'PARSE_ERROR',
              message: redactSecrets(
                `Local OpenAI endpoint at ${completionsUrl} returned invalid JSON: ${parsed.error}`,
              ),
              recoverable: false,
            });
            streamError = true;
          } else {
            const payload = parsed.value;
            if (payload.error) {
              const errObj =
                typeof payload.error === 'object' && payload.error !== null
                  ? (payload.error as Record<string, unknown>)
                  : undefined;
              const errMsg =
                typeof errObj?.message === 'string'
                  ? errObj.message
                  : typeof payload.error === 'string'
                    ? payload.error
                    : JSON.stringify(payload.error);
              queue.push({
                type: 'error',
                timestamp: nowIso(),
                code: 'UNKNOWN',
                message: redactSecrets(errMsg),
                recoverable: false,
              });
              streamError = true;
            } else {
              const choices = Array.isArray(payload.choices) ? payload.choices : [];
              const firstChoice = choices[0] as Record<string, unknown> | undefined;
              const msg = firstChoice?.message as Record<string, unknown> | undefined;
              if (typeof msg?.content === 'string' && msg.content.length > 0) {
                finalText += msg.content;
                queue.push({ type: 'text_delta', timestamp: nowIso(), text: msg.content });
              }
              if (payload.usage && typeof payload.usage === 'object') {
                const u = payload.usage as Record<string, unknown>;
                inputTokens = Number(u.prompt_tokens ?? u.input_tokens ?? inputTokens);
                outputTokens = Number(u.completion_tokens ?? u.output_tokens ?? outputTokens);
              }
            }
          }
        } else {
          const parser = new SseParser();
          let sawAnySseEvent = false;
          const processEvents = (events: ReturnType<SseParser['push']>) => {
            for (const evt of events) {
              sawAnySseEvent = true;
              if (evt.data === '[DONE]') continue;
              const parsed = parseJsonLine<Record<string, unknown>>(evt.data);
              if (!parsed.ok) continue;
              const payload = parsed.value;

              if (payload.error) {
                const errObj =
                  typeof payload.error === 'object' && payload.error !== null
                    ? (payload.error as Record<string, unknown>)
                    : undefined;
                const errMsg =
                  typeof errObj?.message === 'string'
                    ? errObj.message
                    : typeof payload.error === 'string'
                      ? payload.error
                      : JSON.stringify(payload.error);
                queue.push({
                  type: 'error',
                  timestamp: nowIso(),
                  code: 'UNKNOWN',
                  message: redactSecrets(errMsg),
                  recoverable: false,
                });
                streamError = true;
                continue;
              }

              const choices = Array.isArray(payload.choices) ? payload.choices : [];
              const firstChoice = choices[0] as Record<string, unknown> | undefined;
              const delta = firstChoice?.delta as Record<string, unknown> | undefined;

              if (delta) {
                if (
                  typeof delta.reasoning_content === 'string' &&
                  delta.reasoning_content.length > 0
                ) {
                  queue.push({
                    type: 'thinking_delta',
                    timestamp: nowIso(),
                    text: delta.reasoning_content,
                  });
                }
                if (typeof delta.content === 'string' && delta.content.length > 0) {
                  finalText += delta.content;
                  queue.push({
                    type: 'text_delta',
                    timestamp: nowIso(),
                    text: delta.content,
                  });
                }
              }

              if (payload.usage && typeof payload.usage === 'object') {
                const u = payload.usage as Record<string, unknown>;
                inputTokens = Number(u.prompt_tokens ?? u.input_tokens ?? inputTokens);
                outputTokens = Number(u.completion_tokens ?? u.output_tokens ?? outputTokens);
              }
            }
          };

          const reader = res.body.getReader();
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            processEvents(parser.push(value));
          }
          processEvents(parser.flush());

          if (!sawAnySseEvent && !contentType.includes('text/event-stream')) {
            queue.push({
              type: 'error',
              timestamp: nowIso(),
              code: 'PARSE_ERROR',
              message: `Local OpenAI endpoint at ${completionsUrl} returned unexpected non-SSE HTTP ${res.status}.`,
              recoverable: false,
            });
            streamError = true;
          }
        }

        const usage = estimateUsage({
          runtimeId: this.id,
          model,
          inputTokens,
          outputTokens,
        });
        queue.push({ type: 'usage_update', timestamp: nowIso(), usage });
        queue.push({
          type: 'turn_complete',
          timestamp: nowIso(),
          sessionId,
          stopReason: cancelled
            ? 'cancelled'
            : timedOut
              ? 'timeout'
              : streamError
                ? 'error'
                : 'completed',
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
        } else if (timedOut) {
          queue.push({
            type: 'turn_complete',
            timestamp: nowIso(),
            sessionId,
            stopReason: 'timeout',
            finalText: finalText || undefined,
            durationMs: Date.now() - startedAt,
          });
        } else {
          queue.push({
            type: 'error',
            timestamp: nowIso(),
            code: 'UNKNOWN',
            message: redactSecrets(formatOpenAiFetchError(completionsUrl, err)),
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
        if (timeoutTimer) clearTimeout(timeoutTimer);
        queue.close();
      }
    };

    void run();

    return {
      turnId: req.turnId,
      events: queue,
      async respondToPermission(_decision: PermissionDecision): Promise<void> {},
      async cancel(reason?: string): Promise<void> {
        cancelled = true;
        abortController.abort(reason);
      },
    };
  }
}

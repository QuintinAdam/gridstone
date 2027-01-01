import { createHash } from 'node:crypto';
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
import { estimateUsage } from '../utils/pricing.js';
import { AsyncEventQueue, nowIso } from '../utils/spawn.js';

export const MOCK_SCENARIOS = [
  'full-quest',
  'quick-strike',
  'approval-gate',
  'multi-tool-refactor',
  'budget-warning',
  'error-recovery',
  'ironman-local',
  'drift-demo',
] as const;

export type MockScenario = (typeof MOCK_SCENARIOS)[number];

export interface MockRuntimeAdapterOptions {
  readonly defaultScenario?: MockScenario;
  readonly chunkDelayMs?: number;
}

const MOCK_CAPABILITIES: RuntimeCapabilities = {
  id: 'mock',
  displayName: 'Mock Runtime',
  isLocalOnly: true,
  supportsIronmanMode: true,
  supportsStreamingDeltas: true,
  supportsThinkingStream: true,
  supportsSessionResume: true,
  supportsNativeFork: true,
  supportsInteractivePermissions: true,
  permissionTransport: 'in_process',
  supportsMidTurnSteering: true,
  supportsNativeCostUsd: true,
  supportsNativeWorktree: true,
};

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function deterministicForkSessionId(fromSessionId: string, turnId: string): string {
  const digest = createHash('sha256')
    .update(`${fromSessionId}:${turnId}`)
    .digest('hex')
    .slice(0, 12);
  return `mock-fork-${digest}`;
}

function resolveScenario(prompt: string, fallback: MockScenario): MockScenario {
  const match = /\[scenario:([a-z-]+)\]/i.exec(prompt);
  const candidate = match?.[1]?.toLowerCase() as MockScenario | undefined;
  if (candidate && (MOCK_SCENARIOS as readonly string[]).includes(candidate)) {
    return candidate;
  }
  return fallback;
}

export class MockRuntimeAdapter implements RuntimeAdapter {
  public readonly id = 'mock' as const;
  public readonly capabilities = MOCK_CAPABILITIES;

  private readonly defaultScenario: MockScenario;
  private readonly chunkDelayMs: number;

  constructor(options: MockRuntimeAdapterOptions = {}) {
    this.defaultScenario = options.defaultScenario ?? 'quick-strike';
    this.chunkDelayMs = options.chunkDelayMs ?? 0;
  }

  async checkAuth(_options?: { timeoutMs?: number; redact?: boolean }): Promise<AuthStatus> {
    return {
      runtimeId: this.id,
      state: 'authenticated',
      version: '1.0.0-mock',
      authMethod: 'mock',
      accountLabel: 'mock-local-runner',
      planTier: 'local',
      warnings: [],
      checkedAt: nowIso(),
    };
  }

  async listModels(_options?: { timeoutMs?: number }): Promise<readonly string[]> {
    return ['mock-fast', 'mock-reasoning', 'mock-local'];
  }

  async healthPing(options?: {
    mode?: 'control_plane' | 'minimal_inference';
    timeoutMs?: number;
  }): Promise<HealthPingResult> {
    const mode = options?.mode ?? 'control_plane';
    return {
      runtimeId: this.id,
      mode,
      ok: true,
      latencyMs: 0,
      version: '1.0.0-mock',
      availableModels: await this.listModels(),
      warnings: [],
      checkedAt: nowIso(),
    };
  }

  async startTurn(req: TurnRequest): Promise<TurnHandle> {
    const queue = new AsyncEventQueue<NormalizedAgentEvent>();
    const startedAt = Date.now();
    const scenario = resolveScenario(req.prompt, this.defaultScenario);
    const pendingPermissions = new Map<string, (decision: PermissionDecision) => void>();
    const steerMessages: string[] = [];
    let cancelled = false;
    let cancelReason: string | undefined;

    const sessionId = req.forkFromSessionId
      ? deterministicForkSessionId(req.forkFromSessionId, req.turnId)
      : req.resume && req.sessionId
        ? req.sessionId
        : `mock-session-${req.turnId}`;

    const model = req.model ?? 'mock-reasoning';

    const waitForPermission = (
      requestId: string,
      toolName: string,
      summary: string,
      input: Record<string, unknown>,
      riskLevel: 'low' | 'medium' | 'high',
    ): Promise<PermissionDecision> => {
      if (cancelled) {
        return Promise.resolve({
          requestId,
          decision: 'deny',
          reason: cancelReason ?? 'Cancelled',
        });
      }
      queue.push({
        type: 'permission_request',
        timestamp: nowIso(),
        requestId,
        toolName,
        summary,
        input,
        riskLevel,
      });
      return new Promise<PermissionDecision>((resolve) => {
        pendingPermissions.set(requestId, resolve);
      });
    };

    const emitTextChunks = async (chunks: readonly string[]): Promise<string> => {
      let acc = '';
      for (const chunk of chunks) {
        if (cancelled) break;
        await sleep(this.chunkDelayMs);
        if (cancelled) break;
        acc += chunk;
        queue.push({ type: 'text_delta', timestamp: nowIso(), text: chunk });
      }
      return acc;
    };

    const run = async () => {
      let finalText = '';
      let inputTokens = 120;
      let outputTokens = 48;

      try {
        queue.push({
          type: 'session_init',
          timestamp: nowIso(),
          runtimeId: this.id,
          sessionId,
          model,
          resumed: Boolean(req.resume || req.forkFromSessionId),
          availableTools: ['read_file', 'edit_file', 'write_file', 'run_tests'],
        });

        await sleep(this.chunkDelayMs);
        if (cancelled) {
          queue.push({
            type: 'turn_complete',
            timestamp: nowIso(),
            sessionId,
            stopReason: 'cancelled',
            durationMs: Date.now() - startedAt,
          });
          return;
        }

        queue.push({
          type: 'thinking_delta',
          timestamp: nowIso(),
          text: `[${scenario}] Planning execution for turn ${req.turnId}.`,
        });

        const flushSteers = async () => {
          while (steerMessages.length > 0 && !cancelled) {
            const msg = steerMessages.shift()!;
            const ack = `\n[Steering received]: ${msg}`;
            finalText += ack;
            queue.push({ type: 'text_delta', timestamp: nowIso(), text: ack });
            await sleep(this.chunkDelayMs);
          }
        };

        if (scenario === 'approval-gate') {
          queue.push({
            type: 'tool_start',
            timestamp: nowIso(),
            toolCallId: `${req.turnId}-cmd-1`,
            toolName: 'run_command',
            input: { command: 'rm', args: ['-rf', 'dist'] },
          });
          const decision = await waitForPermission(
            `${req.turnId}-perm-1`,
            'run_command',
            'Clean build artifacts in dist/',
            { command: 'rm', args: ['-rf', 'dist'] },
            'high',
          );
          if (cancelled) {
            queue.push({
              type: 'turn_complete',
              timestamp: nowIso(),
              sessionId,
              stopReason: 'cancelled',
              durationMs: Date.now() - startedAt,
            });
            return;
          }
          const denied = decision.decision === 'deny';
          queue.push({
            type: 'tool_end',
            timestamp: nowIso(),
            toolCallId: `${req.turnId}-cmd-1`,
            toolName: 'run_command',
            isError: denied,
            outputPreview: denied
              ? `Denied: ${decision.reason ?? 'user denied'}`
              : 'Removed dist/ cleanly.',
            durationMs: 12,
          });
          await flushSteers();
          finalText += await emitTextChunks(
            denied
              ? ['Skipped cleaning dist/ because permission was denied.']
              : ['Cleaned dist/ after approval. ', 'All checks green.'],
          );
        } else if (scenario === 'full-quest' || scenario === 'multi-tool-refactor') {
          const toolCalls = [
            {
              id: 'read-1',
              name: 'read_file',
              input: { path: 'src/index.ts' },
              out: 'export const ok = true;',
            },
            {
              id: 'edit-1',
              name: 'edit_file',
              input: { path: 'src/index.ts' },
              out: 'Updated 3 lines.',
            },
            {
              id: 'test-1',
              name: 'run_tests',
              input: { suite: 'unit' },
              out: '12 passed, 0 failed',
            },
          ];
          for (const tool of toolCalls) {
            if (cancelled) break;
            queue.push({
              type: 'tool_start',
              timestamp: nowIso(),
              toolCallId: `${req.turnId}-${tool.id}`,
              toolName: tool.name,
              input: tool.input,
            });
            if (req.approvalMode === 'ask' && tool.name === 'edit_file') {
              const dec = await waitForPermission(
                `${req.turnId}-perm-${tool.id}`,
                tool.name,
                `Apply edit to ${String(tool.input.path)}`,
                tool.input,
                'medium',
              );
              if (cancelled) {
                queue.push({
                  type: 'turn_complete',
                  timestamp: nowIso(),
                  sessionId,
                  stopReason: 'cancelled',
                  durationMs: Date.now() - startedAt,
                });
                return;
              }
              if (dec.decision === 'deny') {
                queue.push({
                  type: 'tool_end',
                  timestamp: nowIso(),
                  toolCallId: `${req.turnId}-${tool.id}`,
                  toolName: tool.name,
                  isError: true,
                  outputPreview: 'Edit denied by user.',
                  durationMs: 4,
                });
                continue;
              }
            }
            await sleep(this.chunkDelayMs);
            queue.push({
              type: 'tool_end',
              timestamp: nowIso(),
              toolCallId: `${req.turnId}-${tool.id}`,
              toolName: tool.name,
              isError: false,
              outputPreview: tool.out,
              durationMs: 18,
            });
            await flushSteers();
          }
          finalText += await emitTextChunks([
            `[${scenario}] Refactor applied cleanly. `,
            'Verification suite passed with zero regressions.',
          ]);
          inputTokens = 840;
          outputTokens = 310;
        } else if (scenario === 'budget-warning') {
          await emitTextChunks(['Approaching configured budget limit. ']);
          const usage = estimateUsage({
            runtimeId: this.id,
            model,
            inputTokens: 4200,
            outputTokens: 1800,
          });
          queue.push({ type: 'usage_update', timestamp: nowIso(), usage });
          queue.push({
            type: 'error',
            timestamp: nowIso(),
            code: 'BUDGET_EXCEEDED',
            message: 'Mock budget cap reached during turn.',
            recoverable: false,
          });
          queue.push({
            type: 'turn_complete',
            timestamp: nowIso(),
            sessionId,
            stopReason: 'budget_exceeded',
            finalText: 'Approaching configured budget limit. ',
            usage,
            durationMs: Date.now() - startedAt,
          });
          return;
        } else if (scenario === 'error-recovery') {
          queue.push({
            type: 'error',
            timestamp: nowIso(),
            code: 'RATE_LIMITED',
            message: 'Simulated transient rate limit; retrying.',
            recoverable: true,
          });
          await sleep(this.chunkDelayMs);
          await flushSteers();
          finalText += await emitTextChunks([
            'Recovered from transient error. ',
            'Task completed.',
          ]);
        } else if (scenario === 'ironman-local') {
          await flushSteers();
          finalText += await emitTextChunks([
            'Running strictly offline in Ironman Mode. ',
            'Zero external network calls performed.',
          ]);
        } else if (scenario === 'drift-demo') {
          queue.push({
            type: 'tool_start',
            timestamp: nowIso(),
            toolCallId: `${req.turnId}-drift-1`,
            toolName: 'read_file',
            input: { path: 'packages/core/src/schema.ts' },
          });
          await sleep(this.chunkDelayMs);
          queue.push({
            type: 'tool_end',
            timestamp: nowIso(),
            toolCallId: `${req.turnId}-drift-1`,
            toolName: 'read_file',
            isError: false,
            outputPreview: 'Detected schema drift in field `priority`.',
            durationMs: 9,
          });
          await flushSteers();
          finalText += await emitTextChunks([
            'Cross-repo drift detected: API schema expects `priority: number`.',
          ]);
        } else {
          // quick-strike
          await flushSteers();
          finalText += await emitTextChunks([
            'Quick strike completed. ',
            `Processed prompt (${req.prompt.length} chars).`,
          ]);
        }

        await flushSteers();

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
          stopReason: cancelled ? 'cancelled' : 'completed',
          finalText: finalText || undefined,
          usage,
          durationMs: Date.now() - startedAt,
        });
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
      async steer(message: string): Promise<void> {
        steerMessages.push(message);
      },
      async cancel(reason?: string): Promise<void> {
        cancelled = true;
        cancelReason = reason;
        for (const [reqId, resolver] of pendingPermissions) {
          pendingPermissions.delete(reqId);
          resolver({ requestId: reqId, decision: 'deny', reason: reason ?? 'Cancelled' });
        }
      },
    };
  }
}

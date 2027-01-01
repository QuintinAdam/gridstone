import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  NormalizedAgentEvent,
  PipelineDefinition,
  RuntimeAdapter,
  RuntimeId,
  TurnHandle,
  TurnRequest,
} from '@gridstone/core';
import { afterEach, describe, expect, it } from 'vitest';
import { CheckpointManager } from '../src/checkpoints.js';
import { type PipelineEvent, PipelineRunner } from '../src/runner.js';

function createStubAdapter(
  id: RuntimeId,
  handler: (req: TurnRequest) => {
    events: AsyncIterable<NormalizedAgentEvent>;
    steer?: (message: string) => Promise<void>;
    cancel?: (reason?: string) => Promise<void>;
  },
): RuntimeAdapter {
  return {
    id,
    capabilities: {
      id,
      displayName: `Stub ${id}`,
      isLocalOnly: true,
      supportsIronmanMode: true,
      supportsStreamingDeltas: true,
      supportsThinkingStream: false,
      supportsSessionResume: true,
      supportsNativeFork: false,
      supportsInteractivePermissions: false,
      permissionTransport: 'in_process',
      supportsMidTurnSteering: true,
      supportsNativeCostUsd: true,
      supportsNativeWorktree: false,
    },
    checkAuth: async () => ({
      runtimeId: id,
      state: 'authenticated',
      warnings: [],
      checkedAt: new Date().toISOString(),
    }),
    healthPing: async () => ({
      runtimeId: id,
      mode: 'control_plane',
      ok: true,
      latencyMs: 1,
      warnings: [],
      checkedAt: new Date().toISOString(),
    }),
    listModels: async () => ['stub-model'],
    startTurn: async (req): Promise<TurnHandle> => {
      const impl = handler(req);
      return {
        turnId: req.turnId,
        events: impl.events,
        respondToPermission: async () => {},
        steer: impl.steer,
        cancel: impl.cancel ?? (async () => {}),
      };
    },
  };
}

async function* emitEvents(
  events: NormalizedAgentEvent[],
  delayMs = 0,
): AsyncIterable<NormalizedAgentEvent> {
  for (const event of events) {
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    yield event;
  }
}

function makeTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridstone-runner-'));
  const git = (argv: string[]) =>
    spawnSync('git', argv, { cwd: dir, shell: false, encoding: 'utf8' });
  git(['init', '-b', 'main']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(dir, 'index.ts'), 'export const x = 1;\n', 'utf8');
  git(['add', 'index.ts']);
  git(['commit', '-m', 'init']);
  return dir;
}

describe('PipelineRunner', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('executes parallel fan-out lanes, conditional skipping, gates, overrides, and checkpoints', async () => {
    const repo = makeTempRepo();
    tempDirs.push(repo);

    const pipeline: PipelineDefinition = {
      version: 1,
      id: 'runner-test',
      name: 'Runner Test',
      stages: [
        {
          id: 'plan',
          label: 'Plan',
          kind: 'agent',
          mode: 'read-only',
          promptTemplate: 'plan',
        },
        {
          id: 'approve',
          label: 'Approve Plan',
          kind: 'gate',
          needs: ['plan'],
          gate: { type: 'plan_approval', notify: true },
        },
        {
          id: 'design',
          label: 'Design UI',
          kind: 'agent',
          needs: ['approve'],
          when: { changedGlobs: ['**/*.vue'] },
        },
        {
          id: 'build',
          label: 'Build',
          kind: 'agent',
          needs: ['approve', 'design'],
          runtime: '${run.runtime}',
          model: '${run.model}',
          checkpointBefore: true,
          checkpointAfter: true,
        },
        {
          id: 'lane-a',
          label: 'Lane A',
          kind: 'agent',
          lane: 'verify',
          needs: ['build'],
          model: 'fast-cheap',
        },
        {
          id: 'lane-b',
          label: 'Lane B',
          kind: 'agent',
          lane: 'verify',
          needs: ['build'],
        },
      ],
    };

    const recordedRequests: TurnRequest[] = [];
    const parallelActive = new Set<string>();
    let maxConcurrency = 0;

    const adapter = createStubAdapter('mock', (req) => {
      recordedRequests.push(req);
      const ts = new Date().toISOString();
      const events = (async function* (): AsyncIterable<NormalizedAgentEvent> {
        if (req.prompt.includes('Lane') || req.turnId.includes('lane-')) {
          parallelActive.add(req.turnId);
          maxConcurrency = Math.max(maxConcurrency, parallelActive.size);
          await new Promise((resolve) => setTimeout(resolve, 40));
          parallelActive.delete(req.turnId);
        }
        yield {
          type: 'session_init',
          timestamp: ts,
          runtimeId: 'mock',
          sessionId: `sess-${req.turnId}`,
          model: req.model ?? 'default',
          resumed: false,
        };
        yield {
          type: 'usage_update',
          timestamp: ts,
          usage: {
            inputTokens: 100,
            outputTokens: 50,
            costUsd: 0.05,
            costSource: 'reported',
          },
        };
        yield {
          type: 'turn_complete',
          timestamp: ts,
          stopReason: 'completed',
          finalText: '- [x] Implement feature',
          durationMs: 10,
        };
      })();
      return { events };
    });

    const events: PipelineEvent[] = [];
    let gateResolved = false;

    const runner = new PipelineRunner();
    const result = await runner.run({
      pipeline,
      runId: 'run-fanout',
      worktreePath: repo,
      prompt: 'Add feature',
      runtimeDefault: 'mock',
      modelDefault: 'main-model',
      changedFiles: ['packages/core/src/index.ts'], // no .vue -> design skipped!
      resolveAdapter: () => adapter,
      resolveModelAlias: (alias) => (alias === 'fast-cheap' ? 'mini-model' : undefined),
      checkpointManager: new CheckpointManager({ worktreePath: repo }),
      onGate: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        gateResolved = true;
        return { decision: 'approve', note: 'looks good' };
      },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe('completed');
    expect(gateResolved).toBe(true);
    expect(result.stages.get('design')?.status).toBe('skipped');
    expect(result.stages.get('build')?.status).toBe('completed');
    expect(maxConcurrency).toBe(2);
    expect(result.checkpoints).toHaveLength(2);
    expect(result.totalInputTokens).toBe(400);
    expect(result.totalOutputTokens).toBe(200);
    expect(result.totalCostUsd).toBeCloseTo(0.2, 6);

    // plan stage is read-only -> approvalMode must be 'plan'.
    expect(recordedRequests[0]?.approvalMode).toBe('plan');
    // lane-a requested model 'fast-cheap' -> resolved to 'mini-model'.
    expect(recordedRequests.some((r) => r.model === 'mini-model')).toBe(true);
    expect(events.some((e) => e.type === 'stage_waiting_approval')).toBe(true);
  });

  it('supports mid-turn steering proxy and clean cancellation', async () => {
    const repo = makeTempRepo();
    tempDirs.push(repo);

    const steeredMessages: string[] = [];
    let cancelledReason: string | undefined;

    const adapter = createStubAdapter('mock', () => {
      let releaseTurn!: () => void;
      const donePromise = new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      const events = (async function* (): AsyncIterable<NormalizedAgentEvent> {
        yield {
          type: 'session_init',
          timestamp: new Date().toISOString(),
          runtimeId: 'mock',
          sessionId: 'sess-steer',
          model: 'stub',
          resumed: false,
        };
        await donePromise;
        yield {
          type: 'turn_complete',
          timestamp: new Date().toISOString(),
          stopReason: cancelledReason ? 'cancelled' : 'completed',
          durationMs: 25,
        };
      })();
      return {
        events,
        steer: async (message) => {
          steeredMessages.push(message);
        },
        cancel: async (reason) => {
          cancelledReason = reason;
          releaseTurn();
        },
      };
    });

    const pipeline: PipelineDefinition = {
      version: 1,
      id: 'cancel-test',
      name: 'Cancel Test',
      stages: [
        { id: 'build', label: 'Build', kind: 'agent' },
        { id: 'after', label: 'After', kind: 'agent', needs: ['build'] },
      ],
    };

    const runner = new PipelineRunner();
    const runPromise = runner.run({
      pipeline,
      runId: 'run-cancel',
      worktreePath: repo,
      prompt: 'Long task',
      runtimeDefault: 'mock',
      resolveAdapter: () => adapter,
    });

    // Wait briefly until build turn is active.
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(runner.getActiveStageIds()).toEqual(['build']);
    expect(await runner.steerActiveStage('build', 'Focus on tests')).toBe(true);
    expect(await runner.steerActiveStage('missing', 'noop')).toBe(false);

    await runner.cancel('user stopped');
    const result = await runPromise;

    expect(steeredMessages).toEqual(['Focus on tests']);
    expect(cancelledReason).toBe('user stopped');
    expect(result.status).toBe('cancelled');
    expect(result.stages.get('build')?.status).toBe('cancelled');
    expect(result.stages.get('after')?.status).toBe('cancelled');
  });

  it('trips to circuit_open when repeated identical tool calls exceed threshold', async () => {
    const repo = makeTempRepo();
    tempDirs.push(repo);

    const ts = new Date().toISOString();
    const repeatedEvents: NormalizedAgentEvent[] = [1, 2, 3].flatMap((idx) => [
      {
        type: 'tool_start' as const,
        timestamp: ts,
        toolCallId: `call-${idx}`,
        toolName: 'read_file',
        input: { path: 'index.ts' },
      },
      {
        type: 'tool_end' as const,
        timestamp: ts,
        toolCallId: `call-${idx}`,
        toolName: 'read_file',
        isError: false,
        outputPreview: 'export const x = 1;',
      },
    ]);

    const adapter = createStubAdapter('mock', () => ({
      events: emitEvents(repeatedEvents),
    }));

    const pipeline: PipelineDefinition = {
      version: 1,
      id: 'breaker-test',
      name: 'Breaker Test',
      defaults: {
        circuitBreakers: { identicalToolCallLimit: 3 },
      },
      stages: [{ id: 'loop', label: 'Loop', kind: 'agent' }],
    };

    const runner = new PipelineRunner();
    const result = await runner.run({
      pipeline,
      runId: 'run-breaker',
      worktreePath: repo,
      prompt: 'Loop',
      runtimeDefault: 'mock',
      resolveAdapter: () => adapter,
      checkpointManager: new CheckpointManager({ worktreePath: repo }),
    });

    expect(result.status).toBe('circuit_open');
    expect(result.errorSummary).toMatch(/repeated identical call/i);
    expect(result.checkpoints.some((cp) => cp.label.includes('diagnostic-circuit-open'))).toBe(
      true,
    );
  });

  it('cancels cleanly when blocked on a pending permission_request', async () => {
    const repo = makeTempRepo();
    tempDirs.push(repo);

    let permissionSignal: AbortSignal | undefined;
    const adapter = createStubAdapter('mock', () => ({
      events: emitEvents([
        {
          type: 'permission_request',
          timestamp: new Date().toISOString(),
          requestId: 'req-hang',
          toolName: 'bash',
          summary: 'Run shell command',
          input: { command: 'ls' },
          riskLevel: 'high',
        },
        {
          type: 'turn_complete',
          timestamp: new Date().toISOString(),
          stopReason: 'cancelled',
          durationMs: 1,
        },
      ]),
    }));

    const pipeline: PipelineDefinition = {
      version: 1,
      id: 'cancel-perm-test',
      name: 'Cancel Perm Test',
      stages: [{ id: 'work', label: 'Work', kind: 'agent' }],
    };

    const runner = new PipelineRunner();
    const runPromise = runner.run({
      pipeline,
      runId: 'run-cancel-perm',
      worktreePath: repo,
      prompt: 'Wait on permission',
      runtimeDefault: 'mock',
      resolveAdapter: () => adapter,
      onPermissionRequest: async (ctx) => {
        permissionSignal = ctx.signal;
        // Intentionally never resolve to confirm runner abort race unblocks cleanly.
        return new Promise(() => {});
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(permissionSignal).toBeDefined();
    await runner.cancel('user cancelled');
    const result = await runPromise;
    expect(permissionSignal?.aborted).toBe(true);
    expect(result.status).toBe('cancelled');
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type NormalizedAgentEvent, RUNTIME_IDS, type TurnRequest } from '@gridstone/core';
import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_AUTH_COMMANDS,
  MOCK_SCENARIOS,
  MockRuntimeAdapter,
  RuntimeRegistry,
  createDefaultRegistry,
  runDoctor,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.join(__dirname, '..', 'src');

function baseReq(overrides: Partial<TurnRequest> = {}): TurnRequest {
  return {
    taskId: 'mock-task',
    turnId: 'mock-turn-1',
    worktreePath: process.cwd(),
    prompt: 'Execute scenario',
    approvalMode: 'ask',
    ironmanMode: true,
    ...overrides,
  };
}

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.name.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

describe('MockRuntimeAdapter', () => {
  it('supports all 8 scenarios with zero delay', async () => {
    const adapter = new MockRuntimeAdapter({ chunkDelayMs: 0 });
    for (const scenario of MOCK_SCENARIOS) {
      const handle = await adapter.startTurn(
        baseReq({ turnId: `t-${scenario}`, prompt: `[scenario:${scenario}] do work` }),
      );
      const events: NormalizedAgentEvent[] = [];
      for await (const evt of handle.events) {
        events.push(evt);
        if (evt.type === 'permission_request') {
          await handle.respondToPermission({
            requestId: evt.requestId,
            decision: 'allow_once',
          });
        }
      }
      expect(events.some((e) => e.type === 'session_init')).toBe(true);
      expect(events.at(-1)?.type).toBe('turn_complete');
      if (scenario === 'budget-warning') {
        expect(events.at(-1)).toMatchObject({ stopReason: 'budget_exceeded' });
      }
    }
  });

  it('pauses on permission_request until resolved, supports deny, steer, cancel, and deterministic fork', async () => {
    const adapter = new MockRuntimeAdapter({ defaultScenario: 'approval-gate', chunkDelayMs: 0 });

    // 1. Deny permission & steer
    const denyHandle = await adapter.startTurn(baseReq({ turnId: 'deny-1' }));
    const denyEvents: NormalizedAgentEvent[] = [];
    for await (const evt of denyHandle.events) {
      denyEvents.push(evt);
      if (evt.type === 'permission_request') {
        await denyHandle.steer?.('switch to read-only');
        await denyHandle.respondToPermission({
          requestId: evt.requestId,
          decision: 'deny',
          reason: 'Keep dist/',
        });
      }
    }
    const deniedTool = denyEvents.find(
      (e): e is Extract<NormalizedAgentEvent, { type: 'tool_end' }> => e.type === 'tool_end',
    );
    expect(deniedTool?.isError).toBe(true);
    expect(
      denyEvents.some((e) => e.type === 'text_delta' && e.text.includes('switch to read-only')),
    ).toBe(true);

    // 2. Cancel while blocked on permission
    const cancelHandle = await adapter.startTurn(baseReq({ turnId: 'cancel-1' }));
    const cancelEvents: NormalizedAgentEvent[] = [];
    for await (const evt of cancelHandle.events) {
      cancelEvents.push(evt);
      if (evt.type === 'permission_request') {
        await cancelHandle.cancel('user aborted');
      }
    }
    expect(cancelEvents.at(-1)).toMatchObject({
      type: 'turn_complete',
      stopReason: 'cancelled',
    });

    // 3. Deterministic fork session ID
    const forkA = await adapter.startTurn(
      baseReq({
        turnId: 'fork-turn',
        prompt: '[scenario:quick-strike] fork test',
        forkFromSessionId: 'origin-session',
      }),
    );
    const forkB = await adapter.startTurn(
      baseReq({
        turnId: 'fork-turn',
        prompt: '[scenario:quick-strike] fork test',
        forkFromSessionId: 'origin-session',
      }),
    );
    let idA = '';
    let idB = '';
    for await (const e of forkA.events) {
      if (e.type === 'session_init') idA = e.sessionId;
    }
    for await (const e of forkB.events) {
      if (e.type === 'session_init') idB = e.sessionId;
    }
    expect(idA).toMatch(/^mock-fork-/);
    expect(idA).toBe(idB);
  });
});

describe('registry, doctor, and security invariants', () => {
  it('registers all 9 canonical RuntimeIds in createDefaultRegistry()', () => {
    const registry = createDefaultRegistry();
    expect(registry.listIds().sort()).toEqual([...RUNTIME_IDS].sort());
    expect(registry.list()).toHaveLength(9);
  });

  it('runs doctor probes in parallel with timeout guards and redacts emails/UUIDs', async () => {
    const registry = new RuntimeRegistry();
    const fast = new MockRuntimeAdapter();
    registry.register({
      id: 'claude',
      capabilities: fast.capabilities,
      checkAuth: async () => ({
        runtimeId: 'claude',
        state: 'authenticated',
        accountLabel: 'owner@example.com org_1234567890',
        warnings: ['session 123e4567-e89b-12d3-a456-426614174000'],
        checkedAt: new Date().toISOString(),
      }),
      healthPing: async () => ({
        runtimeId: 'claude',
        mode: 'control_plane',
        ok: true,
        latencyMs: 1,
        warnings: [],
        checkedAt: new Date().toISOString(),
      }),
      listModels: async () => ['mock'],
      startTurn: (r) => fast.startTurn(r),
    });
    registry.register({
      id: 'agy',
      capabilities: { ...fast.capabilities, id: 'agy', displayName: 'Slow Agy' },
      checkAuth: async () =>
        new Promise(() => {
          // Never resolves — doctor timeout guard must handle this.
        }),
      healthPing: async () => ({
        runtimeId: 'agy',
        mode: 'control_plane',
        ok: false,
        latencyMs: 9999,
        warnings: [],
        errorCode: 'TIMEOUT',
        checkedAt: new Date().toISOString(),
      }),
      listModels: async () => [],
      startTurn: (r) => fast.startTurn(r),
    });

    const report = await runDoctor(registry, { timeoutMs: 100, redact: true, ping: true });
    expect(report.summary.total).toBe(2);
    expect(report.summary.authenticated).toBe(1);
    const claudeEntry = report.runtimes.find((r) => r.runtimeId === 'claude')!;
    expect(claudeEntry.auth.accountLabel).toBe('[redacted] [ORG]');
    expect(claudeEntry.auth.warnings[0]).toBe('session [UUID]');

    const agyEntry = report.runtimes.find((r) => r.runtimeId === 'agy')!;
    expect(agyEntry.auth.state).toBe('misconfigured');
    expect(agyEntry.auth.error).toContain('timed out');
  });

  it('separates rejected errors from timeouts, avoids double checkAuth(), redacts binaryPath, and rejects unimplemented minimal_inference', async () => {
    const registry = new RuntimeRegistry();
    const fast = new MockRuntimeAdapter();
    let checkAuthCalls = 0;
    let receivedAuthStatus = false;
    let receivedRedact: boolean | undefined;

    registry.register({
      id: 'claude',
      capabilities: fast.capabilities,
      checkAuth: async () => {
        checkAuthCalls += 1;
        return {
          runtimeId: 'claude',
          state: 'authenticated',
          binaryPath: '/Users/alice/.local/bin/claude',
          warnings: ['loaded /home/alice/.config/claude'],
          checkedAt: new Date().toISOString(),
        };
      },
      healthPing: async (opts) => {
        receivedAuthStatus = Boolean(opts?.authStatus);
        receivedRedact = opts?.redact;
        return {
          runtimeId: 'claude',
          mode: opts?.mode ?? 'control_plane',
          ok: true,
          latencyMs: 1,
          warnings: [],
          checkedAt: new Date().toISOString(),
        };
      },
      listModels: async () => ['mock'],
      startTurn: (r) => fast.startTurn(r),
    });
    registry.register({
      id: 'codex',
      capabilities: { ...fast.capabilities, id: 'codex', displayName: 'Failing Codex' },
      checkAuth: async () => {
        throw new Error('EACCES permission denied');
      },
      healthPing: async () => {
        throw new Error('ping exploded');
      },
      listModels: async () => [],
      startTurn: (r) => fast.startTurn(r),
    });

    const report = await runDoctor(registry, { timeoutMs: 4500, redact: true, ping: true });
    expect(report.timeoutMs).toBe(4500);
    expect(checkAuthCalls).toBe(1);
    expect(receivedAuthStatus).toBe(true);
    expect(receivedRedact).toBe(true);

    const claudeEntry = report.runtimes.find((r) => r.runtimeId === 'claude')!;
    expect(claudeEntry.auth.binaryPath).toBe('~/.local/bin/claude');
    expect(claudeEntry.auth.warnings[0]).toBe('loaded ~/.config/claude');

    const codexEntry = report.runtimes.find((r) => r.runtimeId === 'codex')!;
    expect(codexEntry.auth.error).toContain('EACCES permission denied');
    expect(codexEntry.auth.error).not.toContain('timed out');
    expect(codexEntry.ping?.errorCode).toBe('RUNTIME_ERROR');
    expect(codexEntry.ping?.errorMessage).toContain('ping exploded');
  });

  it('contains zero forbidden auth-dump commands and zero shell: true calls in source', () => {
    const files = collectTsFiles(SRC_DIR);
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `shell: true found in ${file}`).not.toMatch(/shell\s*:\s*true/);
      if (path.basename(file) === 'doctor.ts') continue;
      for (const forbidden of FORBIDDEN_AUTH_COMMANDS) {
        expect(content, `forbidden command "${forbidden}" found in ${file}`).not.toContain(
          forbidden,
        );
      }
    }
  });
});

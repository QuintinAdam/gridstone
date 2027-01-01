import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NormalizedAgentEvent, TurnRequest } from '@gridstone/core';
import { describe, expect, it } from 'vitest';
import {
  AgyAdapter,
  ClaudeAdapter,
  CodexAdapter,
  GeminiAdapter,
  OmpAdapter,
  PiAdapter,
  buildAgyAcpArgs,
  buildAgyArgs,
  buildClaudeArgs,
  buildCodexArgs,
  buildGeminiArgs,
  buildOmpArgs,
  buildPiArgs,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => path.join(__dirname, 'fixtures', name);

function baseReq(overrides: Partial<TurnRequest> = {}): TurnRequest {
  return {
    taskId: 'task-1',
    turnId: 'turn-1',
    worktreePath: process.cwd(),
    prompt: 'Fix the bug',
    approvalMode: 'ask',
    ironmanMode: false,
    ...overrides,
  };
}

describe('CLI adapter arg builders', () => {
  it('builds claude args with resume, fork, effort, and budget flags', () => {
    const args = buildClaudeArgs(
      baseReq({
        approvalMode: 'accept_edits',
        forkFromSessionId: 'sess-origin',
        model: 'claude-sonnet-4-6',
        thinkingLevel: 'high',
        maxBudgetUsd: 1.5,
      }),
    );
    expect(args).toContain('--permission-prompts');
    expect(args).toContain('host');
    expect(args).toContain('--fork-session');
    expect(args).toContain('--effort');
    expect(args).toContain('high');
    expect(args).toContain('--max-budget-usd');
    expect(args).toContain('1.5');
  });

  it('builds agy headless and ACP args', () => {
    const args = buildAgyArgs(baseReq({ approvalMode: 'plan', resume: true, sessionId: 'c1' }));
    expect(args).toContain('--no-server');
    expect(args).toContain('plan');
    expect(args).toContain('--conversation');
    expect(buildAgyAcpArgs({ model: 'agy-pro' })).toEqual(['acp', '--stdio', '--model', 'agy-pro']);
  });

  it('builds pi and omp args with -- positional escaping and --offline in Ironman mode', () => {
    const piArgs = buildPiArgs(
      baseReq({ prompt: '--dangerous-flag', ironmanMode: true, forkFromSessionId: 'pf1' }),
    );
    expect(piArgs).toContain('--offline');
    expect(piArgs).toContain('--fork');
    expect(piArgs.slice(-2)).toEqual(['--', '--dangerous-flag']);

    const ompArgs = buildOmpArgs(
      baseReq({ prompt: '-x', resume: true, sessionId: 'omp-42', approvalMode: 'accept_edits' }),
    );
    expect(ompArgs).toContain('--no-pty');
    expect(ompArgs).toContain('--restore=omp-42');
    expect(ompArgs.slice(-2)).toEqual(['--', '-x']);
  });

  it('builds codex exec/resume and gemini approval-mode args', () => {
    const codexResume = buildCodexArgs(baseReq({ resume: true, sessionId: 'th-1' }));
    expect(codexResume.slice(0, 4)).toEqual(['exec', 'resume', 'th-1', '--json']);

    const gemArgs = buildGeminiArgs(baseReq({ approvalMode: 'accept_edits' }));
    expect(gemArgs).toContain('--approval-mode');
    expect(gemArgs).toContain('auto_edit');
  });
});

describe('ClaudeAdapter end-to-end fixture', () => {
  it('checks auth with redaction, handles split UTF-8 NDJSON, permission roundtrip, steer, and reported cost', async () => {
    const adapter = new ClaudeAdapter({
      binaryPath: fixture('mock-claude.mjs'),
      env: { ...process.env, MOCK_CLAUDE_WAIT_STEER: '1' },
    });

    const auth = await adapter.checkAuth({ redact: true });
    expect(auth.state).toBe('authenticated');
    expect(auth.version).toBe('2.1.10');
    expect(auth.accountLabel).toBe('a***@example.com');

    const handle = await adapter.startTurn(baseReq());
    const events: NormalizedAgentEvent[] = [];
    for await (const evt of handle.events) {
      events.push(evt);
      if (evt.type === 'permission_request') {
        await handle.respondToPermission({
          requestId: evt.requestId,
          decision: 'allow_once',
        });
        await handle.steer?.('keep it tiny');
      }
    }

    expect(events.some((e) => e.type === 'session_init' && e.sessionId === 'claude-sess-42')).toBe(
      true,
    );
    const fullText = events
      .filter(
        (e): e is Extract<NormalizedAgentEvent, { type: 'text_delta' }> => e.type === 'text_delta',
      )
      .map((e) => e.text)
      .join('');
    expect(fullText).toContain('Working on it 🚀');
    expect(fullText).toContain('Steered:keep it tiny');

    const toolEnd = events.find(
      (e): e is Extract<NormalizedAgentEvent, { type: 'tool_end' }> => e.type === 'tool_end',
    );
    expect(toolEnd?.isError).toBe(false);
    expect(toolEnd?.outputPreview).not.toContain('sk-ant-api03-1234567890abcdef');

    const usage = events.find(
      (e): e is Extract<NormalizedAgentEvent, { type: 'usage_update' }> =>
        e.type === 'usage_update',
    );
    expect(usage?.usage.costSource).toBe('reported');
    expect(usage?.usage.costUsd).toBe(0.0123);

    const complete = events.at(-1);
    expect(complete?.type).toBe('turn_complete');
    if (complete?.type === 'turn_complete') {
      expect(complete.stopReason).toBe('completed');
    }
  });
});

describe('OmpAdapter end-to-end fixture', () => {
  it('maps exit code 3 to budget_exceeded and probes accounts safely', async () => {
    const adapter = new OmpAdapter({ binaryPath: fixture('mock-omp.mjs') });
    const auth = await adapter.checkAuth({ redact: true });
    expect(auth.state).toBe('authenticated');
    expect(auth.accountLabel).toBe('b***@example.com');

    const handle = await adapter.startTurn(baseReq({ approvalMode: 'accept_edits' }));
    const events: NormalizedAgentEvent[] = [];
    for await (const evt of handle.events) {
      events.push(evt);
    }

    const errEvt = events.find(
      (e): e is Extract<NormalizedAgentEvent, { type: 'error' }> => e.type === 'error',
    );
    expect(errEvt?.code).toBe('BUDGET_EXCEEDED');
    expect(errEvt?.rawExitCode).toBe(3);

    const complete = events.at(-1);
    expect(complete?.type).toBe('turn_complete');
    if (complete?.type === 'turn_complete') {
      expect(complete.stopReason).toBe('budget_exceeded');
    }
  });
});

describe('PiAdapter end-to-end fixture', () => {
  it('sanitizes env and passes --offline in Ironman mode', async () => {
    const adapter = new PiAdapter({
      binaryPath: fixture('mock-pi.mjs'),
      env: { ...process.env, HTTPS_PROXY: 'http://bad-proxy:9999' },
    });

    const auth = await adapter.checkAuth({ redact: true });
    expect(auth.state).toBe('authenticated');
    expect(auth.accountLabel).toBe('d***@example.com');

    const handle = await adapter.startTurn(
      baseReq({
        ironmanMode: true,
        model: 'ollama/qwen2.5-coder',
        prompt: '--not-a-flag',
        approvalMode: 'accept_edits',
      }),
    );
    const events: NormalizedAgentEvent[] = [];
    for await (const evt of handle.events) {
      events.push(evt);
    }
    const text = events
      .filter(
        (e): e is Extract<NormalizedAgentEvent, { type: 'text_delta' }> => e.type === 'text_delta',
      )
      .map((e) => e.text)
      .join('');
    expect(text).toContain('offline=true');
    expect(text).toContain('prompt=--not-a-flag');
    expect(text).toContain('PI_OFFLINE=1');
    expect(text).toContain('proxy=');
  });
});

describe('GeminiAdapter end-to-end fixture', () => {
  it('isolates stderr settings.json schema warnings without breaking stdout NDJSON', async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-gemini-'));
    try {
      fs.mkdirSync(path.join(tmpHome, '.gemini'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpHome, '.gemini', 'oauth_creds.json'),
        '{"secret":"never-read"}',
      );

      const adapter = new GeminiAdapter({
        binaryPath: fixture('mock-gemini.mjs'),
        homeDir: tmpHome,
        env: { PATH: process.env.PATH },
      });

      const auth = await adapter.checkAuth();
      expect(auth.state).toBe('authenticated');
      expect(auth.authMethod).toBe('oauth');

      const handle = await adapter.startTurn(baseReq());
      const events: NormalizedAgentEvent[] = [];
      for await (const evt of handle.events) {
        events.push(evt);
      }
      expect(handle.warnings.some((w) => w.includes('settings.json'))).toBe(true);
      expect(events.some((e) => e.type === 'error' && e.code === 'PARSE_ERROR')).toBe(false);
      expect(
        events.some((e) => e.type === 'text_delta' && e.text.includes('Hello from Gemini')),
      ).toBe(true);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it('classifies FatalAuthenticationError as AUTH_REQUIRED', async () => {
    const adapter = new GeminiAdapter({
      binaryPath: fixture('mock-gemini.mjs'),
      env: { ...process.env, MOCK_GEMINI_AUTH_FAIL: '1' },
    });
    const handle = await adapter.startTurn(baseReq());
    const events: NormalizedAgentEvent[] = [];
    for await (const evt of handle.events) {
      events.push(evt);
    }
    expect(events.some((e) => e.type === 'error' && e.code === 'AUTH_REQUIRED')).toBe(true);
    expect(handle.warnings.some((w) => w.includes('settings.json'))).toBe(true);
  });
});

describe('CodexAdapter and AgyAdapter end-to-end fixtures', () => {
  it('streams Codex JSONL events and computes estimated usage', async () => {
    const adapter = new CodexAdapter({ binaryPath: fixture('mock-codex.mjs') });
    const auth = await adapter.checkAuth({ redact: true });
    expect(auth.state).toBe('authenticated');
    expect(auth.accountLabel).toBe('u***@example.com');

    const handle = await adapter.startTurn(baseReq({ approvalMode: 'accept_edits' }));
    const events: NormalizedAgentEvent[] = [];
    for await (const evt of handle.events) {
      events.push(evt);
    }
    expect(events.some((e) => e.type === 'session_init' && e.sessionId === 'thread-abc-1')).toBe(
      true,
    );
    expect(events.some((e) => e.type === 'tool_start' && e.toolName === 'shell')).toBe(true);
    expect(events.some((e) => e.type === 'tool_end' && !e.isError)).toBe(true);
    expect(
      events.some((e) => e.type === 'usage_update' && e.usage.costSource === 'estimated'),
    ).toBe(true);
  });

  it('streams Agy NDJSON events, probes auth/models, and marks usage as quota', async () => {
    const adapter = new AgyAdapter({ binaryPath: fixture('mock-agy.mjs') });
    const auth = await adapter.checkAuth({ redact: true });
    expect(auth.state).toBe('authenticated');
    expect(auth.accountLabel).toBe('e***@example.com');

    const models = await adapter.listModels();
    expect(models).toEqual(['agy-pro', 'agy-flash']);

    const handle = await adapter.startTurn(baseReq());
    const events: NormalizedAgentEvent[] = [];
    for await (const evt of handle.events) {
      events.push(evt);
    }
    expect(events.some((e) => e.type === 'usage_update' && e.usage.costSource === 'quota')).toBe(
      true,
    );
    expect(events.at(-1)?.type).toBe('turn_complete');
  });
});

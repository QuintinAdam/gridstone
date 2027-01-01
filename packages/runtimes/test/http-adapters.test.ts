import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { NormalizedAgentEvent, TurnRequest } from '@gridstone/core';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalOpenAiAdapter, OllamaAdapter } from '../src/index.js';

const servers: http.Server[] = [];
const tempDirs: string[] = [];

async function startServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-http-'));
  tempDirs.push(dir);
  return dir;
}

function baseReq(worktreePath: string, overrides: Partial<TurnRequest> = {}): TurnRequest {
  return {
    taskId: 't-http',
    turnId: 'turn-http',
    worktreePath,
    prompt: 'Write a greeting file',
    approvalMode: 'ask',
    ironmanMode: true,
    ...overrides,
  };
}

afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop()!;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('OllamaAdapter', () => {
  it('streams NDJSON, executes contained tool loop with permission gating, and reports $0.00 cost', async () => {
    let chatCallCount = 0;
    const baseUrl = await startServer((req, res) => {
      if (req.url === '/api/version') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ version: '0.6.2' }));
        return;
      }
      if (req.url === '/api/tags') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b' }] }));
        return;
      }
      if (req.url === '/api/chat' && req.method === 'POST') {
        chatCallCount++;
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        if (chatCallCount === 1) {
          res.write(
            `${JSON.stringify({
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    function: {
                      name: 'write_file',
                      arguments: { path: 'greeting.txt', content: 'hello local' },
                    },
                  },
                  {
                    function: {
                      name: 'read_file',
                      arguments: { path: '../escape.txt' },
                    },
                  },
                ],
              },
              done: false,
            })}\n`,
          );
          res.end(`${JSON.stringify({ done: true, prompt_eval_count: 100, eval_count: 30 })}\n`);
        } else {
          res.write(
            `${JSON.stringify({
              message: { role: 'assistant', thinking: 'done writing', content: 'File created.' },
              done: false,
            })}\n`,
          );
          res.end(`${JSON.stringify({ done: true, prompt_eval_count: 120, eval_count: 20 })}\n`);
        }
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const worktree = makeTempDir();
    const adapter = new OllamaAdapter({ baseUrl });

    const auth = await adapter.checkAuth();
    expect(auth.state).toBe('authenticated');
    expect(auth.version).toBe('0.6.2');
    expect(await adapter.listModels()).toEqual(['qwen2.5-coder:7b']);

    const handle = await adapter.startTurn(baseReq(worktree));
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

    expect(fs.readFileSync(path.join(worktree, 'greeting.txt'), 'utf8')).toBe('hello local');
    const escapeEnd = events.find(
      (e): e is Extract<NormalizedAgentEvent, { type: 'tool_end' }> =>
        e.type === 'tool_end' && e.toolName === 'read_file',
    );
    expect(escapeEnd?.isError).toBe(true);
    expect(escapeEnd?.outputPreview).toContain('escapes the assigned worktree');

    const usage = events.find(
      (e): e is Extract<NormalizedAgentEvent, { type: 'usage_update' }> =>
        e.type === 'usage_update',
    );
    expect(usage?.usage.costUsd).toBe(0);
    expect(usage?.usage.costSource).toBe('local_free');
  });

  it('blocks non-loopback endpoints under Ironman loopback validation', async () => {
    const adapter = new OllamaAdapter({ baseUrl: 'http://remote.example.com:11434' });
    const auth = await adapter.checkAuth();
    expect(auth.state).toBe('misconfigured');
    expect(auth.error).toContain('blocked');

    const handle = await adapter.startTurn(baseReq(makeTempDir()));
    const events: NormalizedAgentEvent[] = [];
    for await (const evt of handle.events) {
      events.push(evt);
    }
    expect(events.some((e) => e.type === 'error' && e.code === 'IRONMAN_VIOLATION')).toBe(true);
  });

  it('rejects null bytes and writes to protected .git subpaths', async () => {
    const worktree = makeTempDir();
    fs.mkdirSync(path.join(worktree, '.git', 'hooks'), { recursive: true });
    fs.mkdirSync(path.join(worktree, '.git', 'info'), { recursive: true });

    let chatCallCount = 0;
    const baseUrl = await startServer((req, res) => {
      if (req.url === '/api/chat' && req.method === 'POST') {
        chatCallCount++;
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        if (chatCallCount === 1) {
          res.write(
            `${JSON.stringify({
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    function: {
                      name: 'write_file',
                      arguments: { path: 'src/a\0b.txt', content: 'x' },
                    },
                  },
                  {
                    function: {
                      name: 'write_file',
                      arguments: { path: '.git/hooks/pre-commit', content: '#!/bin/sh\n' },
                    },
                  },
                  {
                    function: {
                      name: 'write_file',
                      arguments: { path: '.git/config', content: '[core]\n' },
                    },
                  },
                  {
                    function: {
                      name: 'write_file',
                      arguments: { path: '.git/config.lock', content: '' },
                    },
                  },
                  {
                    function: {
                      name: 'write_file',
                      arguments: { path: '.git/info/attributes', content: '* -text\n' },
                    },
                  },
                ],
              },
              done: false,
            })}\n`,
          );
          res.end(`${JSON.stringify({ done: true, prompt_eval_count: 10, eval_count: 10 })}\n`);
        } else {
          res.end(
            `${JSON.stringify({
              message: { role: 'assistant', content: 'done' },
              done: true,
              prompt_eval_count: 5,
              eval_count: 5,
            })}\n`,
          );
        }
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const adapter = new OllamaAdapter({ baseUrl });
    const handle = await adapter.startTurn(baseReq(worktree, { approvalMode: 'yolo' }));
    const toolEnds: Array<Extract<NormalizedAgentEvent, { type: 'tool_end' }>> = [];
    for await (const evt of handle.events) {
      if (evt.type === 'tool_end') toolEnds.push(evt);
    }

    expect(toolEnds).toHaveLength(5);
    expect(toolEnds.every((t) => t.isError)).toBe(true);
    expect(toolEnds[0]?.outputPreview).toContain('null byte');
    expect(toolEnds.slice(1).every((t) => t.outputPreview.includes('protected git path'))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(worktree, '.git', 'hooks', 'pre-commit'))).toBe(false);
    expect(fs.existsSync(path.join(worktree, '.git', 'config'))).toBe(false);
    expect(fs.existsSync(path.join(worktree, '.git', 'config.lock'))).toBe(false);
    expect(fs.existsSync(path.join(worktree, '.git', 'info', 'attributes'))).toBe(false);
  });

  it('refuses HTTP redirects on loopback fetch calls', async () => {
    let targetHit = false;
    const targetUrl = await startServer((_req, res) => {
      targetHit = true;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ version: '0.6.2', models: [{ name: 'secret' }] }));
    });
    const baseUrl = await startServer((_req, res) => {
      res.writeHead(302, { Location: `${targetUrl}/api/version` });
      res.end();
    });

    const adapter = new OllamaAdapter({ baseUrl });
    const auth = await adapter.checkAuth();
    expect(auth.state).toBe('daemon_stopped');
    expect(targetHit).toBe(false);
    await expect(adapter.listModels()).resolves.toEqual([]);
    expect(targetHit).toBe(false);
  });

  it('rejects dangling symlinks, oversized read_file, and network commands in Ironman mode', async () => {
    const worktree = makeTempDir();
    fs.symlinkSync(path.join(worktree, 'missing'), path.join(worktree, 'dangling'));
    fs.writeFileSync(path.join(worktree, 'huge.txt'), 'a'.repeat(1024 * 1024 + 10));

    let chatCallCount = 0;
    const baseUrl = await startServer((req, res) => {
      if (req.url === '/api/chat' && req.method === 'POST') {
        chatCallCount++;
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        if (chatCallCount === 1) {
          res.write(
            `${JSON.stringify({
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    function: { name: 'write_file', arguments: { path: 'dangling', content: 'x' } },
                  },
                  { function: { name: 'read_file', arguments: { path: 'huge.txt' } } },
                  {
                    function: {
                      name: 'run_command',
                      arguments: { command: 'curl', args: ['https://example.com'] },
                    },
                  },
                ],
              },
              done: false,
            })}\n`,
          );
          res.end(`${JSON.stringify({ done: true, prompt_eval_count: 1, eval_count: 1 })}\n`);
        } else {
          res.end(
            `${JSON.stringify({
              message: { role: 'assistant', content: 'done' },
              done: true,
              prompt_eval_count: 1,
              eval_count: 1,
            })}\n`,
          );
        }
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const adapter = new OllamaAdapter({ baseUrl });
    const handle = await adapter.startTurn(baseReq(worktree, { approvalMode: 'yolo' }));
    const toolEnds: Array<Extract<NormalizedAgentEvent, { type: 'tool_end' }>> = [];
    for await (const evt of handle.events) {
      if (evt.type === 'tool_end') toolEnds.push(evt);
    }
    expect(toolEnds).toHaveLength(3);
    expect(toolEnds.every((t) => t.isError)).toBe(true);
    expect(toolEnds[0]?.outputPreview).toMatch(/dangling/i);
    expect(toolEnds[1]?.outputPreview).toMatch(/limit/i);
    expect(toolEnds[2]?.outputPreview).toMatch(/Ironman Mode/i);

    const blockedAdapter = new OllamaAdapter({ baseUrl: 'http://remote.example.com:11434' });
    await expect(blockedAdapter.listModels()).resolves.toEqual([]);
  });
});

describe('LocalOpenAiAdapter', () => {
  it('streams SSE deltas with reasoning_content, usage, and $0.00 cost', async () => {
    const baseUrl = await startServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'mlx-community/Qwen2.5-Coder-7B' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'Thinking...' } }] })}\n\n`,
        );
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello ' } }] })}\n\n`);
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'MLX!' } }], usage: { prompt_tokens: 45, completion_tokens: 12 } })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const adapter = new LocalOpenAiAdapter({ baseUrl });
    const auth = await adapter.checkAuth();
    expect(auth.state).toBe('authenticated');
    expect(await adapter.listModels()).toEqual(['mlx-community/Qwen2.5-Coder-7B']);

    const handle = await adapter.startTurn(baseReq(makeTempDir()));
    const events: NormalizedAgentEvent[] = [];
    for await (const evt of handle.events) {
      events.push(evt);
    }

    expect(events.some((e) => e.type === 'thinking_delta' && e.text === 'Thinking...')).toBe(true);
    const fullText = events
      .filter(
        (e): e is Extract<NormalizedAgentEvent, { type: 'text_delta' }> => e.type === 'text_delta',
      )
      .map((e) => e.text)
      .join('');
    expect(fullText).toBe('Hello MLX!');

    const usage = events.find(
      (e): e is Extract<NormalizedAgentEvent, { type: 'usage_update' }> =>
        e.type === 'usage_update',
    );
    expect(usage?.usage).toMatchObject({
      inputTokens: 45,
      outputTokens: 12,
      costUsd: 0,
      costSource: 'local_free',
    });
  });

  it('rejects DNS rebinding on localhost', async () => {
    const adapter = new LocalOpenAiAdapter({
      baseUrl: 'http://localhost:8080',
      hostLookup: async () => [{ address: '198.51.100.10', family: 4 }],
    });
    const ping = await adapter.healthPing();
    expect(ping.ok).toBe(false);
    expect(ping.errorCode).toBe('NETWORK_BLOCKED');
  });

  it('refuses HTTP redirects on loopback fetch calls', async () => {
    let targetHit = false;
    const targetUrl = await startServer((_req, res) => {
      targetHit = true;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'leaked' }] }));
    });
    const baseUrl = await startServer((_req, res) => {
      res.writeHead(302, { Location: `${targetUrl}/v1/models` });
      res.end();
    });

    const adapter = new LocalOpenAiAdapter({ baseUrl });
    const auth = await adapter.checkAuth();
    expect(auth.state).toBe('daemon_stopped');
    expect(targetHit).toBe(false);
    await expect(adapter.listModels()).resolves.toEqual([]);
    expect(targetHit).toBe(false);
  });

  it('strips trailing /v1, handles non-JSON HTTP 200 and SSE error payloads, and includes URL on fetch failure', async () => {
    const baseUrl = await startServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html>not json</html>');
        return;
      }
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ error: { message: 'model crashed' } })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const adapter = new LocalOpenAiAdapter({ baseUrl: `${baseUrl}/v1` });
    const auth = await adapter.checkAuth();
    expect(auth.state).toBe('misconfigured');
    expect(auth.error).toContain('non-JSON');

    const handle = await adapter.startTurn(baseReq(makeTempDir()));
    const events: NormalizedAgentEvent[] = [];
    for await (const evt of handle.events) events.push(evt);
    expect(events.some((e) => e.type === 'error' && e.message.includes('model crashed'))).toBe(
      true,
    );
    expect(events.at(-1)).toMatchObject({ type: 'turn_complete', stopReason: 'error' });

    const offline = new LocalOpenAiAdapter({ baseUrl: 'http://127.0.0.1:1' });
    const offlineAuth = await offline.checkAuth({ timeoutMs: 1000 });
    expect(offlineAuth.error).toContain('http://127.0.0.1:1/v1/models');
  });
});

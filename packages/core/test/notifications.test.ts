import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotificationDispatcher } from '../src/notifications/index.js';

describe('NotificationDispatcher', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-notify-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('redacts secrets in listener payloads and runs trusted custom hook with GRIDSTONE_* env', async () => {
    const outFile = path.join(tmpDir, 'hook-out.json');
    const script = `require('fs').writeFileSync(${JSON.stringify(outFile)}, JSON.stringify({
      event: process.env.GRIDSTONE_EVENT,
      runId: process.env.GRIDSTONE_RUN_ID,
      repo: process.env.GRIDSTONE_REPO,
      status: process.env.GRIDSTONE_STATUS,
      title: process.env.GRIDSTONE_NOTIFICATION_TITLE,
      body: process.env.GRIDSTONE_NOTIFICATION_BODY,
      urgency: process.env.GRIDSTONE_NOTIFICATION_URGENCY,
    }))`;

    const received: Array<{ title: string; body: string }> = [];
    const dispatcher = new NotificationDispatcher({
      desktop: false,
      hook: { argv: [process.execPath, '-e', script], timeoutMs: 3000 },
    });
    dispatcher.onNotify((p) => {
      received.push({ title: p.title, body: p.body });
    });

    const result = await dispatcher.dispatch({
      event: 'run.completed',
      runId: 'run-42',
      repo: 'demo',
      status: 'completed',
      title: 'Run finished',
      body: 'Leaked sk-ant-secret1234567890 here',
    });

    expect(result.callbacksNotified).toBe(1);
    expect(result.hookSent).toBe(true);
    expect(result.errors).toEqual([]);
    expect(received[0]?.body).not.toContain('sk-ant-');

    const hookData = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    expect(hookData).toEqual({
      event: 'run.completed',
      runId: 'run-42',
      repo: 'demo',
      status: 'completed',
      title: 'Run finished',
      body: 'Leaked [REDACTED] here',
      urgency: 'normal',
    });
  });

  it('redacts secrets in hook metadata and stderr', async () => {
    const dispatcher = new NotificationDispatcher({
      desktop: false,
      hook: {
        argv: [
          process.execPath,
          '-e',
          'console.error("err sk-ant-secret1234567890"); process.exit(2)',
        ],
        timeoutMs: 10_000,
      },
    });

    const result = await dispatcher.dispatch({
      event: 'run.failed',
      repo: 'sk-ant-repo1234567890',
      title: 'Fail',
      body: 'Boom',
    });
    expect(result.hookSent).toBe(false);
    expect(result.errors[0]).not.toContain('sk-ant-');
    expect(result.errors[0]).toContain('[REDACTED]');
  });

  it('reports hook errors without throwing', async () => {
    const dispatcher = new NotificationDispatcher({
      desktop: false,
      hook: { argv: [process.execPath, '-e', 'process.exit(2)'], timeoutMs: 2000 },
    });

    const result = await dispatcher.dispatch({
      event: 'run.failed',
      title: 'Fail',
      body: 'Boom',
    });
    expect(result.hookSent).toBe(false);
    expect(result.errors.length).toBe(1);
  });
});

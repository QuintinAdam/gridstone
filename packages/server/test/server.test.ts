import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { NormalizedAgentEvent, RuntimeAdapter, WsServerMessage } from '@gridstone/core';
import { createDefaultRegistry } from '@gridstone/runtimes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  type GridstoneServerInstance,
  createGridstoneServer,
  getDaemonLockPath,
  isTailscaleIpv4,
  readDaemonLock,
} from '../src/index.js';

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function waitFor<T>(
  fn: () => T | null | undefined | false | Promise<T | null | undefined | false>,
  timeoutMs = 5000,
  intervalMs = 25,
): Promise<T> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const res = await fn();
        if (res) {
          resolve(res);
          return;
        }
      } catch {
        // Keep polling until timeout
      }
      if (Date.now() - start >= timeoutMs) {
        reject(new Error(`waitFor timed out after ${timeoutMs}ms`));
        return;
      }
      setTimeout(tick, intervalMs);
    };
    void tick();
  });
}

function connectWs(
  url: string,
  headers?: Record<string, string>,
): Promise<{ ws: WebSocket; statusCode?: number }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    const onOpen = () => {
      cleanup();
      resolve({ ws });
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onUnexpected = (_req: unknown, res: { statusCode?: number }) => {
      cleanup();
      resolve({ ws, statusCode: res.statusCode });
    };
    const cleanup = () => {
      ws.off('open', onOpen);
      ws.off('error', onError);
      ws.off('unexpected-response', onUnexpected);
    };
    ws.on('open', onOpen);
    ws.on('error', onError);
    ws.on('unexpected-response', onUnexpected);
  });
}

function nextWsMessage(ws: WebSocket, timeoutMs = 4000): Promise<WsServerMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('WS message timeout'));
    }, timeoutMs);
    const onMsg = (data: Buffer | string) => {
      clearTimeout(timer);
      ws.off('message', onMsg);
      resolve(JSON.parse(data.toString()) as WsServerMessage);
    };
    ws.on('message', onMsg);
  });
}

describe('@gridstone/server integration', () => {
  let homeDir: string;
  let server: GridstoneServerInstance;
  let baseUrl: string;
  let wsUrl: string;

  beforeEach(async () => {
    homeDir = createTempDir('gs-server-test-');
    server = createGridstoneServer({
      homeDir,
      host: '127.0.0.1',
      port: 0,
      manageLockFile: true,
    });
    const info = await server.start();
    baseUrl = info.url;
    wsUrl = `ws://${info.host}:${info.port}/ws`;
  });

  afterEach(async () => {
    await server.stop();
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  async function loginCookie(): Promise<string> {
    const res = await fetch(`${baseUrl}/auth/local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: server.localToken }),
    });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie');
    expect(setCookie).toContain('gs_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    return setCookie!.split(';')[0]!;
  }

  it('writes daemon.lock with 0600 on start and removes cleanly on stop', async () => {
    const lockPath = getDaemonLockPath(homeDir);
    expect(fs.existsSync(lockPath)).toBe(true);
    const mode = fs.statSync(lockPath).mode & 0o777;
    expect(mode).toBe(0o600);
    const lock = readDaemonLock(homeDir);
    expect(lock?.pid).toBe(process.pid);
    expect(lock?.port).toBe(server.port);
    expect(lock?.token).toBe(server.localToken);

    await server.stop();
    expect(fs.existsSync(lockPath)).toBe(false);

    // Restart clean for afterEach
    server = createGridstoneServer({ homeDir, host: '127.0.0.1', port: 0 });
    await server.start();
  });

  it('serves minimal public /api/health with security headers and blocks unauthenticated /api/*', async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, version: '0.1.0' });
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(health.headers.get('x-frame-options')).toBe('DENY');
    expect(health.headers.get('referrer-policy')).toBe('no-referrer');
    expect(health.headers.get('content-security-policy')).toContain("default-src 'self'");

    const unauth = await fetch(`${baseUrl}/api/repos`);
    expect(unauth.status).toBe(401);

    const badTokenRedirect = await fetch(`${baseUrl}/auth/local?token=wrong`, {
      redirect: 'manual',
    });
    expect(badTokenRedirect.status).toBe(401);

    const okRedirect = await fetch(`${baseUrl}/auth/local?token=${server.localToken}`, {
      redirect: 'manual',
    });
    expect(okRedirect.status).toBe(302);
    expect(okRedirect.headers.get('location')).toBe('/');
    expect(okRedirect.headers.get('set-cookie')).toContain('gs_session=');
  });

  it('blocks DNS rebinding Host and cross-origin CSWSH requests', async () => {
    const cookie = await loginCookie();

    // Cross-origin HTTP blocked
    const badOrigin = await fetch(`${baseUrl}/api/repos`, {
      headers: {
        Cookie: cookie,
        Origin: 'https://evil.example',
      },
    });
    expect(badOrigin.status).toBe(403);

    // Bad Origin WS upgrade rejected with 403
    const badWs = await connectWs(wsUrl, {
      Cookie: cookie,
      Origin: 'https://evil.example',
    });
    expect(badWs.statusCode).toBe(403);

    // Unauthenticated WS upgrade rejected with 403
    const unauthWs = await connectWs(wsUrl);
    expect(unauthWs.statusCode).toBe(403);
  });

  it('mints single-use WS tickets and supports resume snapshot & replay_batch', async () => {
    const cookie = await loginCookie();
    const ticketRes = await fetch(`${baseUrl}/api/ws-ticket`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(ticketRes.status).toBe(200);
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    expect(ticket.length).toBeGreaterThan(20);

    // First WS connect succeeds with ticket
    const first = await connectWs(`${wsUrl}?ticket=${encodeURIComponent(ticket)}`, {
      Origin: baseUrl,
    });
    expect(first.statusCode).toBeUndefined();

    // Reusing same ticket fails closed with 403
    const reuse = await connectWs(`${wsUrl}?ticket=${encodeURIComponent(ticket)}`, {
      Origin: baseUrl,
    });
    expect(reuse.statusCode).toBe(403);

    // Resume from 0 returns snapshot
    first.ws.send(JSON.stringify({ type: 'resume', lastSeq: 0, subscriptions: { global: true } }));
    const snap = await nextWsMessage(first.ws);
    expect(snap.type).toBe('snapshot');
    if (snap.type === 'snapshot') {
      expect(Array.isArray(snap.runs)).toBe(true);
      expect(Array.isArray(snap.skills)).toBe(true);
      expect(snap.skills.length).toBe(8);
    }

    // Live event broadcast when appending to DB
    const livePromise = nextWsMessage(first.ws);
    server.db.appendEvent({ kind: 'system', payload: { type: 'ping_test' } }, { immediate: true });
    const live = await livePromise;
    expect(live.type).toBe('event');

    // Append a second event and resume from the first event's seq -> replay_batch
    const secondPromise = nextWsMessage(first.ws);
    server.db.appendEvent(
      { kind: 'system', payload: { type: 'ping_test_2' } },
      { immediate: true },
    );
    const second = await secondPromise;
    expect(second.type).toBe('event');

    if (live.type === 'event') {
      first.ws.send(
        JSON.stringify({
          type: 'resume',
          lastSeq: live.event.seq,
          subscriptions: { global: true },
        }),
      );
      const replay = await nextWsMessage(first.ws);
      expect(replay.type).toBe('replay_batch');
      if (replay.type === 'replay_batch') {
        expect(replay.events.some((e) => e.payload.type === 'ping_test_2')).toBe(true);
      }
    }

    first.ws.close();
  });

  it('supports pairing code creation, exchange, device listing, revocation, and rate limiting', async () => {
    const cookie = await loginCookie();

    const pairRes = await fetch(`${baseUrl}/api/pair/create`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: '127.0.0.1' }),
    });
    expect(pairRes.status).toBe(201);
    const pair = (await pairRes.json()) as {
      code: string;
      url: string;
      qrDataUrl: string;
      expiresAt: number;
    };
    expect(pair.url).toContain('/m/pair#code=');
    expect(pair.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);

    // Exchange once succeeds
    const exRes = await fetch(`${baseUrl}/api/pair/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pair.code, deviceName: 'Test Phone' }),
    });
    expect(exRes.status).toBe(200);
    const exData = (await exRes.json()) as {
      token: string;
      device: { id: string; deviceName: string };
    };
    expect(exData.token.length).toBeGreaterThan(30);
    expect(exData.device.deviceName).toBe('Test Phone');

    // Reusing burned code fails
    const reuseRes = await fetch(`${baseUrl}/api/pair/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pair.code, deviceName: 'Replay Phone' }),
    });
    expect(reuseRes.status).toBe(401);

    // Bearer token authenticates API requests
    const devRepos = await fetch(`${baseUrl}/api/repos`, {
      headers: { Authorization: `Bearer ${exData.token}` },
    });
    expect(devRepos.status).toBe(200);

    // List devices
    const listRes = await fetch(`${baseUrl}/api/devices`, {
      headers: { Cookie: cookie },
    });
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as { devices: Array<{ id: string }> };
    expect(listData.devices.some((d) => d.id === exData.device.id)).toBe(true);

    // Revoke device
    const delRes = await fetch(`${baseUrl}/api/devices/${exData.device.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    expect(delRes.status).toBe(200);

    // Revoked bearer token rejected
    const revokedCheck = await fetch(`${baseUrl}/api/repos`, {
      headers: { Authorization: `Bearer ${exData.token}` },
    });
    expect(revokedCheck.status).toBe(401);

    // Rate limiting: 5 fails/min/IP triggers 429 on 6th attempt
    // (1 fail already recorded above on reuseRes)
    for (let i = 0; i < 4; i++) {
      const r = await fetch(`${baseUrl}/api/pair/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: `bad-code-${i}`, deviceName: 'Attacker' }),
      });
      expect(r.status).toBe(401);
    }
    const limited = await fetch(`${baseUrl}/api/pair/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'bad-code-5', deviceName: 'Attacker' }),
    });
    expect(limited.status).toBe(429);
  });

  it('handles repo add, scan, and .gridstone.json trust hash approval', async () => {
    const cookie = await loginCookie();
    const wsDir = createTempDir('gs-ws-');
    const repoDir = path.join(wsDir, 'sample-app');
    fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify({ name: 'sample-app', scripts: { test: 'vitest run' } }),
    );
    fs.writeFileSync(
      path.join(repoDir, '.gridstone.json'),
      JSON.stringify({
        version: 1,
        displayName: 'Sample App',
        commands: { test: ['pnpm', 'test'] },
      }),
    );

    try {
      const scanRes = await fetch(`${baseUrl}/api/repos/scan`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ parentDir: wsDir }),
      });
      expect(scanRes.status).toBe(200);
      const scanData = (await scanRes.json()) as {
        candidates: Array<{ name: string; path: string }>;
      };
      expect(scanData.candidates.some((c) => c.name === 'sample-app')).toBe(true);

      const addRes = await fetch(`${baseUrl}/api/repos`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: repoDir }),
      });
      expect(addRes.status).toBe(201);
      const added = (await addRes.json()) as {
        repo: { id: string };
        trustStatus: { quarantined: boolean; localHash: string };
      };
      expect(added.trustStatus.quarantined).toBe(true);
      expect(added.trustStatus.localHash.length).toBe(64);

      const trustRes = await fetch(`${baseUrl}/api/repos/${added.repo.id}/trust`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ hash: added.trustStatus.localHash }),
      });
      expect(trustRes.status).toBe(200);
      const trusted = (await trustRes.json()) as {
        trustStatus: { trusted: boolean; quarantined: boolean };
      };
      expect(trusted.trustStatus.trusted).toBe(true);
      expect(trusted.trustStatus.quarantined).toBe(false);
    } finally {
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });

  it('exposes all 9 runtimes, doctor, ping, and validates presets', async () => {
    const cookie = await loginCookie();

    const rtRes = await fetch(`${baseUrl}/api/runtimes`, { headers: { Cookie: cookie } });
    expect(rtRes.status).toBe(200);
    const rtData = (await rtRes.json()) as { runtimes: Array<{ id: string }> };
    expect(rtData.runtimes.length).toBe(9);
    expect(rtData.runtimes.map((r) => r.id)).toContain('mock');

    const pingRes = await fetch(`${baseUrl}/api/runtimes/mock/ping`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(pingRes.status).toBe(200);
    const pingData = (await pingRes.json()) as { ok: boolean; runtimeId: string };
    expect(pingData.ok).toBe(true);
    expect(pingData.runtimeId).toBe('mock');

    const modelsRes = await fetch(`${baseUrl}/api/runtimes/mock/models`, {
      headers: { Cookie: cookie },
    });
    expect(modelsRes.status).toBe(200);
    const modelsData = (await modelsRes.json()) as { models: string[] };
    expect(modelsData.models.length).toBeGreaterThan(0);

    const presetsRes = await fetch(`${baseUrl}/api/presets`, { headers: { Cookie: cookie } });
    expect(presetsRes.status).toBe(200);
    const presetsData = (await presetsRes.json()) as { presets: Array<{ id: string }> };
    const ids = presetsData.presets.map((p) => p.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'full-quest',
        'quick-strike',
        'slayer-task',
        'clue-trail',
        'review-only',
      ]),
    );

    const badShellRes = await fetch(`${baseUrl}/api/presets/validate`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: JSON.stringify({
          version: 1,
          id: 'bad',
          name: 'Bad',
          stages: [{ id: 's1', label: 'Run', kind: 'command', command: 'rm -rf /' }],
        }),
      }),
    });
    expect(badShellRes.status).toBe(400);
  });

  it('runs a mock pipeline through gate approval -> XP event -> fork with different runtime', async () => {
    const cookie = await loginCookie();
    const repoDir = createTempDir('gs-mock-repo-');

    try {
      const addRes = await fetch(`${baseUrl}/api/repos`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: repoDir, name: 'mock-repo' }),
      });
      const { repo } = (await addRes.json()) as { repo: { id: string } };

      // Save a minimal gated preset
      const presetRes = await fetch(`${baseUrl}/api/presets`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'test-gated-mock',
          definition: {
            version: 1,
            id: 'test-gated-mock',
            name: 'Test Gated Mock',
            stages: [
              { id: 'plan', label: 'Plan', kind: 'agent', mode: 'read-only' },
              {
                id: 'approve-plan',
                label: 'Approve Plan',
                kind: 'gate',
                needs: ['plan'],
                gate: { type: 'plan_approval', notify: true },
              },
              { id: 'build', label: 'Build', kind: 'agent', needs: ['approve-plan'] },
            ],
          },
        }),
      });
      expect(presetRes.status).toBe(201);

      // Ironman blocks cloud runtime
      const ironmanBlocked = await fetch(`${baseUrl}/api/runs`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoId: repo.id,
          presetId: 'test-gated-mock',
          runtime: 'claude',
          ironmanMode: 'standard',
          prompt: 'Should be blocked',
        }),
      });
      expect(ironmanBlocked.status).toBe(403);

      // Launch mock run
      const runRes = await fetch(`${baseUrl}/api/runs`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoId: repo.id,
          presetId: 'test-gated-mock',
          runtime: 'mock',
          model: 'mock-fast',
          ironmanMode: 'standard',
          prompt: '[scenario:quick-strike] Add greeting endpoint',
        }),
      });
      expect(runRes.status).toBe(201);
      const { run } = (await runRes.json()) as { run: { id: string } };

      // Wait for plan approval permission to appear
      const pendingPerm = await waitFor(async () => {
        const res = await fetch(`${baseUrl}/api/permissions?status=pending&runId=${run.id}`, {
          headers: { Cookie: cookie },
        });
        const data = (await res.json()) as { permissions: Array<{ id: string; category: string }> };
        return data.permissions[0] ?? false;
      });
      expect(pendingPerm.category).toBe('plan_approval');

      // Approve gate
      const decideRes = await fetch(`${baseUrl}/api/permissions/${pendingPerm.id}/decide`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approve', note: 'Looks solid' }),
      });
      expect(decideRes.status).toBe(200);

      // Wait for run completion
      const completedRun = await waitFor(async () => {
        const res = await fetch(`${baseUrl}/api/runs/${run.id}`, { headers: { Cookie: cookie } });
        const data = (await res.json()) as { run: { status: string } };
        return data.run.status === 'completed' ? data.run : false;
      });
      expect(completedRun.status).toBe('completed');

      // Verify XP event emitted for completed run
      const evRes = await fetch(`${baseUrl}/api/runs/${run.id}/events`, {
        headers: { Cookie: cookie },
      });
      const evData = (await evRes.json()) as { events: Array<{ kind: string }> };
      expect(evData.events.some((e) => e.kind === 'xp')).toBe(true);

      // Fork run with different runtime/model
      const forkRes = await fetch(`${baseUrl}/api/runs/${run.id}/fork`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          checkpointId: 'cp-manual-1',
          runtime: 'ollama',
          model: 'qwen2.5-coder:7b',
          title: 'Forked local run',
        }),
      });
      expect(forkRes.status).toBe(201);
      const forkData = (await forkRes.json()) as {
        run: { id: string; parentRunId: string; runtimeDefault: string; modelDefault: string };
      };
      expect(forkData.run.parentRunId).toBe(run.id);
      expect(forkData.run.runtimeDefault).toBe('ollama');
      expect(forkData.run.modelDefault).toBe('qwen2.5-coder:7b');

      // Cancel forked run cleanly
      await fetch(`${baseUrl}/api/runs/${forkData.run.id}/cancel`, {
        method: 'POST',
        headers: { Cookie: cookie },
      });
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('serves /api/progression/card.svg and seeds demo data cleanly', async () => {
    const cookie = await loginCookie();
    server.orchestrator.seedDemoData();

    const svgRes = await fetch(`${baseUrl}/api/progression/card.svg?handle=alice&theme=dark`, {
      headers: { Cookie: cookie },
    });
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get('content-type')).toContain('image/svg+xml');
    const svg = await svgRes.text();
    expect(svg).toContain('<svg');
    expect(svg).toContain('alice');
    expect(svg).toContain('</svg>');

    const stealthSvgRes = await fetch(
      `${baseUrl}/api/progression/card.svg?handle=alice&stealth=true`,
      { headers: { Cookie: cookie } },
    );
    expect(stealthSvgRes.status).toBe(200);
    expect(await stealthSvgRes.text()).toContain('<svg');

    expect(isTailscaleIpv4('100.100.100.100')).toBe(true);
    expect(isTailscaleIpv4('192.168.1.1')).toBe(false);
    expect(isTailscaleIpv4('10.0.0.1')).toBe(false);

    const costsRes = await fetch(`${baseUrl}/api/costs/summary`, { headers: { Cookie: cookie } });
    expect(costsRes.status).toBe(200);
    const costs = (await costsRes.json()) as { entryCount: number; daily: unknown[] };
    expect(costs.entryCount).toBeGreaterThan(0);
    expect(Array.isArray(costs.daily)).toBe(true);
  });

  it('enforces pairing device scopes (readonly and mobile) on API routes', async () => {
    const cookie = await loginCookie();

    // Readonly device
    const roPair = (await (
      await fetch(`${baseUrl}/api/pair/create`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'readonly' }),
      })
    ).json()) as { code: string };
    const roEx = (await (
      await fetch(`${baseUrl}/api/pair/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: roPair.code, deviceName: 'Observer' }),
      })
    ).json()) as { token: string };

    expect(
      (await fetch(`${baseUrl}/api/repos`, { headers: { Authorization: `Bearer ${roEx.token}` } }))
        .status,
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/settings`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${roEx.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ stealthMode: true }),
        })
      ).status,
    ).toBe(403);

    // Mobile device blocked from admin routes
    const mobPair = (await (
      await fetch(`${baseUrl}/api/pair/create`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'mobile' }),
      })
    ).json()) as { code: string };
    const mobEx = (await (
      await fetch(`${baseUrl}/api/pair/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: mobPair.code, deviceName: 'Phone' }),
      })
    ).json()) as { token: string };

    const mobHeaders = {
      Authorization: `Bearer ${mobEx.token}`,
      'Content-Type': 'application/json',
    };
    expect((await fetch(`${baseUrl}/api/repos`, { headers: mobHeaders })).status).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/settings`, {
          method: 'PATCH',
          headers: mobHeaders,
          body: JSON.stringify({ stealthMode: true }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/pair/create`, {
          method: 'POST',
          headers: mobHeaders,
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/devices/some-id`, {
          method: 'DELETE',
          headers: mobHeaders,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/repos/some-id/trust`, {
          method: 'POST',
          headers: mobHeaders,
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/repos/some-id`, {
          method: 'DELETE',
          headers: mobHeaders,
        })
      ).status,
    ).toBe(403);
  });

  it('prevents X-Real-IP spoofing from bypassing pairing rate limits', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await fetch(`${baseUrl}/api/pair/exchange`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Real-IP': `10.0.0.${i + 1}`,
        },
        body: JSON.stringify({ code: `spoof-bad-${i}`, deviceName: 'Attacker' }),
      });
      expect(r.status).toBe(401);
    }
    const blocked = await fetch(`${baseUrl}/api/pair/exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': '10.0.0.99',
      },
      body: JSON.stringify({ code: 'spoof-bad-6', deviceName: 'Attacker' }),
    });
    expect(blocked.status).toBe(429);
  });

  it('validates exact host:port on Host header and returns 400 on malformed JSON', async () => {
    const cookie = await loginCookie();

    const sendRawHost = (hostHeader: string): Promise<number> =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: server.port,
            path: '/api/health',
            method: 'GET',
            headers: { Host: hostHeader },
          },
          (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode ?? 0));
          },
        );
        req.on('error', reject);
        req.end();
      });

    expect(await sendRawHost(`127.0.0.1:${server.port}`)).toBe(200);
    expect(await sendRawHost(`localhost:${server.port}`)).toBe(200);
    expect(await sendRawHost('localhost:9999')).toBe(403);
    expect(await sendRawHost('127.0.0.1:9999')).toBe(403);

    const badJson = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: '{not-valid-json',
    });
    expect(badJson.status).toBe(400);
  });

  it('prevents downgrading global Ironman Mode via run launch payload', async () => {
    const cookie = await loginCookie();
    const repoDir = createTempDir('gs-ironman-global-');

    try {
      const addRes = await fetch(`${baseUrl}/api/repos`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: repoDir, name: 'iron-repo' }),
      });
      const { repo } = (await addRes.json()) as { repo: { id: string } };

      const settingsRes = await fetch(`${baseUrl}/api/settings`, {
        method: 'PATCH',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ironmanMode: 'hardcore' }),
      });
      expect(settingsRes.status).toBe(200);

      // Trying to pass ironmanMode: 'none' with cloud runtime must still be blocked (403)
      const cloudBlocked = await fetch(`${baseUrl}/api/runs`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoId: repo.id,
          runtime: 'claude',
          ironmanMode: 'none',
          prompt: 'Attempt bypass',
        }),
      });
      expect(cloudBlocked.status).toBe(403);

      // Mock run launched with ironmanMode: 'none' is upgraded to 'hardcore'
      const mockRunRes = await fetch(`${baseUrl}/api/runs`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoId: repo.id,
          runtime: 'mock',
          ironmanMode: 'none',
          prompt: 'Upgrade to hardcore',
        }),
      });
      expect(mockRunRes.status).toBe(201);
      const { run } = (await mockRunRes.json()) as { run: { id: string; ironmanMode: string } };
      expect(run.ironmanMode).toBe('hardcore');
      await server.orchestrator.cancelRun(run.id);
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('cancels a run waiting on pending tool_exec permission without hanging', async () => {
    const customHome = createTempDir('gs-tool-cancel-');
    const repoDir = createTempDir('gs-tool-cancel-repo-');
    const registry = createDefaultRegistry();
    let deniedDecision: string | undefined;

    const toolWaitAdapter: RuntimeAdapter = {
      id: 'mock',
      capabilities: {
        id: 'mock',
        displayName: 'Mock Tool Wait',
        isLocalOnly: true,
        supportsIronmanMode: true,
        supportsStreamingDeltas: true,
        supportsThinkingStream: false,
        supportsSessionResume: false,
        supportsNativeFork: false,
        supportsInteractivePermissions: true,
        permissionTransport: 'in_process',
        supportsMidTurnSteering: false,
        supportsNativeCostUsd: true,
        supportsNativeWorktree: false,
      },
      checkAuth: async () => ({
        runtimeId: 'mock',
        state: 'authenticated',
        warnings: [],
        checkedAt: new Date().toISOString(),
      }),
      healthPing: async () => ({
        runtimeId: 'mock',
        mode: 'control_plane',
        ok: true,
        latencyMs: 1,
        warnings: [],
        checkedAt: new Date().toISOString(),
      }),
      listModels: async () => ['mock-tool'],
      startTurn: async (req) => {
        const events: NormalizedAgentEvent[] = [
          {
            type: 'permission_request',
            timestamp: new Date().toISOString(),
            requestId: 'tool-req-1',
            toolName: 'bash',
            summary: 'Run risky command',
            input: { command: 'echo hi' },
            riskLevel: 'high',
          },
          {
            type: 'turn_complete',
            timestamp: new Date().toISOString(),
            stopReason: 'cancelled',
            durationMs: 1,
          },
        ];
        return {
          turnId: req.turnId,
          events: (async function* () {
            for (const ev of events) yield ev;
          })(),
          respondToPermission: async (d) => {
            deniedDecision = d.decision;
          },
          cancel: async () => {},
        };
      },
    };
    registry.register(toolWaitAdapter);

    const srv = createGridstoneServer({
      homeDir: customHome,
      host: '127.0.0.1',
      port: 0,
      runtimeRegistry: registry,
      manageLockFile: false,
    });
    await srv.start();

    try {
      const repo = srv.orchestrator.addRepo({ path: repoDir, name: 'tool-cancel-repo' });
      srv.orchestrator.savePreset({
        id: 'single-agent-tool-cancel',
        definition: {
          version: 1,
          id: 'single-agent-tool-cancel',
          name: 'Single Agent',
          stages: [{ id: 'work', label: 'Work', kind: 'agent' }],
        },
      });
      const run = await srv.orchestrator.launchRun({
        repoId: repo.id,
        presetId: 'single-agent-tool-cancel',
        runtime: 'mock',
        prompt: 'Trigger tool permission',
      });

      const perm = await waitFor(
        () => srv.orchestrator.listPermissions('pending', run.id)[0] ?? false,
      );
      expect(perm.category).toBe('tool_exec');

      const ok = await srv.orchestrator.cancelRun(run.id, 'aborted test');
      expect(ok).toBe(true);

      const finalRun = await waitFor(() => {
        const detail = srv.orchestrator.getRunDetail(run.id);
        return detail?.run.status === 'cancelled' ? detail.run : false;
      });
      expect(finalRun.status).toBe('cancelled');
      expect(deniedDecision).toBe('deny');
      const updatedPerm = srv.db.getPermission(perm.id);
      expect(updatedPerm?.status).toBe('expired');
    } finally {
      await srv.stop();
      fs.rmSync(customHome, { recursive: true, force: true });
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });
});

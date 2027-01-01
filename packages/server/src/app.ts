import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  RUNTIME_IDS,
  type RuntimeId,
  SecurityError,
  StateDb,
  assertSafePath,
  getGridstoneHome,
  redactSecrets,
  validateLoopbackHost,
} from '@gridstone/core';
import { PipelineValidationError } from '@gridstone/pipeline';
import type { SkillCardTheme } from '@gridstone/progression';
import { IronmanViolationError, type RuntimeRegistry } from '@gridstone/runtimes';
import { getRequestListener } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { type Context, Hono } from 'hono';
import { z } from 'zod';
import {
  type AuthContext,
  AuthManager,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  formatHttpUrl,
  removeDaemonLock,
  writeDaemonLock,
} from './auth.js';
import {
  BadRequestError,
  ConflictError,
  GridstoneOrchestrator,
  NotFoundError,
} from './orchestrator.js';
import { WsHub } from './ws-hub.js';

export const SERVER_VERSION = '0.1.0';

export interface GridstoneServerOptions {
  homeDir?: string;
  dbPath?: string;
  host?: string;
  port?: number;
  localToken?: string;
  staticDir?: string;
  extraHosts?: readonly string[];
  extraOrigins?: readonly string[];
  runtimeRegistry?: RuntimeRegistry;
  seedDemo?: boolean;
  manageLockFile?: boolean;
}

export type GridstoneAppEnv = {
  Variables: {
    auth: AuthContext;
  };
};

export interface GridstoneServerInstance {
  app: Hono<GridstoneAppEnv>;
  auth: AuthManager;
  db: StateDb;
  orchestrator: GridstoneOrchestrator;
  wsHub: WsHub;
  host: string;
  port: number;
  localToken: string;
  start(): Promise<{ host: string; port: number; url: string; localToken: string }>;
  stop(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json',
};

const RuntimeIdSchema = z.enum(RUNTIME_IDS);
const IronmanModeSchema = z.enum(['none', 'standard', 'hardcore']);
const WorktreeModeSchema = z.enum(['git-worktree', 'custom', 'branch-only']);
const ApprovalModeSchema = z.enum(['plan', 'ask', 'accept_edits', 'yolo']);
const RunStatusSchema = z.enum([
  'queued',
  'running',
  'waiting_approval',
  'paused',
  'circuit_open',
  'completed',
  'failed',
  'cancelled',
]);
const PermissionStatusSchema = z.enum(['pending', 'approved', 'denied', 'expired']);
const SlayerStatusSchema = z.enum(['offered', 'active', 'skipped', 'completed', 'abandoned']);
const MOBILE_BLOCKED_PERMISSION_CATEGORIES = new Set([
  'repo_config_trust',
  'pr_merge',
  'budget_override',
  'pii_override',
]);

function getClientIp(c: Context): string {
  // Never trust spoofable X-Real-IP / X-Forwarded-For headers.
  try {
    const info = getConnInfo(c);
    const addr = info?.remote?.address?.trim();
    if (addr) {
      return addr;
    }
  } catch {
    // Direct app.request() calls without a TCP socket fall back to a shared local bucket.
  }
  return 'socket-local';
}

function expandLeadingTilde(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function isMobileRouteAllowed(method: string, reqPath: string): boolean {
  if (method === 'GET' || method === 'HEAD') {
    if (
      reqPath === '/api/health' ||
      reqPath === '/api/repos' ||
      /^\/api\/repos\/[^/]+$/.test(reqPath) ||
      reqPath === '/api/runtimes' ||
      /^\/api\/runtimes\/[^/]+\/models$/.test(reqPath) ||
      reqPath === '/api/presets' ||
      reqPath === '/api/bank-presets' ||
      reqPath === '/api/runs' ||
      /^\/api\/runs\/[^/]+$/.test(reqPath) ||
      /^\/api\/runs\/[^/]+\/(?:events|diff|checkpoints)$/.test(reqPath) ||
      reqPath === '/api/permissions' ||
      reqPath === '/api/costs/summary' ||
      reqPath === '/api/progression/skills' ||
      reqPath === '/api/progression/events' ||
      reqPath === '/api/progression/collection' ||
      reqPath === '/api/progression/slayer' ||
      reqPath === '/api/progression/card.svg' ||
      reqPath === '/api/plugins' ||
      reqPath === '/api/settings' ||
      reqPath === '/api/themes'
    ) {
      return true;
    }
    return false;
  }

  if (method === 'POST') {
    if (
      reqPath === '/api/ws-ticket' ||
      reqPath === '/api/runs' ||
      /^\/api\/runs\/[^/]+\/(?:steer|cancel)$/.test(reqPath) ||
      /^\/api\/permissions\/[^/]+\/decide$/.test(reqPath)
    ) {
      return true;
    }
    return false;
  }

  return false;
}

function parseClampedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function defaultStaticDir(): string | undefined {
  const candidates = [
    path.resolve(process.cwd(), 'packages/web/dist'),
    path.resolve(new URL('../../web/dist', import.meta.url).pathname),
  ];
  return candidates.find((p) => fs.existsSync(path.join(p, 'index.html')));
}

export function createGridstoneServer(
  options: GridstoneServerOptions = {},
): GridstoneServerInstance {
  const homeDir = options.homeDir ? path.resolve(options.homeDir) : getGridstoneHome();
  const dbPath = options.dbPath ?? path.join(homeDir, 'state.db');
  fs.mkdirSync(homeDir, { recursive: true, mode: 0o700 });

  const db = new StateDb(dbPath);
  const host = options.host ?? '127.0.0.1';
  let boundPort = options.port ?? 4370;

  const auth = new AuthManager({
    db,
    localToken: options.localToken,
    host,
    port: boundPort,
    extraHosts: options.extraHosts,
    extraOrigins: options.extraOrigins,
  });

  const orchestrator = new GridstoneOrchestrator({
    db,
    homeDir,
    runtimeRegistry: options.runtimeRegistry,
  });

  if (options.seedDemo) {
    orchestrator.seedDemoData();
  }

  const wsHub = new WsHub({
    auth,
    db,
    getSnapshotExtras: () => ({
      skills: orchestrator.getSkillsProgress(),
      activeSlayerTasks: orchestrator.listSlayerTasks('active'),
    }),
  });

  const staticDir = options.staticDir ?? defaultStaticDir();
  const app = new Hono<GridstoneAppEnv>();

  // ---------------------------------------------------------------------------
  // Global Security Headers & Host/Origin Protection
  // ---------------------------------------------------------------------------

  app.use('*', async (c, next) => {
    // Fail closed when Host header is missing or invalid (DNS rebinding defense).
    const hostHeader = c.req.header('host');
    if (!hostHeader || !auth.validateHostHeader(hostHeader)) {
      return c.json({ error: 'Forbidden host header', code: 'INVALID_HOST' }, 403);
    }

    const originHeader = c.req.header('origin');
    const reqPath = c.req.path;
    if (
      originHeader &&
      (reqPath.startsWith('/api/') || reqPath.startsWith('/auth/')) &&
      !auth.validateOriginHeader(originHeader)
    ) {
      return c.json({ error: 'Forbidden origin', code: 'INVALID_ORIGIN' }, 403);
    }

    await next();

    c.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
  });

  // Error handler with secret redaction
  app.onError((err, c) => {
    if (err instanceof IronmanViolationError) {
      return c.json({ error: redactSecrets(err.message), code: 'IRONMAN_VIOLATION' }, 403);
    }
    if (err instanceof BadRequestError) {
      return c.json({ error: redactSecrets(err.message), code: err.code }, 400);
    }
    if (err instanceof NotFoundError) {
      return c.json({ error: redactSecrets(err.message), code: err.code }, 404);
    }
    if (err instanceof ConflictError) {
      return c.json({ error: redactSecrets(err.message), code: err.code }, 409);
    }
    if (err instanceof SecurityError) {
      return c.json({ error: redactSecrets(err.message), code: err.code }, 400);
    }
    if (err instanceof PipelineValidationError) {
      return c.json(
        {
          error: redactSecrets(err.message),
          code: err.code,
          details: err.details,
        },
        400,
      );
    }
    if (err instanceof SyntaxError) {
      return c.json({ error: 'Malformed JSON request body', code: 'INVALID_JSON' }, 400);
    }
    if (err instanceof z.ZodError) {
      return c.json(
        {
          error: 'Validation error',
          code: 'VALIDATION_ERROR',
          details: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
        },
        400,
      );
    }
    const message = redactSecrets(err.message || 'Internal server error');
    return c.json({ error: message, code: 'INTERNAL_ERROR' }, 500);
  });

  // ---------------------------------------------------------------------------
  // Public Health & Auth Exchange Routes
  // ---------------------------------------------------------------------------

  app.get('/api/health', (c) => {
    return c.json({ ok: true, version: SERVER_VERSION });
  });

  app.get('/auth/local', (c) => {
    const token = c.req.query('token') ?? '';
    const sessionToken = auth.createSessionFromLocalToken(token);
    if (!sessionToken) {
      return c.json({ error: 'Invalid local token', code: 'UNAUTHORIZED' }, 401);
    }
    c.header('Set-Cookie', buildSessionCookieHeader(sessionToken));
    return c.redirect('/', 302);
  });

  app.post('/auth/local', async (c) => {
    const body = z.object({ token: z.string().min(1) }).parse(await c.req.json());
    const sessionToken = auth.createSessionFromLocalToken(body.token);
    if (!sessionToken) {
      return c.json({ error: 'Invalid local token', code: 'UNAUTHORIZED' }, 401);
    }
    c.header('Set-Cookie', buildSessionCookieHeader(sessionToken));
    return c.json({ ok: true });
  });

  app.post('/auth/logout', (c) => {
    auth.logoutSession(c.req.header('cookie'));
    c.header('Set-Cookie', buildClearSessionCookieHeader());
    return c.json({ ok: true });
  });

  app.post('/api/pair/exchange', async (c) => {
    const body = z
      .object({
        code: z.string().min(1),
        deviceName: z.string().min(1).max(80).default('Mobile Device'),
      })
      .parse(await c.req.json());
    const clientIp = getClientIp(c);
    const result = auth.exchangePairingCode({
      code: body.code,
      deviceName: body.deviceName,
      clientIp,
    });
    if (!result.ok) {
      return c.json(
        { error: result.error, code: result.status === 429 ? 'RATE_LIMITED' : 'UNAUTHORIZED' },
        result.status,
      );
    }
    return c.json(result.data, 200);
  });

  // ---------------------------------------------------------------------------
  // Auth Middleware for All Remaining /api/* Routes
  // ---------------------------------------------------------------------------

  app.use('/api/*', async (c, next) => {
    if (c.req.path === '/api/health' || c.req.path === '/api/pair/exchange') {
      await next();
      return;
    }
    const authCtx = auth.authenticateRequest({
      cookieHeader: c.req.header('cookie'),
      authorizationHeader: c.req.header('authorization'),
      clientIp: getClientIp(c),
    });
    if (!authCtx) {
      return c.json({ error: 'Authentication required', code: 'UNAUTHORIZED' }, 401);
    }
    c.set('auth', authCtx);

    const method = c.req.method.toUpperCase();
    if (authCtx.scope === 'readonly' && method !== 'GET' && method !== 'HEAD') {
      return c.json(
        { error: 'Read-only token cannot perform mutating requests', code: 'FORBIDDEN_SCOPE' },
        403,
      );
    }
    if (authCtx.scope === 'mobile' && !isMobileRouteAllowed(method, c.req.path)) {
      return c.json(
        {
          error: 'Mobile token is not permitted to access this endpoint',
          code: 'FORBIDDEN_SCOPE',
        },
        403,
      );
    }

    await next();
  });

  // ---------------------------------------------------------------------------
  // Pairing, Devices & WS Ticket
  // ---------------------------------------------------------------------------

  app.post('/api/pair/create', async (c) => {
    const rawBody = await c.req.text();
    const parsed = rawBody
      ? z
          .object({
            ip: z
              .string()
              .min(1)
              .refine((v) => net.isIP(v) !== 0, 'Must be a valid IPv4 or IPv6 address')
              .optional(),
            scope: z.enum(['mobile', 'cli', 'readonly']).optional(),
          })
          .parse(JSON.parse(rawBody))
      : {};
    const result = await auth.createPairingCode({
      ip: parsed.ip,
      port: boundPort,
      scope: parsed.scope ?? 'mobile',
    });
    return c.json(result, 201);
  });

  app.get('/api/devices', (c) => {
    return c.json({ devices: auth.listDevices() });
  });

  app.delete('/api/devices/:id', (c) => {
    const deviceId = c.req.param('id');
    const revoked = auth.revokeDevice(deviceId);
    if (!revoked) {
      return c.json({ error: 'Device not found', code: 'NOT_FOUND' }, 404);
    }
    wsHub.disconnectDevice(deviceId);
    return c.json({ ok: true });
  });

  app.post('/api/ws-ticket', (c) => {
    const authCtx = c.get('auth');
    if (!authCtx) {
      return c.json({ error: 'Authentication required', code: 'UNAUTHORIZED' }, 401);
    }
    const ticket = auth.mintWsTicket(authCtx);
    return c.json(ticket);
  });

  // ---------------------------------------------------------------------------
  // Repositories
  // ---------------------------------------------------------------------------

  app.get('/api/repos', (c) => {
    const includeArchived = c.req.query('archived') === 'true';
    const repos = orchestrator.listRepos(includeArchived).map((repo) => ({
      ...repo,
      trustStatus: orchestrator.getRepoTrustStatus(repo.id),
    }));
    return c.json({ repos });
  });

  app.post('/api/repos', async (c) => {
    const body = z
      .object({
        path: z.string().min(1),
        name: z.string().min(1).max(120).optional(),
        defaultBranch: z.string().min(1).max(120).optional(),
        runtime: RuntimeIdSchema.optional(),
        model: z.string().min(1).max(120).optional(),
        budgetUsd: z.number().nonnegative().optional(),
        worktreeMode: WorktreeModeSchema.optional(),
        commands: z.record(z.string(), z.array(z.string().min(1)).min(1)).optional(),
      })
      .parse(await c.req.json());
    const repo = orchestrator.addRepo(body);
    return c.json({ repo, trustStatus: orchestrator.getRepoTrustStatus(repo.id) }, 201);
  });

  app.post('/api/repos/preview', async (c) => {
    const body = z
      .object({
        path: z.string().min(1),
      })
      .parse(await c.req.json());
    const preview = orchestrator.previewRepo(body.path);
    return c.json(preview);
  });

  app.post('/api/repos/scan', async (c) => {
    const body = z
      .object({
        parentDir: z.string().min(1),
        maxDepth: z.number().int().min(1).max(4).optional(),
      })
      .parse(await c.req.json());
    const candidates = orchestrator.scanRepos(
      expandLeadingTilde(body.parentDir),
      body.maxDepth ?? 2,
    );
    return c.json({ candidates });
  });

  app.post('/api/repos/clone', async (c) => {
    const body = z
      .object({
        url: z.string().min(1),
        targetParent: z.string().min(1),
        folderName: z.string().min(1).max(120).optional(),
      })
      .parse(await c.req.json());
    const repo = await orchestrator.cloneRepo(body.url, body.targetParent, body.folderName);
    return c.json({ repo, trustStatus: orchestrator.getRepoTrustStatus(repo.id) }, 201);
  });

  app.get('/api/repos/:id', (c) => {
    const repo = orchestrator.getRepo(c.req.param('id'));
    if (!repo) return c.json({ error: 'Repo not found', code: 'NOT_FOUND' }, 404);
    return c.json({ repo, trustStatus: orchestrator.getRepoTrustStatus(repo.id) });
  });

  app.patch('/api/repos/:id', async (c) => {
    const body = z
      .object({
        name: z.string().min(1).max(120).optional(),
        defaultBranch: z.string().min(1).max(120).optional(),
        archived: z.boolean().optional(),
        configOverride: z
          .object({
            runtime: RuntimeIdSchema.optional(),
            model: z.string().min(1).max(120).optional(),
            budgetUsd: z.number().nonnegative().optional(),
            worktreeMode: WorktreeModeSchema.optional(),
            commands: z.record(z.string(), z.array(z.string().min(1)).min(1)).optional(),
          })
          .optional(),
      })
      .parse(await c.req.json());
    const repo = orchestrator.updateRepo(c.req.param('id'), body);
    if (!repo) return c.json({ error: 'Repo not found', code: 'NOT_FOUND' }, 404);
    return c.json({ repo, trustStatus: orchestrator.getRepoTrustStatus(repo.id) });
  });

  app.delete('/api/repos/:id', (c) => {
    const ok = orchestrator.deleteRepo(c.req.param('id'));
    if (!ok) return c.json({ error: 'Repo not found', code: 'NOT_FOUND' }, 404);
    return c.json({ ok: true });
  });

  app.post('/api/repos/:id/trust', async (c) => {
    const raw = await c.req.text();
    const body = raw
      ? z.object({ hash: z.string().length(64).optional() }).parse(JSON.parse(raw))
      : {};
    const repo = orchestrator.trustRepo(c.req.param('id'), body.hash);
    if (!repo) return c.json({ error: 'Repo not found', code: 'NOT_FOUND' }, 404);
    return c.json({ repo, trustStatus: orchestrator.getRepoTrustStatus(repo.id) });
  });

  // ---------------------------------------------------------------------------
  // Runtimes
  // ---------------------------------------------------------------------------

  app.get('/api/runtimes', (c) => {
    return c.json({ runtimes: orchestrator.listRuntimeMetadata() });
  });

  app.get('/api/runtimes/doctor', async (c) => {
    const ping = c.req.query('ping') === 'true';
    const pingMode =
      c.req.query('mode') === 'minimal_inference' ? 'minimal_inference' : 'control_plane';
    const redact = c.req.query('redact') !== 'false';
    const report = await orchestrator.runRuntimesDoctor({ ping, pingMode, redact });
    return c.json(report);
  });

  app.post('/api/runtimes/:id/ping', async (c) => {
    const parsedId = RuntimeIdSchema.safeParse(c.req.param('id'));
    if (!parsedId.success) {
      return c.json({ error: 'Unknown runtime id', code: 'NOT_FOUND' }, 404);
    }
    const raw = await c.req.text();
    const body = raw
      ? z
          .object({ mode: z.enum(['control_plane', 'minimal_inference']).optional() })
          .parse(JSON.parse(raw))
      : {};
    const result = await orchestrator.pingRuntime(
      parsedId.data as RuntimeId,
      body.mode ?? 'control_plane',
    );
    return c.json(result);
  });

  app.get('/api/runtimes/:id/models', async (c) => {
    const parsedId = RuntimeIdSchema.safeParse(c.req.param('id'));
    if (!parsedId.success) {
      return c.json({ error: 'Unknown runtime id', code: 'NOT_FOUND' }, 404);
    }
    const models = await orchestrator.listRuntimeModels(parsedId.data as RuntimeId);
    return c.json({ runtimeId: parsedId.data, models });
  });

  // ---------------------------------------------------------------------------
  // Presets & Bank Presets
  // ---------------------------------------------------------------------------

  app.get('/api/presets', (c) => {
    const repoId = c.req.query('repoId');
    return c.json({ presets: orchestrator.listPresets(repoId) });
  });

  app.post('/api/presets/validate', async (c) => {
    const body = z
      .object({
        source: z.string().min(1),
        format: z.enum(['yaml', 'json', 'auto']).optional(),
      })
      .parse(await c.req.json());
    const result = orchestrator.validatePresetSource(body.source, body.format ?? 'auto');
    return c.json(result);
  });

  app.post('/api/presets', async (c) => {
    const body = z
      .object({
        id: z.string().min(1).max(128).optional(),
        name: z.string().min(1).max(120).optional(),
        description: z.string().max(500).optional(),
        source: z.enum(['global', 'repo']).optional(),
        repoId: z.string().nullable().optional(),
        definitionYaml: z.string().min(1).optional(),
        definition: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(await c.req.json());
    if (!body.definitionYaml && !body.definition) {
      return c.json(
        { error: 'Provide definitionYaml or definition', code: 'VALIDATION_ERROR' },
        400,
      );
    }
    const preset = orchestrator.savePreset({
      id: body.id,
      name: body.name,
      description: body.description,
      source: body.source,
      repoId: body.repoId,
      definitionYaml: body.definitionYaml,
      definition: body.definition as any,
    });
    return c.json({ preset }, 201);
  });

  app.put('/api/presets/:id', async (c) => {
    const body = z
      .object({
        name: z.string().min(1).max(120).optional(),
        description: z.string().max(500).optional(),
        definitionYaml: z.string().min(1).optional(),
        definition: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(await c.req.json());
    const preset = orchestrator.savePreset({
      id: c.req.param('id'),
      name: body.name,
      description: body.description,
      definitionYaml: body.definitionYaml,
      definition: body.definition as any,
    });
    return c.json({ preset });
  });

  app.delete('/api/presets/:id', (c) => {
    const ok = orchestrator.deletePreset(c.req.param('id'));
    if (!ok) return c.json({ error: 'Preset not found', code: 'NOT_FOUND' }, 404);
    return c.json({ ok: true });
  });

  app.get('/api/bank-presets', (c) => {
    const repoId = c.req.query('repoId');
    return c.json({ bankPresets: orchestrator.listBankPresets(repoId) });
  });

  app.post('/api/bank-presets', async (c) => {
    const body = z
      .object({
        id: z.string().min(1).max(128).optional(),
        name: z.string().min(1).max(120),
        description: z.string().max(500).optional(),
        repoId: z.string().nullable().optional(),
        runtime: RuntimeIdSchema,
        model: z.string().nullable().optional(),
        pipelinePresetId: z.string().min(1),
        skills: z.array(z.string().min(1)).optional(),
        worktreeMode: WorktreeModeSchema.optional(),
        ironmanMode: IronmanModeSchema.optional(),
        approvalMode: ApprovalModeSchema.optional(),
        budgetUsd: z.number().nonnegative().nullable().optional(),
      })
      .parse(await c.req.json());
    const bankPreset = orchestrator.saveBankPreset(body);
    return c.json({ bankPreset }, 201);
  });

  app.delete('/api/bank-presets/:id', (c) => {
    const ok = orchestrator.deleteBankPreset(c.req.param('id'));
    if (!ok) return c.json({ error: 'Bank preset not found', code: 'NOT_FOUND' }, 404);
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Runs
  // ---------------------------------------------------------------------------

  app.get('/api/runs', (c) => {
    const repoId = c.req.query('repoId');
    const rawStatus = c.req.query('status');
    const status = rawStatus ? RunStatusSchema.parse(rawStatus) : undefined;
    const limit = parseClampedInt(c.req.query('limit'), 100, 1, 1000);
    return c.json({ runs: orchestrator.listRuns({ repoId, status, limit }) });
  });

  app.post('/api/runs', async (c) => {
    const authCtx = c.get('auth');
    const body = z
      .object({
        repoId: z.string().min(1),
        presetId: z.string().min(1).optional(),
        bankPresetId: z.string().min(1).optional(),
        title: z.string().max(200).optional(),
        prompt: z.string().min(1),
        runtime: RuntimeIdSchema.optional(),
        model: z.string().min(1).optional(),
        approvalMode: ApprovalModeSchema.optional(),
        worktreeMode: WorktreeModeSchema.optional(),
        ironmanMode: IronmanModeSchema.optional(),
        budgetUsd: z.number().nonnegative().optional(),
        changedFiles: z.array(z.string()).optional(),
        artifacts: z.array(z.string()).optional(),
      })
      .parse(await c.req.json());
    if (
      authCtx.scope === 'mobile' &&
      (body.approvalMode === 'yolo' ||
        body.bankPresetId !== undefined ||
        body.changedFiles !== undefined ||
        body.artifacts !== undefined ||
        body.runtime !== undefined ||
        body.model !== undefined ||
        body.budgetUsd !== undefined ||
        body.worktreeMode !== undefined)
    ) {
      return c.json(
        {
          error: 'Mobile token cannot override runtime, approval, budget, or artifact inputs',
          code: 'FORBIDDEN_SCOPE',
        },
        403,
      );
    }
    const run = await orchestrator.launchRun(body);
    return c.json({ run, stages: db.listStagesForRun(run.id) }, 201);
  });

  app.get('/api/runs/:id', (c) => {
    const detail = orchestrator.getRunDetail(c.req.param('id'));
    if (!detail) return c.json({ error: 'Run not found', code: 'NOT_FOUND' }, 404);
    return c.json(detail);
  });

  app.get('/api/runs/:id/events', (c) => {
    const afterSeq = parseClampedInt(c.req.query('afterSeq'), 0, 0, Number.MAX_SAFE_INTEGER);
    const limit = parseClampedInt(c.req.query('limit'), 500, 1, 5000);
    db.flushEvents();
    const events = db.getEventsAfter(afterSeq, limit, c.req.param('id'));
    return c.json({ events, latestSeq: db.getLatestSeq() });
  });

  app.get('/api/runs/:id/diff', async (c) => {
    const diff = await orchestrator.getRunDiff(c.req.param('id'));
    return c.json(diff);
  });

  app.get('/api/runs/:id/checkpoints', (c) => {
    return c.json({ checkpoints: db.listCheckpointsForRun(c.req.param('id')) });
  });

  app.post('/api/runs/:id/steer', async (c) => {
    const body = z
      .object({
        message: z.string().min(1).max(4000),
        stageId: z.string().min(1).optional(),
      })
      .parse(await c.req.json());
    const ok = await orchestrator.steerRun(c.req.param('id'), body.message, body.stageId);
    return c.json({ ok });
  });

  app.post('/api/runs/:id/cancel', async (c) => {
    const raw = await c.req.text();
    const body = raw
      ? z.object({ reason: z.string().max(400).optional() }).parse(JSON.parse(raw))
      : {};
    const ok = await orchestrator.cancelRun(c.req.param('id'), body.reason);
    return c.json({ ok });
  });

  app.post('/api/runs/:id/rewind', async (c) => {
    const body = z.object({ checkpointId: z.string().min(1) }).parse(await c.req.json());
    const result = await orchestrator.rewindRun(c.req.param('id'), body.checkpointId);
    return c.json({ ok: true, result });
  });

  app.post('/api/runs/:id/fork', async (c) => {
    const body = z
      .object({
        checkpointId: z.string().min(1),
        runtime: RuntimeIdSchema.optional(),
        model: z.string().min(1).optional(),
        prompt: z.string().min(1).optional(),
        title: z.string().max(200).optional(),
      })
      .parse(await c.req.json());
    const child = await orchestrator.forkRun(c.req.param('id'), body);
    return c.json({ run: child, stages: db.listStagesForRun(child.id) }, 201);
  });

  // ---------------------------------------------------------------------------
  // Permissions
  // ---------------------------------------------------------------------------

  app.get('/api/permissions', (c) => {
    const rawStatus = c.req.query('status');
    const status = rawStatus ? PermissionStatusSchema.parse(rawStatus) : undefined;
    const runId = c.req.query('runId');
    return c.json({
      permissions: orchestrator.listPermissions(status, runId || undefined),
    });
  });

  app.post('/api/permissions/:id/decide', async (c) => {
    const authCtx = c.get('auth');
    const permId = c.req.param('id');
    const body = z
      .object({
        decision: z.enum(['approve', 'allow_once', 'allow_session', 'deny']),
        note: z.string().max(1000).optional(),
        decidedBy: z.string().max(80).optional(),
      })
      .parse(await c.req.json());
    const existing = db.getPermission(permId);
    if (!existing) {
      return c.json({ error: 'Permission not found', code: 'NOT_FOUND' }, 404);
    }
    if (authCtx.scope === 'mobile' && MOBILE_BLOCKED_PERMISSION_CATEGORIES.has(existing.category)) {
      return c.json(
        {
          error: `Mobile token is not permitted to decide "${existing.category}" permissions`,
          code: 'FORBIDDEN_SCOPE',
        },
        403,
      );
    }
    const permission = orchestrator.decidePermission(
      permId,
      body.decision,
      body.note,
      body.decidedBy ?? 'user',
    );
    if (!permission) {
      return c.json({ error: 'Permission not found', code: 'NOT_FOUND' }, 404);
    }
    return c.json({ permission });
  });

  // ---------------------------------------------------------------------------
  // Costs
  // ---------------------------------------------------------------------------

  app.get('/api/costs/summary', (c) => {
    const repoId = c.req.query('repoId');
    const runtimeParam = c.req.query('runtime');
    const sinceTs = c.req.query('sinceTs') ? Number(c.req.query('sinceTs')) : undefined;
    const parsedRuntime = runtimeParam ? RuntimeIdSchema.safeParse(runtimeParam) : null;
    const summary = orchestrator.getCostsSummary({
      repoId: repoId || undefined,
      runtime: parsedRuntime?.success ? parsedRuntime.data : undefined,
      sinceTs: Number.isFinite(sinceTs) ? sinceTs : undefined,
    });
    return c.json(summary);
  });

  // ---------------------------------------------------------------------------
  // Progression
  // ---------------------------------------------------------------------------

  app.get('/api/progression/skills', (c) => {
    return c.json({
      skills: orchestrator.getSkillsProgress(),
      totalLevel: orchestrator.getSkillsProgress().reduce((sum, s) => sum + s.level, 0),
      totalXp: orchestrator.getSkillsProgress().reduce((sum, s) => sum + s.xp, 0),
      ironman: orchestrator.ironman.getState(),
    });
  });

  app.get('/api/progression/events', (c) => {
    const limit = parseClampedInt(c.req.query('limit'), 100, 1, 500);
    const runId = c.req.query('runId');
    return c.json({ events: orchestrator.listXpEvents({ limit, runId: runId || undefined }) });
  });

  app.get('/api/progression/collection', (c) => {
    return c.json(orchestrator.getCollectionLog());
  });

  app.get('/api/progression/slayer', (c) => {
    const rawStatus = c.req.query('status');
    const status = rawStatus ? SlayerStatusSchema.parse(rawStatus) : undefined;
    return c.json({
      tasks: orchestrator.listSlayerTasks(status),
      streak: orchestrator.slayer.getStreak(),
    });
  });

  app.post('/api/progression/slayer', async (c) => {
    const body = z
      .object({
        repoId: z.string().min(1),
        title: z.string().min(1).max(200),
        sourceRef: z.string().max(120).nullable().optional(),
        difficulty: z.enum(['easy', 'medium', 'hard', 'boss']).default('medium'),
        targetCount: z.number().int().positive().optional(),
        rewardXp: z.number().int().positive().optional(),
      })
      .parse(await c.req.json());
    const task = orchestrator.createSlayerTask(body);
    return c.json({ task }, 201);
  });

  app.post('/api/progression/slayer/:id/:action', (c) => {
    const action = c.req.param('action');
    if (
      action !== 'accept' &&
      action !== 'defer' &&
      action !== 'complete' &&
      action !== 'abandon'
    ) {
      return c.json({ error: 'Invalid slayer action', code: 'VALIDATION_ERROR' }, 400);
    }
    const task = orchestrator.transitionSlayerTask(c.req.param('id'), action);
    if (!task) return c.json({ error: 'Slayer task not found', code: 'NOT_FOUND' }, 404);
    return c.json({ task });
  });

  app.post('/api/progression/clue', async (c) => {
    const body = z
      .object({
        id: z.string().min(1).optional(),
        title: z.string().min(1).max(200),
        tier: z.enum(['easy', 'medium', 'hard', 'master']).default('medium'),
      })
      .parse(await c.req.json());
    const trail = orchestrator.startClueTrail(body);
    return c.json({ trail }, 201);
  });

  app.post('/api/progression/clue/:id/advance', async (c) => {
    const body = z
      .object({
        note: z.string().min(1).max(2000),
        verifiedRootCause: z.string().max(1000).optional(),
        approveFix: z.boolean().optional(),
      })
      .parse(await c.req.json());
    const result = orchestrator.advanceClueTrail(c.req.param('id'), body);
    return c.json(result, result.ok ? 200 : 400);
  });

  app.get('/api/progression/card.svg', (c) => {
    const rawHandle = (c.req.query('handle') ?? 'engineer').trim();
    const handle = rawHandle.slice(0, 64) || 'engineer';
    const rawTheme = c.req.query('theme');
    const theme: SkillCardTheme | undefined =
      rawTheme === 'dark' || rawTheme === 'light' || rawTheme === 'stealth' ? rawTheme : undefined;
    const rawStealth = c.req.query('stealth');
    const stealth =
      rawStealth === 'true' || rawStealth === '1'
        ? true
        : rawStealth === 'false' || rawStealth === '0'
          ? false
          : undefined;
    const svg = orchestrator.renderProgressionCardSvg({ handle, theme, stealth });
    return new Response(svg, {
      status: 200,
      headers: {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });
  });

  // ---------------------------------------------------------------------------
  // Plugins, Settings & Themes
  // ---------------------------------------------------------------------------

  app.get('/api/plugins', (c) => {
    return c.json({ plugins: orchestrator.listPlugins() });
  });

  app.patch('/api/plugins/:id', async (c) => {
    const body = z
      .object({
        enabled: z.boolean().optional(),
        settings: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(await c.req.json());
    const plugin = orchestrator.updatePlugin(c.req.param('id'), body);
    if (!plugin) return c.json({ error: 'Plugin not found', code: 'NOT_FOUND' }, 404);
    return c.json({ plugin });
  });

  app.get('/api/settings', (c) => {
    return c.json({ settings: orchestrator.getSettings() });
  });

  app.patch('/api/settings', async (c) => {
    const loopbackUrlSchema = z.string().superRefine((value, ctx) => {
      if (!value) return;
      try {
        validateLoopbackHost(value);
      } catch (err) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            err instanceof Error
              ? err.message
              : 'URL must be an HTTP(S) loopback address (127.0.0.1, ::1, or localhost)',
        });
      }
    });
    const body = z
      .object({
        theme: z.string().min(1).max(64).optional(),
        stealthMode: z.boolean().optional(),
        stealthTheme: z.string().min(1).max(64).optional(),
        stealthRecordLedger: z.boolean().optional(),
        ironmanMode: IronmanModeSchema.optional(),
        dailyBudgetUsd: z.number().nonnegative().optional(),
        logRetentionDays: z.number().int().min(1).max(365).optional(),
        localOpenAiUrl: loopbackUrlSchema.optional(),
        ollamaHost: loopbackUrlSchema.optional(),
        enabledPlugins: z.record(z.string(), z.boolean()).optional(),
        notifications: z
          .object({
            desktop: z.boolean().optional(),
            webPush: z.boolean().optional(),
            audioChimes: z.boolean().optional(),
          })
          .optional(),
      })
      .parse(await c.req.json());
    const settings = orchestrator.updateSettings(body as any);
    return c.json({ settings });
  });

  app.get('/api/themes', (c) => {
    return c.json({ themes: orchestrator.listThemes() });
  });

  // ---------------------------------------------------------------------------
  // Interactive Demo Seeding (admin/local/cli only)
  // ---------------------------------------------------------------------------

  app.post('/api/demo/seed', (c) => {
    const authCtx = c.get('auth');
    if (authCtx.scope === 'readonly' || authCtx.scope === 'mobile') {
      return c.json(
        {
          error: 'Only admin, local, or CLI tokens may seed demo data',
          code: 'FORBIDDEN_SCOPE',
        },
        403,
      );
    }
    const seeded = orchestrator.seedDemoData();
    return c.json({
      ok: true,
      repos: seeded.repos.length,
      runs: seeded.runs.length,
      bankPresets: seeded.bankPresets.length,
    });
  });

  // ---------------------------------------------------------------------------
  // Static SPA File Serving (packages/web/dist)
  // ---------------------------------------------------------------------------

  app.get('*', (c) => {
    if (c.req.path.startsWith('/api/') || c.req.path.startsWith('/auth/')) {
      return c.json({ error: 'Not found', code: 'NOT_FOUND' }, 404);
    }
    if (!staticDir || !fs.existsSync(staticDir)) {
      return c.text('Gridstone daemon is running. Build @gridstone/web to serve the UI.', 200);
    }

    const rawReqPath = c.req.path === '/' ? 'index.html' : c.req.path.replace(/^\/+/, '');
    let reqPath: string;
    try {
      reqPath = decodeURIComponent(rawReqPath);
    } catch {
      return c.json({ error: 'Malformed request path', code: 'BAD_REQUEST' }, 400);
    }
    try {
      const safeFile = assertSafePath(staticDir, reqPath);
      if (fs.existsSync(safeFile) && fs.statSync(safeFile).isFile()) {
        const ext = path.extname(safeFile).toLowerCase();
        const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
        const isImmutableAsset = c.req.path.startsWith('/assets/');
        const data = fs.readFileSync(safeFile);
        return new Response(data, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Cache-Control': isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
          },
        });
      }
    } catch (err) {
      if (err instanceof SecurityError) {
        return c.json({ error: 'Forbidden path', code: err.code }, 403);
      }
      // Fall through to SPA fallback for non-security errors.
    }

    const indexPath = path.join(staticDir, 'index.html');
    if (fs.existsSync(indexPath)) {
      const html = fs.readFileSync(indexPath, 'utf8');
      return new Response(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        },
      });
    }

    return c.text('Not found', 404);
  });

  // ---------------------------------------------------------------------------
  // HTTP Server + WS Hub Lifecycle
  // ---------------------------------------------------------------------------

  let httpServer: http.Server | null = null;
  let lockWritten = false;

  const instance: GridstoneServerInstance = {
    app,
    auth,
    db,
    orchestrator,
    wsHub,
    host,
    get port() {
      return boundPort;
    },
    localToken: auth.localToken,

    async start() {
      if (httpServer) {
        return {
          host,
          port: boundPort,
          url: formatHttpUrl(host, boundPort),
          localToken: auth.localToken,
        };
      }

      const listener = getRequestListener(app.fetch);
      httpServer = http.createServer(listener);
      wsHub.attach(httpServer);

      await new Promise<void>((resolve, reject) => {
        httpServer!.once('error', reject);
        httpServer!.listen(boundPort, host, () => {
          httpServer!.removeListener('error', reject);
          resolve();
        });
      });

      const addr = httpServer.address();
      if (addr && typeof addr !== 'string') {
        boundPort = addr.port;
      }
      auth.updateBindAddress(host, boundPort);

      if (options.manageLockFile !== false) {
        writeDaemonLock(homeDir, {
          pid: process.pid,
          port: boundPort,
          host,
          token: auth.localToken,
          startedAt: new Date().toISOString(),
        });
        lockWritten = true;
      }

      return {
        host,
        port: boundPort,
        url: formatHttpUrl(host, boundPort),
        localToken: auth.localToken,
      };
    },

    async stop() {
      await wsHub.close();
      await orchestrator.stopAll();
      if (httpServer) {
        const srv = httpServer;
        httpServer = null;
        srv.closeIdleConnections?.();
        const drainTimer = setTimeout(() => {
          srv.closeAllConnections?.();
        }, 500);
        drainTimer.unref();
        await new Promise<void>((resolve) => {
          srv.close(() => {
            clearTimeout(drainTimer);
            resolve();
          });
        });
      }
      if (lockWritten) {
        removeDaemonLock(homeDir, process.pid);
        lockWritten = false;
      }
      db.close();
    },
  };

  return instance;
}

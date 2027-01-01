import type http from 'node:http';
import type { Socket } from 'node:net';
import type { EventRecord, StateDb, WsServerMessage } from '@gridstone/core';
import type { SkillProgress, SlayerTask } from '@gridstone/core';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import type { AuthContext, AuthManager } from './auth.js';

export const WS_PATH = '/ws';
export const WS_REPLAY_GAP_LIMIT = 5000;
export const WS_HEARTBEAT_INTERVAL_MS = 20_000;
export const WS_MAX_BUFFERED_BYTES = 2 * 1024 * 1024;

const WsClientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pong') }),
  z.object({
    type: z.literal('resume'),
    lastSeq: z.number().finite().nonnegative().optional(),
    subscriptions: z
      .object({
        global: z.boolean().optional(),
        runIds: z.array(z.string().min(1).max(128)).max(500).optional(),
      })
      .optional(),
  }),
]);

interface ClientSubscription {
  global: boolean;
  runIds: Set<string>;
}

interface ConnectedClient {
  ws: WebSocket;
  auth: AuthContext;
  subscription: ClientSubscription;
  alive: boolean;
  resumed: boolean;
}

export interface WsHubOptions {
  auth: AuthManager;
  db: StateDb;
  getSnapshotExtras: () => {
    skills: SkillProgress[];
    activeSlayerTasks: SlayerTask[];
  };
  heartbeatIntervalMs?: number;
}

function rejectUpgrade(socket: Socket, statusLine = 'HTTP/1.1 403 Forbidden'): void {
  try {
    socket.write(`${statusLine}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {
    // Ignore socket write errors during rejection.
  }
  socket.destroy();
}

export class WsHub {
  private readonly wss: WebSocketServer;
  private readonly auth: AuthManager;
  private readonly db: StateDb;
  private readonly getSnapshotExtras: WsHubOptions['getSnapshotExtras'];
  private readonly clients = new Set<ConnectedClient>();
  private readonly heartbeatIntervalMs: number;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribeFlush: (() => void) | null = null;
  private attachedServer: http.Server | null = null;
  private upgradeListener:
    | ((req: http.IncomingMessage, socket: Socket, head: Buffer) => void)
    | null = null;

  constructor(options: WsHubOptions) {
    this.auth = options.auth;
    this.db = options.db;
    this.getSnapshotExtras = options.getSnapshotExtras;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? WS_HEARTBEAT_INTERVAL_MS;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

    this.unsubscribeFlush = this.db.onEventsFlushed((events) => {
      this.broadcastEvents(events);
    });
  }

  attach(server: http.Server): void {
    this.attachedServer = server;
    this.upgradeListener = (req, socket, head) => {
      this.handleUpgrade(req, socket as Socket, head);
    };
    server.on('upgrade', this.upgradeListener);

    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        this.sendHeartbeat();
      }, this.heartbeatIntervalMs);
      this.heartbeatTimer.unref();
    }
  }

  private handleUpgrade(req: http.IncomingMessage, socket: Socket, head: Buffer): void {
    const rawUrl = req.url ?? '/';
    let url: URL;
    try {
      url = new URL(rawUrl, `http://${req.headers.host ?? '127.0.0.1'}`);
    } catch {
      rejectUpgrade(socket, 'HTTP/1.1 403 Forbidden');
      return;
    }

    if (url.pathname !== WS_PATH) {
      rejectUpgrade(socket, 'HTTP/1.1 404 Not Found');
      return;
    }

    // 1. DNS rebinding defense: validate Host header
    if (!this.auth.validateHostHeader(req.headers.host)) {
      rejectUpgrade(socket, 'HTTP/1.1 403 Forbidden');
      return;
    }

    // 2. CSWSH defense: if Origin is provided, it MUST match allowed origins
    const originHeader = req.headers.origin;
    if (originHeader !== undefined && !this.auth.validateOriginHeader(originHeader)) {
      rejectUpgrade(socket, 'HTTP/1.1 403 Forbidden');
      return;
    }

    // 3. Authenticate BEFORE calling handleUpgrade()
    const ticket = url.searchParams.get('ticket');
    let authCtx: AuthContext | null = null;
    if (ticket) {
      authCtx = this.auth.consumeWsTicket(ticket);
    } else {
      authCtx = this.auth.authenticateRequest({
        cookieHeader: req.headers.cookie,
        authorizationHeader:
          typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
        clientIp: socket.remoteAddress ?? null,
      });
    }

    if (!authCtx) {
      rejectUpgrade(socket, 'HTTP/1.1 403 Forbidden');
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.onConnection(ws, authCtx);
    });
  }

  private onConnection(ws: WebSocket, auth: AuthContext): void {
    const client: ConnectedClient = {
      ws,
      auth,
      subscription: { global: true, runIds: new Set() },
      alive: true,
      resumed: false,
    };
    this.clients.add(client);

    ws.on('pong', () => {
      client.alive = true;
    });

    ws.on('message', (data) => {
      client.alive = true;
      this.handleMessage(client, data);
    });

    ws.on('close', () => {
      this.clients.delete(client);
    });

    ws.on('error', () => {
      this.clients.delete(client);
    });
  }

  private handleMessage(client: ConnectedClient, rawData: unknown): void {
    let text: string;
    try {
      if (typeof rawData === 'string') {
        text = rawData;
      } else if (Buffer.isBuffer(rawData)) {
        text = rawData.toString('utf8');
      } else if (Array.isArray(rawData)) {
        text = Buffer.concat(rawData as Buffer[]).toString('utf8');
      } else if (rawData instanceof ArrayBuffer) {
        text = Buffer.from(rawData).toString('utf8');
      } else {
        return;
      }
      const raw = JSON.parse(text) as unknown;
      const result = WsClientMessageSchema.safeParse(raw);
      if (!result.success) {
        return;
      }
      const parsed = result.data;
      if (parsed.type === 'pong') {
        client.alive = true;
        return;
      }
      const sub = parsed.subscriptions;
      client.subscription = {
        global: sub?.global ?? true,
        runIds: new Set(sub?.runIds ?? []),
      };
      client.resumed = true;
      this.handleResume(client, parsed.lastSeq ?? 0);
    } catch {
      return;
    }
  }

  private handleResume(client: ConnectedClient, lastSeq: number): void {
    this.db.flushEvents();
    const latestSeq = this.db.getLatestSeq();

    if (lastSeq <= 0 || latestSeq - lastSeq > WS_REPLAY_GAP_LIMIT) {
      const extras = this.getSnapshotExtras();
      const allRuns = this.db.listRuns({ limit: 100 });
      const allPerms = this.db.listPermissions({ status: 'pending', limit: 200 });
      const runs = client.subscription.global
        ? allRuns
        : allRuns.filter((r) => client.subscription.runIds.has(r.id));
      const pendingPermissions = client.subscription.global
        ? allPerms
        : allPerms.filter((p) => p.runId !== null && client.subscription.runIds.has(p.runId));
      const snapshot: WsServerMessage = {
        type: 'snapshot',
        seq: latestSeq,
        runs,
        pendingPermissions,
        skills: extras.skills,
        activeSlayerTasks: extras.activeSlayerTasks,
      };
      this.sendJson(client, snapshot);
      return;
    }

    const events = this.db
      .getEventsAfter(lastSeq, WS_REPLAY_GAP_LIMIT)
      .filter((ev) => this.matchesSubscription(client.subscription, ev));
    const toSeq = events.length > 0 ? events[events.length - 1]!.seq : latestSeq;
    const replay: WsServerMessage = {
      type: 'replay_batch',
      events,
      toSeq,
    };
    this.sendJson(client, replay);
  }

  private matchesSubscription(sub: ClientSubscription, event: EventRecord): boolean {
    if (sub.global) {
      return true;
    }
    if (!event.runId) {
      return false;
    }
    return sub.runIds.has(event.runId);
  }

  private sendEncoded(client: ConnectedClient, encoded: string): void {
    if (client.ws.readyState !== WebSocket.OPEN) return;
    if (client.ws.bufferedAmount > WS_MAX_BUFFERED_BYTES) {
      this.clients.delete(client);
      client.ws.terminate();
      return;
    }
    try {
      client.ws.send(encoded);
    } catch {
      this.clients.delete(client);
      client.ws.terminate();
    }
  }

  broadcastEvents(events: readonly EventRecord[]): void {
    if (events.length === 0 || this.clients.size === 0) {
      return;
    }
    for (const event of events) {
      const frame: WsServerMessage = { type: 'event', event };
      const encoded = JSON.stringify(frame);
      for (const client of this.clients) {
        if (client.ws.readyState !== WebSocket.OPEN) continue;
        if (!this.matchesSubscription(client.subscription, event)) continue;
        this.sendEncoded(client, encoded);
      }
    }
  }

  private sendJson(client: ConnectedClient, msg: WsServerMessage): void {
    this.sendEncoded(client, JSON.stringify(msg));
  }

  private sendHeartbeat(): void {
    const pingFrame = JSON.stringify({ type: 'ping', ts: Date.now() } satisfies WsServerMessage);
    for (const client of this.clients) {
      if (!client.alive) {
        this.clients.delete(client);
        client.ws.terminate();
        continue;
      }
      client.alive = false;
      if (client.ws.readyState === WebSocket.OPEN) {
        if (client.ws.bufferedAmount > WS_MAX_BUFFERED_BYTES) {
          this.clients.delete(client);
          client.ws.terminate();
          continue;
        }
        try {
          client.ws.ping();
          client.ws.send(pingFrame);
        } catch {
          this.clients.delete(client);
          client.ws.terminate();
        }
      }
    }
  }

  disconnectDevice(deviceId: string): number {
    let disconnected = 0;
    for (const client of [...this.clients]) {
      if (client.auth.deviceId === deviceId) {
        this.clients.delete(client);
        try {
          client.ws.close(1008, 'device revoked');
        } catch {
          client.ws.terminate();
        }
        disconnected += 1;
      }
    }
    return disconnected;
  }

  getClientCount(): number {
    return this.clients.size;
  }

  close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.unsubscribeFlush) {
      this.unsubscribeFlush();
      this.unsubscribeFlush = null;
    }
    if (this.attachedServer && this.upgradeListener) {
      this.attachedServer.removeListener('upgrade', this.upgradeListener);
      this.attachedServer = null;
      this.upgradeListener = null;
    }
    for (const client of this.clients) {
      try {
        client.ws.close(1001, 'server shutting down');
      } catch {
        // Ignore close errors.
      }
    }
    this.clients.clear();
    return new Promise((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}

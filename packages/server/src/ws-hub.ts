import type http from 'node:http';
import type { Socket } from 'node:net';
import type { EventRecord, StateDb, WsClientMessage, WsServerMessage } from '@gridstone/core';
import type { SkillProgress, SlayerTask } from '@gridstone/core';
import { WebSocket, WebSocketServer } from 'ws';
import type { AuthContext, AuthManager } from './auth.js';

export const WS_PATH = '/ws';
export const WS_REPLAY_GAP_LIMIT = 5000;
export const WS_HEARTBEAT_INTERVAL_MS = 20_000;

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
    let parsed: WsClientMessage;
    try {
      const text =
        typeof rawData === 'string'
          ? rawData
          : Buffer.isBuffer(rawData)
            ? rawData.toString('utf8')
            : String(rawData);
      parsed = JSON.parse(text) as WsClientMessage;
    } catch {
      return;
    }

    if (!parsed || typeof parsed !== 'object') {
      return;
    }

    if (parsed.type === 'pong') {
      client.alive = true;
      return;
    }

    if (parsed.type === 'resume') {
      const sub = parsed.subscriptions;
      client.subscription = {
        global: sub?.global ?? true,
        runIds: new Set(Array.isArray(sub?.runIds) ? sub.runIds : []),
      };
      client.resumed = true;
      this.handleResume(client, Number.isFinite(parsed.lastSeq) ? Math.max(0, parsed.lastSeq) : 0);
    }
  }

  private handleResume(client: ConnectedClient, lastSeq: number): void {
    this.db.flushEvents();
    const latestSeq = this.db.getLatestSeq();

    if (lastSeq <= 0 || latestSeq - lastSeq > WS_REPLAY_GAP_LIMIT) {
      const extras = this.getSnapshotExtras();
      const snapshot: WsServerMessage = {
        type: 'snapshot',
        seq: latestSeq,
        runs: this.db.listRuns({ limit: 100 }),
        pendingPermissions: this.db.listPermissions({ status: 'pending', limit: 200 }),
        skills: extras.skills,
        activeSlayerTasks: extras.activeSlayerTasks,
      };
      this.sendJson(client.ws, snapshot);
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
    this.sendJson(client.ws, replay);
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
        try {
          client.ws.send(encoded);
        } catch {
          // Ignore broken pipe; close event removes client.
        }
      }
    }
  }

  private sendJson(ws: WebSocket, msg: WsServerMessage): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Ignore send failure on closing socket.
    }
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
        try {
          client.ws.ping();
          client.ws.send(pingFrame);
        } catch {
          this.clients.delete(client);
        }
      }
    }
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

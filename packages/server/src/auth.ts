import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  type PairingTokenRecord,
  type StateDb,
  generateId,
  generateToken,
  hashToken,
  safeSpawn,
  verifyTokenConstantTime,
} from '@gridstone/core';
import QRCode from 'qrcode';

export const SESSION_COOKIE_NAME = 'gs_session';
export const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const PAIRING_CODE_TTL_MS = 60_000; // 60 seconds
export const WS_TICKET_TTL_MS = 30_000; // 30 seconds
export const PAIRING_RATE_LIMIT_MAX_FAILS = 5;
export const PAIRING_RATE_LIMIT_WINDOW_MS = 60_000; // 1 minute
export const MAX_PAIRING_FAILURE_BUCKETS = 10_000;

export function formatHttpUrl(host: string, port: number): string {
  const hostPart = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `http://${hostPart}:${port}`;
}

export interface DaemonLockData {
  pid: number;
  port: number;
  host: string;
  token: string;
  startedAt: string;
}

export interface PairingCodeResult {
  code: string;
  url: string;
  qrDataUrl: string;
  expiresAt: number;
}

export interface PairingExchangeResult {
  token: string;
  device: Omit<PairingTokenRecord, 'tokenHash'>;
}

export interface AuthContext {
  kind: 'local' | 'session' | 'device' | 'ws_ticket';
  subject: string;
  scope: 'admin' | 'mobile' | 'cli' | 'readonly';
  deviceId?: string;
}

interface PendingPairingCode {
  codeHash: string;
  expiresAt: number;
  scope: PairingTokenRecord['scope'];
}

interface PendingWsTicket {
  ticketHash: string;
  auth: AuthContext;
  expiresAt: number;
}

interface ActiveSession {
  tokenHash: string;
  auth: AuthContext;
  expiresAt: number;
}

export function getDaemonLockPath(homeDir: string): string {
  return path.join(homeDir, 'daemon.lock');
}

export function writeDaemonLock(homeDir: string, data: DaemonLockData): string {
  fs.mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  const lockPath = getDaemonLockPath(homeDir);
  const tmpPath = `${lockPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, lockPath);
  fs.chmodSync(lockPath, 0o600);
  return lockPath;
}

export function readDaemonLock(homeDir: string): DaemonLockData | null {
  const lockPath = getDaemonLockPath(homeDir);
  if (!fs.existsSync(lockPath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    return JSON.parse(raw) as DaemonLockData;
  } catch {
    return null;
  }
}

export function removeDaemonLock(homeDir: string, expectedPid?: number): boolean {
  const lockPath = getDaemonLockPath(homeDir);
  if (!fs.existsSync(lockPath)) {
    return false;
  }
  if (expectedPid !== undefined) {
    const current = readDaemonLock(homeDir);
    if (current && current.pid !== expectedPid) {
      return false;
    }
  }
  try {
    fs.unlinkSync(lockPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks whether an IPv4 string lies within Tailscale's CGNAT range (100.64.0.0/10).
 */
export function isTailscaleIpv4(ip: string): boolean {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return false;
  if (parts.some((p) => !/^\d{1,3}$/.test(p))) return false;
  const octets = parts.map((p) => Number(p));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return octets[0] === 100 && (octets[1] ?? 0) >= 64 && (octets[1] ?? 0) <= 127;
}

/**
 * Resolves the local machine's Tailscale IPv4 address using `safeSpawn` (shell: false).
 */
export async function getTailscaleIp(): Promise<string | null> {
  try {
    const res = await safeSpawn('tailscale', ['ip', '-4'], { timeoutMs: 3000 });
    if (res.exitCode !== 0) {
      return null;
    }
    const candidate = res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => isTailscaleIpv4(line));
    return candidate ?? null;
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader: string | undefined | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) {
    return out;
  }
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function buildSessionCookieHeader(
  sessionToken: string,
  maxAgeSeconds: number = Math.floor(DEFAULT_SESSION_TTL_MS / 1000),
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionToken)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  return parts.join('; ');
}

export function buildClearSessionCookieHeader(): string {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
}

export function extractBearerToken(authHeader: string | undefined | null): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match?.[1]?.trim() || null;
}

export function sanitizePairingDevice(
  record: PairingTokenRecord,
): Omit<PairingTokenRecord, 'tokenHash'> {
  const { tokenHash: _hash, ...safe } = record;
  return safe;
}

function normalizeHostHeader(hostHeader: string): string {
  return hostHeader.trim().toLowerCase();
}

export interface AllowedAddressConfig {
  host: string;
  port: number;
  extraHosts?: readonly string[];
  extraOrigins?: readonly string[];
}

export function buildAllowedHosts(config: AllowedAddressConfig): Set<string> {
  const hosts = new Set<string>();
  const port = config.port;
  const bound = config.host.toLowerCase();

  const addHost = (h: string) => {
    const norm = h.trim().toLowerCase();
    if (!norm) return;
    const isBareIpv6 = norm === '::1';
    const hasExplicitPort = norm.startsWith('[') ? /\]:\d+$/.test(norm) : /:\d+$/.test(norm);

    if (port > 0) {
      if (hasExplicitPort) {
        hosts.add(norm);
      } else if (isBareIpv6) {
        hosts.add(`[::1]:${port}`);
      } else if (norm.startsWith('[') && norm.endsWith(']')) {
        hosts.add(`${norm}:${port}`);
      } else {
        hosts.add(`${norm}:${port}`);
      }
    } else {
      hosts.add(norm);
      if (isBareIpv6) {
        hosts.add('[::1]');
      }
    }
  };

  addHost(bound);
  if (bound === '127.0.0.1' || bound === 'localhost' || bound === '::1' || bound === '0.0.0.0') {
    addHost('127.0.0.1');
    addHost('localhost');
    addHost('::1');
  }
  for (const extra of config.extraHosts ?? []) {
    addHost(extra);
  }
  return hosts;
}

export function isHostAllowed(
  hostHeader: string | undefined | null,
  allowedHosts: Set<string>,
): boolean {
  if (!hostHeader) {
    return false;
  }
  const normalized = normalizeHostHeader(hostHeader);
  return allowedHosts.has(normalized);
}

export function isOriginAllowed(
  originHeader: string | undefined | null,
  allowedHosts: Set<string>,
  extraOrigins: readonly string[] = [],
): boolean {
  if (!originHeader) {
    return false;
  }
  if (originHeader === 'null') {
    return false;
  }
  const normOrigin = originHeader.trim().toLowerCase();
  if (extraOrigins.some((o) => o.trim().toLowerCase() === normOrigin)) {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  return allowedHosts.has(parsed.host.toLowerCase());
}

export class AuthManager {
  readonly localToken: string;
  private readonly localTokenHash: string;
  private readonly db: StateDb;
  private readonly sessions = new Map<string, ActiveSession>();
  private readonly pairingCodes = new Map<string, PendingPairingCode>();
  private readonly wsTickets = new Map<string, PendingWsTicket>();
  private readonly pairingFailures = new Map<string, number[]>();
  private readonly allowedHosts: Set<string>;
  private readonly extraHosts: string[];
  private readonly extraOrigins: string[];
  private host: string;
  private port: number;

  constructor(options: {
    db: StateDb;
    localToken?: string;
    host?: string;
    port?: number;
    extraHosts?: readonly string[];
    extraOrigins?: readonly string[];
  }) {
    this.db = options.db;
    this.localToken = options.localToken ?? generateToken(32);
    this.localTokenHash = hashToken(this.localToken);
    this.host = options.host ?? '127.0.0.1';
    this.port = options.port ?? 4370;
    this.extraHosts = [...(options.extraHosts ?? [])];
    this.extraOrigins = [...(options.extraOrigins ?? [])];
    this.allowedHosts = buildAllowedHosts({
      host: this.host,
      port: this.port,
      extraHosts: this.extraHosts,
      extraOrigins: this.extraOrigins,
    });
  }

  updateBindAddress(host: string, port: number): void {
    this.host = host;
    this.port = port;
    const updated = buildAllowedHosts({
      host,
      port,
      extraHosts: this.extraHosts,
      extraOrigins: this.extraOrigins,
    });
    this.allowedHosts.clear();
    for (const h of updated) {
      this.allowedHosts.add(h);
    }
  }

  getHost(): string {
    return this.host;
  }

  getPort(): number {
    return this.port;
  }

  validateHostHeader(hostHeader: string | undefined | null): boolean {
    return isHostAllowed(hostHeader, this.allowedHosts);
  }

  validateOriginHeader(originHeader: string | undefined | null): boolean {
    return isOriginAllowed(originHeader, this.allowedHosts, this.extraOrigins);
  }

  verifyLocalToken(candidate: string): boolean {
    return verifyTokenConstantTime(candidate, this.localTokenHash);
  }

  createSessionFromLocalToken(candidate: string): string | null {
    if (!this.verifyLocalToken(candidate)) {
      return null;
    }
    this.pruneExpired();
    const sessionToken = generateToken(32);
    const tokenHash = hashToken(sessionToken);
    this.sessions.set(tokenHash, {
      tokenHash,
      auth: { kind: 'session', subject: 'local-user', scope: 'admin' },
      expiresAt: Date.now() + DEFAULT_SESSION_TTL_MS,
    });
    return sessionToken;
  }

  authenticateSessionCookie(cookieHeader: string | undefined | null): AuthContext | null {
    const cookies = parseCookieHeader(cookieHeader);
    const sessionToken = cookies[SESSION_COOKIE_NAME];
    if (!sessionToken) {
      return null;
    }
    const candidateHash = hashToken(sessionToken);
    const session = this.sessions.get(candidateHash);
    if (!session) {
      return null;
    }
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(candidateHash);
      return null;
    }
    if (!verifyTokenConstantTime(sessionToken, session.tokenHash)) {
      return null;
    }
    return session.auth;
  }

  logoutSession(cookieHeader: string | undefined | null): boolean {
    const cookies = parseCookieHeader(cookieHeader);
    const sessionToken = cookies[SESSION_COOKIE_NAME];
    if (!sessionToken) {
      return false;
    }
    return this.sessions.delete(hashToken(sessionToken));
  }

  authenticateDeviceToken(token: string, clientIp?: string | null): AuthContext | null {
    if (!token) {
      return null;
    }
    // Check if it is the ephemeral localToken
    if (this.verifyLocalToken(token)) {
      return { kind: 'local', subject: 'local-token', scope: 'admin' };
    }
    const digest = hashToken(token);
    const record = this.db.getPairingTokenByHash(digest);
    if (!record) {
      return null;
    }
    if (record.revokedAt !== null) {
      return null;
    }
    if (record.expiresAt !== null && record.expiresAt <= Date.now()) {
      return null;
    }
    if (!verifyTokenConstantTime(token, record.tokenHash)) {
      return null;
    }
    this.db.touchPairingToken(record.id, clientIp ?? null, Date.now());
    return {
      kind: 'device',
      subject: record.deviceName,
      scope: record.scope,
      deviceId: record.id,
    };
  }

  authenticateRequest(input: {
    cookieHeader?: string | null;
    authorizationHeader?: string | null;
    clientIp?: string | null;
  }): AuthContext | null {
    const bearer = extractBearerToken(input.authorizationHeader);
    if (bearer) {
      return this.authenticateDeviceToken(bearer, input.clientIp);
    }
    return this.authenticateSessionCookie(input.cookieHeader);
  }

  async createPairingCode(
    options: {
      ip?: string;
      port?: number;
      scope?: PairingTokenRecord['scope'];
      ttlMs?: number;
    } = {},
  ): Promise<PairingCodeResult> {
    this.pruneExpired();
    const code = generateToken(16); // 128-bit single-use code
    const codeHash = hashToken(code);
    const expiresAt = Date.now() + (options.ttlMs ?? PAIRING_CODE_TTL_MS);
    this.pairingCodes.set(codeHash, {
      codeHash,
      expiresAt,
      scope: options.scope ?? 'mobile',
    });

    const ip = options.ip ?? this.host;
    const port = options.port ?? this.port;
    const url = `${formatHttpUrl(ip, port)}/m/pair#code=${encodeURIComponent(code)}`;
    const qrDataUrl = await QRCode.toDataURL(url, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#EDE6D6', light: '#14171C' },
    });

    return { code, url, qrDataUrl, expiresAt };
  }

  isPairingRateLimited(clientIp: string): boolean {
    const key = clientIp || 'unknown';
    const now = Date.now();
    const existing = this.pairingFailures.get(key);
    if (!existing) {
      return false;
    }
    const timestamps = existing.filter((ts) => now - ts < PAIRING_RATE_LIMIT_WINDOW_MS);
    if (timestamps.length === 0) {
      this.pairingFailures.delete(key);
      return false;
    }
    this.pairingFailures.set(key, timestamps);
    return timestamps.length >= PAIRING_RATE_LIMIT_MAX_FAILS;
  }

  private recordPairingFailure(clientIp: string): void {
    const key = clientIp || 'unknown';
    const now = Date.now();
    if (
      !this.pairingFailures.has(key) &&
      this.pairingFailures.size >= MAX_PAIRING_FAILURE_BUCKETS
    ) {
      this.pruneExpired();
      while (this.pairingFailures.size >= MAX_PAIRING_FAILURE_BUCKETS) {
        const oldestKey = this.pairingFailures.keys().next().value;
        if (oldestKey === undefined) break;
        this.pairingFailures.delete(oldestKey);
      }
    }
    const timestamps = (this.pairingFailures.get(key) ?? []).filter(
      (ts) => now - ts < PAIRING_RATE_LIMIT_WINDOW_MS,
    );
    timestamps.push(now);
    this.pairingFailures.set(key, timestamps);
  }

  exchangePairingCode(input: {
    code: string;
    deviceName: string;
    clientIp?: string;
  }): { ok: true; data: PairingExchangeResult } | { ok: false; status: 401 | 429; error: string } {
    this.pruneExpired();
    const clientIp = input.clientIp ?? 'unknown';
    if (this.isPairingRateLimited(clientIp)) {
      return {
        ok: false,
        status: 429,
        error: 'Too many failed pairing attempts. Try again in 60 seconds.',
      };
    }

    const codeHash = hashToken(input.code);
    const pending = this.pairingCodes.get(codeHash);
    if (
      !pending ||
      pending.expiresAt <= Date.now() ||
      !verifyTokenConstantTime(input.code, pending.codeHash)
    ) {
      if (pending) {
        this.pairingCodes.delete(codeHash);
      }
      this.recordPairingFailure(clientIp);
      return {
        ok: false,
        status: 401,
        error: 'Invalid or expired pairing code.',
      };
    }

    // Burn single-use pairing code immediately.
    this.pairingCodes.delete(codeHash);

    const token = generateToken(32); // 256-bit bearer token
    const tokenHash = hashToken(token);
    const deviceRecord = this.db.createPairingToken({
      id: generateId(),
      deviceName: input.deviceName.trim() || 'Paired Device',
      tokenHash,
      scope: pending.scope,
      lastIp: clientIp === 'unknown' ? null : clientIp,
    });

    // Clear failure bucket on successful exchange.
    this.pairingFailures.delete(clientIp);

    return {
      ok: true,
      data: {
        token,
        device: sanitizePairingDevice(deviceRecord),
      },
    };
  }

  mintWsTicket(auth: AuthContext, ttlMs = WS_TICKET_TTL_MS): { ticket: string; expiresAt: number } {
    this.pruneExpired();
    const ticket = generateToken(24);
    const ticketHash = hashToken(ticket);
    const expiresAt = Date.now() + ttlMs;
    this.wsTickets.set(ticketHash, {
      ticketHash,
      auth: { ...auth, kind: 'ws_ticket' },
      expiresAt,
    });
    return { ticket, expiresAt };
  }

  consumeWsTicket(ticket: string): AuthContext | null {
    if (!ticket) return null;
    const ticketHash = hashToken(ticket);
    const pending = this.wsTickets.get(ticketHash);
    if (!pending) return null;
    // Burn single-use ticket immediately.
    this.wsTickets.delete(ticketHash);
    if (pending.expiresAt <= Date.now()) {
      return null;
    }
    if (!verifyTokenConstantTime(ticket, pending.ticketHash)) {
      return null;
    }
    return pending.auth;
  }

  listDevices(): Array<Omit<PairingTokenRecord, 'tokenHash'>> {
    return this.db.listPairingTokens(false).map(sanitizePairingDevice);
  }

  revokeDevice(id: string): boolean {
    return this.db.revokePairingToken(id);
  }

  clearPairingCodes(): void {
    this.pairingCodes.clear();
  }

  pruneExpired(): void {
    const now = Date.now();
    for (const [k, v] of this.sessions.entries()) {
      if (v.expiresAt <= now) this.sessions.delete(k);
    }
    for (const [k, v] of this.pairingCodes.entries()) {
      if (v.expiresAt <= now) this.pairingCodes.delete(k);
    }
    for (const [k, v] of this.wsTickets.entries()) {
      if (v.expiresAt <= now) this.wsTickets.delete(k);
    }
    for (const [ip, list] of this.pairingFailures.entries()) {
      const recent = list.filter((ts) => now - ts < PAIRING_RATE_LIMIT_WINDOW_MS);
      if (recent.length === 0) {
        this.pairingFailures.delete(ip);
      } else {
        this.pairingFailures.set(ip, recent);
      }
    }
  }

  /**
   * Produces a safe SHA-256 fingerprint for diagnostics without leaking tokens.
   */
  getLocalTokenFingerprint(): string {
    return crypto.createHash('sha256').update(this.localToken, 'utf8').digest('hex').slice(0, 12);
  }
}

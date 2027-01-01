import type {
  ApprovalMode,
  AuthStatus,
  BankPreset,
  CheckpointRecord,
  CollectionLogItem,
  CostEntry,
  EventRecord,
  GridstoneSettings,
  HealthPingResult,
  IronmanMode,
  PairingTokenRecord,
  PermissionRecord,
  PresetRecord,
  RepoRecord,
  RunRecord,
  RuntimeCapabilities,
  RuntimeId,
  SkillProgress,
  SlayerDifficulty,
  SlayerTask,
  StageRecord,
  ThemeDefinition,
  WorktreeMode,
  WsClientMessage,
  WsServerMessage,
  XpEvent,
} from '@gridstone/core';

export interface TrustStatus {
  hasLocalConfig: boolean;
  trusted: boolean;
  quarantined: boolean;
  localHash: string | null;
  trustedLocalHash: string | null;
  quarantinedFields: string[];
}

export interface RepoWithTrust extends RepoRecord {
  trustStatus?: TrustStatus | null;
}

export interface RepoPreviewResponse {
  name: string;
  path: string;
  defaultBranch: string;
  stack: RepoRecord['stack'];
  trustStatus: TrustStatus;
}

export interface RuntimeMetadata {
  id: RuntimeId;
  capabilities: RuntimeCapabilities;
}

export interface DoctorReport {
  checkedAt: string;
  redacted: boolean;
  timeoutMs: number;
  runtimes: Array<{
    runtimeId: RuntimeId;
    displayName: string;
    auth: AuthStatus;
    ping?: HealthPingResult;
  }>;
  summary: {
    total: number;
    authenticated: number;
    notInstalled: number;
    daemonStopped: number;
    needsAction: number;
  };
}

export interface DailyCostPoint {
  day: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  entryCount: number;
}

export interface CostBucketSummary {
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  entryCount: number;
}

export interface CostsSummaryResponse {
  pricingVersion: string;
  totalCostUsd: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
  entryCount: number;
  byRuntime: Record<string, CostBucketSummary>;
  byRepo: Record<string, CostBucketSummary>;
  byModel: Record<string, CostBucketSummary>;
  bySource: Record<string, CostBucketSummary>;
  daily: DailyCostPoint[];
  dailyBudgetUsd: number;
  entries: CostEntry[];
}

export interface PluginView {
  id: string;
  name: string;
  description: string;
  category: string;
  source: 'builtin' | 'third-party';
  enabled: boolean;
  stealthHidden: boolean;
  effectivePermissions: string[];
  revokedPermissions: string[];
  settings: Record<string, unknown>;
}

export interface RunDetailResponse {
  run: RunRecord;
  stages: StageRecord[];
  checkpoints: CheckpointRecord[];
  permissions: PermissionRecord[];
  costSummary: Omit<CostsSummaryResponse, 'daily' | 'dailyBudgetUsd' | 'entries'>;
}

export interface ScanCandidate {
  name: string;
  path: string;
  defaultBranch: string;
  isWorktree: boolean;
  registered: boolean;
  stack: RepoRecord['stack'];
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: string[];

  constructor(status: number, message: string, code?: string, details?: string[]) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class GridstoneApiClient {
  private readonly baseUrl: string;
  private bearerToken: string | null = null;

  constructor(baseUrl = '') {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  setBearerToken(token: string | null): void {
    this.bearerToken = token;
  }

  getBearerToken(): string | null {
    return this.bearerToken;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (this.bearerToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${this.bearerToken}`);
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      credentials: 'same-origin',
    });

    if (!res.ok) {
      let message = `Request failed (${res.status})`;
      let code: string | undefined;
      let details: string[] | undefined;
      try {
        const body = (await res.json()) as {
          error?: string;
          code?: string;
          details?: string[];
        };
        if (body.error) message = body.error;
        code = body.code;
        details = body.details;
      } catch {
        // Use fallback status text
      }
      throw new ApiError(res.status, message, code, details);
    }

    return (await res.json()) as T;
  }

  // Health & Auth
  health() {
    return this.request<{ ok: boolean; version: string }>('/api/health');
  }

  authLocal(token: string) {
    return this.request<{ ok: boolean }>('/auth/local', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  }

  mintWsTicket() {
    return this.request<{ ticket: string; expiresAt: number }>('/api/ws-ticket', {
      method: 'POST',
    });
  }

  createPairingCode(scope: 'mobile' | 'readonly' = 'mobile', ip?: string) {
    return this.request<{ code: string; url: string; qrDataUrl: string; expiresAt: number }>(
      '/api/pair/create',
      { method: 'POST', body: JSON.stringify({ scope, ...(ip ? { ip } : {}) }) },
    );
  }

  exchangePairingCode(code: string, deviceName: string) {
    return this.request<{ token: string; device: Omit<PairingTokenRecord, 'tokenHash'> }>(
      '/api/pair/exchange',
      { method: 'POST', body: JSON.stringify({ code, deviceName }) },
    );
  }

  listDevices() {
    return this.request<{ devices: Array<Omit<PairingTokenRecord, 'tokenHash'>> }>('/api/devices');
  }

  revokeDevice(id: string) {
    return this.request<{ ok: boolean }>(`/api/devices/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  // Repos
  listRepos(includeArchived = false) {
    return this.request<{ repos: RepoWithTrust[] }>(
      `/api/repos${includeArchived ? '?archived=true' : ''}`,
    );
  }

  previewRepo(repoPath: string) {
    return this.request<RepoPreviewResponse>('/api/repos/preview', {
      method: 'POST',
      body: JSON.stringify({ path: repoPath }),
    });
  }

  addRepo(input: {
    path: string;
    name?: string;
    defaultBranch?: string;
    runtime?: RuntimeId;
    model?: string;
    budgetUsd?: number;
    worktreeMode?: WorktreeMode;
  }) {
    return this.request<{ repo: RepoRecord; trustStatus: TrustStatus }>('/api/repos', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  scanRepos(parentDir: string, maxDepth = 2) {
    return this.request<{ candidates: ScanCandidate[] }>('/api/repos/scan', {
      method: 'POST',
      body: JSON.stringify({ parentDir, maxDepth }),
    });
  }

  cloneRepo(url: string, targetParent: string, folderName?: string) {
    return this.request<{ repo: RepoRecord; trustStatus: TrustStatus }>('/api/repos/clone', {
      method: 'POST',
      body: JSON.stringify({ url, targetParent, folderName }),
    });
  }

  trustRepo(id: string, hash?: string) {
    return this.request<{ repo: RepoRecord; trustStatus: TrustStatus }>(
      `/api/repos/${encodeURIComponent(id)}/trust`,
      { method: 'POST', body: JSON.stringify(hash ? { hash } : {}) },
    );
  }

  deleteRepo(id: string) {
    return this.request<{ ok: boolean }>(`/api/repos/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  // Runtimes
  listRuntimes() {
    return this.request<{ runtimes: RuntimeMetadata[] }>('/api/runtimes');
  }

  doctorRuntimes(ping = false) {
    return this.request<DoctorReport>(`/api/runtimes/doctor?ping=${ping ? 'true' : 'false'}`);
  }

  pingRuntime(id: RuntimeId, mode: 'control_plane' | 'minimal_inference' = 'control_plane') {
    return this.request<HealthPingResult>(`/api/runtimes/${encodeURIComponent(id)}/ping`, {
      method: 'POST',
      body: JSON.stringify({ mode }),
    });
  }

  listModels(id: RuntimeId) {
    return this.request<{ runtimeId: RuntimeId; models: string[] }>(
      `/api/runtimes/${encodeURIComponent(id)}/models`,
    );
  }

  // Presets & Bank Presets
  listPresets(repoId?: string) {
    const q = repoId ? `?repoId=${encodeURIComponent(repoId)}` : '';
    return this.request<{ presets: PresetRecord[] }>(`/api/presets${q}`);
  }

  validatePreset(source: string, format: 'yaml' | 'json' | 'auto' = 'auto') {
    return this.request<{
      valid: boolean;
      definition: Record<string, unknown>;
      levels: string[][];
      ordered: string[];
      hash: string;
    }>('/api/presets/validate', {
      method: 'POST',
      body: JSON.stringify({ source, format }),
    });
  }

  savePreset(input: {
    id?: string;
    name?: string;
    description?: string;
    source?: 'global' | 'repo';
    repoId?: string | null;
    definitionYaml?: string;
    definition?: Record<string, unknown>;
  }) {
    return this.request<{ preset: PresetRecord }>('/api/presets', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  updatePreset(id: string, input: { name?: string; description?: string; definitionYaml: string }) {
    return this.request<{ preset: PresetRecord }>(`/api/presets/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  }

  deletePreset(id: string) {
    return this.request<{ ok: boolean }>(`/api/presets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  listBankPresets(repoId?: string) {
    const q = repoId ? `?repoId=${encodeURIComponent(repoId)}` : '';
    return this.request<{ bankPresets: BankPreset[] }>(`/api/bank-presets${q}`);
  }

  saveBankPreset(input: {
    id?: string;
    name: string;
    description?: string;
    repoId?: string | null;
    runtime: RuntimeId;
    model?: string | null;
    pipelinePresetId: string;
    skills?: string[];
    worktreeMode?: WorktreeMode;
    ironmanMode?: IronmanMode;
    approvalMode?: ApprovalMode;
    budgetUsd?: number | null;
  }) {
    return this.request<{ bankPreset: BankPreset }>('/api/bank-presets', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  deleteBankPreset(id: string) {
    return this.request<{ ok: boolean }>(`/api/bank-presets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  // Runs
  listRuns(filter?: { repoId?: string; status?: string; limit?: number }) {
    const params = new URLSearchParams();
    if (filter?.repoId) params.set('repoId', filter.repoId);
    if (filter?.status) params.set('status', filter.status);
    if (filter?.limit) params.set('limit', String(filter.limit));
    const q = params.toString();
    return this.request<{ runs: RunRecord[] }>(`/api/runs${q ? `?${q}` : ''}`);
  }

  launchRun(input: {
    repoId: string;
    presetId?: string;
    bankPresetId?: string;
    title?: string;
    prompt: string;
    runtime?: RuntimeId;
    model?: string;
    approvalMode?: ApprovalMode;
    worktreeMode?: WorktreeMode;
    ironmanMode?: IronmanMode;
    budgetUsd?: number;
  }) {
    return this.request<{ run: RunRecord; stages: StageRecord[] }>('/api/runs', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  getRun(id: string) {
    return this.request<RunDetailResponse>(`/api/runs/${encodeURIComponent(id)}`);
  }

  getRunEvents(id: string, afterSeq = 0, limit = 1000) {
    return this.request<{ events: EventRecord[]; latestSeq: number }>(
      `/api/runs/${encodeURIComponent(id)}/events?afterSeq=${afterSeq}&limit=${limit}`,
    );
  }

  getRunDiff(id: string) {
    return this.request<{ diff: string; baseCommit: string | null }>(
      `/api/runs/${encodeURIComponent(id)}/diff`,
    );
  }

  getRunCheckpoints(id: string) {
    return this.request<{ checkpoints: CheckpointRecord[] }>(
      `/api/runs/${encodeURIComponent(id)}/checkpoints`,
    );
  }

  steerRun(id: string, message: string, stageId?: string) {
    return this.request<{ ok: boolean }>(`/api/runs/${encodeURIComponent(id)}/steer`, {
      method: 'POST',
      body: JSON.stringify({ message, stageId }),
    });
  }

  cancelRun(id: string, reason?: string) {
    return this.request<{ ok: boolean }>(`/api/runs/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    });
  }

  rewindRun(id: string, checkpointId: string) {
    return this.request<{ ok: boolean }>(`/api/runs/${encodeURIComponent(id)}/rewind`, {
      method: 'POST',
      body: JSON.stringify({ checkpointId }),
    });
  }

  forkRun(
    id: string,
    input: {
      checkpointId: string;
      runtime?: RuntimeId;
      model?: string;
      title?: string;
      prompt?: string;
    },
  ) {
    return this.request<{ run: RunRecord; stages: StageRecord[] }>(
      `/api/runs/${encodeURIComponent(id)}/fork`,
      { method: 'POST', body: JSON.stringify(input) },
    );
  }

  // Permissions
  listPermissions(status?: string, runId?: string) {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (runId) params.set('runId', runId);
    const q = params.toString();
    return this.request<{ permissions: PermissionRecord[] }>(`/api/permissions${q ? `?${q}` : ''}`);
  }

  decidePermission(
    id: string,
    decision: 'approve' | 'allow_once' | 'allow_session' | 'deny',
    note?: string,
  ) {
    return this.request<{ permission: PermissionRecord }>(
      `/api/permissions/${encodeURIComponent(id)}/decide`,
      { method: 'POST', body: JSON.stringify({ decision, note }) },
    );
  }

  // Costs
  getCostsSummary(filter?: { repoId?: string; runtime?: RuntimeId }) {
    const params = new URLSearchParams();
    if (filter?.repoId) params.set('repoId', filter.repoId);
    if (filter?.runtime) params.set('runtime', filter.runtime);
    const q = params.toString();
    return this.request<CostsSummaryResponse>(`/api/costs/summary${q ? `?${q}` : ''}`);
  }

  // Progression
  getSkills() {
    return this.request<{
      skills: SkillProgress[];
      totalLevel: number;
      totalXp: number;
      ironman: Record<string, unknown>;
    }>('/api/progression/skills');
  }

  getXpEvents(limit = 100) {
    return this.request<{ events: XpEvent[] }>(`/api/progression/events?limit=${limit}`);
  }

  getCollection() {
    return this.request<{ items: CollectionLogItem[]; unlockedCount: number; totalSlots: number }>(
      '/api/progression/collection',
    );
  }

  async fetchSkillCardSvg(params: {
    theme?: 'dark' | 'light' | 'stealth';
    stealth?: boolean;
    handle?: string;
  }): Promise<string> {
    const query = new URLSearchParams();
    if (params.theme) query.set('theme', params.theme);
    if (params.stealth !== undefined) query.set('stealth', params.stealth ? 'true' : 'false');
    if (params.handle) query.set('handle', params.handle);
    const headers = new Headers();
    if (this.bearerToken) {
      headers.set('Authorization', `Bearer ${this.bearerToken}`);
    }
    const res = await fetch(`${this.baseUrl}/api/progression/card.svg?${query.toString()}`, {
      headers,
      credentials: 'same-origin',
    });
    if (!res.ok) {
      throw new ApiError(res.status, `Request failed (${res.status})`);
    }
    return res.text();
  }

  getSlayerTasks(status?: string) {
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request<{ tasks: SlayerTask[]; streak: number }>(`/api/progression/slayer${q}`);
  }

  createSlayerTask(input: {
    repoId: string;
    title: string;
    sourceRef?: string;
    difficulty: SlayerDifficulty;
  }) {
    return this.request<{ task: SlayerTask }>('/api/progression/slayer', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  transitionSlayerTask(id: string, action: 'accept' | 'defer' | 'complete' | 'abandon') {
    return this.request<{ task: SlayerTask }>(
      `/api/progression/slayer/${encodeURIComponent(id)}/${action}`,
      { method: 'POST' },
    );
  }

  // Plugins, Settings & Themes
  listPlugins() {
    return this.request<{ plugins: PluginView[] }>('/api/plugins');
  }

  updatePlugin(id: string, patch: { enabled?: boolean; settings?: Record<string, unknown> }) {
    return this.request<{ plugin: PluginView }>(`/api/plugins/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  getSettings() {
    return this.request<{ settings: GridstoneSettings }>('/api/settings');
  }

  updateSettings(patch: Partial<GridstoneSettings>) {
    return this.request<{ settings: GridstoneSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  listThemes() {
    return this.request<{ themes: ThemeDefinition[] }>('/api/themes');
  }

  // Interactive Demo
  seedDemo() {
    return this.request<{
      ok: boolean;
      repos: number;
      runs: number;
      bankPresets: number;
    }>('/api/demo/seed', {
      method: 'POST',
    });
  }
}

export interface WsClientCallbacks {
  onOpen?: () => void;
  onClose?: () => void;
  onSnapshot?: (msg: Extract<WsServerMessage, { type: 'snapshot' }>) => void;
  onEventsBatch?: (events: EventRecord[]) => void;
}

/**
 * Reconnecting WebSocket client using single-use WS tickets, cursor-based resume,
 * and requestAnimationFrame batching for 60 FPS high-volume event streaming.
 */
export class GridstoneWsClient {
  private readonly api: GridstoneApiClient;
  private readonly callbacks: WsClientCallbacks;
  private ws: WebSocket | null = null;
  private lastSeq = 0;
  private closed = false;
  private reconnectDelayMs = 500;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingEvents: EventRecord[] = [];
  private rafHandle: number | null = null;

  constructor(api: GridstoneApiClient, callbacks: WsClientCallbacks) {
    this.api = api;
    this.callbacks = callbacks;
  }

  setLastSeq(seq: number): void {
    if (seq > this.lastSeq) {
      this.lastSeq = seq;
    }
  }

  getLastSeq(): number {
    return this.lastSeq;
  }

  async connect(): Promise<void> {
    if (this.closed || this.ws) return;
    try {
      const { ticket } = await this.api.mintWsTicket();
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws?ticket=${encodeURIComponent(ticket)}`;
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.addEventListener('open', () => {
        this.reconnectDelayMs = 500;
        this.callbacks.onOpen?.();
        const resumeMsg: WsClientMessage = {
          type: 'resume',
          lastSeq: this.lastSeq,
          subscriptions: { global: true },
        };
        ws.send(JSON.stringify(resumeMsg));
      });

      ws.addEventListener('message', (ev) => {
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(String(ev.data)) as WsServerMessage;
        } catch {
          return;
        }
        if (msg.type === 'ping') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'pong', ts: Date.now() } satisfies WsClientMessage));
          }
          return;
        }
        if (msg.type === 'snapshot') {
          this.setLastSeq(msg.seq);
          this.callbacks.onSnapshot?.(msg);
          return;
        }
        if (msg.type === 'replay_batch') {
          if (msg.toSeq > this.lastSeq) this.lastSeq = msg.toSeq;
          if (msg.events.length > 0) this.enqueueEvents(msg.events);
          return;
        }
        if (msg.type === 'event') {
          this.setLastSeq(msg.event.seq);
          this.enqueueEvents([msg.event]);
        }
      });

      ws.addEventListener('close', () => {
        this.ws = null;
        this.callbacks.onClose?.();
        this.scheduleReconnect();
      });

      ws.addEventListener('error', () => {
        // close listener handles reconnect
      });
    } catch {
      this.scheduleReconnect();
    }
  }

  private enqueueEvents(events: EventRecord[]): void {
    this.pendingEvents.push(...events);
    if (this.rafHandle !== null) return;
    this.rafHandle = window.requestAnimationFrame(() => {
      this.rafHandle = null;
      const batch = this.pendingEvents;
      this.pendingEvents = [];
      if (batch.length > 0) {
        this.callbacks.onEventsBatch?.(batch);
      }
    });
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer) return;
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(10_000, this.reconnectDelayMs * 1.6);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  disconnect(): void {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.rafHandle !== null) {
      window.cancelAnimationFrame(this.rafHandle);
      this.rafHandle = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

export const apiClient = new GridstoneApiClient();

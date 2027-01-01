import type {
  BankPreset,
  CheckpointRecord,
  CollectionLogItem,
  EventRecord,
  GridstoneSettings,
  PermissionRecord,
  PresetRecord,
  RunRecord,
  RuntimeId,
  SkillProgress,
  SlayerTask,
  StageRecord,
  ThemeDefinition,
  XpEvent,
} from '@gridstone/core';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import {
  type CostsSummaryResponse,
  type DoctorReport,
  GridstoneWsClient,
  type PluginView,
  type RepoWithTrust,
  type RuntimeMetadata,
  apiClient,
} from '../api/client';

export interface LogLineEntry {
  seq: number;
  runId: string | null;
  stageId: string | null;
  stageKey: string;
  kind: EventRecord['kind'];
  level: EventRecord['level'];
  text: string;
  ts: number;
}

const MAX_LOG_LINES_PER_RUN = 100_000;

export function formatEventToLogLine(event: EventRecord): LogLineEntry {
  const payload = event.payload ?? {};
  const stageKey = typeof payload.stageKey === 'string' ? payload.stageKey : '';
  let text = '';

  if (event.kind === 'log') {
    if (typeof payload.text === 'string') {
      text = payload.text;
    } else if (payload.type === 'command_result') {
      const argv = Array.isArray(payload.argv) ? payload.argv.join(' ') : 'command';
      const code = typeof payload.exitCode === 'number' ? payload.exitCode : '?';
      const out = typeof payload.stdout === 'string' ? payload.stdout.trim() : '';
      const err = typeof payload.stderr === 'string' ? payload.stderr.trim() : '';
      text = `$ ${argv} [exit ${code}]${out ? `\n${out}` : ''}${err ? `\n${err}` : ''}`;
    } else if (typeof payload.message === 'string') {
      text = `[${String(payload.code ?? 'error')}] ${payload.message}`;
    } else {
      text = JSON.stringify(payload);
    }
  } else if (event.kind === 'tool_call') {
    text = `→ ${String(payload.toolName ?? 'tool')} ${JSON.stringify(payload.input ?? {})}`;
  } else if (event.kind === 'tool_result') {
    const prefix = payload.isError ? '✗' : '✓';
    text = `${prefix} ${String(payload.toolName ?? 'tool')}: ${String(payload.outputPreview ?? '')}`;
  } else if (event.kind === 'stage_state') {
    text = `[stage:${stageKey || String(payload.stageKey ?? '')}] ${String(payload.status ?? '')}`;
  } else if (event.kind === 'permission') {
    const p = payload.permission as PermissionRecord | undefined;
    text = `[gate] ${String(payload.type ?? '')}: ${p?.title ?? ''}`;
  } else if (event.kind === 'guardrail') {
    const outcome = payload.outcome as { summary?: string } | undefined;
    text = `[guardrail] ${outcome?.summary ?? JSON.stringify(payload)}`;
  } else if (event.kind === 'cost') {
    const entry = payload.entry as { model?: string; costUsd?: number } | undefined;
    text = `[cost] ${entry?.model ?? ''} $${(entry?.costUsd ?? 0).toFixed(4)}`;
  } else if (event.kind === 'xp') {
    text = `[xp] +${String(payload.deltaXp ?? 0)} ${String(payload.skillId ?? '')} — ${String(payload.reason ?? '')}`;
  } else {
    text =
      `[system] ${String(payload.type ?? '')} ${payload.message ? String(payload.message) : ''}`.trim();
  }

  return {
    seq: event.seq,
    runId: event.runId,
    stageId: event.stageId,
    stageKey,
    kind: event.kind,
    level: event.level,
    text,
    ts: event.ts,
  };
}

export const useGridstoneStore = defineStore('gridstone', () => {
  // Core domain state
  const repos = ref<RepoWithTrust[]>([]);
  const runtimes = ref<RuntimeMetadata[]>([]);
  const doctorReport = ref<DoctorReport | null>(null);
  const presets = ref<PresetRecord[]>([]);
  const bankPresets = ref<BankPreset[]>([]);
  const runs = ref<RunRecord[]>([]);
  const activeRunId = ref<string | null>(null);
  const stages = ref<StageRecord[]>([]);
  const checkpoints = ref<CheckpointRecord[]>([]);
  const permissions = ref<PermissionRecord[]>([]);
  const costs = ref<CostsSummaryResponse | null>(null);
  const skills = ref<SkillProgress[]>([]);
  const xpEvents = ref<XpEvent[]>([]);
  const collection = ref<{ items: CollectionLogItem[]; unlockedCount: number; totalSlots: number }>(
    {
      items: [],
      unlockedCount: 0,
      totalSlots: 24,
    },
  );
  const slayerTasks = ref<SlayerTask[]>([]);
  const slayerStreak = ref<number>(0);
  const ironmanStreak = ref<number>(0);
  const settings = ref<GridstoneSettings>({
    version: 1,
    theme: 'obsidian-stone',
    stealthMode: false,
    stealthTheme: 'iron-slate',
    stealthRecordLedger: true,
    ironmanMode: 'none',
    dailyBudgetUsd: 25,
    logRetentionDays: 30,
    enabledPlugins: {},
    notifications: { desktop: true, webPush: false, audioChimes: false },
  });
  const plugins = ref<PluginView[]>([]);
  const themes = ref<ThemeDefinition[]>([]);
  const stealthMode = ref<boolean>(false);
  const connected = ref<boolean>(false);
  const loading = ref<boolean>(false);
  const errorMessage = ref<string | null>(null);

  // Floating XP drop queue (consumed by HUD overlay in Track 2B)
  const latestXpDrops = ref<
    Array<{ id: string; skillId: string; deltaXp: number; reason: string; leveledUp?: boolean }>
  >([]);

  // Non-reactive flat log buffer per run for 60 FPS streaming on 50k+ lines
  const logBuffers = new Map<string, LogLineEntry[]>();
  const logVersion = shallowRef<number>(0);

  let wsClient: GridstoneWsClient | null = null;

  const activeRun = computed(() => runs.value.find((r) => r.id === activeRunId.value) ?? null);
  const pendingPermissions = computed(() =>
    permissions.value.filter((p) => p.status === 'pending'),
  );
  const pendingCount = computed(() => pendingPermissions.value.length);
  const activeRuns = computed(() =>
    runs.value.filter(
      (r) => r.status === 'running' || r.status === 'waiting_approval' || r.status === 'queued',
    ),
  );

  function getLogLines(runId: string | null): readonly LogLineEntry[] {
    if (!runId) return [];
    return logBuffers.get(runId) ?? [];
  }

  function appendLogLine(runId: string, line: LogLineEntry): void {
    let buf = logBuffers.get(runId);
    if (!buf) {
      buf = [];
      logBuffers.set(runId, buf);
    }
    buf.push(line);
    if (buf.length > MAX_LOG_LINES_PER_RUN) {
      buf.splice(0, buf.length - MAX_LOG_LINES_PER_RUN);
    }
  }

  function clearLogBuffer(runId: string): void {
    logBuffers.delete(runId);
    logVersion.value += 1;
  }

  async function bootstrap(): Promise<void> {
    loading.value = true;
    errorMessage.value = null;
    try {
      const [
        reposRes,
        runtimesRes,
        presetsRes,
        bankRes,
        runsRes,
        permsRes,
        costsRes,
        skillsRes,
        colRes,
        slayerRes,
        pluginsRes,
        settingsRes,
        themesRes,
      ] = await Promise.all([
        apiClient.listRepos(),
        apiClient.listRuntimes(),
        apiClient.listPresets(),
        apiClient.listBankPresets(),
        apiClient.listRuns({ limit: 100 }),
        apiClient.listPermissions(),
        apiClient.getCostsSummary(),
        apiClient.getSkills(),
        apiClient.getCollection(),
        apiClient.getSlayerTasks(),
        apiClient.listPlugins(),
        apiClient.getSettings(),
        apiClient.listThemes(),
      ]);

      repos.value = reposRes.repos;
      runtimes.value = runtimesRes.runtimes;
      presets.value = presetsRes.presets;
      bankPresets.value = bankRes.bankPresets;
      runs.value = runsRes.runs;
      permissions.value = permsRes.permissions;
      costs.value = costsRes;
      skills.value = skillsRes.skills;
      collection.value = colRes;
      slayerTasks.value = slayerRes.tasks;
      slayerStreak.value = slayerRes.streak;
      ironmanStreak.value =
        typeof skillsRes.ironman?.streakCount === 'number' &&
        Number.isFinite(skillsRes.ironman.streakCount)
          ? skillsRes.ironman.streakCount
          : 0;
      plugins.value = pluginsRes.plugins;
      settings.value = settingsRes.settings;
      stealthMode.value = settingsRes.settings.stealthMode;
      themes.value = themesRes.themes;

      connectWebSocket();
    } catch (err) {
      errorMessage.value = (err as Error).message;
    } finally {
      loading.value = false;
    }
  }

  function connectWebSocket(): void {
    if (wsClient) return;
    wsClient = new GridstoneWsClient(apiClient, {
      onOpen: () => {
        connected.value = true;
      },
      onClose: () => {
        connected.value = false;
      },
      onSnapshot: (snap) => {
        runs.value = snap.runs;
        skills.value = snap.skills;
        slayerTasks.value = snap.activeSlayerTasks;
        // Merge pending permissions
        const pendingMap = new Map(snap.pendingPermissions.map((p) => [p.id, p]));
        permissions.value = [
          ...snap.pendingPermissions,
          ...permissions.value.filter((p) => p.status !== 'pending' && !pendingMap.has(p.id)),
        ];
      },
      onEventsBatch: (events) => {
        let logTouched = false;
        for (const ev of events) {
          if (ev.runId) {
            appendLogLine(ev.runId, formatEventToLogLine(ev));
            logTouched = true;
          }
          handleIncomingEvent(ev);
        }
        if (logTouched) {
          logVersion.value += 1;
        }
      },
    });
    void wsClient.connect();
  }

  function disconnectWebSocket(): void {
    if (wsClient) {
      wsClient.disconnect();
      wsClient = null;
    }
    connected.value = false;
  }

  function handleIncomingEvent(ev: EventRecord): void {
    const payload = ev.payload ?? {};

    if (ev.kind === 'stage_state' && ev.runId === activeRunId.value) {
      const stageKey = String(payload.stageKey ?? '');
      const status = String(payload.status ?? '') as StageRecord['status'];
      const target = stages.value.find((s) => s.stageKey === stageKey);
      if (target && status) {
        target.status = status;
      }
    }

    if (ev.kind === 'permission') {
      const perm = payload.permission as PermissionRecord | undefined;
      if (perm) {
        const idx = permissions.value.findIndex((p) => p.id === perm.id);
        if (idx >= 0) {
          permissions.value[idx] = perm;
        } else {
          permissions.value.unshift(perm);
        }
      }
    }

    if (ev.kind === 'xp') {
      const drop = {
        id: `${ev.seq}-${Date.now()}`,
        skillId: String(payload.skillId ?? 'smithing'),
        deltaXp: Number(payload.deltaXp ?? 0),
        reason: String(payload.reason ?? ''),
        leveledUp: Boolean(payload.leveledUp),
      };
      latestXpDrops.value.push(drop);
      if (latestXpDrops.value.length > 8) {
        latestXpDrops.value.shift();
      }
      const idx = skills.value.findIndex((s) => s.skillId === drop.skillId);
      if (idx >= 0 && typeof payload.totalXp === 'number') {
        skills.value[idx] = {
          ...skills.value[idx]!,
          xp: payload.totalXp,
          level: typeof payload.level === 'number' ? payload.level : skills.value[idx]!.level,
        };
      }
    }

    if (ev.kind === 'system') {
      const t = String(payload.type ?? '');
      if (
        t === 'run_created' ||
        t === 'run_completed' ||
        t === 'run_failed' ||
        t === 'run_cancelled' ||
        t === 'run_circuit_open'
      ) {
        void refreshRuns();
      }
      if (t === 'checkpoint_created' && ev.runId === activeRunId.value) {
        const cp = payload.checkpoint as CheckpointRecord | undefined;
        if (cp && !checkpoints.value.some((c) => c.id === cp.id)) {
          checkpoints.value.unshift(cp);
        }
      }
    }
  }

  async function refreshRepos(): Promise<void> {
    const res = await apiClient.listRepos();
    repos.value = res.repos;
  }

  async function refreshRuns(): Promise<void> {
    const res = await apiClient.listRuns({ limit: 100 });
    runs.value = res.runs;
  }

  async function refreshPermissions(): Promise<void> {
    const res = await apiClient.listPermissions();
    permissions.value = res.permissions;
  }

  async function refreshCosts(): Promise<void> {
    costs.value = await apiClient.getCostsSummary();
  }

  async function refreshPresets(): Promise<void> {
    const [p, b] = await Promise.all([apiClient.listPresets(), apiClient.listBankPresets()]);
    presets.value = p.presets;
    bankPresets.value = b.bankPresets;
  }

  async function refreshDoctor(ping = false): Promise<DoctorReport> {
    const report = await apiClient.doctorRuntimes(ping);
    doctorReport.value = report;
    return report;
  }

  async function selectRun(runId: string): Promise<void> {
    activeRunId.value = runId;
    const detail = await apiClient.getRun(runId);
    const idx = runs.value.findIndex((r) => r.id === runId);
    if (idx >= 0) {
      runs.value[idx] = detail.run;
    } else {
      runs.value.unshift(detail.run);
    }
    stages.value = detail.stages;
    checkpoints.value = detail.checkpoints;

    // Seed log buffer from persisted events
    const evRes = await apiClient.getRunEvents(runId, 0, 2000);
    const lines = evRes.events.map(formatEventToLogLine);
    logBuffers.set(runId, lines);
    logVersion.value += 1;
    wsClient?.setLastSeq(evRes.latestSeq);
  }

  async function launchRun(input: {
    repoId: string;
    presetId?: string;
    bankPresetId?: string;
    title?: string;
    prompt: string;
    runtime?: RuntimeId;
    model?: string;
    ironmanMode?: 'none' | 'standard' | 'hardcore';
    approvalMode?: 'plan' | 'ask' | 'accept_edits' | 'yolo';
    budgetUsd?: number;
  }): Promise<RunRecord> {
    const res = await apiClient.launchRun(input);
    runs.value.unshift(res.run);
    activeRunId.value = res.run.id;
    stages.value = res.stages;
    checkpoints.value = [];
    logBuffers.set(res.run.id, []);
    logVersion.value += 1;
    return res.run;
  }

  async function decidePermission(
    id: string,
    decision: 'approve' | 'allow_once' | 'allow_session' | 'deny',
    note?: string,
  ): Promise<void> {
    const res = await apiClient.decidePermission(id, decision, note);
    const idx = permissions.value.findIndex((p) => p.id === id);
    if (idx >= 0) {
      permissions.value[idx] = res.permission;
    }
  }

  async function toggleStealthMode(): Promise<void> {
    const next = !stealthMode.value;
    stealthMode.value = next;
    settings.value = { ...settings.value, stealthMode: next };
    if (next) {
      document.documentElement.setAttribute('data-stealth', 'true');
    } else {
      document.documentElement.removeAttribute('data-stealth');
    }
    try {
      const res = await apiClient.updateSettings({ stealthMode: next });
      settings.value = res.settings;
    } catch {
      // Keep local toggle responsive even offline
    }
  }

  function dismissXpDrop(id: string): void {
    latestXpDrops.value = latestXpDrops.value.filter((d) => d.id !== id);
  }

  return {
    repos,
    runtimes,
    doctorReport,
    presets,
    bankPresets,
    runs,
    activeRunId,
    activeRun,
    activeRuns,
    stages,
    checkpoints,
    permissions,
    pendingPermissions,
    pendingCount,
    costs,
    skills,
    xpEvents,
    collection,
    slayerTasks,
    slayerStreak,
    ironmanStreak,
    settings,
    plugins,
    themes,
    stealthMode,
    connected,
    loading,
    errorMessage,
    latestXpDrops,
    logVersion,
    getLogLines,
    clearLogBuffer,
    bootstrap,
    connectWebSocket,
    disconnectWebSocket,
    refreshRepos,
    refreshRuns,
    refreshPermissions,
    refreshCosts,
    refreshPresets,
    refreshDoctor,
    selectRun,
    launchRun,
    decidePermission,
    toggleStealthMode,
    dismissXpDrop,
  };
});

<script setup lang="ts">
import type {
  ClueStep,
  ClueTrailState,
  IronmanMode,
  SkillId,
  SlayerDifficulty,
  SlayerTask,
  ThemeDefinition,
} from '@gridstone/core';
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { apiClient } from './api/client';
import CommandPalette from './components/core/CommandPalette.vue';
import FleetSidebar, { type NavSection } from './components/core/FleetSidebar.vue';
import PermissionInbox from './components/core/PermissionInbox.vue';
import {
  ClueTrailPanel,
  CoachingPill,
  CollectionLogModal,
  IronmanToggle,
  LevelUpToast,
  type LevelUpEvent,
  type PairedDevice,
  PairingModal,
  PluginManagerDrawer,
  SkillCardExporter,
  SkillGridDrawer,
  SlayerQueuePanel,
  type XpDropItem,
  XpDropFeed,
} from './components/hud';
import {
  STEALTH_DICTIONARY,
  type StealthKey,
  t as translateStealth,
  useStealthMode,
} from './i18n/stealth';
import { ModeBadgeIcon } from './icons';
import {
  BUILTIN_PLUGINS,
  CLUE_STEPS,
  SKILL_IDS,
  getDefaultEnabledPlugins,
  playChime,
} from './plugins/catalog';
import { useGridstoneStore } from './stores/gridstone';
import { ThemeCustomizer, applyTheme, getStoredThemeId } from './themes';
import AddRepoWizard from './views/core/AddRepoWizard.vue';
import BankPresetsView from './views/core/BankPresetsView.vue';
import CostsView from './views/core/CostsView.vue';
import DashboardView from './views/core/DashboardView.vue';
import PipelineEditorView from './views/core/PipelineEditorView.vue';
import RunDetailView from './views/core/RunDetailView.vue';
import RuntimesHubView from './views/core/RuntimesHubView.vue';
import { MobilePairView, MobileShell, type MobileTab } from './views/mobile';

const route = useRoute();
const router = useRouter();
const store = useGridstoneStore();

// Single source of truth for shortcut binding lives in App.vue to avoid double-toggles
const { stealth: stealthRef, setStealth } = useStealthMode({ bindShortcut: false });

const hasUrlStealthParam =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('stealth');

const effectiveStealth = computed(() => stealthRef.value);

// Core UI state
const selectedRepoId = ref<string | null>(null);
const paletteOpen = ref(false);
const collectionOpen = ref(false);
const pairingOpen = ref(false);
const ironmanPopoverOpen = ref(false);
const mobileTab = ref<MobileTab>('inbox');
const activeThemeId = ref(getStoredThemeId());
const bootstrapped = ref(false);

// Right drawer state
type RightDrawerTab = 'skills' | 'plugins' | 'themes';
const rightDrawerOpen = ref(false);
const rightDrawerTab = ref<RightDrawerTab>('skills');

// Level-up toast state
const activeLevelUp = ref<LevelUpEvent | null>(null);
const seenXpDropIds = new Set<string>();

// Pairing modal state
const pairingLoading = ref(false);
const pairingError = ref<string | null>(null);
const pairingQr = ref<string | null>(null);
const pairingUrl = ref<string | null>(null);
const pairingExpiresInSec = ref(60);
const pairingScope = ref<'mobile' | 'readonly'>('mobile');
const pairedDevices = ref<PairedDevice[]>([]);
const mobileLaunchError = ref<string | null>(null);
const desktopCleanups: Array<() => void> = [];

// Plugin enabled map (initialized from catalog defaults, hydrated from store)
const enabledPlugins = ref<Record<string, boolean>>(getDefaultEnabledPlugins());

// Clue Trail interactive state (5-step read-only diagnostic mode)
const clueTrail = reactive<ClueTrailState>({
  id: 'clue-active-investigation',
  title: 'Diagnose unexpected regression in failing verification check',
  tier: 'medium',
  currentStep: 'observe',
  completedSteps: [],
  notes: {},
  editsUnlocked: false,
  verifiedRootCause: undefined,
});

// New Slayer/Issue form state
const newIssueTitle = ref('');
const newIssueDifficulty = ref<SlayerDifficulty>('medium');
const newIssueRef = ref('');
const creatingIssue = ref(false);

const isMobileLayout = computed(() => route.meta.layout === 'mobile');
const isMobilePair = computed(() => route.name === 'mobile-pair');

const activeSection = computed<NavSection>(() => route.meta.section ?? 'dashboard');

const activeRunIdFromRoute = computed<string>(() => {
  const raw = route.params.id;
  return typeof raw === 'string' ? raw : '';
});

const validSkillIdSet = new Set<string>(SKILL_IDS);

function toSkillId(raw: string): SkillId {
  return validSkillIdSet.has(raw) ? (raw as SkillId) : 'smithing';
}

function labelFn(key: string, fallback: string): string {
  if (key in STEALTH_DICTIONARY) {
    return translateStealth(key as StealthKey, effectiveStealth.value);
  }
  return fallback;
}

const activeViewTitle = computed(() => {
  const s = effectiveStealth.value;
  switch (activeSection.value) {
    case 'dashboard':
      return 'Command Center';
    case 'inbox':
      return 'Needs You';
    case 'runs':
      return store.activeRun?.title ?? 'Run Detail';
    case 'add-repo':
      return 'Add Repository';
    case 'pipelines':
      return 'Pipelines';
    case 'bank-presets':
      return translateStealth('workflow.bank-presets', s);
    case 'costs':
      return 'Cost Ledger';
    case 'runtimes':
      return 'Runtimes';
    case 'slayer':
      return translateStealth('workflow.slayer-queue', s);
    case 'clue-trails':
      return translateStealth('preset.clue-trail', s);
    case 'plugins':
      return translateStealth('hud.plugins', s);
    case 'themes':
      return 'Themes';
    case 'skill-card':
      return translateStealth('workflow.profile-card', s);
  }
});

// Bi-directional stealth sync between useStealthMode() and store.stealthMode
let syncingStealth = false;

watch(
  stealthRef,
  (next) => {
    if (syncingStealth) return;
    syncingStealth = true;
    store.stealthMode = next;
    store.settings = { ...store.settings, stealthMode: next };
    if (next && rightDrawerTab.value === 'skills') {
      rightDrawerOpen.value = false;
    }
    if (next) {
      collectionOpen.value = false;
    }
    syncingStealth = false;
  },
  { flush: 'sync' },
);

watch(
  () => store.stealthMode,
  (next) => {
    if (syncingStealth) return;
    syncingStealth = true;
    setStealth(next);
    if (next && rightDrawerTab.value === 'skills') {
      rightDrawerOpen.value = false;
    }
    if (next) {
      collectionOpen.value = false;
    }
    syncingStealth = false;
  },
  { flush: 'sync' },
);

// Sync plugin map from store.plugins whenever server returns plugin views
watch(
  () => store.plugins,
  (list) => {
    if (!list.length) return;
    const merged = { ...enabledPlugins.value };
    for (const p of list) {
      merged[p.id] = p.enabled;
    }
    enabledPlugins.value = merged;
  },
  { deep: true },
);

// Check whether a plugin is enabled (and allowed in Stealth Mode)
function isPluginVisible(pluginId: string): boolean {
  const meta = BUILTIN_PLUGINS.find((p) => p.id === pluginId);
  if (!meta) return false;
  if (effectiveStealth.value && meta.stealthHidden) return false;
  return enabledPlugins.value[pluginId] ?? meta.defaultEnabled;
}

const showXpDrops = computed(() => isPluginVisible('xp-drops'));
const showSkillGrid = computed(() => isPluginVisible('skill-grid-drawer'));
const showCollectionLog = computed(() => isPluginVisible('collection-log'));
const showCoach = computed(() => isPluginVisible('instructive-coach'));
const audioChimesActive = computed(() => isPluginVisible('audio-chimes'));

const xpDropsForHud = computed<XpDropItem[]>(() =>
  store.latestXpDrops.map((d) => ({
    id: d.id,
    skillId: toSkillId(d.skillId),
    deltaXp: d.deltaXp,
    reason: d.reason,
  })),
);

// Trigger optional chimes & level-up toast for newly arrived verified XP events
watch(
  () => store.latestXpDrops,
  (drops) => {
    for (const drop of drops) {
      if (seenXpDropIds.has(drop.id)) continue;
      seenXpDropIds.add(drop.id);
      if (drop.leveledUp && !effectiveStealth.value) {
        const sid = toSkillId(drop.skillId);
        const skillEntry = store.skills.find((s) => s.skillId === sid);
        activeLevelUp.value = {
          id: drop.id,
          skillId: sid,
          newLevel: skillEntry?.level ?? 2,
          evidenceSummary: drop.reason,
        };
        if (audioChimesActive.value) {
          playChime('levelup', { volume: 0.25 });
        }
      } else if (audioChimesActive.value && !effectiveStealth.value) {
        playChime('xp', { volume: 0.16 });
      }
    }
  },
  { deep: true },
);

async function toggleStealthSynced(): Promise<void> {
  const next = !effectiveStealth.value;
  setStealth(next);
  store.stealthMode = next;
  store.settings = { ...store.settings, stealthMode: next };
  try {
    const res = await apiClient.updateSettings({ stealthMode: next });
    store.settings = res.settings;
  } catch {
    // Keep responsive offline
  }
}

async function handlePluginToggle(pluginId: string, enabled: boolean): Promise<void> {
  enabledPlugins.value = { ...enabledPlugins.value, [pluginId]: enabled };
  try {
    await apiClient.updatePlugin(pluginId, { enabled });
  } catch {
    // Keep local toggle responsive offline
  }
}

async function handleIronmanChange(mode: IronmanMode): Promise<void> {
  store.settings = { ...store.settings, ironmanMode: mode };
  try {
    const res = await apiClient.updateSettings({ ironmanMode: mode });
    store.settings = res.settings;
  } catch {
    // Keep local toggle responsive offline
  }
}

function handleThemeChange(theme: ThemeDefinition): void {
  activeThemeId.value = theme.id;
  store.settings = { ...store.settings, theme: theme.id };
  void apiClient.updateSettings({ theme: theme.id }).catch(() => {});
}

// Drawer helpers
function toggleRightDrawer(tab: RightDrawerTab): void {
  if (tab === 'skills' && effectiveStealth.value) return;
  if (rightDrawerOpen.value && rightDrawerTab.value === tab) {
    rightDrawerOpen.value = false;
  } else {
    rightDrawerTab.value = tab;
    rightDrawerOpen.value = true;
  }
}

// Navigation helpers
function navigateToSection(section: NavSection): void {
  ironmanPopoverOpen.value = false;
  switch (section) {
    case 'dashboard':
      void router.push('/');
      break;
    case 'inbox':
      void router.push('/inbox');
      break;
    case 'runs':
      if (store.activeRunId) {
        void router.push(`/runs/${encodeURIComponent(store.activeRunId)}`);
      } else {
        void router.push('/');
      }
      break;
    case 'add-repo':
      void router.push('/add-repo');
      break;
    case 'pipelines':
      void router.push('/pipelines');
      break;
    case 'bank-presets':
      void router.push('/bank-presets');
      break;
    case 'costs':
      void router.push('/costs');
      break;
    case 'runtimes':
      void router.push('/runtimes');
      break;
    case 'slayer':
      void router.push('/slayer');
      break;
    case 'clue-trails':
      void router.push('/clue-trails');
      break;
    case 'plugins':
      void router.push('/plugins');
      break;
    case 'themes':
      void router.push('/themes');
      break;
    case 'skill-card':
      void router.push('/skill-card');
      break;
  }
}

function openRun(runId: string): void {
  void router.push(`/runs/${encodeURIComponent(runId)}`);
}

function selectRepo(repoId: string | null): void {
  selectedRepoId.value = repoId;
  if (activeSection.value !== 'dashboard') {
    void router.push('/');
  }
}

async function launchBankPreset(bankPresetId: string): Promise<void> {
  const bp = store.bankPresets.find((b) => b.id === bankPresetId);
  if (!bp) return;
  const repoId = bp.repoId ?? selectedRepoId.value ?? store.repos[0]?.id;
  if (!repoId) {
    void router.push('/add-repo');
    return;
  }
  try {
    const run = await store.launchRun({
      repoId,
      bankPresetId: bp.id,
      prompt: `Launch ${bp.name}`,
    });
    openRun(run.id);
  } catch (err) {
    store.errorMessage = err instanceof Error ? err.message : 'Unable to launch preset.';
  }
}

// Pairing modal actions
async function openPairingModal(): Promise<void> {
  pairingOpen.value = true;
  await refreshPairingData(pairingScope.value);
}

async function refreshPairingData(scope: 'mobile' | 'readonly' = pairingScope.value): Promise<void> {
  pairingScope.value = scope;
  pairingLoading.value = true;
  pairingError.value = null;
  try {
    const [pairRes, devicesRes] = await Promise.all([
      apiClient.createPairingCode(scope),
      apiClient.listDevices(),
    ]);
    pairingQr.value = pairRes.qrDataUrl;
    pairingUrl.value = pairRes.url;
    pairingExpiresInSec.value = Math.max(
      1,
      Math.round((pairRes.expiresAt - Date.now()) / 1000),
    );
    pairedDevices.value = devicesRes.devices.map((d) => ({
      id: d.id,
      deviceName: d.deviceName,
      scope: d.scope,
      lastIp: d.lastIp,
      lastUsedAt: d.lastUsedAt,
      revokedAt: d.revokedAt,
    }));
  } catch (err) {
    pairingError.value = err instanceof Error ? err.message : 'Unable to generate pairing QR.';
  } finally {
    pairingLoading.value = false;
  }
}

async function revokePairedDevice(deviceId: string): Promise<void> {
  try {
    await apiClient.revokeDevice(deviceId);
    pairedDevices.value = pairedDevices.value.map((d) =>
      d.id === deviceId ? { ...d, revokedAt: Date.now() } : d,
    );
  } catch {
    // Ignore revoke error cleanly
  }
}

// Slayer Queue actions
async function createIssueTask(): Promise<void> {
  const title = newIssueTitle.value.trim();
  const repoId = selectedRepoId.value ?? store.repos[0]?.id;
  if (!title || !repoId) return;
  creatingIssue.value = true;
  store.errorMessage = null;
  try {
    const res = await apiClient.createSlayerTask({
      repoId,
      title,
      difficulty: newIssueDifficulty.value,
      sourceRef: newIssueRef.value.trim() || undefined,
    });
    store.slayerTasks.unshift(res.task);
    newIssueTitle.value = '';
    newIssueRef.value = '';
  } catch (err) {
    store.errorMessage = err instanceof Error ? err.message : 'Unable to create issue item.';
  } finally {
    creatingIssue.value = false;
  }
}

async function handleSlayerLaunch(task: SlayerTask): Promise<void> {
  store.errorMessage = null;
  try {
    await apiClient.transitionSlayerTask(task.id, 'accept');
    task.status = 'active';
  } catch {
    // Continue to launch run even if already accepted
  }
  try {
    const run = await store.launchRun({
      repoId: task.repoId,
      presetId: 'slayer-task',
      title: task.title,
      prompt: `Resolve issue: ${task.title}${task.sourceRef ? ` (${task.sourceRef})` : ''}`,
    });
    openRun(run.id);
  } catch (err) {
    store.errorMessage = err instanceof Error ? err.message : 'Unable to launch issue fix run.';
  }
}

async function handleSlayerDefer(task: SlayerTask): Promise<void> {
  try {
    const res = await apiClient.transitionSlayerTask(task.id, 'defer');
    const idx = store.slayerTasks.findIndex((item) => item.id === task.id);
    if (idx >= 0) store.slayerTasks[idx] = res.task;
  } catch {
    task.status = 'deferred';
  }
}

async function handleSlayerAbandon(task: SlayerTask): Promise<void> {
  try {
    const res = await apiClient.transitionSlayerTask(task.id, 'abandon');
    const idx = store.slayerTasks.findIndex((item) => item.id === task.id);
    if (idx >= 0) store.slayerTasks[idx] = res.task;
  } catch {
    task.status = 'abandoned';
  }
}

// Clue Trail actions
function handleClueAdvance(payload: {
  step: ClueStep;
  note: string;
  verifiedRootCause?: string;
}): void {
  clueTrail.notes[payload.step] = payload.note;
  if (!clueTrail.completedSteps.includes(payload.step)) {
    clueTrail.completedSteps.push(payload.step);
  }
  if (payload.verifiedRootCause) {
    clueTrail.verifiedRootCause = payload.verifiedRootCause;
  }
  const idx = CLUE_STEPS.indexOf(payload.step);
  if (idx >= 0 && idx < CLUE_STEPS.length - 1) {
    clueTrail.currentStep = CLUE_STEPS[idx + 1]!;
  }
}

async function handleClueApproveFix(note: string): Promise<void> {
  clueTrail.notes.recommend_fix = note;
  if (!clueTrail.completedSteps.includes('recommend_fix')) {
    clueTrail.completedSteps.push('recommend_fix');
  }
  clueTrail.editsUnlocked = true;
  const repoId = selectedRepoId.value ?? store.repos[0]?.id;
  if (!repoId) return;
  store.errorMessage = null;
  try {
    const run = await store.launchRun({
      repoId,
      presetId: 'clue-trail',
      title: clueTrail.title,
      prompt: `Apply verified root-cause fix: ${clueTrail.verifiedRootCause ?? clueTrail.title}\n\nPlan: ${note}`,
    });
    openRun(run.id);
  } catch (err) {
    store.errorMessage = err instanceof Error ? err.message : 'Unable to launch investigation fix run.';
  }
}

// Mobile actions
async function handleMobileLaunch(payload: {
  repoId: string;
  prompt: string;
  presetId: string;
}): Promise<void> {
  mobileLaunchError.value = null;
  const repoId = payload.repoId || store.repos[0]?.id;
  if (!repoId) {
    mobileLaunchError.value = 'No repository registered yet.';
    return;
  }
  try {
    await store.launchRun({
      repoId,
      presetId: payload.presetId,
      prompt: payload.prompt,
    });
  } catch (err) {
    mobileLaunchError.value = err instanceof Error ? err.message : 'Unable to launch run.';
  }
}

// Keyboard shortcuts: Cmd+K, Cmd+Shift+S, Escape, j/k run traversal
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function handleGlobalKeydown(event: KeyboardEvent): void {
  const isMod = event.metaKey || event.ctrlKey;

  if (isMod && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    paletteOpen.value = !paletteOpen.value;
    return;
  }

  if (isMod && event.shiftKey && event.key.toLowerCase() === 's') {
    event.preventDefault();
    void toggleStealthSynced();
    return;
  }

  if (event.key === 'Escape') {
    if (ironmanPopoverOpen.value) {
      ironmanPopoverOpen.value = false;
      return;
    }
    if (paletteOpen.value) {
      paletteOpen.value = false;
      return;
    }
    if (collectionOpen.value) {
      collectionOpen.value = false;
      return;
    }
    if (pairingOpen.value) {
      pairingOpen.value = false;
      return;
    }
    if (rightDrawerOpen.value) {
      rightDrawerOpen.value = false;
    }
    return;
  }

  if (
    isMobileLayout.value ||
    paletteOpen.value ||
    collectionOpen.value ||
    pairingOpen.value ||
    rightDrawerOpen.value ||
    ironmanPopoverOpen.value ||
    (activeSection.value !== 'dashboard' && activeSection.value !== 'runs') ||
    isEditableTarget(event.target)
  ) {
    return;
  }

  if ((event.key === 'j' || event.key === 'k') && store.runs.length > 0) {
    const currentIdx = store.runs.findIndex((r) => r.id === activeRunIdFromRoute.value);
    const delta = event.key === 'j' ? 1 : -1;
    const nextIdx =
      currentIdx < 0
        ? 0
        : (currentIdx + delta + store.runs.length) % store.runs.length;
    const nextRun = store.runs[nextIdx];
    if (nextRun) {
      event.preventDefault();
      openRun(nextRun.id);
    }
  }
}

onMounted(async () => {
  window.addEventListener('keydown', handleGlobalKeydown);

  const desktop = typeof window !== 'undefined' ? window.gridstoneDesktop : undefined;
  if (desktop) {
    desktopCleanups.push(
      desktop.onNavigate((targetRoute) => {
        if (typeof targetRoute === 'string' && targetRoute.startsWith('/')) {
          void router.push(targetRoute);
        }
      }),
      desktop.onToggleStealth(() => {
        void toggleStealthSynced();
      }),
      desktop.onOpenCommandPalette(() => {
        paletteOpen.value = !paletteOpen.value;
      }),
    );
  }

  // Check if mobile pairing already saved a bearer token
  if (typeof window !== 'undefined') {
    try {
      const mobileToken = window.localStorage.getItem('gridstone:device-token');
      if (mobileToken && isMobileLayout.value) {
        apiClient.setBearerToken(mobileToken);
      }
    } catch {
      // Ignore storage access errors
    }
  }

  if (isMobilePair.value) {
    bootstrapped.value = true;
    return;
  }

  await store.bootstrap();

  if (hasUrlStealthParam) {
    // URL ?stealth=1 / ?stealth=0 explicitly overrides persisted default for this session
    store.stealthMode = stealthRef.value;
    store.settings = { ...store.settings, stealthMode: stealthRef.value };
  } else {
    setStealth(store.settings.stealthMode);
    store.stealthMode = store.settings.stealthMode;
  }

  if (store.settings.theme) {
    const applied = applyTheme(store.settings.theme);
    activeThemeId.value = applied.id;
  }

  bootstrapped.value = true;
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown);
  while (desktopCleanups.length > 0) {
    const cleanup = desktopCleanups.pop();
    cleanup?.();
  }
  store.disconnectWebSocket();
});

const ironmanBadgeLabel = computed(() => {
  const mode = store.settings.ironmanMode;
  if (mode === 'hardcore') {
    return effectiveStealth.value ? 'Strict Local' : 'Hardcore';
  }
  if (mode === 'standard') {
    return effectiveStealth.value ? 'Local-Only' : 'Ironman';
  }
  return effectiveStealth.value ? 'Local: Off' : 'Standard';
});
</script>

<template>
  <!-- Mobile PWA Layout (/m, /m/, /m/pair) -->
  <template v-if="isMobileLayout">
    <MobilePairView
      v-if="isMobilePair"
      @paired="(token) => { apiClient.setBearerToken(token); void store.bootstrap(); }"
    />
    <MobileShell
      v-else
      v-model:active-tab="mobileTab"
      :pending-permissions="store.pendingPermissions"
      :runs="store.runs"
      :repos="store.repos"
      :skills="store.skills"
      :stealth="effectiveStealth"
      :connected="store.connected"
      :launch-error="mobileLaunchError"
      @approve-permission="(id) => void store.decidePermission(id, 'allow_once')"
      @deny-permission="(id) => void store.decidePermission(id, 'deny')"
      @open-run="(id) => void store.selectRun(id)"
      @launch-run="handleMobileLaunch"
      @clear-launch-error="mobileLaunchError = null"
      @toggle-stealth="() => void toggleStealthSynced()"
    />
  </template>

  <!-- Desktop Command Center Layout -->
  <div
    v-else
    class="h-screen w-screen flex overflow-hidden"
    style="background-color: var(--gs-bg-canvas); color: var(--gs-text-primary);"
  >
    <!-- Left Sidebar -->
    <FleetSidebar
      :active-section="activeSection"
      :selected-repo-id="selectedRepoId"
      :label-fn="labelFn"
      @navigate="navigateToSection"
      @select-repo="selectRepo"
      @select-run="openRun"
      @launch-bank-preset="launchBankPreset"
      @open-palette="paletteOpen = true"
    />

    <!-- Center Column: Top Header + Main Workspace -->
    <div class="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
      <!-- Sleek 48px Obsidian Stone Header Bar -->
      <header
        class="h-12 shrink-0 px-4 border-b flex items-center justify-between gap-3 relative z-30"
        style="
          background-color: var(--gs-bg-surface);
          border-color: var(--gs-border-subtle);
        "
      >
        <!-- Left: Active View Title -->
        <div class="flex items-center gap-2.5 min-w-0">
          <span
            class="text-[14px] font-semibold tracking-tight truncate"
            style="font-family: var(--gs-font-display); color: var(--gs-text-primary);"
          >
            {{ activeViewTitle }}
          </span>
          <span
            v-if="store.pendingCount > 0"
            class="px-1.5 py-0.5 rounded-full text-[10px] font-semibold tabular-nums shrink-0"
            style="background-color: var(--gs-warning); color: var(--gs-text-on-accent);"
          >
            {{ store.pendingCount }}
          </span>
        </div>

        <!-- Right: Compact Restraint Controls -->
        <div class="flex items-center gap-1.5 shrink-0">
          <!-- Ironman / Local-Only compact badge popover -->
          <div class="relative">
            <button
              type="button"
              class="h-7 px-2 rounded border flex items-center gap-1.5 text-[11px] font-medium cursor-pointer transition-colors"
              :style="
                store.settings.ironmanMode === 'hardcore'
                  ? 'border-color: var(--gs-danger); color: var(--gs-danger); background: var(--gs-bg-canvas);'
                  : store.settings.ironmanMode === 'standard'
                    ? 'border-color: var(--gs-accent-primary); color: var(--gs-accent-primary); background: var(--gs-accent-tint);'
                    : 'border-color: var(--gs-border-subtle); color: var(--gs-text-muted); background: transparent;'
              "
              :title="translateStealth('mode.ironman', effectiveStealth)"
              :aria-label="translateStealth('mode.ironman', effectiveStealth)"
              :aria-expanded="ironmanPopoverOpen"
              @click="ironmanPopoverOpen = !ironmanPopoverOpen"
            >
              <ModeBadgeIcon
                :mode="store.settings.ironmanMode === 'hardcore' ? 'hcim' : 'ironman'"
                :size="13"
              />
              <span class="hidden sm:inline">{{ ironmanBadgeLabel }}</span>
            </button>

            <div
              v-if="ironmanPopoverOpen"
              class="absolute right-0 top-9 w-80 z-40 rounded-lg shadow-xl"
            >
              <IronmanToggle
                :model-value="store.settings.ironmanMode"
                :stealth="effectiveStealth"
                :streak-count="store.ironmanStreak"
                @change="handleIronmanChange"
              />
            </div>
          </div>

          <!-- Pair Mobile QR Button -->
          <button
            type="button"
            class="h-7 px-2 rounded border text-[11px] font-medium cursor-pointer hover:opacity-90"
            style="border-color: var(--gs-border-subtle); color: var(--gs-text-secondary);"
            title="Pair Mobile Device"
            aria-label="Pair mobile device"
            @click="openPairingModal"
          >
            Pair QR
          </button>

          <!-- Skill Grid Drawer Toggle (hidden in Stealth Mode) -->
          <button
            v-if="showSkillGrid"
            type="button"
            class="h-7 px-2 rounded border text-[11px] font-medium cursor-pointer"
            :style="
              rightDrawerOpen && rightDrawerTab === 'skills'
                ? 'border-color: var(--gs-accent-primary); color: var(--gs-accent-primary); background: var(--gs-accent-tint);'
                : 'border-color: var(--gs-border-subtle); color: var(--gs-text-secondary);'
            "
            @click="toggleRightDrawer('skills')"
          >
            {{ translateStealth('hud.skill-grid', false) }}
          </button>

          <!-- Collection Log Modal Button (hidden in Stealth Mode) -->
          <button
            v-if="showCollectionLog"
            type="button"
            class="h-7 px-2 rounded border text-[11px] font-medium cursor-pointer"
            style="border-color: var(--gs-border-subtle); color: var(--gs-text-secondary);"
            @click="collectionOpen = true"
          >
            {{ translateStealth('hud.collection-log', false) }}
          </button>

          <!-- Plugins Drawer Toggle -->
          <button
            type="button"
            class="h-7 px-2 rounded border text-[11px] font-medium cursor-pointer"
            :style="
              rightDrawerOpen && rightDrawerTab === 'plugins'
                ? 'border-color: var(--gs-accent-primary); color: var(--gs-accent-primary); background: var(--gs-accent-tint);'
                : 'border-color: var(--gs-border-subtle); color: var(--gs-text-secondary);'
            "
            @click="toggleRightDrawer('plugins')"
          >
            {{ translateStealth('hud.plugins', effectiveStealth) }}
          </button>

          <!-- Themes Drawer Toggle -->
          <button
            type="button"
            class="h-7 px-2 rounded border text-[11px] font-medium cursor-pointer"
            :style="
              rightDrawerOpen && rightDrawerTab === 'themes'
                ? 'border-color: var(--gs-accent-primary); color: var(--gs-accent-primary); background: var(--gs-accent-tint);'
                : 'border-color: var(--gs-border-subtle); color: var(--gs-text-secondary);'
            "
            @click="toggleRightDrawer('themes')"
          >
            Themes
          </button>

          <!-- 1-Click Stealth Mode Visor Toggle (Cmd+Shift+S) -->
          <button
            type="button"
            class="h-7 px-2 rounded border flex items-center gap-1.5 text-[11px] font-medium cursor-pointer"
            :style="
              effectiveStealth
                ? 'border-color: var(--gs-accent-primary); color: var(--gs-accent-primary); background: var(--gs-accent-tint);'
                : 'border-color: var(--gs-border-default); color: var(--gs-text-secondary);'
            "
            :title="`${translateStealth('mode.stealth.enable', effectiveStealth)} (⌘⇧S)`"
            :aria-pressed="effectiveStealth"
            data-testid="stealth-toggle"
            @click="toggleStealthSynced"
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path v-if="effectiveStealth" d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6Z" />
              <circle v-if="effectiveStealth" cx="12" cy="12" r="2.5" />
              <path v-else d="M4 9l8-4 8 4v4c0 4-3.5 6.5-8 8-4.5-1.5-8-4-8-8V9Z" />
              <path v-if="!effectiveStealth" d="M8 12h8" />
            </svg>
            <span class="hidden md:inline">{{ effectiveStealth ? 'Neutral' : 'Stealth' }}</span>
          </button>

          <!-- Cmd+K Search Pill -->
          <button
            type="button"
            class="h-7 px-2.5 rounded border flex items-center gap-1.5 text-[11px] cursor-pointer"
            style="
              background-color: var(--gs-bg-canvas);
              border-color: var(--gs-border-subtle);
              color: var(--gs-text-muted);
            "
            aria-label="Open command palette"
            @click="paletteOpen = true"
          >
            <span class="hidden lg:inline">Search…</span>
            <kbd class="font-mono text-[10px] tabular-nums" style="color: var(--gs-text-secondary);">⌘K</kbd>
          </button>

          <!-- Connection Status Dot -->
          <span
            class="w-2 h-2 rounded-full ml-1 shrink-0"
            :title="store.connected ? 'WebSocket connected' : 'Offline / reconnecting'"
            :style="{ backgroundColor: store.connected ? 'var(--gs-success)' : 'var(--gs-warning)' }"
          />
        </div>
      </header>

      <!-- Workspace Body: Main View + Optional Right Drawer -->
      <div class="flex-1 min-h-0 flex overflow-hidden">
        <main class="flex-1 min-w-0 overflow-y-auto">
          <!-- Loading / error banner -->
          <div
            v-if="store.errorMessage"
            role="alert"
            class="mx-6 mt-4 rounded-md border px-3 py-2 text-[12px] flex items-center justify-between gap-2"
            style="
              background-color: rgba(214, 90, 95, 0.12);
              border-color: var(--gs-danger);
              color: var(--gs-danger);
            "
          >
            <span>{{ store.errorMessage }}</span>
            <button
              type="button"
              class="text-[11px] px-1.5 py-0.5 rounded cursor-pointer hover:opacity-80 shrink-0"
              aria-label="Dismiss error"
              @click="store.errorMessage = null"
            >
              ✕
            </button>
          </div>

          <!-- Core Routes -->
          <DashboardView
            v-if="activeSection === 'dashboard'"
            :selected-repo-id="selectedRepoId"
            :label-fn="labelFn"
            @open-run="openRun"
            @open-add-repo="navigateToSection('add-repo')"
            @open-runtimes="navigateToSection('runtimes')"
          />

          <div v-else-if="activeSection === 'inbox'" class="p-6 max-w-4xl mx-auto space-y-4">
            <div>
              <h2
                class="text-[20px] font-semibold"
                style="font-family: var(--gs-font-display); color: var(--gs-text-primary);"
              >
                Needs You
              </h2>
              <p class="text-[12.5px]" style="color: var(--gs-text-muted);">
                Unified approval queue for plan reviews, command escalations, Trust Hash changes, and PR merges.
              </p>
            </div>
            <CoachingPill
              v-if="showCoach"
              :tip="translateStealth('coach.worktree-isolated.pill', effectiveStealth)"
              :why="translateStealth('coach.worktree-isolated.why', effectiveStealth)"
              tone="gold"
            />
            <PermissionInbox
              :permissions="store.pendingPermissions"
              @decide="({ id, decision, note }) => void store.decidePermission(id, decision, note)"
              @open-run="openRun"
            />
          </div>

          <RunDetailView
            v-else-if="activeSection === 'runs' && activeRunIdFromRoute"
            :run-id="activeRunIdFromRoute"
            @back="navigateToSection('dashboard')"
            @open-run="openRun"
          />

          <AddRepoWizard
            v-else-if="activeSection === 'add-repo'"
            @done="(repoId) => { selectedRepoId = repoId; navigateToSection('dashboard'); }"
            @cancel="navigateToSection('dashboard')"
          />

          <PipelineEditorView v-else-if="activeSection === 'pipelines'" />

          <BankPresetsView
            v-else-if="activeSection === 'bank-presets'"
            @launched="openRun"
          />

          <CostsView v-else-if="activeSection === 'costs'" />

          <RuntimesHubView v-else-if="activeSection === 'runtimes'" />

          <!-- Track 2B Views -->
          <div v-else-if="activeSection === 'slayer'" class="p-6 max-w-4xl mx-auto space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2
                  class="text-[20px] font-semibold"
                  style="font-family: var(--gs-font-display); color: var(--gs-text-primary);"
                >
                  {{ translateStealth('workflow.slayer-queue', effectiveStealth) }}
                </h2>
                <p class="text-[12.5px]" style="color: var(--gs-text-muted);">
                  Queue assigned issues or aged TODO/FIXME entries and launch focused resolution runs.
                </p>
              </div>
            </div>

            <form
              class="rounded-lg border p-3.5 flex flex-wrap items-center gap-2"
              style="
                background-color: var(--gs-bg-surface);
                border-color: var(--gs-border-subtle);
              "
              @submit.prevent="createIssueTask"
            >
              <input
                v-model="newIssueTitle"
                type="text"
                placeholder="Add issue or TODO item…"
                class="flex-1 min-w-[200px] rounded border px-2.5 py-1.5 text-[12.5px] outline-none"
                style="
                  background-color: var(--gs-bg-canvas);
                  border-color: var(--gs-border-default);
                  color: var(--gs-text-primary);
                "
              />
              <input
                v-model="newIssueRef"
                type="text"
                placeholder="#42 or path:L12"
                class="w-36 rounded border px-2.5 py-1.5 text-[12px] font-mono outline-none"
                style="
                  background-color: var(--gs-bg-canvas);
                  border-color: var(--gs-border-default);
                  color: var(--gs-text-primary);
                "
              />
              <select
                v-model="newIssueDifficulty"
                class="rounded border px-2 py-1.5 text-[12px] outline-none"
                style="
                  background-color: var(--gs-bg-canvas);
                  border-color: var(--gs-border-default);
                  color: var(--gs-text-primary);
                "
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
                <option value="boss">Critical</option>
              </select>
              <button
                type="submit"
                :disabled="creatingIssue || !newIssueTitle.trim() || store.repos.length === 0"
                class="px-3.5 py-1.5 rounded text-[12px] font-semibold cursor-pointer disabled:opacity-50"
                style="background-color: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
              >
                Add Item
              </button>
            </form>

            <SlayerQueuePanel
              :tasks="store.slayerTasks"
              :streak-count="store.slayerStreak"
              :stealth="effectiveStealth"
              @launch="handleSlayerLaunch"
              @defer="handleSlayerDefer"
              @abandon="handleSlayerAbandon"
            />
          </div>

          <div v-else-if="activeSection === 'clue-trails'" class="p-6 max-w-4xl mx-auto space-y-4">
            <div>
              <h2
                class="text-[20px] font-semibold"
                style="font-family: var(--gs-font-display); color: var(--gs-text-primary);"
              >
                {{ translateStealth('preset.clue-trail', effectiveStealth) }}
              </h2>
              <p class="text-[12.5px]" style="color: var(--gs-text-muted);">
                Structured 5-step read-only diagnostic workflow locking source edits until root cause is verified.
              </p>
            </div>
            <CoachingPill
              v-if="showCoach"
              :tip="translateStealth('coach.clue-lock.pill', effectiveStealth)"
              :why="translateStealth('coach.clue-lock.why', effectiveStealth)"
              tone="info"
            />
            <ClueTrailPanel
              :trail="clueTrail"
              :stealth="effectiveStealth"
              @advance="handleClueAdvance"
              @approve-fix="handleClueApproveFix"
            />
          </div>

          <div v-else-if="activeSection === 'plugins'" class="p-6 max-w-3xl mx-auto space-y-4">
            <PluginManagerDrawer
              :enabled-map="enabledPlugins"
              :plugins="store.plugins"
              :stealth="effectiveStealth"
              @toggle="handlePluginToggle"
            />
          </div>

          <div v-else-if="activeSection === 'themes'" class="p-6 max-w-3xl mx-auto space-y-4">
            <ThemeCustomizer
              v-model="activeThemeId"
              :stealth="effectiveStealth"
              @change="handleThemeChange"
            />
          </div>

          <div v-else-if="activeSection === 'skill-card'" class="p-6 max-w-3xl mx-auto space-y-4">
            <SkillCardExporter
              :skills="store.skills"
              :collection-unlocked="store.collection.unlockedCount"
              :collection-total="store.collection.totalSlots"
              :ironman-mode="store.settings.ironmanMode"
              :stealth="effectiveStealth"
              fetch-from-server
            />
          </div>
        </main>

        <!-- Collapsible Right Drawer -->
        <aside
          v-if="rightDrawerOpen"
          class="w-80 xl:w-96 shrink-0 border-l h-full flex flex-col overflow-hidden"
          style="
            background-color: var(--gs-bg-surface);
            border-color: var(--gs-border-subtle);
          "
        >
          <div
            class="h-10 px-3 border-b flex items-center justify-between gap-2 shrink-0"
            style="border-color: var(--gs-border-subtle);"
          >
            <div class="flex items-center gap-1">
              <button
                v-if="showSkillGrid"
                type="button"
                class="px-2 py-1 rounded text-[11px] font-medium cursor-pointer"
                :style="
                  rightDrawerTab === 'skills'
                    ? 'background: var(--gs-accent-tint); color: var(--gs-accent-primary);'
                    : 'color: var(--gs-text-muted);'
                "
                @click="rightDrawerTab = 'skills'"
              >
                {{ translateStealth('hud.skill-grid', false) }}
              </button>
              <button
                type="button"
                class="px-2 py-1 rounded text-[11px] font-medium cursor-pointer"
                :style="
                  rightDrawerTab === 'plugins'
                    ? 'background: var(--gs-accent-tint); color: var(--gs-accent-primary);'
                    : 'color: var(--gs-text-muted);'
                "
                @click="rightDrawerTab = 'plugins'"
              >
                {{ translateStealth('hud.plugins', effectiveStealth) }}
              </button>
              <button
                type="button"
                class="px-2 py-1 rounded text-[11px] font-medium cursor-pointer"
                :style="
                  rightDrawerTab === 'themes'
                    ? 'background: var(--gs-accent-tint); color: var(--gs-accent-primary);'
                    : 'color: var(--gs-text-muted);'
                "
                @click="rightDrawerTab = 'themes'"
              >
                Themes
              </button>
            </div>
            <button
              type="button"
              class="text-[11px] px-1.5 py-0.5 rounded cursor-pointer hover:opacity-80"
              style="color: var(--gs-text-muted);"
              aria-label="Close right drawer"
              @click="rightDrawerOpen = false"
            >
              ✕
            </button>
          </div>

          <div class="flex-1 overflow-y-auto p-3 space-y-3">
            <SkillGridDrawer
              v-if="rightDrawerTab === 'skills' && showSkillGrid"
              :skills="store.skills"
              :stealth="effectiveStealth"
              @select="() => navigateToSection('skill-card')"
            />
            <PluginManagerDrawer
              v-else-if="rightDrawerTab === 'plugins'"
              :enabled-map="enabledPlugins"
              :plugins="store.plugins"
              :stealth="effectiveStealth"
              @toggle="handlePluginToggle"
            />
            <ThemeCustomizer
              v-else
              v-model="activeThemeId"
              :stealth="effectiveStealth"
              @change="handleThemeChange"
            />
          </div>
        </aside>
      </div>
    </div>

    <!-- Overlays & Modals -->
    <XpDropFeed
      :drops="xpDropsForHud"
      :stealth="effectiveStealth"
      :enabled="showXpDrops"
      @expire="store.dismissXpDrop"
    />

    <LevelUpToast
      :event="activeLevelUp"
      :stealth="effectiveStealth"
      @dismiss="activeLevelUp = null"
    />

    <CollectionLogModal
      :open="collectionOpen"
      :items="store.collection.items"
      :stealth="effectiveStealth"
      @close="collectionOpen = false"
      @open-run="(runId) => { collectionOpen = false; openRun(runId); }"
    />

    <PairingModal
      :open="pairingOpen"
      :qr-data-url="pairingQr"
      :pairing-url="pairingUrl"
      :expires-in-sec="pairingExpiresInSec"
      :devices="pairedDevices"
      :loading="pairingLoading"
      :error="pairingError"
      :scope="pairingScope"
      @close="pairingOpen = false"
      @refresh="(scope) => void refreshPairingData(scope)"
      @update:scope="(scope) => (pairingScope = scope)"
      @revoke="revokePairedDevice"
    />

    <CommandPalette
      :open="paletteOpen"
      @close="paletteOpen = false"
      @navigate="navigateToSection"
      @select-repo="selectRepo"
      @select-run="openRun"
    />
  </div>
</template>

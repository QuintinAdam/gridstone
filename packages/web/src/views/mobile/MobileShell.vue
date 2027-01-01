<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { PermissionRecord, RepoRecord, RunRecord, SkillProgress } from '@gridstone/core';
import { t } from '../../i18n/stealth';
import { GridstoneMark, StageGlyph, type PipelineStageGlyphState } from '../../icons';
import { MAX_TOTAL_LEVEL } from '../../plugins/catalog';
import type { MobileTab } from './types';

const props = withDefaults(
  defineProps<{
    pendingPermissions?: readonly PermissionRecord[];
    runs?: readonly RunRecord[];
    repos?: readonly Pick<RepoRecord, 'id' | 'name'>[];
    skills?: readonly SkillProgress[];
    stealth?: boolean;
    activeTab?: MobileTab;
    connected?: boolean;
    launchError?: string | null;
  }>(),
  {
    pendingPermissions: () => [],
    runs: () => [],
    repos: () => [],
    skills: () => [],
    stealth: false,
    activeTab: 'inbox',
    connected: true,
    launchError: null,
  },
);

const emit = defineEmits<{
  'update:activeTab': [tab: MobileTab];
  approvePermission: [permissionId: string];
  denyPermission: [permissionId: string];
  openRun: [runId: string];
  launchRun: [payload: { repoId: string; prompt: string; presetId: string }];
  clearLaunchError: [];
  toggleStealth: [];
}>();

const localTab = ref<MobileTab>(props.activeTab);
const launchPrompt = ref('');
const launchPreset = ref('quick-strike');
const launchRepoId = ref<string>(props.repos[0]?.id ?? '');
const localLaunchError = ref<string | null>(null);
const selectedRunId = ref<string | null>(null);

watch(
  () => props.repos,
  (list) => {
    if (!launchRepoId.value && list[0]) {
      launchRepoId.value = list[0].id;
    }
  },
  { immediate: true },
);

const selectedRun = computed<RunRecord | null>(() =>
  selectedRunId.value ? (props.runs.find((r) => r.id === selectedRunId.value) ?? null) : null,
);

const displayedLaunchError = computed(() => props.launchError ?? localLaunchError.value);

const currentTab = computed({
  get: () => props.activeTab ?? localTab.value,
  set: (tab: MobileTab) => {
    localTab.value = tab;
    emit('update:activeTab', tab);
  },
});

const pendingCount = computed(
  () => props.pendingPermissions.filter((p) => p.status === 'pending').length,
);

const pendingItems = computed(() =>
  props.pendingPermissions.filter((p) => p.status === 'pending'),
);

const totalLevel = computed(() =>
  props.skills.reduce((sum, s) => sum + Math.max(1, Math.min(99, s.level)), 0) || 8,
);

const totalXp = computed(() => props.skills.reduce((sum, s) => sum + Math.max(0, s.xp), 0));

const PRESET_OPTIONS = [
  'full-quest',
  'quick-strike',
  'slayer-task',
  'clue-trail',
  'review-only',
] as const;

function glyphForRunStatus(status: RunRecord['status']): PipelineStageGlyphState {
  switch (status) {
    case 'queued':
      return 'queued';
    case 'running':
      return 'running';
    case 'waiting_approval':
    case 'paused':
      return 'verifying';
    case 'circuit_open':
      return 'blocked';
    case 'completed':
      return 'passed';
    case 'failed':
    case 'cancelled':
      return 'failed';
  }
}

function colorForRunStatus(status: RunRecord['status']): string {
  switch (status) {
    case 'completed':
      return 'var(--gs-success)';
    case 'failed':
    case 'cancelled':
      return 'var(--gs-danger)';
    case 'circuit_open':
    case 'waiting_approval':
    case 'paused':
      return 'var(--gs-warning)';
    case 'running':
      return 'var(--gs-accent-primary)';
    default:
      return 'var(--gs-text-muted)';
  }
}

function openMobileRun(runId: string) {
  selectedRunId.value = runId;
  emit('openRun', runId);
}

function submitLaunch() {
  const prompt = launchPrompt.value.trim();
  if (!prompt) return;
  const repoId = launchRepoId.value || props.repos[0]?.id || '';
  if (!repoId) {
    localLaunchError.value = 'No repository is registered on the desktop yet.';
    return;
  }
  localLaunchError.value = null;
  emit('clearLaunchError');
  emit('launchRun', { repoId, prompt, presetId: launchPreset.value });
  launchPrompt.value = '';
  currentTab.value = 'runs';
}

const navTabs = computed<{ id: MobileTab; label: string; badge?: number }[]>(() => [
  { id: 'inbox', label: t('mobile.tab.inbox', props.stealth), badge: pendingCount.value },
  { id: 'runs', label: t('mobile.tab.runs', props.stealth) },
  { id: 'launch', label: t('mobile.tab.launch', props.stealth) },
  { id: 'guild', label: t('mobile.tab.guild', props.stealth) },
]);
</script>

<template>
  <div
    class="min-h-[100dvh] flex flex-col mx-auto max-w-[430px]"
    style="
      background-color: var(--gs-bg-canvas);
      color: var(--gs-text-primary);
    "
  >
    <!-- Top Mobile Header -->
    <header
      class="sticky top-0 z-20 flex items-center justify-between gap-2 px-4 border-b"
      style="
        padding-top: max(12px, env(safe-area-inset-top));
        padding-bottom: 12px;
        background-color: var(--gs-bg-surface);
        border-color: var(--gs-border-subtle);
      "
    >
      <div class="flex items-center gap-2 min-w-0">
        <GridstoneMark :size="22" :monochrome="props.stealth" />
        <span class="text-sm font-semibold tracking-tight truncate">Gridstone</span>
        <span
          class="w-2 h-2 rounded-full shrink-0"
          role="status"
          :aria-label="props.connected ? 'Connected' : 'Reconnecting'"
          :style="{ backgroundColor: props.connected ? 'var(--gs-success)' : 'var(--gs-danger)' }"
          :title="props.connected ? 'Connected' : 'Reconnecting'"
        />
      </div>

      <button
        type="button"
        class="min-h-[44px] min-w-[44px] px-3 rounded-md border text-xs font-medium cursor-pointer flex items-center justify-center"
        style="
          border-color: var(--gs-border-default);
          color: var(--gs-text-secondary);
        "
        :aria-pressed="props.stealth"
        :aria-label="t('mode.stealth.enable', props.stealth)"
        @click="emit('toggleStealth')"
      >
        {{ props.stealth ? 'Neutral' : 'RPG' }}
      </button>
    </header>

    <!-- Main Scrollable Viewport -->
    <main class="flex-1 overflow-y-auto px-4 py-4 space-y-3">
      <!-- Inbox Tab -->
      <section v-if="currentTab === 'inbox'" class="space-y-3" aria-label="Pending approvals">
        <h1 class="text-base font-semibold">Pending Approvals</h1>
        <div
          v-if="pendingItems.length === 0"
          class="rounded-lg border border-dashed p-6 text-center text-xs"
          style="border-color: var(--gs-border-default); color: var(--gs-text-muted)"
        >
          No pending approvals. All active runs are clear.
        </div>

        <article
          v-for="item in pendingItems"
          :key="item.id"
          class="rounded-lg border p-3.5 space-y-3"
          style="
            background-color: var(--gs-bg-elevated);
            border-color: var(--gs-border-subtle);
          "
        >
          <div>
            <span
              class="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border"
              style="
                border-color: var(--gs-warning);
                color: var(--gs-warning);
              "
            >
              {{ item.category.replace(/_/g, ' ') }}
            </span>
            <h2 class="text-sm font-semibold mt-1.5">{{ item.title }}</h2>
          </div>

          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              class="min-h-[44px] rounded-md border text-xs font-semibold cursor-pointer"
              style="
                background-color: var(--gs-success);
                border-color: var(--gs-success);
                color: var(--gs-text-on-accent);
              "
              @click="emit('approvePermission', item.id)"
            >
              Approve
            </button>
            <button
              type="button"
              class="min-h-[44px] rounded-md border text-xs font-semibold cursor-pointer"
              style="
                background-color: transparent;
                border-color: var(--gs-danger);
                color: var(--gs-danger);
              "
              @click="emit('denyPermission', item.id)"
            >
              Deny
            </button>
          </div>
        </article>
      </section>

      <!-- Runs Tab -->
      <section v-else-if="currentTab === 'runs'" class="space-y-3" aria-label="Active and recent runs">
        <template v-if="selectedRun">
          <div class="flex items-center justify-between gap-2">
            <button
              type="button"
              class="min-h-[44px] px-3 rounded-md border text-xs font-medium cursor-pointer"
              style="
                border-color: var(--gs-border-default);
                color: var(--gs-text-secondary);
              "
              @click="selectedRunId = null"
            >
              ← Back to Runs
            </button>
            <span
              class="text-[11px] font-mono capitalize"
              :style="{ color: colorForRunStatus(selectedRun.status) }"
            >
              {{ selectedRun.status.replace(/_/g, ' ') }}
            </span>
          </div>

          <article
            class="rounded-lg border p-4 space-y-3"
            style="
              background-color: var(--gs-bg-elevated);
              border-color: var(--gs-border-subtle);
            "
          >
            <div class="space-y-1">
              <h1 class="text-base font-semibold leading-snug">{{ selectedRun.title }}</h1>
              <div class="flex flex-wrap gap-2 text-[11px] font-mono tabular-nums" style="color: var(--gs-text-muted)">
                <span>{{ selectedRun.runtimeDefault }}</span>
                <span v-if="selectedRun.modelDefault">· {{ selectedRun.modelDefault }}</span>
                <span>· ${{ selectedRun.totalCostUsd.toFixed(4) }}</span>
              </div>
            </div>
            <p
              v-if="selectedRun.prompt"
              class="text-xs leading-relaxed whitespace-pre-wrap break-words"
              style="color: var(--gs-text-secondary)"
            >
              {{ selectedRun.prompt }}
            </p>
            <div v-if="selectedRun.branch" class="text-[11px] font-mono" style="color: var(--gs-text-muted)">
              branch: {{ selectedRun.branch }}
            </div>
          </article>
        </template>

        <template v-else>
          <h1 class="text-base font-semibold">Runs</h1>
          <div
            v-if="props.runs.length === 0"
            class="rounded-lg border border-dashed p-6 text-center text-xs"
            style="border-color: var(--gs-border-default); color: var(--gs-text-muted)"
          >
            No runs yet. Switch to Launch to dispatch one.
          </div>

          <button
            v-for="run in props.runs"
            :key="run.id"
            type="button"
            class="w-full min-h-[56px] text-left rounded-lg border p-3.5 flex items-center gap-3 cursor-pointer"
            style="
              background-color: var(--gs-bg-elevated);
              border-color: var(--gs-border-subtle);
            "
            @click="openMobileRun(run.id)"
          >
            <StageGlyph
              :state="glyphForRunStatus(run.status)"
              :size="20"
              class="shrink-0"
              :style="{ color: colorForRunStatus(run.status) }"
            />
            <div class="min-w-0 flex-1">
              <div class="text-sm font-medium truncate">{{ run.title }}</div>
              <div class="text-[11px] flex items-center gap-2 mt-0.5 tabular-nums" style="color: var(--gs-text-muted)">
                <span class="capitalize">{{ run.status.replace(/_/g, ' ') }}</span>
                <span>·</span>
                <span>${{ run.totalCostUsd.toFixed(2) }}</span>
              </div>
            </div>
            <span class="text-xs shrink-0" style="color: var(--gs-text-muted)">›</span>
          </button>
        </template>
      </section>

      <!-- Launch Tab -->
      <section v-else-if="currentTab === 'launch'" class="space-y-3" aria-label="Launch new run">
        <h1 class="text-base font-semibold">Launch Run</h1>

        <div
          v-if="displayedLaunchError"
          role="alert"
          class="rounded-md border px-3 py-2 text-xs"
          style="
            background-color: rgba(214, 90, 95, 0.12);
            border-color: var(--gs-danger);
            color: var(--gs-danger);
          "
        >
          {{ displayedLaunchError }}
        </div>

        <div class="space-y-1.5">
          <label
            for="gs-mobile-repo"
            class="text-xs font-medium block"
            style="color: var(--gs-text-secondary)"
          >
            Repository
          </label>
          <select
            id="gs-mobile-repo"
            v-model="launchRepoId"
            class="w-full min-h-[44px] rounded-md border px-3 text-sm"
            style="
              background-color: var(--gs-bg-elevated);
              border-color: var(--gs-border-default);
              color: var(--gs-text-primary);
            "
          >
            <option v-if="props.repos.length === 0" value="">No repositories registered</option>
            <option v-for="repo in props.repos" :key="repo.id" :value="repo.id">
              {{ repo.name }}
            </option>
          </select>
        </div>

        <div class="space-y-1.5">
          <label
            for="gs-mobile-preset"
            class="text-xs font-medium block"
            style="color: var(--gs-text-secondary)"
          >
            Pipeline Preset
          </label>
          <select
            id="gs-mobile-preset"
            v-model="launchPreset"
            class="w-full min-h-[44px] rounded-md border px-3 text-sm"
            style="
              background-color: var(--gs-bg-elevated);
              border-color: var(--gs-border-default);
              color: var(--gs-text-primary);
            "
          >
            <option v-for="preset in PRESET_OPTIONS" :key="preset" :value="preset">
              {{ t(`preset.${preset}`, props.stealth) }}
            </option>
          </select>
        </div>

        <div class="space-y-1.5">
          <label
            for="gs-mobile-prompt"
            class="text-xs font-medium block"
            style="color: var(--gs-text-secondary)"
          >
            Task Prompt
          </label>
          <textarea
            id="gs-mobile-prompt"
            v-model="launchPrompt"
            rows="4"
            class="w-full rounded-md border p-3 text-sm"
            style="
              background-color: var(--gs-bg-elevated);
              border-color: var(--gs-border-default);
              color: var(--gs-text-primary);
            "
            placeholder="Describe the change or investigation..."
          />
        </div>

        <button
          type="button"
          :disabled="!launchPrompt.trim()"
          class="w-full min-h-[48px] rounded-md border text-sm font-semibold cursor-pointer disabled:opacity-45"
          style="
            background-color: var(--gs-accent-primary);
            border-color: var(--gs-accent-primary);
            color: var(--gs-text-on-accent);
          "
          @click="submitLaunch"
        >
          Dispatch Run
        </button>
      </section>

      <!-- Guild / Summary Tab -->
      <section v-else class="space-y-3" :aria-label="t('mobile.tab.guild', props.stealth)">
        <h1 class="text-base font-semibold">
          {{ t('mobile.tab.guild', props.stealth) }}
        </h1>

        <div
          class="rounded-lg border p-4 grid grid-cols-2 gap-3 tabular-nums"
          style="
            background-color: var(--gs-bg-elevated);
            border-color: var(--gs-border-subtle);
          "
        >
          <div>
            <div class="text-[11px] uppercase tracking-wider" style="color: var(--gs-text-muted)">
              {{ t('hud.total-level', props.stealth) }}
            </div>
            <div class="text-xl font-semibold mt-0.5">
              {{ totalLevel }}
              <span class="text-xs font-normal" style="color: var(--gs-text-muted)">
                / {{ MAX_TOTAL_LEVEL }}
              </span>
            </div>
          </div>

          <div>
            <div class="text-[11px] uppercase tracking-wider" style="color: var(--gs-text-muted)">
              {{ t('hud.verified-xp', props.stealth) }}
            </div>
            <div class="text-xl font-semibold mt-0.5">
              {{ totalXp.toLocaleString('en-US') }}
            </div>
          </div>
        </div>

        <slot name="summary" />
      </section>
    </main>

    <!-- Bottom Tab Navigation (44px+ touch targets, safe-area inset) -->
    <nav
      class="sticky bottom-0 z-20 grid grid-cols-4 border-t"
      style="
        padding-bottom: max(6px, env(safe-area-inset-bottom));
        background-color: var(--gs-bg-surface);
        border-color: var(--gs-border-subtle);
      "
      aria-label="Mobile navigation"
    >
      <button
        v-for="tab in navTabs"
        :key="tab.id"
        type="button"
        class="relative min-h-[52px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer"
        :style="{
          color: currentTab === tab.id ? 'var(--gs-accent-primary)' : 'var(--gs-text-muted)',
        }"
        :aria-current="currentTab === tab.id ? 'page' : undefined"
        @click="currentTab = tab.id"
      >
        <span class="relative">
          {{ tab.label }}
          <span
            v-if="tab.badge && tab.badge > 0"
            class="absolute -top-1.5 -right-4 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold flex items-center justify-center tabular-nums"
            style="
              background-color: var(--gs-accent-primary);
              color: var(--gs-text-on-accent);
            "
          >
            {{ tab.badge }}
          </span>
        </span>
      </button>
    </nav>
  </div>
</template>

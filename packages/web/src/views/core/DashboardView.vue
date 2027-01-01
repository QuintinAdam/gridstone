<script setup lang="ts">
import type { IronmanMode, RuntimeId } from '@gridstone/core';
import { computed, ref, watch } from 'vue';
import { apiClient } from '../../api/client';
import PermissionInbox from '../../components/core/PermissionInbox.vue';
import CoachingPill from '../../components/hud/CoachingPill.vue';
import { STEALTH_DICTIONARY, type StealthKey, t } from '../../i18n/stealth';
import { useGridstoneStore } from '../../stores/gridstone';

function presetLabel(id: string, fallback: string, stealth: boolean): string {
  const key = `preset.${id}`;
  if (key in STEALTH_DICTIONARY) {
    return t(key as StealthKey, stealth);
  }
  return fallback;
}

const props = withDefaults(
  defineProps<{
    selectedRepoId?: string | null;
    labelFn?: (key: string, fallback: string) => string;
  }>(),
  {
    selectedRepoId: null,
  },
);

const emit = defineEmits<{
  openRun: [runId: string];
  openAddRepo: [];
  openRuntimes: [];
}>();

const store = useGridstoneStore();

const launchRepoId = ref<string>(props.selectedRepoId ?? store.repos[0]?.id ?? '');
const launchPresetId = ref<string>('full-quest');
const launchBankPresetId = ref<string>('');
const launchRuntime = ref<RuntimeId>('mock');
const launchModel = ref<string>('');
const launchPrompt = ref<string>('');
const launchIronman = ref<IronmanMode>('none');
const launching = ref(false);
const launchError = ref<string | null>(null);
const seedingDemo = ref(false);
const demoError = ref<string | null>(null);

async function handleTryDemo(): Promise<void> {
  if (seedingDemo.value) return;
  seedingDemo.value = true;
  demoError.value = null;
  try {
    await apiClient.seedDemo();
    await store.bootstrap();
  } catch (err) {
    demoError.value = (err as Error).message;
  } finally {
    seedingDemo.value = false;
  }
}

const IRONMAN_RANK: Record<IronmanMode, number> = {
  none: 0,
  standard: 1,
  hardcore: 2,
};

function strictestIronmanMode(...modes: Array<IronmanMode | undefined>): IronmanMode {
  let best: IronmanMode = 'none';
  for (const mode of modes) {
    if (mode && IRONMAN_RANK[mode] > IRONMAN_RANK[best]) {
      best = mode;
    }
  }
  return best;
}

const globalIronmanActive = computed(() => store.settings.ironmanMode !== 'none');

const effectiveLaunchIronman = computed<IronmanMode>(() =>
  strictestIronmanMode(store.settings.ironmanMode, launchIronman.value),
);

watch(
  () => store.settings.ironmanMode,
  (globalMode) => {
    launchIronman.value = strictestIronmanMode(globalMode, launchIronman.value);
  },
  { immediate: true },
);

watch(
  () => props.selectedRepoId,
  (val) => {
    if (val) launchRepoId.value = val;
  },
);

watch(
  () => store.repos,
  (list) => {
    if (!launchRepoId.value && list[0]) launchRepoId.value = list[0].id;
  },
  { immediate: true },
);

watch(launchBankPresetId, (bpId) => {
  const bp = store.bankPresets.find((b) => b.id === bpId);
  if (!bp) return;
  if (bp.repoId) launchRepoId.value = bp.repoId;
  launchPresetId.value = bp.pipelinePresetId;
  launchRuntime.value = bp.runtime;
  launchModel.value = bp.model ?? '';
  launchIronman.value = strictestIronmanMode(store.settings.ironmanMode, bp.ironmanMode);
});

function tr(key: string, fallback: string): string {
  if (props.labelFn) return props.labelFn(key, fallback);
  return fallback;
}

const filteredRuns = computed(() =>
  props.selectedRepoId
    ? store.runs.filter((r) => r.repoId === props.selectedRepoId)
    : store.runs,
);

const repoNameMap = computed(() => new Map(store.repos.map((r) => [r.id, r.name])));

async function handleLaunch(): Promise<void> {
  if (!launchRepoId.value || !launchPrompt.value.trim()) return;
  launching.value = true;
  launchError.value = null;
  try {
    const run = await store.launchRun({
      repoId: launchRepoId.value,
      presetId: launchPresetId.value,
      bankPresetId: launchBankPresetId.value || undefined,
      runtime: launchRuntime.value,
      model: launchModel.value.trim() || undefined,
      ironmanMode: effectiveLaunchIronman.value,
      prompt: launchPrompt.value.trim(),
    });
    launchPrompt.value = '';
    emit('openRun', run.id);
  } catch (err) {
    launchError.value = (err as Error).message;
  } finally {
    launching.value = false;
  }
}

async function handlePermissionDecision(payload: {
  id: string;
  decision: 'allow_once' | 'allow_session' | 'deny';
  note?: string;
}): Promise<void> {
  await store.decidePermission(payload.id, payload.decision, payload.note);
}

function statusStyle(status: string): string {
  if (status === 'completed') return 'color: var(--gs-success);';
  if (status === 'running') return 'color: var(--gs-info);';
  if (status === 'waiting_approval') return 'color: var(--gs-warning);';
  if (status === 'failed' || status === 'circuit_open') return 'color: var(--gs-danger);';
  return 'color: var(--gs-text-muted);';
}

function toggleIronman(): void {
  if (globalIronmanActive.value) return;
  launchIronman.value = launchIronman.value === 'none' ? 'standard' : 'none';
}
</script>

<template>
  <div class="p-6 max-w-6xl mx-auto space-y-6">
    <!-- Header -->
    <div class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-[20px] font-semibold tracking-tight" style="color: var(--gs-text-primary); font-family: var(--gs-font-display);">
          {{ tr('dashboard.title', 'Command Center') }}
        </h1>
        <p class="text-[12.5px]" style="color: var(--gs-text-muted);">
          {{ store.repos.length }} repos · {{ store.activeRuns.length }} active · {{ store.pendingCount }} awaiting approval
        </p>
      </div>
      <button
        type="button"
        class="px-3 py-1.5 rounded-[6px] border text-[12px] font-medium cursor-pointer"
        style="border-color: var(--gs-border-default); color: var(--gs-text-primary); background: var(--gs-bg-elevated);"
        @click="emit('openAddRepo')"
      >
        + Add Repo
      </button>
    </div>

    <!-- First-Run Welcome Card -->
    <section
      v-if="store.repos.length === 0"
      class="rounded-[10px] border p-6 space-y-5"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-default);"
      aria-label="Getting started with Gridstone"
    >
      <div class="space-y-1.5 max-w-2xl">
        <h2
          class="text-[18px] font-semibold tracking-tight"
          style="color: var(--gs-text-primary); font-family: var(--gs-font-display);"
        >
          Welcome to Gridstone
        </h2>
        <p class="text-[13px] leading-relaxed" style="color: var(--gs-text-secondary);">
          Register your first repository to launch isolated, verified engineering runs across local and cloud runtimes.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          class="px-4 py-2 rounded-[6px] text-[12.5px] font-semibold cursor-pointer"
          style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
          @click="emit('openAddRepo')"
        >
          + Add Your First Repo
        </button>
        <button
          type="button"
          :disabled="seedingDemo"
          class="px-4 py-2 rounded-[6px] border text-[12.5px] font-medium cursor-pointer disabled:opacity-50"
          style="border-color: var(--gs-border-gold); color: var(--gs-accent-primary); background: var(--gs-accent-tint);"
          @click="handleTryDemo"
        >
          {{ seedingDemo ? 'Loading Demo…' : 'Try Interactive Demo' }}
        </button>
        <button
          type="button"
          class="px-4 py-2 rounded-[6px] border text-[12.5px] font-medium cursor-pointer"
          style="border-color: var(--gs-border-default); color: var(--gs-text-primary); background: var(--gs-bg-elevated);"
          @click="emit('openRuntimes')"
        >
          Open Runtimes Hub
        </button>
      </div>

      <div
        v-if="demoError"
        role="alert"
        class="flex items-center justify-between gap-2 rounded border px-3 py-2 text-[12px]"
        style="background: rgba(214, 90, 95, 0.12); border-color: var(--gs-danger); color: var(--gs-danger);"
      >
        <span>Failed to load demo data: {{ demoError }}</span>
        <button
          type="button"
          class="text-[11px] px-1.5 py-0.5 rounded cursor-pointer hover:opacity-80 shrink-0"
          aria-label="Dismiss demo error"
          @click="demoError = null"
        >
          ✕
        </button>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
        <CoachingPill
          :tip="t('coach.worktree-isolated.pill', store.stealthMode)"
          :why="t('coach.worktree-isolated.why', store.stealthMode)"
          tone="gold"
          :dismissible="false"
        />
        <CoachingPill
          :tip="store.stealthMode ? 'Local models keep code private and cut review cost.' : 'Local models keep code on loopback and cut cost.'"
          :why="t('coach.model-tier-routing.why', store.stealthMode)"
          tone="info"
          :dismissible="false"
        />
      </div>
    </section>

    <!-- Quick Launch Bar -->
    <section
      class="rounded-[8px] border p-4 space-y-3"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-default);"
    >
      <div class="grid grid-cols-2 md:grid-cols-5 gap-2">
        <select
          v-model="launchRepoId"
          aria-label="Repository"
          class="rounded border px-2.5 py-1.5 text-[12px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option v-if="store.repos.length === 0" value="">No repos registered</option>
          <option v-for="repo in store.repos" :key="repo.id" :value="repo.id">{{ repo.name }}</option>
        </select>

        <select
          v-model="launchBankPresetId"
          :aria-label="store.stealthMode ? 'Saved profile' : 'Bank preset'"
          class="rounded border px-2.5 py-1.5 text-[12px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option value="">{{ store.stealthMode ? 'Custom Profile' : 'Bank Preset (optional)' }}</option>
          <option v-for="bp in store.bankPresets" :key="bp.id" :value="bp.id">{{ bp.name }}</option>
        </select>

        <select
          v-model="launchPresetId"
          aria-label="Pipeline preset"
          class="rounded border px-2.5 py-1.5 text-[12px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option v-for="p in store.presets" :key="p.id" :value="p.id">
            {{ presetLabel(p.id, p.name, store.stealthMode) }}
          </option>
        </select>

        <select
          v-model="launchRuntime"
          aria-label="Runtime"
          class="rounded border px-2.5 py-1.5 text-[12px] outline-none font-mono"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option v-for="rt in store.runtimes" :key="rt.id" :value="rt.id">
            {{ rt.id }}{{ rt.capabilities.isLocalOnly ? ' (local)' : '' }}
          </option>
        </select>

        <input
          v-model="launchModel"
          type="text"
          aria-label="Model override"
          placeholder="Model (default)"
          class="rounded border px-2.5 py-1.5 text-[12px] font-mono outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        />
      </div>

      <div class="flex items-center gap-2">
        <input
          v-model="launchPrompt"
          type="text"
          aria-label="Task prompt"
          placeholder="Describe the engineering task, issue, or investigation…"
          class="flex-1 rounded border px-3 py-2 text-[13px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
          @keydown.enter="handleLaunch"
        />

        <button
          type="button"
          :disabled="globalIronmanActive"
          class="px-2.5 py-2 rounded-[6px] border text-[11.5px] font-medium whitespace-nowrap disabled:opacity-70 disabled:cursor-not-allowed cursor-pointer"
          :aria-pressed="effectiveLaunchIronman !== 'none'"
          :title="globalIronmanActive ? 'Locked ON by global Ironman Mode setting' : undefined"
          :style="
            effectiveLaunchIronman !== 'none'
              ? 'background: var(--gs-accent-tint); border-color: var(--gs-accent-primary); color: var(--gs-accent-primary);'
              : 'border-color: var(--gs-border-default); color: var(--gs-text-secondary);'
          "
          @click="toggleIronman"
        >
          {{ t('mode.ironman.short', store.stealthMode) }}: {{ effectiveLaunchIronman !== 'none' ? 'ON' : 'OFF' }}
        </button>

        <button
          type="button"
          :disabled="launching || !launchRepoId || !launchPrompt.trim()"
          class="px-4 py-2 rounded-[6px] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
          style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
          @click="handleLaunch"
        >
          {{ launching ? 'Launching…' : 'Launch' }}
        </button>
      </div>

      <div
        v-if="launchError"
        role="alert"
        class="flex items-center justify-between gap-2 rounded border px-3 py-2 text-[12px]"
        style="background: rgba(214, 90, 95, 0.12); border-color: var(--gs-danger); color: var(--gs-danger);"
      >
        <span>{{ launchError }}</span>
        <button
          type="button"
          class="text-[11px] px-1.5 py-0.5 rounded cursor-pointer hover:opacity-80 shrink-0"
          aria-label="Dismiss launch error"
          @click="launchError = null"
        >
          ✕
        </button>
      </div>
    </section>

    <!-- Pending Approvals Strip -->
    <section v-if="store.pendingPermissions.length > 0" class="space-y-2.5">
      <div class="flex items-center gap-2">
        <span class="w-2 h-2 rounded-full" style="background: var(--gs-warning);" />
        <h2 class="text-[12px] uppercase tracking-wider font-semibold" style="color: var(--gs-warning);">
          Needs You ({{ store.pendingPermissions.length }})
        </h2>
      </div>
      <PermissionInbox
        :permissions="store.pendingPermissions.slice(0, 3)"
        compact
        @decide="handlePermissionDecision"
        @open-run="(id) => emit('openRun', id)"
      />
    </section>

    <!-- Runs Table -->
    <section class="space-y-2.5">
      <h2 class="text-[12px] uppercase tracking-wider font-semibold" style="color: var(--gs-text-muted);">
        Recent &amp; Active Runs
      </h2>
      <div
        class="rounded-[8px] border overflow-hidden"
        style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
      >
        <div
          v-if="filteredRuns.length === 0"
          class="p-8 text-center text-[12.5px]"
          style="color: var(--gs-text-muted);"
        >
          No runs yet. Launch a task above to get started.
        </div>
        <table v-else class="w-full text-left border-collapse text-[12.5px]">
          <thead>
            <tr class="border-b text-[11px] uppercase tracking-wider" style="border-color: var(--gs-border-subtle); color: var(--gs-text-muted);">
              <th class="py-2 px-4 font-semibold">Run</th>
              <th class="py-2 px-3 font-semibold">Repo</th>
              <th class="py-2 px-3 font-semibold">Pipeline</th>
              <th class="py-2 px-3 font-semibold">Runtime</th>
              <th class="py-2 px-3 font-semibold">Status</th>
              <th class="py-2 px-4 font-semibold text-right">Cost</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="run in filteredRuns"
              :key="run.id"
              class="border-b cursor-pointer hover:bg-white/[0.02]"
              style="border-color: var(--gs-border-subtle);"
              @click="emit('openRun', run.id)"
            >
              <td class="py-2.5 px-4 font-medium" style="color: var(--gs-text-primary);">
                {{ run.title }}
                <span
                  v-if="run.ironmanMode !== 'none'"
                  class="ml-2 text-[10px] px-1.5 py-0.5 rounded font-mono"
                  style="background: var(--gs-accent-tint); color: var(--gs-accent-primary);"
                >
                  {{ store.stealthMode ? 'local' : run.ironmanMode }}
                </span>
              </td>
              <td class="py-2.5 px-3" style="color: var(--gs-text-secondary);">
                {{ repoNameMap.get(run.repoId) ?? run.repoId }}
              </td>
              <td class="py-2.5 px-3 font-mono text-[11.5px]" style="color: var(--gs-text-secondary);">
                {{ store.stealthMode ? presetLabel(run.presetId, run.presetId, true) : run.presetId }}
              </td>
              <td class="py-2.5 px-3 font-mono text-[11.5px]" style="color: var(--gs-text-secondary);">
                {{ run.runtimeDefault }}
              </td>
              <td class="py-2.5 px-3 font-medium" :style="statusStyle(run.status)">
                {{ run.status.replace('_', ' ') }}
              </td>
              <td class="py-2.5 px-4 text-right font-mono tabular-nums" style="color: var(--gs-text-secondary);">
                ${{ run.totalCostUsd.toFixed(4) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

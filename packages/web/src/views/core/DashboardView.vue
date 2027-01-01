<script setup lang="ts">
import type { IronmanMode, RuntimeId } from '@gridstone/core';
import { computed, ref, watch } from 'vue';
import PermissionInbox from '../../components/core/PermissionInbox.vue';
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
  launchIronman.value = bp.ironmanMode;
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
      ironmanMode: launchIronman.value,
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

    <!-- Quick Launch Bar -->
    <section
      class="rounded-[8px] border p-4 space-y-3"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-default);"
    >
      <div class="grid grid-cols-2 md:grid-cols-5 gap-2">
        <select
          v-model="launchRepoId"
          class="rounded border px-2.5 py-1.5 text-[12px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option v-if="store.repos.length === 0" value="">No repos registered</option>
          <option v-for="repo in store.repos" :key="repo.id" :value="repo.id">{{ repo.name }}</option>
        </select>

        <select
          v-model="launchBankPresetId"
          class="rounded border px-2.5 py-1.5 text-[12px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option value="">{{ store.stealthMode ? 'Custom Profile' : 'Bank Preset (optional)' }}</option>
          <option v-for="bp in store.bankPresets" :key="bp.id" :value="bp.id">{{ bp.name }}</option>
        </select>

        <select
          v-model="launchPresetId"
          class="rounded border px-2.5 py-1.5 text-[12px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option v-for="p in store.presets" :key="p.id" :value="p.id">
            {{ presetLabel(p.id, p.name, store.stealthMode) }}
          </option>
        </select>

        <select
          v-model="launchRuntime"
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
          placeholder="Model (default)"
          class="rounded border px-2.5 py-1.5 text-[12px] font-mono outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        />
      </div>

      <div class="flex items-center gap-2">
        <input
          v-model="launchPrompt"
          type="text"
          placeholder="Describe the engineering task, issue, or investigation…"
          class="flex-1 rounded border px-3 py-2 text-[13px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
          @keydown.enter="handleLaunch"
        />

        <button
          type="button"
          class="px-2.5 py-2 rounded-[6px] border text-[11.5px] font-medium cursor-pointer whitespace-nowrap"
          :style="
            launchIronman !== 'none'
              ? 'background: var(--gs-accent-tint); border-color: var(--gs-accent-primary); color: var(--gs-accent-primary);'
              : 'border-color: var(--gs-border-default); color: var(--gs-text-secondary);'
          "
          @click="toggleIronman"
        >
          {{ store.stealthMode ? 'Local-Only' : 'Ironman' }}: {{ launchIronman !== 'none' ? 'ON' : 'OFF' }}
        </button>

        <button
          type="button"
          :disabled="launching || !launchRepoId || !launchPrompt.trim()"
          class="px-4 py-2 rounded-[6px] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
          style="background: var(--gs-accent-primary); color: #0D0F12;"
          @click="handleLaunch"
        >
          {{ launching ? 'Launching…' : 'Launch' }}
        </button>
      </div>

      <p v-if="launchError" class="text-[12px]" style="color: var(--gs-danger);">
        {{ launchError }}
      </p>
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

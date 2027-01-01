<script setup lang="ts">
import type { RuntimeId } from '@gridstone/core';
import { computed, onMounted, ref, watch } from 'vue';
import { apiClient } from '../../api/client';
import CheckpointTimeline from '../../components/core/CheckpointTimeline.vue';
import DiffViewer from '../../components/core/DiffViewer.vue';
import PipelineStageTrack from '../../components/core/PipelineStageTrack.vue';
import PlanReviewPanel from '../../components/core/PlanReviewPanel.vue';
import VirtualLogStream from '../../components/core/VirtualLogStream.vue';
import { STEALTH_DICTIONARY, type StealthKey, t } from '../../i18n/stealth';
import { useGridstoneStore } from '../../stores/gridstone';

function presetLabel(id: string, stealth: boolean): string {
  const key = `preset.${id}`;
  if (key in STEALTH_DICTIONARY) {
    return t(key as StealthKey, stealth);
  }
  return id;
}

const props = defineProps<{
  runId: string;
}>();

const emit = defineEmits<{
  back: [];
  openRun: [runId: string];
}>();

const store = useGridstoneStore();
const activeTab = ref<'stream' | 'plan-diff' | 'checkpoints' | 'guardrails' | 'cost'>('stream');
const selectedStageKey = ref<string | null>(null);
const steerText = ref('');
const diffText = ref('');
const busyAction = ref(false);
const actionNotice = ref<string | null>(null);
const actionError = ref<string | null>(null);
const loadingDiff = ref(false);

const run = computed(() => store.runs.find((r) => r.id === props.runId) ?? null);
const runPendingPerms = computed(() =>
  store.pendingPermissions.filter((p) => p.runId === props.runId),
);
const isWaitingPlan = computed(() =>
  runPendingPerms.value.some((p) => p.category === 'plan_approval'),
);

const guardrailEvents = computed(() => {
  void store.logVersion;
  return store.getLogLines(props.runId).filter((l) => l.kind === 'guardrail');
});

async function loadRunData(): Promise<void> {
  actionError.value = null;
  actionNotice.value = null;
  try {
    await store.selectRun(props.runId);
  } catch (err) {
    diffText.value = '';
    actionError.value = `Unable to load run: ${(err as Error).message}`;
    return;
  }
  loadingDiff.value = true;
  try {
    const diffRes = await apiClient.getRunDiff(props.runId);
    diffText.value = diffRes.diff;
  } catch (err) {
    diffText.value = '';
    actionError.value = `Unable to load diff: ${(err as Error).message}`;
  } finally {
    loadingDiff.value = false;
  }
}

onMounted(() => void loadRunData());
watch(() => props.runId, () => void loadRunData());

async function sendSteer(): Promise<void> {
  if (!steerText.value.trim()) return;
  busyAction.value = true;
  actionError.value = null;
  try {
    const ok = await apiClient.steerRun(
      props.runId,
      steerText.value.trim(),
      selectedStageKey.value ?? undefined,
    );
    actionNotice.value = ok ? 'Steering message delivered.' : 'Run does not have an active steerable stage.';
    steerText.value = '';
  } catch (err) {
    actionError.value = (err as Error).message;
  } finally {
    busyAction.value = false;
  }
}

async function handleCancel(): Promise<void> {
  busyAction.value = true;
  actionError.value = null;
  try {
    await apiClient.cancelRun(props.runId, 'Cancelled from UI');
    await store.refreshRuns();
    actionNotice.value = 'Run cancelled.';
  } catch (err) {
    actionError.value = (err as Error).message;
  } finally {
    busyAction.value = false;
  }
}

async function handleApprovePlan(note: string): Promise<void> {
  const perm = runPendingPerms.value.find((p) => p.category === 'plan_approval');
  if (!perm) return;
  actionError.value = null;
  try {
    await store.decidePermission(perm.id, 'approve', note || undefined);
    actionNotice.value = 'Plan approved.';
  } catch (err) {
    actionError.value = (err as Error).message;
  }
}

async function handleRequestChanges(note: string): Promise<void> {
  const perm = runPendingPerms.value.find((p) => p.category === 'plan_approval');
  if (!perm) return;
  actionError.value = null;
  try {
    await store.decidePermission(perm.id, 'deny', note || 'Revision feedback sent');
    actionNotice.value = 'Revision feedback submitted.';
  } catch (err) {
    actionError.value = (err as Error).message;
  }
}

async function handleRewind(checkpointId: string): Promise<void> {
  if (
    typeof window !== 'undefined' &&
    !window.confirm(
      `Rewind working tree to checkpoint ${checkpointId}? Uncommitted edits in this worktree will be discarded.`,
    )
  ) {
    return;
  }
  busyAction.value = true;
  actionError.value = null;
  try {
    await apiClient.rewindRun(props.runId, checkpointId);
    actionNotice.value = `Rewound working tree to checkpoint ${checkpointId}.`;
  } catch (err) {
    actionError.value = (err as Error).message;
  } finally {
    busyAction.value = false;
  }
}

async function handleFork(payload: {
  checkpointId: string;
  runtime: RuntimeId;
  model?: string;
  title?: string;
}): Promise<void> {
  busyAction.value = true;
  actionError.value = null;
  try {
    const res = await apiClient.forkRun(props.runId, payload);
    store.runs.unshift(res.run);
    emit('openRun', res.run.id);
  } catch (err) {
    actionError.value = (err as Error).message;
  } finally {
    busyAction.value = false;
  }
}

const tabs = [
  { id: 'stream', label: 'Stream' },
  { id: 'plan-diff', label: 'Plan & Diff' },
  { id: 'checkpoints', label: 'Checkpoints' },
  { id: 'guardrails', label: 'Guardrails & Evidence' },
  { id: 'cost', label: 'Cost' },
] as const;
</script>

<template>
  <div class="flex flex-col h-full p-5 gap-4 overflow-hidden">
    <!-- Top bar -->
    <div class="flex items-start justify-between gap-4 shrink-0">
      <div class="min-w-0 space-y-1">
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="text-[12px] cursor-pointer hover:underline"
            style="color: var(--gs-text-muted);"
            @click="emit('back')"
          >
            ← Runs
          </button>
          <span style="color: var(--gs-border-default);">/</span>
          <span class="text-[11.5px] font-mono" style="color: var(--gs-text-secondary);">
            {{ run ? (store.stealthMode ? presetLabel(run.presetId, true) : run.presetId) : '' }}
          </span>
        </div>
        <h1 class="text-[18px] font-semibold truncate" style="color: var(--gs-text-primary);">
          {{ run?.title ?? (store.loading ? 'Loading run…' : 'Run not found') }}
        </h1>
        <div v-if="run" class="flex items-center gap-3 text-[11.5px] font-mono tabular-nums" style="color: var(--gs-text-muted);">
          <span>status: {{ run.status }}</span>
          <span>runtime: {{ run.runtimeDefault }}</span>
          <span v-if="run.modelDefault">model: {{ run.modelDefault }}</span>
          <span v-if="run.branch">branch: {{ run.branch }}</span>
          <span>${{ run.totalCostUsd.toFixed(4) }}</span>
        </div>
      </div>

      <button
        v-if="run && (run.status === 'running' || run.status === 'waiting_approval')"
        type="button"
        :disabled="busyAction"
        class="px-3 py-1.5 rounded-[6px] border text-[12px] font-medium cursor-pointer shrink-0 disabled:opacity-50"
        style="border-color: var(--gs-danger); color: var(--gs-danger);"
        @click="handleCancel"
      >
        Cancel Run
      </button>
    </div>

    <!-- Error Recovery Banner -->
    <div
      v-if="actionError"
      role="alert"
      class="shrink-0 flex items-center justify-between gap-2 rounded-[6px] border px-3 py-2 text-[12px]"
      style="background: rgba(214, 90, 95, 0.12); border-color: var(--gs-danger); color: var(--gs-danger);"
    >
      <span>{{ actionError }}</span>
      <button
        type="button"
        class="text-[11px] px-1.5 py-0.5 rounded cursor-pointer hover:opacity-80 shrink-0"
        aria-label="Dismiss error"
        @click="actionError = null"
      >
        ✕
      </button>
    </div>

    <!-- Empty state when run ID does not exist -->
    <div
      v-if="!run && !store.loading"
      class="flex-1 flex flex-col items-center justify-center rounded-[8px] border p-8 text-center gap-3"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
    >
      <p class="text-[13px]" style="color: var(--gs-text-secondary);">
        This run could not be found or has been removed.
      </p>
      <button
        type="button"
        class="px-3.5 py-1.5 rounded-[6px] border text-[12px] font-medium cursor-pointer"
        style="border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        @click="emit('back')"
      >
        ← Back to Runs
      </button>
    </div>

    <template v-else>
    <!-- Stage Track -->
    <div
      class="rounded-[8px] border px-3 py-1.5 shrink-0"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
    >
      <PipelineStageTrack
        :stages="store.stages"
        :selected-stage-key="selectedStageKey"
        @select-stage="(key) => (selectedStageKey = key)"
      />
    </div>

    <!-- Tabs -->
    <div
      class="flex items-center gap-1 border-b shrink-0"
      style="border-color: var(--gs-border-subtle);"
      role="tablist"
      aria-label="Run detail views"
    >
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        role="tab"
        :aria-selected="activeTab === tab.id"
        class="px-3 py-2 text-[12.5px] font-medium border-b-2 cursor-pointer transition-colors"
        :style="
          activeTab === tab.id
            ? 'border-color: var(--gs-accent-primary); color: var(--gs-text-primary);'
            : 'border-color: transparent; color: var(--gs-text-muted);'
        "
        @click="activeTab = tab.id"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- Tab Content -->
    <div class="flex-1 min-h-0 overflow-hidden">
      <VirtualLogStream
        v-if="activeTab === 'stream'"
        :run-id="props.runId"
        :stage-key-filter="selectedStageKey"
      />

      <div v-else-if="activeTab === 'plan-diff'" class="grid grid-cols-1 lg:grid-cols-2 gap-4 h-full overflow-hidden">
        <div class="overflow-y-auto">
          <PlanReviewPanel
            :markdown="run?.planMarkdown ?? null"
            :waiting-approval="isWaitingPlan"
            :busy="busyAction"
            :stealth="store.stealthMode"
            @approve="handleApprovePlan"
            @request-changes="handleRequestChanges"
          />
        </div>
        <div class="min-h-0 h-full">
          <DiffViewer :diff="diffText" />
        </div>
      </div>

      <div v-else-if="activeTab === 'checkpoints'" class="h-full overflow-y-auto pr-1">
        <CheckpointTimeline
          :checkpoints="store.checkpoints"
          :default-runtime="run?.runtimeDefault ?? 'mock'"
          :default-model="run?.modelDefault"
          @rewind="handleRewind"
          @fork="handleFork"
        />
      </div>

      <div v-else-if="activeTab === 'guardrails'" class="h-full overflow-y-auto space-y-2.5">
        <div
          v-if="guardrailEvents.length === 0"
          class="rounded-[8px] border p-6 text-center text-[12.5px]"
          style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle); color: var(--gs-text-muted);"
        >
          No guardrail findings emitted for this run yet.
        </div>
        <div
          v-for="ev in guardrailEvents"
          :key="ev.seq"
          class="rounded-[8px] border p-3 text-[12.5px] font-mono"
          style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle); color: var(--gs-text-primary);"
        >
          {{ ev.text }}
        </div>
      </div>

      <div v-else-if="activeTab === 'cost'" class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div class="rounded-[8px] border p-4" style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);">
          <div class="text-[11px] uppercase tracking-wider" style="color: var(--gs-text-muted);">Total Spend</div>
          <div class="text-[22px] font-semibold tabular-nums mt-1" style="color: var(--gs-accent-primary);">
            ${{ (run?.totalCostUsd ?? 0).toFixed(4) }}
          </div>
          <div v-if="run?.budgetUsd" class="text-[11.5px] mt-1 tabular-nums" style="color: var(--gs-text-muted);">
            Ceiling: ${{ run.budgetUsd.toFixed(2) }}
          </div>
        </div>
        <div class="rounded-[8px] border p-4" style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);">
          <div class="text-[11px] uppercase tracking-wider" style="color: var(--gs-text-muted);">Input Tokens</div>
          <div class="text-[22px] font-semibold tabular-nums mt-1" style="color: var(--gs-text-primary);">
            {{ (run?.totalInputTokens ?? 0).toLocaleString() }}
          </div>
        </div>
        <div class="rounded-[8px] border p-4" style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);">
          <div class="text-[11px] uppercase tracking-wider" style="color: var(--gs-text-muted);">Output Tokens</div>
          <div class="text-[22px] font-semibold tabular-nums mt-1" style="color: var(--gs-text-primary);">
            {{ (run?.totalOutputTokens ?? 0).toLocaleString() }}
          </div>
        </div>
      </div>
    </div>

    <!-- Mid-turn steering bar -->
    <div class="shrink-0 space-y-1">
      <div class="flex items-center gap-2">
        <input
          v-model="steerText"
          type="text"
          aria-label="Mid-turn steering instruction"
          placeholder="Send mid-turn steering instruction to active agent…"
          class="flex-1 rounded-[6px] border px-3 py-2 text-[12.5px] outline-none"
          style="background: var(--gs-bg-surface); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
          @keydown.enter="sendSteer"
        />
        <button
          type="button"
          :disabled="busyAction || !steerText.trim()"
          class="px-3.5 py-2 rounded-[6px] text-[12px] font-semibold cursor-pointer disabled:opacity-50"
          style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
          @click="sendSteer"
        >
          Steer
        </button>
      </div>
      <p v-if="actionNotice" class="text-[11.5px]" style="color: var(--gs-text-secondary);">
        {{ actionNotice }}
      </p>
    </div>
    </template>
  </div>
</template>

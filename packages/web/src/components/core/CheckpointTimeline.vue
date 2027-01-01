<script setup lang="ts">
import type { CheckpointRecord, RuntimeId } from '@gridstone/core';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useGridstoneStore } from '../../stores/gridstone';

const props = defineProps<{
  checkpoints: readonly CheckpointRecord[];
  defaultRuntime: RuntimeId;
  defaultModel?: string | null;
}>();

const emit = defineEmits<{
  rewind: [checkpointId: string];
  fork: [payload: { checkpointId: string; runtime: RuntimeId; model?: string; title?: string }];
}>();

const store = useGridstoneStore();
const forkTarget = ref<CheckpointRecord | null>(null);
const forkRuntime = ref<RuntimeId>(props.defaultRuntime);
const forkModel = ref(props.defaultModel ?? '');
const forkTitle = ref('');

function openForkModal(cp: CheckpointRecord): void {
  forkTarget.value = cp;
  forkRuntime.value = cp.runtime ?? props.defaultRuntime;
  forkModel.value = props.defaultModel ?? '';
  forkTitle.value = `Fork: ${cp.label}`;
}

function confirmFork(): void {
  if (!forkTarget.value) return;
  emit('fork', {
    checkpointId: forkTarget.value.id,
    runtime: forkRuntime.value,
    model: forkModel.value.trim() || undefined,
    title: forkTitle.value.trim() || undefined,
  });
  forkTarget.value = null;
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString();
}

function onForkKeydown(ev: KeyboardEvent): void {
  if (ev.key === 'Escape' && forkTarget.value) {
    ev.preventDefault();
    forkTarget.value = null;
  }
}

onMounted(() => window.addEventListener('keydown', onForkKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onForkKeydown));
</script>

<template>
  <div class="space-y-2.5">
    <div
      v-if="props.checkpoints.length === 0"
      class="rounded-[8px] border p-6 text-center text-[12.5px]"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle); color: var(--gs-text-muted);"
    >
      No checkpoints captured for this run yet.
    </div>

    <div
      v-for="cp in props.checkpoints"
      :key="cp.id"
      class="rounded-[8px] border px-4 py-3 flex items-center justify-between gap-4"
      style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);"
    >
      <div class="min-w-0 space-y-0.5">
        <div class="flex items-center gap-2">
          <span class="w-2 h-2 rounded-full" style="background: var(--gs-accent-primary);" />
          <span class="text-[13px] font-semibold truncate" style="color: var(--gs-text-primary);">
            {{ cp.label }}
          </span>
          <span
            v-if="cp.runtime"
            class="text-[10.5px] font-mono px-1.5 py-0.5 rounded"
            style="background: var(--gs-bg-subtle); color: var(--gs-text-secondary);"
          >
            {{ cp.runtime }}
          </span>
        </div>
        <div class="flex items-center gap-3 text-[11px] font-mono tabular-nums" style="color: var(--gs-text-muted);">
          <span>{{ cp.gitCommitSha.slice(0, 8) }}</span>
          <span>{{ formatDate(cp.createdAt) }}</span>
        </div>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          class="px-2.5 py-1 rounded-[6px] border text-[12px] cursor-pointer"
          style="border-color: var(--gs-border-default); color: var(--gs-text-secondary);"
          @click="emit('rewind', cp.id)"
        >
          Rewind
        </button>
        <button
          type="button"
          class="px-2.5 py-1 rounded-[6px] text-[12px] font-medium cursor-pointer"
          style="background: var(--gs-accent-tint); color: var(--gs-accent-primary); border: 1px solid var(--gs-border-gold);"
          @click="openForkModal(cp)"
        >
          Fork…
        </button>
      </div>
    </div>

    <!-- Fork modal with different runtime & model selection -->
    <Teleport to="body">
      <div
        v-if="forkTarget"
        class="fixed inset-0 z-50 flex items-center justify-center p-4"
        style="background: rgba(0, 0, 0, 0.6);"
        @mousedown.self="forkTarget = null"
      >
        <div
          class="w-full max-w-md rounded-[10px] border p-5 space-y-4"
          style="background: var(--gs-bg-elevated); border-color: var(--gs-border-default);"
          role="dialog"
          aria-modal="true"
          aria-label="Fork from checkpoint"
        >
          <div>
            <h3 class="text-[15px] font-semibold" style="color: var(--gs-text-primary);">
              Fork from Checkpoint
            </h3>
            <p class="text-[12px]" style="color: var(--gs-text-muted);">
              Branch a new isolated run from <span class="font-mono">{{ forkTarget.label }}</span> using any runtime or model.
            </p>
          </div>

          <div class="space-y-3">
            <label class="block space-y-1">
              <span class="text-[11.5px] font-medium" style="color: var(--gs-text-secondary);">Title</span>
              <input
                v-model="forkTitle"
                type="text"
                class="w-full rounded border px-2.5 py-1.5 text-[12.5px] outline-none"
                style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
              />
            </label>

            <label class="block space-y-1">
              <span class="text-[11.5px] font-medium" style="color: var(--gs-text-secondary);">Runtime</span>
              <select
                v-model="forkRuntime"
                class="w-full rounded border px-2.5 py-1.5 text-[12.5px] outline-none"
                style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
              >
                <option v-for="rt in store.runtimes" :key="rt.id" :value="rt.id">
                  {{ rt.capabilities.displayName }} ({{ rt.id }})
                </option>
              </select>
            </label>

            <label class="block space-y-1">
              <span class="text-[11.5px] font-medium" style="color: var(--gs-text-secondary);">Model (optional)</span>
              <input
                v-model="forkModel"
                type="text"
                placeholder="e.g. claude-sonnet-4-5 or qwen2.5-coder:7b"
                class="w-full rounded border px-2.5 py-1.5 text-[12.5px] font-mono outline-none"
                style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
              />
            </label>
          </div>

          <div class="flex justify-end gap-2 pt-2">
            <button
              type="button"
              class="px-3 py-1.5 rounded-[6px] border text-[12px] cursor-pointer"
              style="border-color: var(--gs-border-default); color: var(--gs-text-secondary);"
              @click="forkTarget = null"
            >
              Cancel
            </button>
            <button
              type="button"
              class="px-3 py-1.5 rounded-[6px] text-[12px] font-semibold cursor-pointer"
              style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
              @click="confirmFork"
            >
              Launch Fork
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

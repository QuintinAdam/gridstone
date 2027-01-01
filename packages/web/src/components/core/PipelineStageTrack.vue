<script setup lang="ts">
import type { StageRecord } from '@gridstone/core';
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    stages: readonly StageRecord[];
    selectedStageKey?: string | null;
  }>(),
  {
    selectedStageKey: null,
  },
);

const emit = defineEmits<{
  selectStage: [stageKey: string | null];
}>();

interface StageGroup {
  lane: string;
  items: StageRecord[];
}

// Group consecutive stages sharing a non-default lane into parallel fan-out blocks
const groups = computed<StageGroup[]>(() => {
  const result: StageGroup[] = [];
  for (const stage of props.stages) {
    const lane = stage.lane || 'default';
    const last = result[result.length - 1];
    if (lane !== 'default' && last && last.lane === lane) {
      last.items.push(stage);
    } else {
      result.push({ lane, items: [stage] });
    }
  }
  return result;
});

function statusSymbol(status: StageRecord['status']): string {
  switch (status) {
    case 'completed':
      return '✓';
    case 'running':
      return '◉';
    case 'waiting_approval':
      return '⏸';
    case 'failed':
      return '✗';
    case 'cancelled':
      return '⊘';
    case 'skipped':
      return '↷';
    default:
      return '◇';
  }
}

function statusColor(status: StageRecord['status']): string {
  switch (status) {
    case 'completed':
      return 'var(--gs-success)';
    case 'running':
      return 'var(--gs-info)';
    case 'waiting_approval':
      return 'var(--gs-warning)';
    case 'failed':
      return 'var(--gs-danger)';
    case 'skipped':
      return 'var(--gs-text-muted)';
    default:
      return 'var(--gs-text-secondary)';
  }
}
</script>

<template>
  <div class="flex items-center gap-2 overflow-x-auto py-2 px-1">
    <template v-for="(group, gIdx) in groups" :key="`${group.lane}-${gIdx}`">
      <div
        v-if="group.items.length === 1"
        class="shrink-0"
      >
        <button
          v-for="stage in group.items"
          :key="stage.id"
          type="button"
          class="flex items-center gap-2 px-2.5 py-1.5 rounded-[6px] border text-[12px] cursor-pointer transition-colors"
          :style="{
            background: props.selectedStageKey === stage.stageKey ? 'var(--gs-accent-tint)' : 'var(--gs-bg-elevated)',
            borderColor:
              props.selectedStageKey === stage.stageKey
                ? 'var(--gs-accent-primary)'
                : 'var(--gs-border-subtle)',
            color: statusColor(stage.status),
            opacity: stage.status === 'skipped' ? 0.65 : 1,
          }"
          @click="emit('selectStage', props.selectedStageKey === stage.stageKey ? null : stage.stageKey)"
        >
          <span class="font-mono text-[11px]">{{ statusSymbol(stage.status) }}</span>
          <span style="color: var(--gs-text-primary);" class="font-medium whitespace-nowrap">
            {{ stage.label }}
          </span>
          <span
            v-if="stage.status === 'skipped'"
            class="text-[10px] px-1 rounded"
            style="background: var(--gs-bg-subtle); color: var(--gs-text-muted);"
          >
            skip
          </span>
        </button>
      </div>

      <!-- Parallel fan-out lane -->
      <div
        v-else
        class="shrink-0 p-1.5 rounded-[8px] border border-dashed flex flex-col gap-1"
        style="border-color: var(--gs-border-default); background: var(--gs-bg-surface);"
      >
        <div class="text-[9.5px] uppercase tracking-wider px-1 font-semibold" style="color: var(--gs-text-muted);">
          parallel · {{ group.lane }}
        </div>
        <div class="grid grid-cols-2 gap-1">
          <button
            v-for="stage in group.items"
            :key="stage.id"
            type="button"
            class="flex items-center gap-1.5 px-2 py-1 rounded border text-[11.5px] cursor-pointer"
            :style="{
              background: props.selectedStageKey === stage.stageKey ? 'var(--gs-accent-tint)' : 'var(--gs-bg-elevated)',
              borderColor:
                props.selectedStageKey === stage.stageKey
                  ? 'var(--gs-accent-primary)'
                  : 'var(--gs-border-subtle)',
              color: statusColor(stage.status),
              opacity: stage.status === 'skipped' ? 0.65 : 1,
            }"
            @click="emit('selectStage', props.selectedStageKey === stage.stageKey ? null : stage.stageKey)"
          >
            <span class="font-mono text-[10px]">{{ statusSymbol(stage.status) }}</span>
            <span class="truncate" style="color: var(--gs-text-primary);">{{ stage.label }}</span>
          </button>
        </div>
      </div>

      <span
        v-if="gIdx < groups.length - 1"
        class="shrink-0 text-[12px]"
        style="color: var(--gs-text-muted);"
      >
        →
      </span>
    </template>
  </div>
</template>

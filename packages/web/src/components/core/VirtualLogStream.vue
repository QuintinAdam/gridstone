<script setup lang="ts">
import { useVirtualizer } from '@tanstack/vue-virtual';
import { computed, nextTick, ref, watch } from 'vue';
import { type LogLineEntry, useGridstoneStore } from '../../stores/gridstone';

const props = withDefaults(
  defineProps<{
    runId: string | null;
    stageKeyFilter?: string | null;
  }>(),
  {
    stageKeyFilter: null,
  },
);

const store = useGridstoneStore();
const scrollEl = ref<HTMLElement | null>(null);
const search = ref('');
const levelFilter = ref<'all' | 'info' | 'warn' | 'error' | 'debug'>('all');
const stickToBottom = ref(true);

const filteredLines = computed<LogLineEntry[]>(() => {
  // Touch shallow version counter to re-read non-reactive buffer efficiently
  void store.logVersion;
  const raw = store.getLogLines(props.runId);
  const q = search.value.trim().toLowerCase();
  const stageKey = props.stageKeyFilter;
  const lvl = levelFilter.value;
  const hideXp = store.stealthMode;

  if (!q && !stageKey && lvl === 'all' && !hideXp) {
    return raw as LogLineEntry[];
  }

  return raw.filter((line) => {
    if (hideXp && line.kind === 'xp') return false;
    if (stageKey && line.stageKey !== stageKey) return false;
    if (lvl !== 'all' && line.level !== lvl) return false;
    if (q && !line.text.toLowerCase().includes(q)) return false;
    return true;
  });
});

const virtualizerOptions = computed(() => ({
  count: filteredLines.value.length,
  getScrollElement: () => scrollEl.value,
  estimateSize: () => 22,
  overscan: 20,
}));

const virtualizer = useVirtualizer(virtualizerOptions);

function onScroll(): void {
  const el = scrollEl.value;
  if (!el) return;
  const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  stickToBottom.value = distanceFromBottom < 48;
}

function jumpToLive(): void {
  stickToBottom.value = true;
  const count = filteredLines.value.length;
  if (count > 0) {
    virtualizer.value.scrollToIndex(count - 1, { align: 'end' });
  }
}

watch(
  () => [filteredLines.value.length, store.logVersion],
  async () => {
    if (!stickToBottom.value) return;
    await nextTick();
    const count = filteredLines.value.length;
    if (count > 0) {
      virtualizer.value.scrollToIndex(count - 1, { align: 'end' });
    }
  },
);

function levelColor(level: LogLineEntry['level']): string {
  switch (level) {
    case 'error':
      return 'var(--gs-danger)';
    case 'warn':
      return 'var(--gs-warning)';
    case 'debug':
      return 'var(--gs-text-muted)';
    default:
      return 'var(--gs-text-primary)';
  }
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toTimeString().slice(0, 8);
}
</script>

<template>
  <div
    class="flex flex-col h-full rounded-[8px] border overflow-hidden relative"
    style="background: var(--gs-bg-canvas); border-color: var(--gs-border-subtle);"
  >
    <!-- Toolbar -->
    <div
      class="flex items-center gap-2 px-3 py-2 border-b shrink-0"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
    >
      <input
        v-model="search"
        type="text"
        aria-label="Filter logs"
        placeholder="Filter logs…"
        class="flex-1 bg-transparent text-[12px] px-2 py-1 rounded border outline-none"
        style="border-color: var(--gs-border-default); color: var(--gs-text-primary);"
      />
      <select
        v-model="levelFilter"
        aria-label="Filter log level"
        class="text-[12px] px-2 py-1 rounded border outline-none"
        style="background: var(--gs-bg-elevated); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
      >
        <option value="all">All levels</option>
        <option value="info">Info</option>
        <option value="warn">Warn</option>
        <option value="error">Error</option>
        <option value="debug">Debug</option>
      </select>
      <span class="text-[11px] tabular-nums font-mono" style="color: var(--gs-text-muted);">
        {{ filteredLines.length.toLocaleString() }} lines
      </span>
    </div>

    <!-- Virtualized scroll viewport -->
    <div
      ref="scrollEl"
      class="flex-1 overflow-y-auto font-mono text-[12px]"
      style="font-family: var(--gs-font-mono);"
      @scroll="onScroll"
    >
      <div
        v-if="filteredLines.length === 0"
        class="p-6 text-center text-[12px]"
        style="color: var(--gs-text-muted);"
      >
        Waiting for stream events…
      </div>
      <div
        v-else
        class="relative w-full"
        :style="{ height: `${virtualizer.getTotalSize()}px` }"
      >
        <div
          v-for="vRow in virtualizer.getVirtualItems()"
          :key="vRow.index"
          :ref="(el) => virtualizer.measureElement(el as Element)"
          :data-index="vRow.index"
          class="absolute top-0 left-0 w-full flex items-start gap-2.5 px-3 py-0.5 leading-[20px] hover:bg-white/[0.02]"
          :style="{ transform: `translateY(${vRow.start}px)` }"
        >
          <span class="shrink-0 text-[10.5px] tabular-nums select-none" style="color: var(--gs-text-muted);">
            {{ formatTime(filteredLines[vRow.index]!.ts) }}
          </span>
          <span
            v-if="filteredLines[vRow.index]!.stageKey"
            class="shrink-0 text-[10px] px-1 rounded select-none"
            style="background: var(--gs-bg-subtle); color: var(--gs-text-secondary);"
          >
            {{ filteredLines[vRow.index]!.stageKey }}
          </span>
          <span
            class="whitespace-pre-wrap break-all"
            :style="{ color: levelColor(filteredLines[vRow.index]!.level) }"
          >
            {{ filteredLines[vRow.index]!.text }}
          </span>
        </div>
      </div>
    </div>

    <!-- Jump to live pill -->
    <button
      v-if="!stickToBottom && filteredLines.length > 0"
      type="button"
      class="absolute bottom-3 right-4 px-3 py-1 rounded-full text-[11.5px] font-medium border shadow-lg cursor-pointer"
      style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent); border-color: var(--gs-accent-hover);"
      @click="jumpToLive"
    >
      ↓ Jump to live
    </button>
  </div>
</template>

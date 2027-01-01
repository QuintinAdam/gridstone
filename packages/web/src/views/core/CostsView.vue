<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useGridstoneStore } from '../../stores/gridstone';

const store = useGridstoneStore();
const loadError = ref<string | null>(null);

async function refresh(): Promise<void> {
  loadError.value = null;
  try {
    await store.refreshCosts();
  } catch (err) {
    loadError.value = (err as Error).message;
  }
}

onMounted(() => void refresh());

const costs = computed(() => store.costs);
const maxDaily = computed(() =>
  Math.max(0.01, ...(costs.value?.daily.map((d) => d.costUsd) ?? [0])),
);
const budgetPct = computed(() => {
  const daily = costs.value?.dailyBudgetUsd ?? 25;
  if (daily <= 0) return 0;
  return Math.min(100, Math.round(((costs.value?.totalCostUsd ?? 0) / daily) * 100));
});
const repoNameMap = computed(() => new Map(store.repos.map((r) => [r.id, r.name])));
</script>

<template>
  <div class="p-6 max-w-6xl mx-auto space-y-6">
    <div class="flex items-center justify-between">
      <div>
        <h1 class="text-[20px] font-semibold" style="color: var(--gs-text-primary); font-family: var(--gs-font-display);">
          Cost &amp; Token Ledger
        </h1>
        <p class="text-[12.5px]" style="color: var(--gs-text-muted);">
          Aggregated spend by repository, runtime, model, and daily trend.
        </p>
      </div>
      <button
        type="button"
        class="px-3 py-1.5 rounded-[6px] border text-[12px] cursor-pointer"
        style="border-color: var(--gs-border-default); color: var(--gs-text-secondary);"
        @click="refresh"
      >
        Refresh
      </button>
    </div>

    <div
      v-if="loadError"
      role="alert"
      class="flex items-center justify-between gap-2 rounded-[6px] border px-3 py-2 text-[12px]"
      style="background: rgba(214, 90, 95, 0.12); border-color: var(--gs-danger); color: var(--gs-danger);"
    >
      <span>Failed to load cost summary: {{ loadError }}</span>
      <button
        type="button"
        class="text-[11px] px-1.5 py-0.5 rounded cursor-pointer hover:opacity-80 shrink-0"
        aria-label="Dismiss error"
        @click="loadError = null"
      >
        ✕
      </button>
    </div>

    <!-- KPI row -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <div class="rounded-[8px] border p-4" style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);">
        <div class="text-[11px] uppercase tracking-wider" style="color: var(--gs-text-muted);">Total Spend</div>
        <div class="text-[22px] font-semibold tabular-nums mt-1" style="color: var(--gs-accent-primary);">
          ${{ (costs?.totalCostUsd ?? 0).toFixed(4) }}
        </div>
      </div>
      <div class="rounded-[8px] border p-4" style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);">
        <div class="text-[11px] uppercase tracking-wider" style="color: var(--gs-text-muted);">Input Tokens</div>
        <div class="text-[22px] font-semibold tabular-nums mt-1" style="color: var(--gs-text-primary);">
          {{ (costs?.totalInputTokens ?? 0).toLocaleString() }}
        </div>
      </div>
      <div class="rounded-[8px] border p-4" style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);">
        <div class="text-[11px] uppercase tracking-wider" style="color: var(--gs-text-muted);">Output Tokens</div>
        <div class="text-[22px] font-semibold tabular-nums mt-1" style="color: var(--gs-text-primary);">
          {{ (costs?.totalOutputTokens ?? 0).toLocaleString() }}
        </div>
      </div>
      <div class="rounded-[8px] border p-4 space-y-2" style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);">
        <div class="flex items-center justify-between text-[11px] uppercase tracking-wider" style="color: var(--gs-text-muted);">
          <span>Daily Ceiling</span>
          <span class="tabular-nums">{{ budgetPct }}%</span>
        </div>
        <div class="text-[14px] font-mono tabular-nums" style="color: var(--gs-text-primary);">
          ${{ (costs?.dailyBudgetUsd ?? 25).toFixed(2) }} / day
        </div>
        <div class="h-1.5 rounded-full overflow-hidden" style="background: var(--gs-bg-subtle);">
          <div
            class="h-full rounded-full"
            :style="{
              width: `${budgetPct}%`,
              background: budgetPct >= 90 ? 'var(--gs-danger)' : budgetPct >= 70 ? 'var(--gs-warning)' : 'var(--gs-accent-primary)',
            }"
          />
        </div>
      </div>
    </div>

    <!-- Daily Trend Bars -->
    <section
      class="rounded-[8px] border p-4 space-y-3"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
    >
      <h2 class="text-[12px] uppercase tracking-wider font-semibold" style="color: var(--gs-text-muted);">
        Daily Trend
      </h2>
      <div v-if="!costs || costs.daily.length === 0" class="text-[12.5px] py-4" style="color: var(--gs-text-muted);">
        No cost entries recorded yet.
      </div>
      <div v-else class="flex items-end gap-3 h-36 pt-4">
        <div
          v-for="pt in costs.daily"
          :key="pt.day"
          class="flex-1 flex flex-col items-center gap-1.5 min-w-[40px]"
        >
          <span class="text-[10px] font-mono tabular-nums" style="color: var(--gs-text-secondary);">
            ${{ pt.costUsd.toFixed(3) }}
          </span>
          <div
            class="w-full rounded-t"
            :style="{
              height: `${Math.max(4, Math.round((pt.costUsd / maxDaily) * 84))}px`,
              background: 'var(--gs-accent-primary)',
            }"
          />
          <span class="text-[10px] font-mono" style="color: var(--gs-text-muted);">
            {{ pt.day.slice(5) }}
          </span>
        </div>
      </div>
    </section>

    <!-- Breakdown tables -->
    <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div class="rounded-[8px] border p-4 space-y-2" style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);">
        <h3 class="text-[11.5px] uppercase tracking-wider font-semibold" style="color: var(--gs-text-muted);">By Repo</h3>
        <div
          v-if="!costs || Object.keys(costs.byRepo).length === 0"
          class="text-[12px] py-2"
          style="color: var(--gs-text-muted);"
        >
          No repository spend yet.
        </div>
        <div v-for="(bucket, key) in costs?.byRepo" :key="key" class="flex justify-between text-[12px]">
          <span class="truncate" style="color: var(--gs-text-secondary);">{{ repoNameMap.get(String(key)) ?? key }}</span>
          <span class="font-mono tabular-nums" style="color: var(--gs-text-primary);">${{ bucket.costUsd.toFixed(4) }}</span>
        </div>
      </div>
      <div class="rounded-[8px] border p-4 space-y-2" style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);">
        <h3 class="text-[11.5px] uppercase tracking-wider font-semibold" style="color: var(--gs-text-muted);">By Runtime</h3>
        <div
          v-if="!costs || Object.keys(costs.byRuntime).length === 0"
          class="text-[12px] py-2"
          style="color: var(--gs-text-muted);"
        >
          No runtime spend yet.
        </div>
        <div v-for="(bucket, key) in costs?.byRuntime" :key="key" class="flex justify-between text-[12px]">
          <span class="font-mono" style="color: var(--gs-text-secondary);">{{ key }}</span>
          <span class="font-mono tabular-nums" style="color: var(--gs-text-primary);">${{ bucket.costUsd.toFixed(4) }}</span>
        </div>
      </div>
      <div class="rounded-[8px] border p-4 space-y-2" style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);">
        <h3 class="text-[11.5px] uppercase tracking-wider font-semibold" style="color: var(--gs-text-muted);">By Model</h3>
        <div
          v-if="!costs || Object.keys(costs.byModel).length === 0"
          class="text-[12px] py-2"
          style="color: var(--gs-text-muted);"
        >
          No model spend yet.
        </div>
        <div v-for="(bucket, key) in costs?.byModel" :key="key" class="flex justify-between text-[12px] gap-2">
          <span class="font-mono truncate" style="color: var(--gs-text-secondary);">{{ key }}</span>
          <span class="font-mono tabular-nums shrink-0" style="color: var(--gs-text-primary);">${{ bucket.costUsd.toFixed(4) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

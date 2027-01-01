<script setup lang="ts">
import { computed } from 'vue';
import { GridstoneMark } from '../../icons';
import { useGridstoneStore } from '../../stores/gridstone';

export type NavSection =
  | 'dashboard'
  | 'inbox'
  | 'runs'
  | 'add-repo'
  | 'pipelines'
  | 'bank-presets'
  | 'costs'
  | 'runtimes'
  | 'slayer'
  | 'clue-trails'
  | 'plugins'
  | 'themes'
  | 'skill-card';

const props = withDefaults(
  defineProps<{
    activeSection?: NavSection;
    selectedRepoId?: string | null;
    labelFn?: (key: string, fallback: string) => string;
  }>(),
  {
    activeSection: 'dashboard',
    selectedRepoId: null,
  },
);

const emit = defineEmits<{
  navigate: [section: NavSection];
  selectRepo: [repoId: string | null];
  selectRun: [runId: string];
  launchBankPreset: [bankPresetId: string];
  openPalette: [];
}>();

const store = useGridstoneStore();

function tr(key: string, fallback: string): string {
  if (props.labelFn) return props.labelFn(key, fallback);
  return fallback;
}

const navItems = computed(() => [
  { id: 'dashboard' as NavSection, label: tr('nav.dashboard', 'Command Center'), badge: 0 },
  { id: 'inbox' as NavSection, label: tr('nav.inbox', 'Needs You'), badge: store.pendingCount },
  {
    id: 'slayer' as NavSection,
    label: tr('workflow.slayer-queue', store.stealthMode ? 'Issue Queue' : 'Slayer Queue'),
    badge: store.slayerTasks.filter((t) => t.status === 'offered' || t.status === 'active').length,
  },
  {
    id: 'clue-trails' as NavSection,
    label: tr('preset.clue-trail', store.stealthMode ? 'Root-Cause Investigation' : 'Clue Trails'),
    badge: 0,
  },
  { id: 'pipelines' as NavSection, label: tr('nav.pipelines', 'Pipelines'), badge: 0 },
  { id: 'bank-presets' as NavSection, label: tr('workflow.bank-presets', store.stealthMode ? 'Run Presets' : 'Bank Presets'), badge: 0 },
  { id: 'costs' as NavSection, label: tr('nav.costs', 'Cost Ledger'), badge: 0 },
  { id: 'runtimes' as NavSection, label: tr('nav.runtimes', 'Runtimes'), badge: 0 },
]);

function statusColor(status: string): string {
  if (status === 'running') return 'var(--gs-info)';
  if (status === 'waiting_approval') return 'var(--gs-warning)';
  if (status === 'completed') return 'var(--gs-success)';
  if (status === 'failed' || status === 'circuit_open') return 'var(--gs-danger)';
  return 'var(--gs-text-muted)';
}
</script>

<template>
  <aside
    class="flex flex-col w-60 shrink-0 h-full border-r select-none"
    style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
  >
    <!-- Header -->
    <div
      class="flex items-center justify-between px-3.5 h-12 border-b"
      style="border-color: var(--gs-border-subtle);"
    >
      <div class="flex items-center gap-2">
        <GridstoneMark :size="18" style="color: var(--gs-accent-primary);" />
        <span class="font-semibold tracking-wider text-[12px]" style="color: var(--gs-text-primary);">
          GRIDSTONE
        </span>
      </div>
      <span
        class="w-2 h-2 rounded-full"
        :title="store.connected ? 'WebSocket connected' : 'Reconnecting...'"
        :style="{ background: store.connected ? 'var(--gs-success)' : 'var(--gs-warning)' }"
      />
    </div>

    <!-- Search trigger -->
    <div class="px-2.5 pt-2.5 pb-1.5">
      <button
        type="button"
        aria-label="Open command palette"
        class="w-full flex items-center justify-between px-2.5 py-1.5 rounded text-[12px] border cursor-pointer transition-colors"
        style="background: var(--gs-bg-canvas); border-color: var(--gs-border-subtle); color: var(--gs-text-muted);"
        @click="emit('openPalette')"
      >
        <span>Jump to…</span>
        <kbd
          class="px-1.5 py-0.5 rounded text-[10px] tabular-nums"
          style="background: var(--gs-bg-subtle); color: var(--gs-text-secondary);"
        >
          ⌘K
        </kbd>
      </button>
    </div>

    <!-- Primary nav -->
    <nav class="px-2 py-1 space-y-0.5">
      <button
        v-for="item in navItems"
        :key="item.id"
        type="button"
        class="w-full flex items-center justify-between px-2.5 py-1.5 rounded text-[12.5px] font-medium cursor-pointer transition-colors"
        :style="
          props.activeSection === item.id
            ? 'background: var(--gs-bg-elevated); color: var(--gs-text-primary); border: 1px solid var(--gs-border-subtle);'
            : 'color: var(--gs-text-secondary); border: 1px solid transparent;'
        "
        @click="emit('navigate', item.id)"
      >
        <span>{{ item.label }}</span>
        <span
          v-if="item.badge > 0"
          class="px-1.5 py-0.5 rounded-full text-[10px] font-semibold tabular-nums"
          style="background: var(--gs-warning); color: var(--gs-text-on-accent);"
        >
          {{ item.badge }}
        </span>
      </button>
    </nav>

    <div class="flex-1 overflow-y-auto px-2 py-2 space-y-4">
      <!-- Repositories -->
      <section>
        <div class="flex items-center justify-between px-2 mb-1">
          <span class="text-[10.5px] uppercase tracking-wider font-semibold" style="color: var(--gs-text-muted);">
            {{ tr('sidebar.repos', 'Repositories') }}
          </span>
          <button
            type="button"
            aria-label="Add repository"
            class="text-[11px] font-medium cursor-pointer hover:underline"
            style="color: var(--gs-accent-primary);"
            @click="emit('navigate', 'add-repo')"
          >
            + Add
          </button>
        </div>
        <div class="space-y-0.5">
          <button
            type="button"
            class="w-full flex items-center justify-between px-2 py-1 rounded text-[12px] cursor-pointer"
            :style="
              props.selectedRepoId === null
                ? 'background: var(--gs-bg-subtle); color: var(--gs-text-primary);'
                : 'color: var(--gs-text-secondary);'
            "
            @click="emit('selectRepo', null)"
          >
            <span>All Repositories</span>
            <span class="text-[11px] tabular-nums" style="color: var(--gs-text-muted);">{{ store.repos.length }}</span>
          </button>
          <button
            v-for="repo in store.repos"
            :key="repo.id"
            type="button"
            class="w-full flex items-center justify-between px-2 py-1 rounded text-[12px] cursor-pointer"
            :style="
              props.selectedRepoId === repo.id
                ? 'background: var(--gs-bg-subtle); color: var(--gs-text-primary);'
                : 'color: var(--gs-text-secondary);'
            "
            @click="emit('selectRepo', repo.id)"
          >
            <span class="truncate">{{ repo.name }}</span>
            <span
              v-if="repo.trustStatus?.quarantined"
              class="text-[10px] px-1 rounded"
              title="Untrusted .gridstone.json executable fields quarantined"
              style="color: var(--gs-warning); border: 1px solid var(--gs-warning);"
            >
              !
            </span>
          </button>
        </div>
      </section>

      <!-- Active Runs -->
      <section v-if="store.activeRuns.length > 0">
        <div class="px-2 mb-1">
          <span class="text-[10.5px] uppercase tracking-wider font-semibold" style="color: var(--gs-text-muted);">
            {{ tr('sidebar.activeRuns', 'Active Runs') }}
          </span>
        </div>
        <div class="space-y-0.5">
          <button
            v-for="run in store.activeRuns.slice(0, 8)"
            :key="run.id"
            type="button"
            class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-[12px] cursor-pointer"
            :style="
              store.activeRunId === run.id
                ? 'background: var(--gs-bg-elevated); color: var(--gs-text-primary);'
                : 'color: var(--gs-text-secondary);'
            "
            @click="emit('selectRun', run.id)"
          >
            <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ background: statusColor(run.status) }" />
            <span class="truncate">{{ run.title }}</span>
          </button>
        </div>
      </section>

      <!-- Quick Bank Presets -->
      <section v-if="store.bankPresets.length > 0">
        <div class="px-2 mb-1">
          <span class="text-[10.5px] uppercase tracking-wider font-semibold" style="color: var(--gs-text-muted);">
            {{ tr('sidebar.quickPresets', store.stealthMode ? 'Quick Profiles' : 'Bank Presets') }}
          </span>
        </div>
        <div class="space-y-0.5">
          <button
            v-for="bp in store.bankPresets.slice(0, 5)"
            :key="bp.id"
            type="button"
            class="w-full flex items-center justify-between px-2 py-1 rounded text-[12px] cursor-pointer"
            style="color: var(--gs-text-secondary);"
            @click="emit('launchBankPreset', bp.id)"
          >
            <span class="truncate">{{ bp.name }}</span>
            <span class="text-[10px] font-mono" style="color: var(--gs-text-muted);">{{ bp.runtime }}</span>
          </button>
        </div>
      </section>
    </div>

    <!-- Footer Stealth toggle -->
    <div
      class="px-3 py-2 border-t flex items-center justify-between text-[11px]"
      style="border-color: var(--gs-border-subtle); color: var(--gs-text-muted);"
    >
      <span>{{ tr('mode.stealth.label', store.stealthMode ? 'Neutral View' : 'Standard View') }}</span>
      <button
        type="button"
        :aria-pressed="store.stealthMode"
        aria-label="Toggle stealth mode"
        class="px-2 py-0.5 rounded border cursor-pointer"
        style="border-color: var(--gs-border-default); color: var(--gs-text-secondary);"
        @click="store.toggleStealthMode()"
      >
        {{ store.stealthMode ? 'Standard' : 'Stealth' }}
      </button>
    </div>
  </aside>
</template>

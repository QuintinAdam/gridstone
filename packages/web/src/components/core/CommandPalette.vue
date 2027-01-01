<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { STEALTH_DICTIONARY, type StealthKey, t } from '../../i18n/stealth';
import { useGridstoneStore } from '../../stores/gridstone';
import type { NavSection } from './FleetSidebar.vue';

function presetLabel(id: string, fallback: string, stealth: boolean): string {
  const key = `preset.${id}`;
  if (key in STEALTH_DICTIONARY) {
    return t(key as StealthKey, stealth);
  }
  return fallback;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  action: () => void;
}

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
  navigate: [section: NavSection];
  selectRepo: [repoId: string];
  selectRun: [runId: string];
}>();

const store = useGridstoneStore();
const query = ref('');
const selectedIndex = ref(0);
const inputRef = ref<HTMLInputElement | null>(null);

const allItems = computed<PaletteItem[]>(() => {
  const items: PaletteItem[] = [
    {
      id: 'act-stealth',
      group: 'Actions',
      label: store.stealthMode ? 'Disable Stealth Mode' : 'Enable Stealth Mode',
      hint: '⌘⇧S',
      action: () => void store.toggleStealthMode(),
    },
    {
      id: 'act-add-repo',
      group: 'Actions',
      label: 'Add Repository Wizard',
      hint: 'Onboarding',
      action: () => emit('navigate', 'add-repo'),
    },
    {
      id: 'act-runtimes',
      group: 'Actions',
      label: 'Runtimes & Sign-In Hub',
      hint: 'Doctor',
      action: () => emit('navigate', 'runtimes'),
    },
    {
      id: 'act-costs',
      group: 'Actions',
      label: 'Open Cost & Token Ledger',
      hint: 'Spend',
      action: () => emit('navigate', 'costs'),
    },
    {
      id: 'act-pipelines',
      group: 'Actions',
      label: 'Pipeline Editor',
      hint: 'YAML/DAG',
      action: () => emit('navigate', 'pipelines'),
    },
    {
      id: 'act-slayer',
      group: 'Actions',
      label: t('workflow.slayer-queue', store.stealthMode),
      hint: 'Issues',
      action: () => emit('navigate', 'slayer'),
    },
    {
      id: 'act-clue-trails',
      group: 'Actions',
      label: t('preset.clue-trail', store.stealthMode),
      hint: 'Diagnostics',
      action: () => emit('navigate', 'clue-trails'),
    },
    {
      id: 'act-plugins',
      group: 'Actions',
      label: t('hud.plugins', store.stealthMode),
      hint: 'Toggle',
      action: () => emit('navigate', 'plugins'),
    },
    {
      id: 'act-themes',
      group: 'Actions',
      label: 'Theme Customizer',
      hint: 'Appearance',
      action: () => emit('navigate', 'themes'),
    },
    {
      id: 'act-skill-card',
      group: 'Actions',
      label: t('workflow.profile-card', store.stealthMode),
      hint: 'SVG Export',
      action: () => emit('navigate', 'skill-card'),
    },
  ];

  for (const perm of store.pendingPermissions) {
    items.push({
      id: `perm-${perm.id}`,
      group: 'Needs You',
      label: perm.title,
      hint: perm.category,
      action: () => emit('navigate', 'inbox'),
    });
  }

  for (const repo of store.repos) {
    items.push({
      id: `repo-${repo.id}`,
      group: 'Repositories',
      label: repo.name,
      hint: repo.defaultBranch,
      action: () => emit('selectRepo', repo.id),
    });
  }

  for (const run of store.runs.slice(0, 20)) {
    items.push({
      id: `run-${run.id}`,
      group: 'Runs',
      label: run.title,
      hint: `${run.status} · ${run.runtimeDefault}`,
      action: () => emit('selectRun', run.id),
    });
  }

  for (const preset of store.presets) {
    items.push({
      id: `preset-${preset.id}`,
      group: 'Presets',
      label: presetLabel(preset.id, preset.name, store.stealthMode),
      hint: preset.source,
      action: () => emit('navigate', 'pipelines'),
    });
  }

  for (const rt of store.runtimes) {
    items.push({
      id: `rt-${rt.id}`,
      group: 'Runtimes',
      label: rt.capabilities.displayName,
      hint: rt.capabilities.isLocalOnly ? 'local' : 'cloud',
      action: () => emit('navigate', 'runtimes'),
    });
  }

  return items;
});

function fuzzyMatch(text: string, pattern: string): boolean {
  if (!pattern) return true;
  const hay = text.toLowerCase();
  const needle = pattern.toLowerCase().trim();
  if (hay.includes(needle)) return true;
  let j = 0;
  for (let i = 0; i < hay.length && j < needle.length; i++) {
    if (hay[i] === needle[j]) j++;
  }
  return j === needle.length;
}

const filteredItems = computed(() =>
  allItems.value
    .filter((item) => fuzzyMatch(`${item.group} ${item.label} ${item.hint ?? ''}`, query.value))
    .slice(0, 40),
);

watch(
  () => props.open,
  async (val) => {
    if (val) {
      query.value = '';
      selectedIndex.value = 0;
      await nextTick();
      inputRef.value?.focus();
    }
  },
);

watch(query, () => {
  selectedIndex.value = 0;
});

function executeItem(item: PaletteItem | undefined): void {
  if (!item) return;
  item.action();
  emit('close');
}

function onKeyDown(ev: KeyboardEvent): void {
  if (!props.open) return;
  if (ev.key === 'Escape') {
    ev.preventDefault();
    emit('close');
  } else if (ev.key === 'ArrowDown') {
    ev.preventDefault();
    const len = filteredItems.value.length;
    if (len === 0) {
      selectedIndex.value = -1;
    } else {
      selectedIndex.value =
        selectedIndex.value < 0 ? 0 : (selectedIndex.value + 1) % len;
    }
  } else if (ev.key === 'ArrowUp') {
    ev.preventDefault();
    const len = filteredItems.value.length;
    if (len === 0) {
      selectedIndex.value = -1;
    } else {
      selectedIndex.value =
        selectedIndex.value <= 0 ? len - 1 : selectedIndex.value - 1;
    }
  } else if (ev.key === 'Enter') {
    ev.preventDefault();
    if (filteredItems.value.length > 0 && selectedIndex.value >= 0) {
      executeItem(filteredItems.value[selectedIndex.value]);
    }
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeyDown));
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-start justify-center pt-24 px-4"
      style="background: rgba(0, 0, 0, 0.58);"
      @mousedown.self="emit('close')"
    >
      <div
        class="w-full max-w-xl rounded-[10px] border overflow-hidden shadow-2xl"
        style="background: var(--gs-bg-elevated); border-color: var(--gs-border-default);"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
      >
        <div class="border-b px-4 py-3" style="border-color: var(--gs-border-subtle);">
          <input
            ref="inputRef"
            v-model="query"
            type="text"
            aria-label="Search commands"
            placeholder="Search repos, runs, gates, runtimes, presets, actions…"
            class="w-full bg-transparent text-[13.5px] outline-none"
            style="color: var(--gs-text-primary);"
          />
        </div>
        <div class="max-h-80 overflow-y-auto py-1.5">
          <div
            v-if="filteredItems.length === 0"
            class="px-4 py-6 text-center text-[12px]"
            style="color: var(--gs-text-muted);"
          >
            No matching commands.
          </div>
          <button
            v-for="(item, idx) in filteredItems"
            :key="item.id"
            type="button"
            class="w-full flex items-center justify-between px-4 py-2 text-left text-[12.5px] cursor-pointer"
            :style="
              idx === selectedIndex
                ? 'background: var(--gs-accent-tint); color: var(--gs-text-primary);'
                : 'color: var(--gs-text-secondary);'
            "
            @mouseenter="selectedIndex = idx"
            @click="executeItem(item)"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <span
                class="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0"
                style="background: var(--gs-bg-subtle); color: var(--gs-text-muted);"
              >
                {{ item.group }}
              </span>
              <span class="truncate font-medium">{{ item.label }}</span>
            </div>
            <span v-if="item.hint" class="text-[11px] font-mono shrink-0 ml-2" style="color: var(--gs-text-muted);">
              {{ item.hint }}
            </span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

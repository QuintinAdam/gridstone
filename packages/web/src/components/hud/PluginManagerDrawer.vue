<script setup lang="ts">
import { computed, ref } from 'vue';
import type { PluginCategory } from '@gridstone/core';
import type { PluginView } from '../../api/client';
import { t } from '../../i18n/stealth';
import { BUILTIN_PLUGINS, PLUGIN_CATEGORIES } from '../../plugins/catalog';

interface DisplayPlugin {
  id: string;
  name: string;
  description: string;
  category: PluginCategory;
  source: 'builtin' | 'third-party';
  defaultEnabled: boolean;
  stealthHidden: boolean;
  revokedPermissions: string[];
}

const props = withDefaults(
  defineProps<{
    enabledMap: Record<string, boolean>;
    plugins?: readonly PluginView[];
    stealth?: boolean;
  }>(),
  {
    plugins: () => [],
    stealth: false,
  },
);

const emit = defineEmits<{
  toggle: [pluginId: string, enabled: boolean];
  'update:enabledMap': [map: Record<string, boolean>];
}>();

const search = ref('');
const selectedCategory = ref<PluginCategory | 'all'>('all');

const catalogPlugins = computed<DisplayPlugin[]>(() => {
  if (props.plugins.length > 0) {
    return props.plugins.map((p) => {
      const builtin = BUILTIN_PLUGINS.find((b) => b.id === p.id);
      const name =
        props.stealth && builtin?.stealthName ? builtin.stealthName : p.name;
      const description =
        props.stealth && builtin?.stealthDescription
          ? builtin.stealthDescription
          : p.description;
      return {
        id: p.id,
        name,
        description,
        category: p.category as PluginCategory,
        source: p.source,
        defaultEnabled: p.enabled,
        stealthHidden: p.stealthHidden,
        revokedPermissions: p.revokedPermissions,
      };
    });
  }
  return BUILTIN_PLUGINS.map((p) => ({
    id: p.id,
    name: props.stealth ? (p.stealthName ?? p.name) : p.name,
    description: props.stealth ? (p.stealthDescription ?? p.description) : p.description,
    category: p.category,
    source: 'builtin',
    defaultEnabled: p.defaultEnabled,
    stealthHidden: p.stealthHidden,
    revokedPermissions: [],
  }));
});

const visiblePlugins = computed(() =>
  props.stealth ? catalogPlugins.value.filter((p) => !p.stealthHidden) : catalogPlugins.value,
);

const filteredPlugins = computed(() => {
  const query = search.value.trim().toLowerCase();
  return visiblePlugins.value.filter((plugin) => {
    if (selectedCategory.value !== 'all' && plugin.category !== selectedCategory.value) {
      return false;
    }
    if (!query) return true;
    return (
      plugin.name.toLowerCase().includes(query) ||
      plugin.description.toLowerCase().includes(query) ||
      plugin.category.toLowerCase().includes(query)
    );
  });
});

function isPluginEnabled(id: string, defaultEnabled: boolean): boolean {
  return props.enabledMap[id] ?? defaultEnabled;
}

function handleToggle(id: string, defaultEnabled: boolean) {
  const next = !isPluginEnabled(id, defaultEnabled);
  emit('toggle', id, next);
  emit('update:enabledMap', { ...props.enabledMap, [id]: next });
}

const enabledCount = computed(
  () => visiblePlugins.value.filter((p) => isPluginEnabled(p.id, p.defaultEnabled)).length,
);
</script>

<template>
  <aside
    class="rounded-lg border p-4 space-y-3.5"
    style="
      background-color: var(--gs-bg-surface);
      border-color: var(--gs-border-subtle);
      color: var(--gs-text-primary);
    "
    :aria-label="t('hud.plugins', props.stealth)"
  >
    <header class="flex items-center justify-between gap-2">
      <div>
        <h2 class="text-sm font-semibold">
          {{ t('hud.plugins', props.stealth) }}
        </h2>
        <p class="text-[11px] tabular-nums" style="color: var(--gs-text-muted)">
          {{ enabledCount }} / {{ visiblePlugins.length }} active · toggles apply live
        </p>
      </div>
    </header>

    <!-- Search -->
    <input
      v-model="search"
      type="search"
      class="w-full rounded-md border px-2.5 py-1.5 text-xs"
      style="
        background-color: var(--gs-bg-canvas);
        border-color: var(--gs-border-default);
        color: var(--gs-text-primary);
      "
      placeholder="Filter modules..."
      aria-label="Filter modules"
    />

    <!-- Category Pills -->
    <div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter by category">
      <button
        v-for="cat in PLUGIN_CATEGORIES"
        :key="cat.id"
        type="button"
        class="px-2 py-0.5 rounded text-[11px] font-medium border cursor-pointer transition-colors"
        :style="{
          backgroundColor:
            selectedCategory === cat.id ? 'var(--gs-accent-tint)' : 'transparent',
          borderColor:
            selectedCategory === cat.id ? 'var(--gs-accent-primary)' : 'var(--gs-border-subtle)',
          color:
            selectedCategory === cat.id ? 'var(--gs-accent-primary)' : 'var(--gs-text-muted)',
        }"
        @click="selectedCategory = cat.id"
      >
        {{ cat.label }}
      </button>
    </div>

    <!-- Built-In & Third-Party Plugins -->
    <div class="space-y-2 max-h-[420px] overflow-y-auto pr-0.5">
      <div
        v-for="plugin in filteredPlugins"
        :key="plugin.id"
        class="rounded-md border p-3 flex items-start justify-between gap-3 transition-colors"
        style="
          background-color: var(--gs-bg-elevated);
          border-color: var(--gs-border-subtle);
        "
      >
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-xs font-semibold">{{ plugin.name }}</span>
            <span
              class="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border"
              style="
                border-color: var(--gs-border-default);
                color: var(--gs-text-muted);
              "
            >
              {{ plugin.category }}
            </span>
            <span
              v-if="plugin.source === 'third-party'"
              class="text-[10px] px-1.5 py-0.5 rounded border"
              style="
                border-color: var(--gs-info);
                color: var(--gs-info);
              "
            >
              3rd-party
            </span>
            <span
              v-if="plugin.revokedPermissions.length > 0"
              class="text-[10px] px-1.5 py-0.5 rounded border"
              style="
                border-color: var(--gs-warning);
                color: var(--gs-warning);
              "
              :title="`Revoked in local-only mode: ${plugin.revokedPermissions.join(', ')}`"
            >
              {{ props.stealth ? 'Egress revoked' : 'Ironman-revoked' }}
            </span>
            <span
              v-if="plugin.stealthHidden"
              class="text-[10px] px-1.5 py-0.5 rounded border"
              style="
                border-color: var(--gs-border-gold);
                color: var(--gs-text-muted);
              "
            >
              {{ t('hud.stealth-hidden', props.stealth) }}
            </span>
          </div>
          <p class="text-[11px] leading-snug" style="color: var(--gs-text-secondary)">
            {{ plugin.description }}
          </p>
        </div>

        <button
          type="button"
          role="switch"
          :aria-checked="isPluginEnabled(plugin.id, plugin.defaultEnabled)"
          :aria-label="`Toggle ${plugin.name}`"
          class="relative inline-flex h-5 w-9 shrink-0 rounded-full border transition-colors cursor-pointer mt-0.5"
          :style="{
            backgroundColor: isPluginEnabled(plugin.id, plugin.defaultEnabled)
              ? 'var(--gs-accent-primary)'
              : 'var(--gs-bg-canvas)',
            borderColor: isPluginEnabled(plugin.id, plugin.defaultEnabled)
              ? 'var(--gs-accent-primary)'
              : 'var(--gs-border-default)',
          }"
          @click="handleToggle(plugin.id, plugin.defaultEnabled)"
        >
          <span
            class="inline-block h-3.5 w-3.5 rounded-full transition-transform my-auto"
            :style="{
              backgroundColor: isPluginEnabled(plugin.id, plugin.defaultEnabled)
                ? 'var(--gs-text-on-accent)'
                : 'var(--gs-text-muted)',
              transform: isPluginEnabled(plugin.id, plugin.defaultEnabled)
                ? 'translateX(17px)'
                : 'translateX(2px)',
            }"
          />
        </button>
      </div>

      <p
        v-if="filteredPlugins.length === 0"
        class="text-center text-xs py-4"
        style="color: var(--gs-text-muted)"
      >
        No matching modules found.
      </p>
    </div>
  </aside>
</template>

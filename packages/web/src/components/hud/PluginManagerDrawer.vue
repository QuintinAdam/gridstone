<script setup lang="ts">
import { computed, ref } from 'vue';
import type { PluginCategory } from '@gridstone/core';
import { t } from '../../i18n/stealth';
import { BUILTIN_PLUGINS, PLUGIN_CATEGORIES } from '../../plugins/catalog';

const props = withDefaults(
  defineProps<{
    enabledMap: Record<string, boolean>;
    stealth?: boolean;
  }>(),
  {
    stealth: false,
  },
);

const emit = defineEmits<{
  toggle: [pluginId: string, enabled: boolean];
  'update:enabledMap': [map: Record<string, boolean>];
}>();

const search = ref('');
const selectedCategory = ref<PluginCategory | 'all'>('all');

function displayPluginName(plugin: (typeof BUILTIN_PLUGINS)[number]): string {
  if (props.stealth && plugin.stealthHidden) {
    return t(`plugin.${plugin.id}.name` as Parameters<typeof t>[0], true);
  }
  return props.stealth ? (plugin.stealthName ?? plugin.name) : plugin.name;
}

function displayPluginDesc(plugin: (typeof BUILTIN_PLUGINS)[number]): string {
  if (props.stealth && plugin.stealthHidden) {
    return t(`plugin.${plugin.id}.desc` as Parameters<typeof t>[0], true);
  }
  return props.stealth ? (plugin.stealthDescription ?? plugin.description) : plugin.description;
}

const filteredPlugins = computed(() => {
  const query = search.value.trim().toLowerCase();
  return BUILTIN_PLUGINS.filter((plugin) => {
    if (selectedCategory.value !== 'all' && plugin.category !== selectedCategory.value) {
      return false;
    }
    const displayName = displayPluginName(plugin);
    const displayDesc = displayPluginDesc(plugin);
    if (!query) return true;
    return (
      displayName.toLowerCase().includes(query) ||
      displayDesc.toLowerCase().includes(query) ||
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
  () => BUILTIN_PLUGINS.filter((p) => isPluginEnabled(p.id, p.defaultEnabled)).length,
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
          {{ enabledCount }} / {{ BUILTIN_PLUGINS.length }} active · toggles apply live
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

    <!-- 12 Built-In Plugins -->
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
            <span class="text-xs font-semibold">{{ displayPluginName(plugin) }}</span>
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
            {{ displayPluginDesc(plugin) }}
          </p>
        </div>

        <button
          type="button"
          role="switch"
          :aria-checked="isPluginEnabled(plugin.id, plugin.defaultEnabled)"
          :aria-label="`Toggle ${displayPluginName(plugin)}`"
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
                ? 'var(--gs-bg-canvas)'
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

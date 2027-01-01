<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { IronmanMode, SkillProgress } from '@gridstone/core';
import { apiClient } from '../../api/client';
import { t } from '../../i18n/stealth';
import {
  COLLECTION_CATALOG,
  type SkillCardTheme,
  renderSkillCardSvg,
} from '../../plugins/catalog';

const props = withDefaults(
  defineProps<{
    handle?: string;
    skills?: readonly SkillProgress[];
    collectionUnlocked?: number;
    collectionTotal?: number;
    ironmanMode?: IronmanMode;
    stealth?: boolean;
    fetchFromServer?: boolean;
  }>(),
  {
    handle: 'engineer',
    skills: () => [],
    collectionUnlocked: 0,
    collectionTotal: COLLECTION_CATALOG.length,
    ironmanMode: 'none',
    stealth: false,
    fetchFromServer: false,
  },
);

const activeTab = ref<SkillCardTheme>(props.stealth ? 'stealth' : 'dark');
const serverSvg = ref<string | null>(null);
const loading = ref(false);
const copiedState = ref<'svg' | 'md' | null>(null);
const clipboardError = ref<string | null>(null);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => props.stealth,
  (isStealth) => {
    if (isStealth && activeTab.value === 'dark') {
      activeTab.value = 'stealth';
    } else if (!isStealth && activeTab.value === 'stealth') {
      activeTab.value = 'dark';
    }
  },
);

const localSvg = computed(() =>
  renderSkillCardSvg({
    handle: props.handle,
    skills: props.skills,
    collectionUnlocked: props.collectionUnlocked,
    collectionTotal: props.collectionTotal,
    ironmanMode: props.ironmanMode,
    theme: activeTab.value,
    stealth: activeTab.value === 'stealth' || props.stealth,
  }),
);

async function loadServerCard() {
  if (!props.fetchFromServer || typeof fetch === 'undefined') {
    serverSvg.value = null;
    return;
  }
  loading.value = true;
  try {
    const isStealth = activeTab.value === 'stealth' || Boolean(props.stealth);
    const themeParam = activeTab.value === 'light' ? 'light' : activeTab.value === 'stealth' ? 'stealth' : 'dark';
    const text = await apiClient.fetchSkillCardSvg({
      theme: themeParam,
      stealth: isStealth,
      handle: props.handle,
    });
    serverSvg.value = text.startsWith('<svg') ? text : null;
  } catch {
    serverSvg.value = null;
  } finally {
    loading.value = false;
  }
}

watch(
  [activeTab, () => props.stealth, () => props.fetchFromServer, () => props.handle],
  () => {
    void loadServerCard();
  },
  { immediate: true },
);

const currentSvg = computed(() => serverSvg.value ?? localSvg.value);

// Render via <img> data URI so raw SVG markup is never injected into the DOM directly
const previewDataUrl = computed(
  () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(currentSvg.value)}`,
);

const readmeSnippet = computed(() => {
  const isStealth = activeTab.value === 'stealth' || props.stealth;
  const alt = isStealth ? 'Gridstone Engineering Summary' : 'Gridstone Verified Skill Card';
  return `![${alt}](./gridstone-card.svg)`;
});

function markCopied(kind: 'svg' | 'md') {
  clipboardError.value = null;
  copiedState.value = kind;
  if (copiedTimer) clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => {
    copiedState.value = null;
  }, 1800);
}

async function copySvg() {
  try {
    await navigator.clipboard.writeText(currentSvg.value);
    markCopied('svg');
  } catch {
    clipboardError.value = 'Clipboard access failed. Use Download SVG instead.';
  }
}

async function copyMarkdown() {
  try {
    await navigator.clipboard.writeText(readmeSnippet.value);
    markCopied('md');
  } catch {
    clipboardError.value = 'Clipboard access failed. Copy the README snippet below manually.';
  }
}

function downloadSvg() {
  const blob = new Blob([currentSvg.value], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `gridstone-card-${activeTab.value}.svg`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer);
});
</script>

<template>
  <section
    class="rounded-lg border p-4 space-y-4"
    style="
      background-color: var(--gs-bg-surface);
      border-color: var(--gs-border-subtle);
      color: var(--gs-text-primary);
    "
    :aria-label="t('workflow.profile-card', props.stealth)"
  >
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2
          class="text-base font-semibold tracking-tight"
          :style="{ fontFamily: props.stealth ? 'var(--gs-font-sans)' : 'var(--gs-font-display)' }"
        >
          {{ t('workflow.profile-card', props.stealth) }}
        </h2>
        <p class="text-xs mt-0.5" style="color: var(--gs-text-muted)">
          Pure inline 520×220 SVG — zero external fonts or images. Renders cleanly on GitHub.
        </p>
      </div>

      <!-- Dark / Light / Stealth Tabs -->
      <div
        class="inline-flex rounded-md border p-0.5"
        style="
          background-color: var(--gs-bg-canvas);
          border-color: var(--gs-border-default);
        "
        role="tablist"
        aria-label="Card theme variant"
      >
        <button
          v-for="tab in (['dark', 'light', 'stealth'] as const)"
          :key="tab"
          type="button"
          role="tab"
          :aria-selected="activeTab === tab"
          class="px-2.5 py-1 rounded text-xs font-medium capitalize cursor-pointer transition-colors"
          :style="{
            backgroundColor: activeTab === tab ? 'var(--gs-bg-elevated)' : 'transparent',
            color: activeTab === tab ? 'var(--gs-accent-primary)' : 'var(--gs-text-muted)',
          }"
          @click="activeTab = tab"
        >
          {{ tab === 'stealth' ? 'Neutral' : tab }}
        </button>
      </div>
    </header>

    <!-- Live SVG Preview -->
    <div
      class="rounded-lg border p-4 flex items-center justify-center overflow-x-auto"
      style="
        background-color: var(--gs-bg-canvas);
        border-color: var(--gs-border-subtle);
      "
    >
      <img
        :src="previewDataUrl"
        width="520"
        height="220"
        :alt="`${t('workflow.profile-card', props.stealth)} preview (${activeTab})`"
        class="max-w-full h-auto rounded-md"
        :style="{ opacity: loading ? 0.6 : 1 }"
      />
    </div>

    <!-- Actions -->
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="px-3 py-1.5 rounded-md border text-xs font-medium cursor-pointer transition-colors"
        style="
          background-color: var(--gs-accent-primary);
          border-color: var(--gs-accent-primary);
          color: var(--gs-text-on-accent);
        "
        @click="copySvg"
      >
        {{ copiedState === 'svg' ? 'Copied SVG' : 'Copy SVG' }}
      </button>

      <button
        type="button"
        class="px-3 py-1.5 rounded-md border text-xs font-medium cursor-pointer transition-colors"
        style="
          background-color: var(--gs-bg-elevated);
          border-color: var(--gs-border-default);
          color: var(--gs-text-primary);
        "
        @click="downloadSvg"
      >
        Download SVG
      </button>

      <button
        type="button"
        class="px-3 py-1.5 rounded-md border text-xs font-medium cursor-pointer transition-colors"
        style="
          background-color: var(--gs-bg-elevated);
          border-color: var(--gs-border-default);
          color: var(--gs-text-secondary);
        "
        @click="copyMarkdown"
      >
        {{ copiedState === 'md' ? 'Copied Markdown' : 'Copy README Snippet' }}
      </button>
    </div>

    <div
      v-if="clipboardError"
      role="alert"
      class="rounded border px-3 py-1.5 text-xs"
      style="border-color: var(--gs-danger); color: var(--gs-danger);"
    >
      {{ clipboardError }}
    </div>

    <div
      class="rounded border px-3 py-2 text-[11px] overflow-x-auto"
      style="
        background-color: var(--gs-bg-canvas);
        border-color: var(--gs-border-subtle);
        color: var(--gs-text-secondary);
        font-family: var(--gs-font-mono);
      "
    >
      {{ readmeSnippet }}
    </div>
  </section>
</template>

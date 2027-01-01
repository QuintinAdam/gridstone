<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ThemeDefinition } from '@gridstone/core';
import {
  type ThemeLintReport,
  lintTheme,
  validateCustomThemeCss,
  validateCustomThemeJson,
} from './contrast';
import {
  BUILTIN_THEMES,
  OBSIDIAN_STONE_THEME,
  THEME_DESCRIPTIONS,
  applyTheme,
  getStoredThemeId,
  getTheme,
} from './themes';

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    stealth?: boolean;
  }>(),
  {
    modelValue: undefined,
    stealth: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [themeId: string];
  change: [theme: ThemeDefinition];
}>();

const activeThemeId = ref(props.modelValue ?? getStoredThemeId());
const customFormat = ref<'json' | 'css'>('json');
const customInput = ref('');
const customError = ref<string | null>(null);
const customTheme = ref<ThemeDefinition | null>(null);
const activeLint = ref<ThemeLintReport>(
  lintTheme(getTheme(activeThemeId.value) ?? OBSIDIAN_STONE_THEME),
);

const SAMPLE_JSON = JSON.stringify(
  {
    id: 'graphite-amber',
    name: 'Graphite Amber',
    mode: 'dark',
    tokens: {
      '--gs-bg-canvas': '#101216',
      '--gs-bg-surface': '#161A20',
      '--gs-bg-elevated': '#1D222A',
      '--gs-bg-subtle': '#252B35',
      '--gs-border-subtle': '#262C36',
      '--gs-border-default': '#343C4A',
      '--gs-text-primary': '#F0EBE1',
      '--gs-text-secondary': '#B6AFA2',
      '--gs-text-muted': '#928B7E',
      '--gs-accent-primary': '#D4A145',
      '--gs-accent-hover': '#E7BC66',
      '--gs-success': '#43A474',
      '--gs-danger': '#E0676C',
      '--gs-warning': '#DF9E43',
      '--gs-info': '#709FD0',
      '--gs-focus-ring': '#D4A145',
    },
  },
  null,
  2,
);

const SAMPLE_CSS = `:root {
  --gs-bg-canvas: #101216;
  --gs-bg-surface: #161A20;
  --gs-bg-elevated: #1D222A;
  --gs-text-primary: #F0EBE1;
  --gs-text-secondary: #B6AFA2;
  --gs-text-muted: #928B7E;
  --gs-accent-primary: #D4A145;
  --gs-accent-hover: #E7BC66;
  --gs-success: #43A474;
  --gs-danger: #E0676C;
  --gs-warning: #DF9E43;
  --gs-info: #709FD0;
  --gs-focus-ring: #D4A145;
}`;

const currentThemeId = computed(() => props.modelValue ?? activeThemeId.value);

const passCount = computed(() => activeLint.value.checks.filter((c) => c.passed).length);
const totalChecks = computed(() => activeLint.value.checks.length);

function selectTheme(theme: ThemeDefinition) {
  activeThemeId.value = theme.id;
  customError.value = null;
  const applied = applyTheme(theme.id);
  activeLint.value = lintTheme(applied);
  emit('update:modelValue', applied.id);
  emit('change', applied);
}

function loadExample() {
  customInput.value = customFormat.value === 'json' ? SAMPLE_JSON : SAMPLE_CSS;
  customError.value = null;
}

function validateAndApplyCustom() {
  customError.value = null;
  const result =
    customFormat.value === 'json'
      ? validateCustomThemeJson(customInput.value)
      : validateCustomThemeCss(customInput.value);

  if (!result.valid || !result.theme) {
    customError.value = result.issues.join(' ');
    if (result.lint) activeLint.value = result.lint;
    return;
  }

  customTheme.value = result.theme;
  activeThemeId.value = result.theme.id;
  if (result.lint) activeLint.value = result.lint;
  const applied = applyTheme(result.theme.id, result.theme.tokens);
  emit('update:modelValue', applied.id);
  emit('change', applied);
}

function resetToDefault() {
  customInput.value = '';
  customError.value = null;
  customTheme.value = null;
  selectTheme(OBSIDIAN_STONE_THEME);
}

function swatchesFor(theme: ThemeDefinition): string[] {
  return [
    theme.tokens['--gs-bg-canvas'] ?? '#0D0F12',
    theme.tokens['--gs-bg-elevated'] ?? '#1B1F26',
    theme.tokens['--gs-text-primary'] ?? '#EDE6D6',
    theme.tokens['--gs-accent-primary'] ?? '#C89B3C',
    theme.tokens['--gs-success'] ?? '#3E9B6E',
  ];
}
</script>

<template>
  <section
    class="rounded-lg border p-4 space-y-5"
    style="
      background-color: var(--gs-bg-surface);
      border-color: var(--gs-border-subtle);
      color: var(--gs-text-primary);
    "
    aria-label="Theme Customizer"
  >
    <header class="flex items-start justify-between gap-3">
      <div>
        <h2
          class="text-base font-semibold tracking-tight"
          :style="{ fontFamily: props.stealth ? 'var(--gs-font-sans)' : 'var(--gs-font-display)' }"
        >
          Appearance &amp; Themes
        </h2>
        <p class="text-xs mt-0.5" style="color: var(--gs-text-muted)">
          WCAG 2.1 verified palettes. Custom CSS blocks external imports and URLs.
        </p>
      </div>
      <span
        class="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium tabular-nums border"
        :style="{
          backgroundColor: activeLint.ok
            ? 'rgba(62, 155, 110, 0.14)'
            : 'rgba(212, 148, 58, 0.14)',
          borderColor: activeLint.ok ? 'var(--gs-success)' : 'var(--gs-warning)',
          color: activeLint.ok ? 'var(--gs-success)' : 'var(--gs-warning)',
        }"
      >
        {{ passCount }}/{{ totalChecks }} checks ≥ {{ activeLint.minRequired.toFixed(1) }}:1
      </span>
    </header>

    <!-- Built-in theme cards -->
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup" aria-label="Built-in themes">
      <button
        v-for="theme in BUILTIN_THEMES"
        :key="theme.id"
        type="button"
        role="radio"
        :aria-checked="currentThemeId === theme.id"
        class="text-left rounded-lg border p-3 transition-colors duration-150 cursor-pointer"
        :style="{
          backgroundColor: theme.tokens['--gs-bg-canvas'],
          borderColor:
            currentThemeId === theme.id
              ? 'var(--gs-accent-primary)'
              : theme.tokens['--gs-border-default'],
          boxShadow:
            currentThemeId === theme.id ? '0 0 0 1px var(--gs-accent-primary)' : 'none',
        }"
        @click="selectTheme(theme)"
      >
        <div class="flex items-center justify-between gap-2">
          <span
            class="text-[13px] font-semibold"
            :style="{ color: theme.tokens['--gs-text-primary'] }"
          >
            {{ theme.name }}
          </span>
          <span
            class="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border"
            :style="{
              borderColor: theme.tokens['--gs-border-default'],
              color: theme.tokens['--gs-text-muted'],
            }"
          >
            {{ theme.isHighContrast ? 'AAA' : theme.mode }}
          </span>
        </div>
        <p
          class="text-[11px] mt-1 leading-snug"
          :style="{ color: theme.tokens['--gs-text-secondary'] }"
        >
          {{ THEME_DESCRIPTIONS[theme.id] }}
        </p>
        <div class="flex items-center gap-1.5 mt-3" aria-hidden="true">
          <span
            v-for="(swatch, idx) in swatchesFor(theme)"
            :key="idx"
            class="h-4 flex-1 rounded-sm border"
            :style="{
              backgroundColor: swatch,
              borderColor: theme.tokens['--gs-border-default'],
            }"
          />
        </div>
      </button>
    </div>

    <!-- Custom JSON / CSS Loader -->
    <div
      class="rounded-lg border p-3.5 space-y-3"
      style="
        background-color: var(--gs-bg-elevated);
        border-color: var(--gs-border-subtle);
      "
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1">
          <button
            type="button"
            class="px-2.5 py-1 rounded text-xs font-medium cursor-pointer border transition-colors"
            :style="{
              backgroundColor:
                customFormat === 'json' ? 'var(--gs-accent-tint)' : 'transparent',
              borderColor:
                customFormat === 'json' ? 'var(--gs-accent-primary)' : 'var(--gs-border-default)',
              color:
                customFormat === 'json' ? 'var(--gs-accent-primary)' : 'var(--gs-text-secondary)',
            }"
            @click="customFormat = 'json'"
          >
            JSON Theme
          </button>
          <button
            type="button"
            class="px-2.5 py-1 rounded text-xs font-medium cursor-pointer border transition-colors"
            :style="{
              backgroundColor:
                customFormat === 'css' ? 'var(--gs-accent-tint)' : 'transparent',
              borderColor:
                customFormat === 'css' ? 'var(--gs-accent-primary)' : 'var(--gs-border-default)',
              color:
                customFormat === 'css' ? 'var(--gs-accent-primary)' : 'var(--gs-text-secondary)',
            }"
            @click="customFormat = 'css'"
          >
            CSS Variables
          </button>
        </div>
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="text-xs underline-offset-2 hover:underline cursor-pointer"
            style="color: var(--gs-text-secondary)"
            @click="loadExample"
          >
            Load sample
          </button>
          <button
            type="button"
            class="text-xs underline-offset-2 hover:underline cursor-pointer"
            style="color: var(--gs-text-muted)"
            @click="resetToDefault"
          >
            Reset
          </button>
        </div>
      </div>

      <textarea
        v-model="customInput"
        rows="6"
        spellcheck="false"
        class="w-full rounded border p-2.5 text-xs resize-y"
        style="
          background-color: var(--gs-bg-canvas);
          border-color: var(--gs-border-default);
          color: var(--gs-text-primary);
          font-family: var(--gs-font-mono);
        "
        :placeholder="
          customFormat === 'json'
            ? '{ &quot;id&quot;: &quot;my-theme&quot;, &quot;name&quot;: &quot;My Theme&quot;, &quot;mode&quot;: &quot;dark&quot;, &quot;tokens&quot;: { &quot;--gs-bg-canvas&quot;: &quot;#0D0F12&quot; } }'
            : ':root { --gs-bg-canvas: #0D0F12; --gs-text-primary: #EDE6D6; }'
        "
        aria-label="Custom theme definition"
      />

      <div
        v-if="customError"
        role="alert"
        class="rounded border px-3 py-2 text-xs"
        style="
          border-color: var(--gs-danger);
          background-color: rgba(214, 90, 95, 0.12);
          color: var(--gs-danger);
        "
      >
        {{ customError }}
      </div>

      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px]" style="color: var(--gs-text-muted)">
          Loaded themes are checked locally. External <code>@import</code> and <code>url()</code>
          values are rejected.
        </span>
        <button
          type="button"
          class="px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer border shrink-0 transition-colors"
          style="
            background-color: var(--gs-accent-primary);
            border-color: var(--gs-accent-primary);
            color: var(--gs-text-on-accent);
          "
          @click="validateAndApplyCustom"
        >
          Validate &amp; Apply
        </button>
      </div>
    </div>

    <!-- Live WCAG Contrast Lint Report -->
    <div class="space-y-2">
      <div class="flex items-center justify-between">
        <h3
          class="text-[11px] font-semibold uppercase tracking-wider"
          style="color: var(--gs-text-muted)"
        >
          WCAG 2.1 Contrast Lint Report ({{ activeLint.themeId }})
        </h3>
        <span
          v-if="activeLint.warnings.length > 0"
          class="text-[11px]"
          style="color: var(--gs-warning)"
        >
          {{ activeLint.warnings.length }} warning{{ activeLint.warnings.length === 1 ? '' : 's' }}
          below {{ activeLint.minRequired.toFixed(1) }}:1
        </span>
      </div>

      <div
        class="rounded-lg border overflow-hidden"
        style="border-color: var(--gs-border-subtle)"
      >
        <div
          v-for="check in activeLint.checks"
          :key="`${check.foregroundToken}-${check.backgroundToken}`"
          class="flex items-center justify-between gap-3 px-3 py-1.5 text-xs border-b last:border-b-0"
          style="
            background-color: var(--gs-bg-elevated);
            border-color: var(--gs-border-subtle);
          "
        >
          <div class="flex items-center gap-2 min-w-0">
            <span
              class="inline-block w-3.5 h-3.5 rounded-sm border shrink-0"
              :style="{
                backgroundColor: check.foreground,
                borderColor: 'var(--gs-border-default)',
              }"
              :title="`${check.foreground} on ${check.background}`"
            />
            <code
              class="text-[11px] truncate"
              style="font-family: var(--gs-font-mono); color: var(--gs-text-primary)"
            >
              {{ check.foregroundToken }}
            </code>
            <span class="text-[11px] hidden sm:inline" style="color: var(--gs-text-muted)">
              vs {{ check.backgroundToken.replace('--gs-bg-', '') }}
            </span>
          </div>

          <div class="flex items-center gap-2 shrink-0 tabular-nums">
            <span class="text-[11px]" style="color: var(--gs-text-secondary)">
              {{ check.ratio.toFixed(2) }}:1
            </span>
            <span
              class="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide border"
              :style="{
                borderColor: check.passed ? 'var(--gs-success)' : 'var(--gs-danger)',
                color: check.passed ? 'var(--gs-success)' : 'var(--gs-danger)',
              }"
            >
              {{ check.grade }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { IronmanMode } from '@gridstone/core';
import { t } from '../../i18n/stealth';
import { ModeBadgeIcon } from '../../icons';

const props = withDefaults(
  defineProps<{
    modelValue: IronmanMode;
    stealth?: boolean;
    streakCount?: number;
    disabled?: boolean;
  }>(),
  {
    stealth: false,
    streakCount: 0,
    disabled: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [mode: IronmanMode];
  change: [mode: IronmanMode];
}>();

const options = computed<{ value: IronmanMode; label: string; detail: string }[]>(() => [
  {
    value: 'none',
    label: t('mode.ironman.off', props.stealth),
    detail: 'Allows configured local or remote inference endpoints.',
  },
  {
    value: 'standard',
    label: t('mode.ironman.short', props.stealth),
    detail: 'Enforces loopback-only inference (127.0.0.1, ::1, localhost, or Unix socket). Zero remote egress.',
  },
  {
    value: 'hardcore',
    label: props.stealth ? 'Strict Local' : 'Hardcore',
    detail:
      'Loopback-only barrier plus unbroken verification streak. Downgrades to standard on CI failure or drift stop.',
  },
]);

function selectMode(mode: IronmanMode) {
  if (props.disabled) return;
  emit('update:modelValue', mode);
  emit('change', mode);
}

const activeOption = computed(
  () => options.value.find((o) => o.value === props.modelValue) ?? options.value[0]!,
);
</script>

<template>
  <section
    class="rounded-lg border p-3.5 space-y-3"
    style="
      background-color: var(--gs-bg-surface);
      border-color: var(--gs-border-subtle);
      color: var(--gs-text-primary);
    "
    :aria-label="t('mode.ironman', props.stealth)"
  >
    <header class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <ModeBadgeIcon
          :mode="props.modelValue === 'hardcore' ? 'hcim' : 'ironman'"
          :size="18"
          :style="{
            color:
              props.modelValue === 'hardcore'
                ? 'var(--gs-danger)'
                : props.modelValue === 'standard'
                  ? 'var(--gs-accent-primary)'
                  : 'var(--gs-text-muted)',
          }"
        />
        <span class="text-xs font-semibold truncate">
          {{
            props.modelValue === 'hardcore'
              ? t('mode.ironman.hardcore', props.stealth)
              : t('mode.ironman', props.stealth)
          }}
        </span>
      </div>

      <span
        v-if="props.modelValue === 'hardcore'"
        class="text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded border"
        style="
          border-color: var(--gs-danger);
          color: var(--gs-danger);
        "
      >
        Streak {{ props.streakCount }}
      </span>
      <span
        v-else-if="props.modelValue === 'standard'"
        class="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded border"
        style="
          border-color: var(--gs-success);
          color: var(--gs-success);
        "
      >
        0 B egress
      </span>
    </header>

    <div
      class="grid grid-cols-3 gap-1 rounded-md border p-0.5"
      style="
        background-color: var(--gs-bg-canvas);
        border-color: var(--gs-border-default);
      "
      role="radiogroup"
      :aria-label="t('mode.ironman', props.stealth)"
    >
      <button
        v-for="opt in options"
        :key="opt.value"
        type="button"
        role="radio"
        :aria-checked="props.modelValue === opt.value"
        :disabled="props.disabled"
        class="px-2 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors disabled:opacity-50"
        :style="{
          backgroundColor:
            props.modelValue === opt.value ? 'var(--gs-bg-elevated)' : 'transparent',
          color:
            props.modelValue === opt.value
              ? opt.value === 'hardcore'
                ? 'var(--gs-danger)'
                : opt.value === 'standard'
                  ? 'var(--gs-accent-primary)'
                  : 'var(--gs-text-primary)'
              : 'var(--gs-text-muted)',
        }"
        @click="selectMode(opt.value)"
      >
        {{ opt.label }}
      </button>
    </div>

    <p class="text-[11px] leading-relaxed" style="color: var(--gs-text-secondary)">
      {{ activeOption.detail }}
    </p>
  </section>
</template>

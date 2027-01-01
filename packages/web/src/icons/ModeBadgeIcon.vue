<script setup lang="ts">
import type { ModeBadgeType } from './types';

withDefaults(
  defineProps<{
    mode: ModeBadgeType;
    size?: number | string;
    label?: string;
  }>(),
  {
    size: 24,
    label: undefined,
  },
);
</script>

<template>
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    :width="size"
    :height="size"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="square"
    stroke-linejoin="miter"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="!label ? 'true' : undefined"
  >
    <!-- Ironman: Angular brushed-iron visor silhouette with vertical T-slit and chamfered crown -->
    <template v-if="mode === 'ironman'">
      <polygon
        points="12,3 18.5,6.5 18.5,14 15,19.5 12,21 9,19.5 5.5,14 5.5,6.5"
        fill="currentColor"
        fill-opacity="0.14"
      />
      <path d="M8.5 10.5H15.5M12 10.5V16.5" />
      <path d="M9 6.5L12 5L15 6.5" stroke-width="1.15" />
    </template>

    <!-- HCIM: Crested visor with twin angled crest bars -->
    <template v-else-if="mode === 'hcim'">
      <polygon
        points="12,4.5 18.5,8 18.5,14.5 15,19.5 12,21.5 9,19.5 5.5,14.5 5.5,8"
        fill="currentColor"
        fill-opacity="0.16"
      />
      <path d="M5.5 4L10 6.5M18.5 4L14 6.5" stroke-width="1.65" />
      <path d="M8.5 11.5H15.5M12 11.5V17.5" />
    </template>

    <!-- Slayer: Notched pentagonal stone crest with three diagonal tally incisions -->
    <template v-else-if="mode === 'slayer'">
      <polygon
        points="4.5,3.5 19.5,3.5 19.5,14.5 12,21 4.5,14.5"
        fill="currentColor"
        fill-opacity="0.14"
      />
      <path d="M8 7.5L11.5 13M10.5 7L14 12.5M13 7.5L16.5 13" />
      <path d="M9.5 15.5H14.5" stroke-width="1.15" />
    </template>

    <!-- Clue: Folded blueprint scroll overlaid with an octagonal prism -->
    <template v-else-if="mode === 'clue'">
      <path d="M4 5H17V19H4V5Z" fill="currentColor" fill-opacity="0.14" />
      <path d="M17 5L20 8V19H17" />
      <path d="M7 9H12M7 12.5H10" stroke-width="1.15" />
      <polygon
        points="13.5,11 16.5,11 18.5,13 18.5,16 16.5,18 13.5,18 11.5,16 11.5,13"
        fill="var(--gs-bg-canvas, #0D0F12)"
        stroke="currentColor"
      />
      <path d="M18 17.5L21 20.5" />
    </template>
  </svg>
</template>

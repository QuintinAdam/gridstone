<script setup lang="ts">
import type { PipelineStageGlyphState } from './types';

withDefaults(
  defineProps<{
    state: PipelineStageGlyphState;
    size?: number | string;
    label?: string;
  }>(),
  {
    size: 20,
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
    :class="{ 'gs-glyph-spin': state === 'running' }"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="!label ? 'true' : undefined"
  >
    <!-- Queued: hollow diamond -->
    <polygon v-if="state === 'queued'" points="12,4 20,12 12,20 4,12" />

    <!-- Planning: drafting square -->
    <template v-else-if="state === 'planning'">
      <rect x="4.5" y="4.5" width="15" height="15" fill="currentColor" fill-opacity="0.14" />
      <path d="M4.5 10.5H19.5M10.5 4.5V19.5" stroke-width="1.15" />
    </template>

    <!-- Running: segmented octagonal ring -->
    <template v-else-if="state === 'running'">
      <path d="M9 3.5H15L19.5 8" />
      <path d="M20.5 11.5V15.5L16.5 19.5" />
      <path d="M13 20.5H8.5L4.5 16.5" />
      <path d="M3.5 12.5V8.5L6.5 5.5" stroke-opacity="0.4" />
    </template>

    <!-- Verifying: hex shield with centered dot -->
    <template v-else-if="state === 'verifying'">
      <polygon
        points="12,2.5 20,7 20,14 12,21.5 4,14 4,7"
        fill="currentColor"
        fill-opacity="0.14"
      />
      <rect x="10.5" y="10.5" width="3" height="3" fill="currentColor" stroke="none" />
    </template>

    <!-- Blocked / Drift: bisected triangle -->
    <template v-else-if="state === 'blocked'">
      <polygon points="12,3.5 21,19.5 3,19.5" fill="currentColor" fill-opacity="0.14" />
      <path d="M12 3.5V19.5" />
    </template>

    <!-- Passed / Merged: hexagon with checkmark -->
    <template v-else-if="state === 'passed'">
      <polygon
        points="12,2.5 20.5,7.25 20.5,16.75 12,21.5 3.5,16.75 3.5,7.25"
        fill="currentColor"
        fill-opacity="0.14"
      />
      <path d="M8.5 12.2L11 14.7L15.8 9.6" />
    </template>

    <!-- Failed: fractured hexagon -->
    <template v-else-if="state === 'failed'">
      <polygon
        points="12,2.5 20.5,7.25 20.5,16.75 12,21.5 3.5,16.75 3.5,7.25"
        fill="currentColor"
        fill-opacity="0.14"
      />
      <path d="M12.5 3L10 9.5L14 12.5L11 21" />
    </template>
  </svg>
</template>

<style scoped>
.gs-glyph-spin {
  animation: gs-spin 6s linear infinite;
}

@keyframes gs-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .gs-glyph-spin {
    animation: none;
  }
}
</style>

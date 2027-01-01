<script setup lang="ts">
import type { SkillId } from '@gridstone/core';

withDefaults(
  defineProps<{
    skill: SkillId;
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
    <!-- Architecture: Intersecting T-square and 45° set-square framing a 2x2 blueprint corner -->
    <template v-if="skill === 'architecture'">
      <path d="M3 4H21V8H8V21H3V4Z" fill="currentColor" fill-opacity="0.14" />
      <polygon points="10.5,20 20,10.5 20,20" fill="currentColor" fill-opacity="0.14" />
      <path d="M14.5 20V16M16 14.5H20" stroke-width="1.15" />
    </template>

    <!-- Smithing: Flat-topped anvil with diagonal hammer head poised above strike face -->
    <template v-else-if="skill === 'smithing'">
      <path
        d="M3 12H16L20 10V13L17 15V19H19.5V21H5.5V19H8V15L3 12Z"
        fill="currentColor"
        fill-opacity="0.14"
      />
      <path d="M13 5.5L17.5 3L19.5 6.5L15 9L13 5.5Z" fill="currentColor" fill-opacity="0.14" />
      <path d="M14 7.5L9.5 10" />
    </template>

    <!-- Warding: Angular hexagonal stone shield with inner border and centered checkmark notch -->
    <template v-else-if="skill === 'warding'">
      <polygon
        points="12,2.5 20,6 20,13 12,21.5 4,13 4,6"
        fill="currentColor"
        fill-opacity="0.14"
      />
      <polygon points="12,5.5 17,7.8 17,12.2 12,18 7,12.2 7,7.8" stroke-width="1" opacity="0.65" />
      <path d="M9 11.8L11.2 14L15.2 9.5" />
    </template>

    <!-- Slayer: Faceted vertical blade intersecting a sharp diamond reticle -->
    <template v-else-if="skill === 'slayer'">
      <polygon
        points="12,3 20.5,11.5 12,20 3.5,11.5"
        fill="currentColor"
        fill-opacity="0.14"
      />
      <path d="M12 2L14 14H10L12 2Z" fill="currentColor" fill-opacity="0.18" />
      <path d="M8.5 14H15.5M12 14V21.5" />
    </template>

    <!-- Alchemy: Faceted octagonal flask with horizontal meniscus line and fulcrum bar -->
    <template v-else-if="skill === 'alchemy'">
      <path d="M9 3H15M10 3V8.5L4 16.5L6.5 20.5H17.5L20 16.5L14 8.5V3" />
      <polygon
        points="6.5,14.5 17.5,14.5 20,16.5 17.5,20.5 6.5,20.5 4,16.5"
        fill="currentColor"
        fill-opacity="0.14"
        stroke="none"
      />
      <path d="M6.2 14.5H17.8" />
      <path d="M8.5 17.5H15.5" stroke-width="1.15" />
    </template>

    <!-- Agility: Twin parallel worktree branch rails splitting into crisp upward chevrons -->
    <template v-else-if="skill === 'agility'">
      <path d="M6 20V8L12 4L18 8V20" stroke-opacity="0.25" fill="none" />
      <path d="M6.5 20V8.5M17.5 20V6" />
      <path d="M3.5 11.5L6.5 8.5L9.5 11.5" />
      <path d="M14.5 9L17.5 6L20.5 9" />
      <path d="M6.5 16L12 12L17.5 16" fill="currentColor" fill-opacity="0.14" />
    </template>

    <!-- Diplomacy: Two interlocked hexagonal seals joined by a diamond clasp -->
    <template v-else-if="skill === 'diplomacy'">
      <polygon
        points="8,4.5 12.5,7 12.5,12.5 8,15 3.5,12.5 3.5,7"
        fill="currentColor"
        fill-opacity="0.14"
      />
      <polygon
        points="16,9 20.5,11.5 20.5,17 16,19.5 11.5,17 11.5,11.5"
        fill="currentColor"
        fill-opacity="0.14"
      />
      <polygon
        points="12,10 14,12 12,14 10,12"
        fill="var(--gs-bg-canvas, #0D0F12)"
        stroke="currentColor"
      />
    </template>

    <!-- Runecrafting: Tall carved stone tablet with angular orthogonal circuit-glyph and central node -->
    <template v-else-if="skill === 'runecrafting'">
      <polygon
        points="7,2.5 17,2.5 19.5,5.5 19.5,18.5 17,21.5 7,21.5 4.5,18.5 4.5,5.5"
        fill="currentColor"
        fill-opacity="0.14"
      />
      <path d="M12 6V18M8 9.5H16M8 14.5H16" stroke-width="1.25" />
      <rect
        x="10.2"
        y="10.2"
        width="3.6"
        height="3.6"
        transform="rotate(45 12 12)"
        fill="currentColor"
        stroke="currentColor"
      />
    </template>
  </svg>
</template>

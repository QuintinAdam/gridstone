<script setup lang="ts">
withDefaults(
  defineProps<{
    size?: number | string;
    monochrome?: boolean;
    label?: string;
  }>(),
  {
    size: 24,
    monochrome: false,
    label: 'Gridstone',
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
    stroke-linecap="square"
    stroke-linejoin="miter"
    role="img"
    :aria-label="label"
  >
    <!-- Isometric chamfered obsidian keystone -->
    <polygon
      points="12,2 21,7 21,17 12,22 3,17 3,7"
      :fill="monochrome ? 'currentColor' : 'var(--gs-bg-surface, #14171C)'"
      :fill-opacity="monochrome ? 0.14 : 1"
      :stroke="monochrome ? 'currentColor' : 'var(--gs-accent-primary, #C89B3C)'"
      stroke-width="1.5"
    />
    <!-- Incised 3x3 isometric drafting grid -->
    <g
      :stroke="monochrome ? 'currentColor' : 'var(--gs-text-faint, #7D7668)'"
      stroke-width="0.9"
      stroke-opacity="0.72"
    >
      <path d="M6 8.7L12 12L18 8.7" />
      <path d="M6 15.3L12 18.6L18 15.3" />
      <path d="M9 5.3L15 8.7L15 15.3" />
      <path d="M15 5.3L9 8.7L9 15.3" />
    </g>
    <!-- Burnished gold inlay across central intersecting joints -->
    <path
      d="M12 6.5V17.5M7.2 9.25L12 12L16.8 9.25"
      :stroke="monochrome ? 'currentColor' : 'var(--gs-accent-hover, #E0B85A)'"
      stroke-width="1.5"
    />
    <!-- Central diamond node -->
    <polygon
      points="12,10.2 13.8,12 12,13.8 10.2,12"
      :fill="monochrome ? 'currentColor' : 'var(--gs-accent-hover, #E0B85A)'"
      stroke="none"
    />
  </svg>
</template>

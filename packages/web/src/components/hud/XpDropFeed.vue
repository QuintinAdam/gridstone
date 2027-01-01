<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue';
import { t } from '../../i18n/stealth';
import { SkillIcon } from '../../icons';
import type { XpDropItem } from './types';

const props = withDefaults(
  defineProps<{
    drops: readonly XpDropItem[];
    stealth?: boolean;
    enabled?: boolean;
    durationMs?: number;
  }>(),
  {
    stealth: false,
    enabled: true,
    durationMs: 1200,
  },
);

const emit = defineEmits<{
  expire: [id: string];
}>();

const timers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleExpiry(id: string) {
  if (timers.has(id)) return;
  const handle = setTimeout(() => {
    timers.delete(id);
    emit('expire', id);
  }, props.durationMs);
  timers.set(id, handle);
}

watch(
  () => props.drops,
  (list) => {
    const activeIds = new Set(list.map((d) => d.id));
    for (const [id, handle] of timers.entries()) {
      if (!activeIds.has(id)) {
        clearTimeout(handle);
        timers.delete(id);
      }
    }
    for (const item of list) {
      scheduleExpiry(item.id);
    }
  },
  { immediate: true, deep: true },
);

onBeforeUnmount(() => {
  for (const handle of timers.values()) {
    clearTimeout(handle);
  }
  timers.clear();
});
</script>

<template>
  <div
    v-if="props.enabled && !props.stealth && props.drops.length > 0"
    class="fixed top-4 right-4 z-50 flex flex-col items-end gap-2 pointer-events-none"
    role="status"
    aria-live="polite"
    aria-label="Verified skill gains"
  >
    <TransitionGroup name="gs-xp-drop">
      <div
        v-for="drop in props.drops"
        :key="drop.id"
        class="gs-xp-pill flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs shadow-sm"
        style="
          background-color: var(--gs-bg-elevated);
          border-color: var(--gs-border-gold);
          color: var(--gs-text-primary);
        "
      >
        <SkillIcon
          :skill="drop.skillId"
          :size="15"
          style="color: var(--gs-accent-primary)"
        />
        <span
          class="font-semibold tabular-nums"
          style="color: var(--gs-accent-hover)"
        >
          +{{ Math.max(0, Math.round(drop.deltaXp)).toLocaleString('en-US') }}
        </span>
        <span class="font-medium">{{ t(`skill.${drop.skillId}`, false) }}</span>
        <span class="text-[11px]" style="color: var(--gs-text-muted)">
          · {{ drop.reason }}
        </span>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.gs-xp-pill {
  animation: gs-xp-float 1200ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

.gs-xp-drop-enter-active,
.gs-xp-drop-leave-active {
  transition: opacity 160ms ease, transform 160ms ease;
}

.gs-xp-drop-enter-from {
  opacity: 0;
  transform: translateY(8px);
}

.gs-xp-drop-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

@keyframes gs-xp-float {
  0% {
    opacity: 0;
    transform: translateY(10px);
  }
  14% {
    opacity: 1;
    transform: translateY(0);
  }
  78% {
    opacity: 1;
    transform: translateY(-8px);
  }
  100% {
    opacity: 0;
    transform: translateY(-12px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .gs-xp-pill {
    animation: none;
    opacity: 1;
    transform: none;
  }
}
</style>

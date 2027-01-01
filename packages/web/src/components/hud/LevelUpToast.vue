<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue';
import { t } from '../../i18n/stealth';
import { SkillIcon } from '../../icons';
import { getMasteryBracket } from '../../plugins/catalog';
import type { LevelUpEvent } from './types';

const props = withDefaults(
  defineProps<{
    event: LevelUpEvent | null;
    stealth?: boolean;
    durationMs?: number;
  }>(),
  {
    stealth: false,
    durationMs: 3500,
  },
);

const emit = defineEmits<{
  dismiss: [];
}>();

let timer: ReturnType<typeof setTimeout> | null = null;

function clearTimer() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

watch(
  () => props.event,
  (val) => {
    clearTimer();
    if (val && !props.stealth) {
      timer = setTimeout(() => {
        timer = null;
        emit('dismiss');
      }, props.durationMs);
    }
  },
  { immediate: true },
);

onBeforeUnmount(clearTimer);
</script>

<template>
  <Transition name="gs-levelup">
    <div
      v-if="props.event && !props.stealth"
      class="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-full max-w-md px-4"
      role="status"
      aria-live="polite"
    >
      <div
        class="relative overflow-hidden rounded-lg border px-4 py-3 flex items-center gap-3.5"
        style="
          background-color: var(--gs-bg-elevated);
          border-color: var(--gs-border-gold);
          color: var(--gs-text-primary);
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36);
        "
      >
        <!-- Single 600ms restrained gold hairline sweep -->
        <span class="gs-hairline-sweep" aria-hidden="true" />

        <div
          class="w-10 h-10 rounded-md border flex items-center justify-center shrink-0"
          style="
            background-color: var(--gs-bg-canvas);
            border-color: var(--gs-border-gold);
            color: var(--gs-accent-hover);
          "
        >
          <SkillIcon :skill="props.event.skillId" :size="22" />
        </div>

        <div class="min-w-0 flex-1">
          <div
            class="text-[11px] font-semibold uppercase tracking-widest"
            style="color: var(--gs-accent-primary)"
          >
            {{ t('hud.level-up', false) }} ·
            {{ getMasteryBracket(props.event.newLevel).label }}
          </div>
          <div
            class="text-sm font-semibold tracking-tight truncate tabular-nums"
            style="font-family: var(--gs-font-display)"
          >
            {{ t(`skill.${props.event.skillId}`, false) }} reached {{ props.event.newLevel }}
          </div>
          <p
            v-if="props.event.evidenceSummary"
            class="text-[11px] truncate mt-0.5"
            style="color: var(--gs-text-muted)"
          >
            {{ props.event.evidenceSummary }}
          </p>
        </div>

        <button
          type="button"
          class="rounded p-1 text-xs cursor-pointer shrink-0 hover:opacity-80"
          style="color: var(--gs-text-muted)"
          aria-label="Dismiss milestone notification"
          @click="emit('dismiss')"
        >
          ✕
        </button>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.gs-hairline-sweep {
  position: absolute;
  top: 0;
  left: -100%;
  width: 100%;
  height: 1px;
  background: linear-gradient(
    90deg,
    transparent 0%,
    var(--gs-accent-hover, #E0B85A) 50%,
    transparent 100%
  );
  animation: gs-sweep 600ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

@keyframes gs-sweep {
  from {
    left: -100%;
  }
  to {
    left: 100%;
  }
}

.gs-levelup-enter-active,
.gs-levelup-leave-active {
  transition: opacity 180ms ease, transform 180ms ease;
}

.gs-levelup-enter-from,
.gs-levelup-leave-to {
  opacity: 0;
  transform: translate(-50%, -10px);
}

@media (prefers-reduced-motion: reduce) {
  .gs-hairline-sweep {
    animation: none;
    left: 0;
    opacity: 0.65;
  }
}
</style>

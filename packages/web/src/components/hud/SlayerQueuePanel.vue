<script setup lang="ts">
import { computed } from 'vue';
import type { SlayerDifficulty, SlayerTask } from '@gridstone/core';
import { t } from '../../i18n/stealth';
import { ModeBadgeIcon } from '../../icons';
import { slayerStreakMultiplier } from '../../plugins/catalog';

const props = withDefaults(
  defineProps<{
    tasks: readonly SlayerTask[];
    streakCount?: number;
    stealth?: boolean;
  }>(),
  {
    streakCount: 0,
    stealth: false,
  },
);

const emit = defineEmits<{
  launch: [task: SlayerTask];
  defer: [task: SlayerTask];
  abandon: [task: SlayerTask];
}>();

const DIFFICULTY_META: Record<SlayerDifficulty, { label: string; color: string }> = {
  easy: { label: 'Easy', color: 'var(--gs-success)' },
  medium: { label: 'Medium', color: 'var(--gs-info)' },
  hard: { label: 'Hard', color: 'var(--gs-warning)' },
  boss: { label: 'Critical', color: 'var(--gs-danger)' },
};

const activeMultiplier = computed(() => slayerStreakMultiplier(props.streakCount));

const nextMilestone = computed(() => {
  const n = Math.max(0, Math.floor(props.streakCount));
  if (n < 10) return { target: 10, mult: '2.5×' };
  if (n < 50) return { target: 50, mult: '5×' };
  if (n < 100) return { target: 100, mult: '10×' };
  return { target: 250, mult: '15×' };
});

const openTasks = computed(() =>
  props.tasks.filter((task) => task.status === 'offered' || task.status === 'active'),
);

function formatSourceKind(sourceRef: string | null): string {
  if (!sourceRef) return 'Issue';
  if (sourceRef.startsWith('todo:') || sourceRef.includes(':L')) return 'TODO/FIXME';
  if (sourceRef.startsWith('gh:') || sourceRef.startsWith('#')) return 'GitHub';
  return 'Queue';
}
</script>

<template>
  <section
    class="rounded-lg border p-4 space-y-3"
    style="
      background-color: var(--gs-bg-surface);
      border-color: var(--gs-border-subtle);
      color: var(--gs-text-primary);
    "
    :aria-label="t('workflow.slayer-queue', props.stealth)"
  >
    <header class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <ModeBadgeIcon
          v-if="!props.stealth"
          mode="slayer"
          :size="18"
          style="color: var(--gs-accent-primary)"
        />
        <div>
          <h2 class="text-sm font-semibold">
            {{ t('workflow.slayer-queue', props.stealth) }}
          </h2>
          <p class="text-[11px]" style="color: var(--gs-text-muted)">
            Assigned issues &amp; aged TODO/FIXME entries
          </p>
        </div>
      </div>

      <!-- Streak Multiplier Badge -->
      <div
        class="flex items-center gap-2 rounded-md border px-2.5 py-1 text-[11px] tabular-nums"
        style="
          background-color: var(--gs-bg-canvas);
          border-color: var(--gs-border-gold);
        "
      >
        <span style="color: var(--gs-text-muted)">
          Streak: <strong style="color: var(--gs-text-primary)">{{ props.streakCount }}</strong>
        </span>
        <span
          v-if="!props.stealth"
          class="font-semibold"
          style="color: var(--gs-accent-hover)"
          :title="`Milestones: 10th (2.5×), 50th (5×), 100th (10×), 250th (15×). Next: #${nextMilestone.target} (${nextMilestone.mult})`"
        >
          {{ activeMultiplier > 1 ? `${activeMultiplier}×` : `→ ${nextMilestone.target}: ${nextMilestone.mult}` }}
        </span>
      </div>
    </header>

    <div
      v-if="openTasks.length === 0"
      class="rounded-md border border-dashed p-5 text-center text-xs"
      style="
        border-color: var(--gs-border-default);
        color: var(--gs-text-muted);
      "
    >
      Queue clear. Sync assigned GitHub issues or scan aged TODO/FIXME comments to populate items.
    </div>

    <div v-else class="space-y-2">
      <article
        v-for="task in openTasks"
        :key="task.id"
        class="rounded-md border p-3 space-y-2.5"
        style="
          background-color: var(--gs-bg-elevated);
          border-color: var(--gs-border-subtle);
        "
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5 flex-wrap mb-1">
              <span
                class="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider border"
                :style="{
                  borderColor: DIFFICULTY_META[task.difficulty].color,
                  color: DIFFICULTY_META[task.difficulty].color,
                }"
              >
                {{ DIFFICULTY_META[task.difficulty].label }}
              </span>
              <span
                class="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border"
                style="
                  border-color: var(--gs-border-default);
                  color: var(--gs-text-muted);
                "
              >
                {{ formatSourceKind(task.sourceRef) }}
              </span>
              <span
                v-if="task.status === 'active'"
                class="text-[10px] font-semibold uppercase tracking-wider"
                style="color: var(--gs-info)"
              >
                Active
              </span>
            </div>
            <h3 class="text-[13px] font-medium leading-snug">{{ task.title }}</h3>
            <p
              v-if="task.sourceRef"
              class="text-[11px] truncate mt-0.5"
              style="color: var(--gs-text-muted); font-family: var(--gs-font-mono)"
            >
              {{ task.sourceRef }}
            </p>
          </div>

          <span
            v-if="!props.stealth"
            class="text-xs font-semibold tabular-nums shrink-0"
            style="color: var(--gs-accent-primary)"
          >
            +{{ task.rewardXp }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            class="px-2.5 py-1 rounded text-xs font-medium border cursor-pointer"
            style="
              background-color: var(--gs-accent-primary);
              border-color: var(--gs-accent-primary);
              color: var(--gs-text-on-accent);
            "
            @click="emit('launch', task)"
          >
            {{ t('slayer.launch', props.stealth) }}
          </button>

          <button
            type="button"
            class="px-2.5 py-1 rounded text-xs font-medium border cursor-pointer"
            style="
              background-color: transparent;
              border-color: var(--gs-border-default);
              color: var(--gs-text-secondary);
            "
            title="Defer before edits to preserve your streak"
            @click="emit('defer', task)"
          >
            {{ t('slayer.defer', props.stealth) }}
          </button>

          <button
            type="button"
            class="px-2.5 py-1 rounded text-xs font-medium border cursor-pointer ml-auto"
            style="
              background-color: transparent;
              border-color: var(--gs-border-subtle);
              color: var(--gs-danger);
            "
            title="Abandon after edits (resets current streak)"
            @click="emit('abandon', task)"
          >
            {{ t('slayer.abandon', props.stealth) }}
          </button>
        </div>
      </article>
    </div>
  </section>
</template>

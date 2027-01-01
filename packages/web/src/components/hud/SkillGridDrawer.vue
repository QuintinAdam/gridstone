<script setup lang="ts">
import { computed } from 'vue';
import type { SkillId, SkillProgress } from '@gridstone/core';
import { t } from '../../i18n/stealth';
import { SkillIcon } from '../../icons';
import {
  MAX_TOTAL_LEVEL,
  SKILL_IDS,
  SKILL_TOOLTIPS,
  getMasteryBracket,
  percentOfLevel99,
  progressPctForXp,
  xpForLevel,
} from '../../plugins/catalog';

const props = withDefaults(
  defineProps<{
    skills: readonly SkillProgress[];
    stealth?: boolean;
    showProgressBars?: boolean;
    showBracket?: boolean;
  }>(),
  {
    stealth: false,
    showProgressBars: true,
    showBracket: true,
  },
);

const emit = defineEmits<{
  select: [skillId: SkillId];
}>();

const orderedSkills = computed(() => {
  const byId = new Map(props.skills.map((s) => [s.skillId, s]));
  return SKILL_IDS.map((skillId) => {
    const existing = byId.get(skillId);
    const level = Math.max(1, Math.min(99, existing?.level ?? 1));
    const xp = Math.max(0, existing?.xp ?? 0);
    const nextXp = existing?.nextLevelXp ?? (level >= 99 ? null : xpForLevel(level + 1));
    const progressPct = existing?.progressPct ?? progressPctForXp(xp);
    const pct99 = percentOfLevel99(xp);
    const bracket = getMasteryBracket(level);
    return {
      skillId,
      level,
      xp,
      nextXp,
      progressPct,
      pct99,
      bracket,
      isHalfwayOrAbove: level >= 92,
      tooltip: SKILL_TOOLTIPS[skillId],
    };
  });
});

const totalLevel = computed(() =>
  orderedSkills.value.reduce((sum, s) => sum + s.level, 0),
);

const totalXp = computed(() => orderedSkills.value.reduce((sum, s) => sum + s.xp, 0));

const overallBracket = computed(() => {
  const avgLevel = Math.round(totalLevel.value / SKILL_IDS.length);
  return getMasteryBracket(avgLevel);
});
</script>

<template>
  <aside
    v-if="!props.stealth"
    class="rounded-lg border p-3.5 space-y-3"
    style="
      background-color: var(--gs-bg-surface);
      border-color: var(--gs-border-subtle);
      color: var(--gs-text-primary);
    "
    :aria-label="t('hud.skill-grid', false)"
  >
    <header class="flex items-start justify-between gap-2">
      <div>
        <div
          class="text-[11px] font-semibold uppercase tracking-wider"
          style="color: var(--gs-text-muted)"
        >
          {{ t('hud.skill-grid', false) }}
        </div>
        <div class="flex items-baseline gap-1.5 mt-0.5 tabular-nums">
          <span class="text-lg font-semibold leading-none">{{ totalLevel }}</span>
          <span class="text-xs" style="color: var(--gs-text-muted)">/ {{ MAX_TOTAL_LEVEL }}</span>
        </div>
      </div>

      <div class="text-right">
        <span
          v-if="props.showBracket"
          class="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider border"
          :style="{
            borderColor: overallBracket.color,
            color: overallBracket.color,
            backgroundColor: 'var(--gs-bg-canvas)',
          }"
        >
          {{ overallBracket.label }}
        </span>
        <div class="text-[11px] mt-1 tabular-nums" style="color: var(--gs-text-muted)">
          {{ totalXp.toLocaleString('en-US') }} XP
        </div>
      </div>
    </header>

    <!-- Compact 2x4 8-Skill Grid -->
    <div class="grid grid-cols-2 gap-2">
      <button
        v-for="skill in orderedSkills"
        :key="skill.skillId"
        type="button"
        class="group text-left rounded-md border p-2.5 transition-colors duration-150 cursor-pointer"
        style="
          background-color: var(--gs-bg-canvas);
          border-color: var(--gs-border-subtle);
        "
        :title="`${t(`skill.${skill.skillId}`, false)} — ${skill.tooltip} (${skill.xp.toLocaleString('en-US')} XP, ${skill.pct99.toFixed(1)}% of Lv 99)`"
        @click="emit('select', skill.skillId)"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <SkillIcon
              :skill="skill.skillId"
              :size="16"
              class="shrink-0"
              :style="{ color: skill.isHalfwayOrAbove ? 'var(--gs-accent-hover)' : 'var(--gs-accent-primary)' }"
            />
            <span
              class="text-xs font-medium truncate"
              style="color: var(--gs-text-secondary)"
            >
              {{ t(`skill.${skill.skillId}`, false) }}
            </span>
          </div>
          <span
            class="text-sm font-semibold tabular-nums shrink-0"
            :style="{
              color: skill.level >= 99 ? 'var(--gs-accent-hover)' : 'var(--gs-text-primary)',
            }"
          >
            {{ skill.level }}
          </span>
        </div>

        <template v-if="props.showProgressBars">
          <div
            class="relative mt-2 h-1.5 rounded-sm overflow-hidden"
            style="background-color: var(--gs-bg-subtle)"
            role="progressbar"
            :aria-valuenow="Math.round(skill.progressPct)"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-label="`${t(`skill.${skill.skillId}`, false)} progress to next threshold`"
          >
            <div
              class="h-full transition-all duration-200"
              :style="{
                width: `${skill.progressPct}%`,
                backgroundColor: skill.level >= 92 ? 'var(--gs-accent-hover)' : 'var(--gs-accent-primary)',
              }"
            />
          </div>

          <div
            class="flex items-center justify-between gap-1 mt-1 text-[10px] tabular-nums"
            style="color: var(--gs-text-muted)"
          >
            <span>{{ skill.progressPct.toFixed(0) }}%</span>
            <span
              :title="
                skill.isHalfwayOrAbove
                  ? 'Past Lv 92 halfway mark (50%+ of total XP to 99)'
                  : 'Lv 92 is 50% of the XP to Lv 99 (6,517,253 XP)'
              "
              :style="{
                color: skill.isHalfwayOrAbove ? 'var(--gs-accent-primary)' : 'var(--gs-text-faint)',
              }"
            >
              {{ skill.isHalfwayOrAbove ? '92+ ½' : `${skill.pct99.toFixed(1)}% /99` }}
            </span>
          </div>
        </template>
      </button>
    </div>

    <footer
      class="flex items-center justify-between pt-2 border-t text-[10px]"
      style="border-color: var(--gs-border-subtle); color: var(--gs-text-muted)"
    >
      <span>Earned from verified outcomes only</span>
      <span class="tabular-nums">Lv 92 = 50% of 99</span>
    </footer>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ClueStep, ClueTrailState } from '@gridstone/core';
import { t } from '../../i18n/stealth';
import { ModeBadgeIcon } from '../../icons';
import { CLUE_STEP_METADATA } from '../../plugins/catalog';

const props = withDefaults(
  defineProps<{
    trail: ClueTrailState;
    stealth?: boolean;
  }>(),
  {
    stealth: false,
  },
);

const emit = defineEmits<{
  advance: [payload: { step: ClueStep; note: string; verifiedRootCause?: string }];
  approveFix: [note: string];
}>();

const stepNote = ref(props.trail.notes[props.trail.currentStep] ?? '');
const rootCauseInput = ref(props.trail.verifiedRootCause ?? '');

const currentIndex = computed(() =>
  CLUE_STEP_METADATA.findIndex((item) => item.step === props.trail.currentStep),
);

const isFinalStep = computed(() => props.trail.currentStep === 'recommend_fix');
const isVerifyStep = computed(() => props.trail.currentStep === 'verify_root_cause');

const canSubmitAdvance = computed(() => {
  if (!stepNote.value.trim()) return false;
  if (isVerifyStep.value && !rootCauseInput.value.trim()) return false;
  return true;
});

function isCompleted(step: ClueStep): boolean {
  return props.trail.completedSteps.includes(step);
}

function handleAction() {
  if (!stepNote.value.trim()) return;
  if (isFinalStep.value) {
    emit('approveFix', stepNote.value.trim());
    return;
  }
  emit('advance', {
    step: props.trail.currentStep,
    note: stepNote.value.trim(),
    verifiedRootCause: isVerifyStep.value ? rootCauseInput.value.trim() : undefined,
  });
  stepNote.value = '';
}
</script>

<template>
  <section
    class="rounded-lg border p-4 space-y-4"
    style="
      background-color: var(--gs-bg-surface);
      border-color: var(--gs-border-subtle);
      color: var(--gs-text-primary);
    "
    :aria-label="t('preset.clue-trail', props.stealth)"
  >
    <header class="flex flex-wrap items-start justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <ModeBadgeIcon
          v-if="!props.stealth"
          mode="clue"
          :size="20"
          style="color: var(--gs-accent-primary)"
        />
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <h2 class="text-sm font-semibold truncate">{{ props.trail.title }}</h2>
            <span
              class="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border"
              style="
                border-color: var(--gs-border-default);
                color: var(--gs-text-muted);
              "
            >
              {{ props.trail.tier }}
            </span>
          </div>
          <p class="text-[11px]" style="color: var(--gs-text-muted)">
            {{ t('preset.clue-trail', props.stealth) }}
          </p>
        </div>
      </div>

      <!-- Read-Only Lock Pill -->
      <span
        class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium shrink-0"
        :style="{
          backgroundColor: props.trail.editsUnlocked
            ? 'rgba(62, 155, 110, 0.14)'
            : 'rgba(212, 148, 58, 0.14)',
          borderColor: props.trail.editsUnlocked ? 'var(--gs-success)' : 'var(--gs-warning)',
          color: props.trail.editsUnlocked ? 'var(--gs-success)' : 'var(--gs-warning)',
        }"
      >
        <span aria-hidden="true">{{ props.trail.editsUnlocked ? '●' : '■' }}</span>
        {{ t(props.trail.editsUnlocked ? 'clue.unlocked' : 'clue.locked', props.stealth) }}
      </span>
    </header>

    <!-- 5-Step Stepper -->
    <ol class="grid grid-cols-1 sm:grid-cols-5 gap-2" aria-label="Investigation steps">
      <li
        v-for="(meta, idx) in CLUE_STEP_METADATA"
        :key="meta.step"
        class="rounded-md border p-2.5 space-y-1 transition-colors"
        :style="{
          backgroundColor:
            idx === currentIndex ? 'var(--gs-bg-elevated)' : 'var(--gs-bg-canvas)',
          borderColor: isCompleted(meta.step)
            ? 'var(--gs-success)'
            : idx === currentIndex
              ? 'var(--gs-accent-primary)'
              : 'var(--gs-border-subtle)',
        }"
      >
        <div class="flex items-center justify-between gap-1 text-[10px] tabular-nums">
          <span
            class="font-semibold uppercase tracking-wider"
            :style="{
              color: isCompleted(meta.step)
                ? 'var(--gs-success)'
                : idx === currentIndex
                  ? 'var(--gs-accent-primary)'
                  : 'var(--gs-text-muted)',
            }"
          >
            Step {{ meta.number }}
          </span>
          <span v-if="isCompleted(meta.step)" style="color: var(--gs-success)">✓</span>
          <span v-else-if="meta.readOnly" style="color: var(--gs-text-faint)">RO</span>
        </div>
        <div class="text-xs font-medium leading-tight">
          {{ t(meta.labelKey, props.stealth) }}
        </div>
      </li>
    </ol>

    <!-- Active Step Details -->
    <div
      v-if="!props.trail.editsUnlocked"
      class="rounded-md border p-3.5 space-y-3"
      style="
        background-color: var(--gs-bg-elevated);
        border-color: var(--gs-border-subtle);
      "
    >
      <div>
        <div class="text-xs font-semibold">
          Step {{ currentIndex + 1 }}: {{ t(`clue.step.${props.trail.currentStep}`, props.stealth) }}
        </div>
        <p class="text-[11px] mt-0.5" style="color: var(--gs-text-muted)">
          {{ CLUE_STEP_METADATA[currentIndex]?.description }}
        </p>
      </div>

      <div v-if="isVerifyStep" class="space-y-1">
        <label
          for="gs-clue-root-cause"
          class="text-[11px] font-medium block"
          style="color: var(--gs-text-secondary)"
        >
          Verified Root Cause
        </label>
        <input
          id="gs-clue-root-cause"
          v-model="rootCauseInput"
          type="text"
          class="w-full rounded border px-2.5 py-1.5 text-xs"
          style="
            background-color: var(--gs-bg-canvas);
            border-color: var(--gs-border-default);
            color: var(--gs-text-primary);
          "
          placeholder="Concise statement of the confirmed root cause..."
        />
      </div>

      <div class="space-y-1">
        <label
          for="gs-clue-note"
          class="text-[11px] font-medium block"
          style="color: var(--gs-text-secondary)"
        >
          {{ isFinalStep ? 'Recommended Fix Plan' : 'Step Evidence Note' }}
        </label>
        <textarea
          id="gs-clue-note"
          v-model="stepNote"
          rows="3"
          class="w-full rounded border px-2.5 py-1.5 text-xs resize-y"
          style="
            background-color: var(--gs-bg-canvas);
            border-color: var(--gs-border-default);
            color: var(--gs-text-primary);
          "
          :placeholder="
            isFinalStep
              ? 'Outline the minimal change to apply once edits unlock...'
              : 'Record observations, citations, or reproducible test output...'
          "
        />
      </div>

      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px]" style="color: var(--gs-text-muted)">
          {{
            isFinalStep
              ? 'Approving unlocks edits for this workspace.'
              : 'Source files remain strictly read-only until Step 5.'
          }}
        </span>
        <button
          type="button"
          :disabled="!canSubmitAdvance"
          class="px-3 py-1.5 rounded-md border text-xs font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
          :style="{
            backgroundColor: isFinalStep ? 'var(--gs-success)' : 'var(--gs-accent-primary)',
            borderColor: isFinalStep ? 'var(--gs-success)' : 'var(--gs-accent-primary)',
            color: 'var(--gs-text-on-accent)',
          }"
          @click="handleAction"
        >
          {{ isFinalStep ? 'Approve & Unlock Edits' : 'Complete Step' }}
        </button>
      </div>
    </div>

    <!-- Completed State -->
    <div
      v-else
      class="rounded-md border p-3.5 space-y-1.5"
      style="
        background-color: rgba(62, 155, 110, 0.08);
        border-color: var(--gs-success);
      "
    >
      <div class="text-xs font-semibold" style="color: var(--gs-success)">
        Root cause verified — source edits unlocked
      </div>
      <p
        v-if="props.trail.verifiedRootCause"
        class="text-xs"
        style="color: var(--gs-text-secondary)"
      >
        {{ props.trail.verifiedRootCause }}
      </p>
    </div>
  </section>
</template>

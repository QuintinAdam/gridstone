<script setup lang="ts">
import type { ApprovalMode, IronmanMode, RuntimeId, WorktreeMode } from '@gridstone/core';
import { reactive, ref } from 'vue';
import { apiClient } from '../../api/client';
import { STEALTH_DICTIONARY, type StealthKey, isStealthClean, t } from '../../i18n/stealth';
import { SKILL_IDS } from '../../plugins/catalog';
import { useGridstoneStore } from '../../stores/gridstone';

function presetLabel(id: string, fallback: string, stealth: boolean): string {
  const key = `preset.${id}`;
  if (key in STEALTH_DICTIONARY) {
    return t(key as StealthKey, stealth);
  }
  return fallback;
}

const emit = defineEmits<{
  launched: [runId: string];
}>();

const store = useGridstoneStore();
const showForm = ref(false);
const busy = ref(false);
const error = ref<string | null>(null);

const form = reactive({
  name: '',
  description: '',
  repoId: '' as string,
  runtime: 'mock' as RuntimeId,
  model: '',
  pipelinePresetId: 'quick-strike',
  skills: [] as string[],
  worktreeMode: 'git-worktree' as WorktreeMode,
  ironmanMode: 'none' as IronmanMode,
  approvalMode: 'ask' as ApprovalMode,
  budgetUsd: 5.0,
});

function toggleSkill(skill: string): void {
  const idx = form.skills.indexOf(skill);
  if (idx >= 0) form.skills.splice(idx, 1);
  else form.skills.push(skill);
}

async function savePreset(): Promise<void> {
  if (!form.name.trim()) return;
  busy.value = true;
  error.value = null;
  try {
    await apiClient.saveBankPreset({
      name: form.name.trim(),
      description: form.description.trim(),
      repoId: form.repoId || null,
      runtime: form.runtime,
      model: form.model.trim() || null,
      pipelinePresetId: form.pipelinePresetId,
      skills: [...form.skills],
      worktreeMode: form.worktreeMode,
      ironmanMode: form.ironmanMode,
      approvalMode: form.approvalMode,
      budgetUsd: form.budgetUsd,
    });
    await store.refreshPresets();
    showForm.value = false;
    form.name = '';
    form.description = '';
    form.skills = [];
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}

async function deletePreset(id: string): Promise<void> {
  error.value = null;
  try {
    await apiClient.deleteBankPreset(id);
    await store.refreshPresets();
  } catch (err) {
    error.value = (err as Error).message;
  }
}

async function launchFromPreset(bpId: string): Promise<void> {
  const bp = store.bankPresets.find((b) => b.id === bpId);
  if (!bp) return;
  const repoId = bp.repoId ?? store.repos[0]?.id;
  if (!repoId) {
    error.value = 'Register a repository first before launching a preset.';
    return;
  }
  error.value = null;
  try {
    const run = await store.launchRun({
      repoId,
      bankPresetId: bp.id,
      prompt: `Launch ${bp.name}`,
    });
    emit('launched', run.id);
  } catch (err) {
    error.value = (err as Error).message;
  }
}
</script>

<template>
  <div class="p-6 max-w-5xl mx-auto space-y-5">
    <div class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-[20px] font-semibold" style="color: var(--gs-text-primary); font-family: var(--gs-font-display);">
          {{ store.stealthMode ? 'Saved Launch Profiles' : 'Bank Presets' }}
        </h1>
        <p class="text-[12.5px]" style="color: var(--gs-text-muted);">
          {{
            store.stealthMode
              ? '1-click reusable loadouts combining repository, runtime, pipeline, focus areas, worktree mode, and local-only guardrails.'
              : '1-click reusable loadouts combining repository, runtime, pipeline, skills, worktree mode, and Local-Only guardrails.'
          }}
        </p>
      </div>
      <button
        type="button"
        class="px-3.5 py-1.5 rounded-[6px] text-[12px] font-semibold cursor-pointer"
        style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
        @click="showForm = !showForm"
      >
        {{ showForm ? 'Close' : '+ New Preset' }}
      </button>
    </div>

    <div
      v-if="showForm"
      class="rounded-[8px] border p-5 space-y-4"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-default);"
    >
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <input
          v-model="form.name"
          type="text"
          aria-label="Preset name"
          placeholder="Preset name (e.g. Strict Local Bugfix)"
          class="rounded border px-3 py-2 text-[12.5px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        />
        <input
          v-model="form.description"
          type="text"
          aria-label="Preset description"
          placeholder="Short description"
          class="rounded border px-3 py-2 text-[12.5px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        />
        <select
          v-model="form.repoId"
          aria-label="Target repository"
          class="rounded border px-3 py-2 text-[12.5px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option value="">Any repository</option>
          <option v-for="repo in store.repos" :key="repo.id" :value="repo.id">{{ repo.name }}</option>
        </select>
        <select
          v-model="form.pipelinePresetId"
          aria-label="Pipeline preset"
          class="rounded border px-3 py-2 text-[12.5px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option v-for="p in store.presets" :key="p.id" :value="p.id">
            {{ presetLabel(p.id, p.name, store.stealthMode) }}
          </option>
        </select>
        <select
          v-model="form.runtime"
          aria-label="Runtime"
          class="rounded border px-3 py-2 text-[12.5px] font-mono outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option v-for="rt in store.runtimes" :key="rt.id" :value="rt.id">{{ rt.id }}</option>
        </select>
        <input
          v-model="form.model"
          type="text"
          aria-label="Model override"
          placeholder="Model (optional)"
          class="rounded border px-3 py-2 text-[12.5px] font-mono outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        />
        <select
          v-model="form.worktreeMode"
          aria-label="Worktree mode"
          class="rounded border px-3 py-2 text-[12.5px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option value="git-worktree">git-worktree</option>
          <option value="branch-only">branch-only</option>
          <option value="custom">custom</option>
        </select>
        <select
          v-model="form.ironmanMode"
          :aria-label="store.stealthMode ? 'Local-only mode' : 'Ironman mode'"
          class="rounded border px-3 py-2 text-[12.5px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option value="none">Standard (cloud allowed)</option>
          <option value="standard">{{ store.stealthMode ? 'Local-Only' : 'Ironman (local-only)' }}</option>
          <option value="hardcore">{{ store.stealthMode ? 'Strict Local-Only' : 'Hardcore Ironman' }}</option>
        </select>
        <select
          v-model="form.approvalMode"
          aria-label="Approval mode"
          class="rounded border px-3 py-2 text-[12.5px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
        >
          <option value="plan">plan (approve plan first)</option>
          <option value="ask">ask (approve commands)</option>
          <option value="accept_edits">accept_edits (auto-accept file edits)</option>
          <option value="yolo">yolo (autonomous)</option>
        </select>
        <label class="flex items-center gap-2 rounded border px-3 py-2 text-[12.5px]" style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-secondary);">
          <span class="shrink-0">Budget ($)</span>
          <input
            v-model.number="form.budgetUsd"
            type="number"
            min="0"
            step="0.5"
            aria-label="Budget ceiling in USD"
            class="w-full bg-transparent font-mono tabular-nums outline-none"
            style="color: var(--gs-text-primary);"
          />
        </label>
      </div>

      <div class="space-y-1.5">
        <div class="text-[11px] uppercase tracking-wider" style="color: var(--gs-text-muted);">
          {{ store.stealthMode ? 'Focus Areas' : 'Skills' }}
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="skill in SKILL_IDS"
            :key="skill"
            type="button"
            class="px-2 py-1 rounded border text-[11.5px] cursor-pointer"
            :style="
              form.skills.includes(skill)
                ? 'background: var(--gs-accent-tint); border-color: var(--gs-accent-primary); color: var(--gs-accent-primary);'
                : 'border-color: var(--gs-border-default); color: var(--gs-text-secondary);'
            "
            @click="toggleSkill(skill)"
          >
            {{ t(('skill.' + skill) as StealthKey, store.stealthMode) }}
          </button>
        </div>
      </div>

      <div class="flex justify-end gap-2">
        <button
          type="button"
          :disabled="busy || !form.name.trim()"
          class="px-4 py-1.5 rounded-[6px] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
          style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
          @click="savePreset"
        >
          Save Loadout
        </button>
      </div>
    </div>

    <div
      v-if="error"
      role="alert"
      class="flex items-center justify-between gap-2 rounded-[6px] border px-3 py-2 text-[12.5px]"
      style="background: rgba(214, 90, 95, 0.12); border-color: var(--gs-danger); color: var(--gs-danger);"
    >
      <span>{{ error }}</span>
      <button
        type="button"
        class="text-[11px] px-1.5 py-0.5 rounded cursor-pointer hover:opacity-80 shrink-0"
        aria-label="Dismiss error"
        @click="error = null"
      >
        ✕
      </button>
    </div>

    <div
      v-if="store.bankPresets.length === 0"
      class="rounded-[8px] border border-dashed p-8 text-center text-[12.5px]"
      style="border-color: var(--gs-border-default); color: var(--gs-text-muted);"
    >
      {{
        store.stealthMode
          ? 'No saved launch profiles yet. Click "+ New Preset" to create a reusable 1-click configuration.'
          : 'No Bank Presets saved yet. Click "+ New Preset" to create a reusable 1-click loadout.'
      }}
    </div>

    <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div
        v-for="bp in store.bankPresets"
        :key="bp.id"
        class="rounded-[8px] border p-4 flex flex-col gap-3"
        style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
      >
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="text-[14px] font-semibold" style="color: var(--gs-text-primary);">{{ bp.name }}</div>
            <p class="text-[12px]" style="color: var(--gs-text-muted);">
              {{
                store.stealthMode && bp.description && !isStealthClean(bp.description)
                  ? 'Reusable launch loadout'
                  : bp.description || 'Reusable launch loadout'
              }}
            </p>
          </div>
          <span
            v-if="bp.ironmanMode !== 'none'"
            class="text-[10px] px-1.5 py-0.5 rounded font-mono"
            style="background: var(--gs-accent-tint); color: var(--gs-accent-primary);"
          >
            {{ store.stealthMode ? 'local' : bp.ironmanMode }}
          </span>
        </div>

        <div class="flex flex-wrap gap-2 text-[11px] font-mono" style="color: var(--gs-text-secondary);">
          <span class="px-1.5 py-0.5 rounded" style="background: var(--gs-bg-elevated);">{{ bp.runtime }}</span>
          <span class="px-1.5 py-0.5 rounded" style="background: var(--gs-bg-elevated);">
            {{ store.stealthMode ? presetLabel(bp.pipelinePresetId, bp.pipelinePresetId, true) : bp.pipelinePresetId }}
          </span>
          <span class="px-1.5 py-0.5 rounded" style="background: var(--gs-bg-elevated);">{{ bp.worktreeMode }}</span>
        </div>

        <div class="mt-auto pt-2 border-t flex items-center justify-between" style="border-color: var(--gs-border-subtle);">
          <button
            type="button"
            class="text-[11.5px] cursor-pointer"
            style="color: var(--gs-danger);"
            @click="deletePreset(bp.id)"
          >
            Delete
          </button>
          <button
            type="button"
            class="px-3 py-1 rounded-[6px] text-[12px] font-semibold cursor-pointer"
            style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
            @click="launchFromPreset(bp.id)"
          >
            Launch
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

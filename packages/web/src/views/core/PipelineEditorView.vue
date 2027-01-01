<script setup lang="ts">
import type { PresetRecord } from '@gridstone/core';
import { computed, ref, watch } from 'vue';
import { apiClient } from '../../api/client';
import { STEALTH_DICTIONARY, type StealthKey, t } from '../../i18n/stealth';
import { useGridstoneStore } from '../../stores/gridstone';

function presetLabel(id: string, fallback: string, stealth: boolean): string {
  const key = `preset.${id}`;
  if (key in STEALTH_DICTIONARY) {
    return t(key as StealthKey, stealth);
  }
  return fallback;
}

const store = useGridstoneStore();
const selectedId = ref<string>(store.presets[0]?.id ?? 'full-quest');
const editorYaml = ref('');
const customId = ref('');
const customName = ref('');
const validationStatus = ref<{ ok: boolean; message: string; ordered?: string[] } | null>(null);
const busy = ref(false);

const selectedPreset = computed<PresetRecord | null>(
  () => store.presets.find((p) => p.id === selectedId.value) ?? null,
);

watch(
  selectedPreset,
  (preset) => {
    if (!preset) return;
    editorYaml.value = preset.definitionYaml;
    customId.value = preset.source === 'builtin' ? `${preset.id}-custom` : preset.id;
    customName.value = preset.source === 'builtin' ? `${preset.name} (Custom)` : preset.name;
    validationStatus.value = null;
  },
  { immediate: true },
);

// Parse simple visual stage list from YAML lines
const visualStages = computed(() => {
  const lines = editorYaml.value.split(/\r?\n/);
  const list: Array<{ id: string; label: string; kind: string }> = [];
  let inStages = false;
  let current: { id: string; label: string; kind: string } | null = null;
  for (const line of lines) {
    if (/^stages:/.test(line)) {
      inStages = true;
      continue;
    }
    if (!inStages) continue;
    const idMatch = /^\s*-\s+id:\s*(.+)$/.exec(line);
    if (idMatch?.[1]) {
      if (current) list.push(current);
      const id = idMatch[1].trim();
      current = { id, label: id, kind: 'agent' };
      continue;
    }
    const labelMatch = current ? /^\s+label:\s*(.+)$/.exec(line) : null;
    if (current && labelMatch?.[1]) {
      current.label = labelMatch[1].trim().replace(/^['"]|['"]$/g, '');
      continue;
    }
    const kindMatch = current ? /^\s+kind:\s*(.+)$/.exec(line) : null;
    if (current && kindMatch?.[1]) {
      current.kind = kindMatch[1].trim();
    }
  }
  if (current) list.push(current);
  return list;
});

async function validateYaml(): Promise<boolean> {
  try {
    const res = await apiClient.validatePreset(editorYaml.value, 'yaml');
    validationStatus.value = {
      ok: true,
      message: `Valid DAG (${res.ordered.length} stages, hash ${res.hash.slice(0, 10)})`,
      ordered: res.ordered,
    };
    return true;
  } catch (err) {
    validationStatus.value = {
      ok: false,
      message: (err as Error).message,
    };
    return false;
  }
}

async function savePreset(): Promise<void> {
  busy.value = true;
  try {
    const ok = await validateYaml();
    if (!ok) return;
    const id = customId.value.trim() || `custom-${Date.now()}`;
    const res = await apiClient.savePreset({
      id,
      name: customName.value.trim() || id,
      source: 'global',
      definitionYaml: editorYaml.value,
    });
    await store.refreshPresets();
    selectedId.value = res.preset.id;
    validationStatus.value = { ok: true, message: `Saved preset "${res.preset.id}".` };
  } catch (err) {
    validationStatus.value = { ok: false, message: (err as Error).message };
  } finally {
    busy.value = false;
  }
}

async function removeCustomPreset(id: string): Promise<void> {
  busy.value = true;
  try {
    await apiClient.deletePreset(id);
    await store.refreshPresets();
    selectedId.value = store.presets[0]?.id ?? 'full-quest';
    validationStatus.value = { ok: true, message: `Deleted preset "${id}".` };
  } catch (err) {
    validationStatus.value = { ok: false, message: (err as Error).message };
  } finally {
    busy.value = false;
  }
}

function appendStageSnippet(): void {
  const idx = visualStages.value.length + 1;
  const lastId = visualStages.value[visualStages.value.length - 1]?.id;
  const snippet = [
    `  - id: custom-stage-${idx}`,
    `    label: Custom Stage ${idx}`,
    `    kind: agent`,
    ...(lastId ? [`    needs: [${lastId}]`] : []),
    `    mode: read-only`,
  ].join('\n');
  editorYaml.value = `${editorYaml.value.trimEnd()}\n${snippet}\n`;
}
</script>

<template>
  <div class="p-6 max-w-6xl mx-auto space-y-5">
    <div>
      <h1 class="text-[20px] font-semibold" style="color: var(--gs-text-primary); font-family: var(--gs-font-display);">
        Pipeline Editor
      </h1>
      <p class="text-[12.5px]" style="color: var(--gs-text-muted);">
        Inspect the 5 built-in presets or author custom YAML DAG pipelines with live Zod &amp; cycle validation.
      </p>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <!-- Preset list -->
      <aside class="lg:col-span-3 space-y-1.5">
        <div
          v-if="store.presets.length === 0"
          class="rounded-[8px] border border-dashed p-4 text-center text-[12px]"
          style="border-color: var(--gs-border-default); color: var(--gs-text-muted);"
        >
          No pipeline presets available.
        </div>
        <button
          v-for="preset in store.presets"
          :key="preset.id"
          type="button"
          class="w-full text-left px-3 py-2.5 rounded-[8px] border cursor-pointer"
          :style="
            selectedId === preset.id
              ? 'background: var(--gs-bg-elevated); border-color: var(--gs-accent-primary);'
              : 'background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);'
          "
          @click="selectedId = preset.id"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-[13px] font-semibold truncate" style="color: var(--gs-text-primary);">
              {{ presetLabel(preset.id, preset.name, store.stealthMode) }}
            </span>
            <span class="text-[10px] font-mono uppercase" style="color: var(--gs-text-muted);">
              {{ preset.source }}
            </span>
          </div>
          <p class="text-[11.5px] line-clamp-2 mt-0.5" style="color: var(--gs-text-muted);">
            {{ store.stealthMode ? 'Multi-stage automated verification pipeline.' : preset.description }}
          </p>
        </button>
      </aside>

      <!-- Visual list + YAML editor -->
      <div class="lg:col-span-9 space-y-4">
        <div
          class="rounded-[8px] border p-4 space-y-3"
          style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
        >
          <div class="flex items-center justify-between">
            <span class="text-[11.5px] uppercase tracking-wider font-semibold" style="color: var(--gs-text-muted);">
              Stages ({{ visualStages.length }})
            </span>
            <button
              type="button"
              class="text-[11.5px] px-2 py-0.5 rounded border cursor-pointer"
              style="border-color: var(--gs-border-default); color: var(--gs-accent-primary);"
              @click="appendStageSnippet"
            >
              + Add Stage
            </button>
          </div>
          <div class="flex flex-wrap gap-2">
            <div
              v-for="(st, idx) in visualStages"
              :key="st.id"
              class="flex items-center gap-1.5 px-2.5 py-1 rounded border text-[12px]"
              style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);"
            >
              <span class="font-mono text-[10px]" style="color: var(--gs-text-muted);">{{ idx + 1 }}</span>
              <span style="color: var(--gs-text-primary);">{{ st.label }}</span>
              <span class="text-[10px] font-mono px-1 rounded" style="background: var(--gs-bg-subtle); color: var(--gs-text-secondary);">
                {{ st.kind }}
              </span>
            </div>
          </div>
        </div>

        <div
          class="rounded-[8px] border p-4 space-y-3"
          style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
        >
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label class="block space-y-1">
              <span class="text-[11.5px]" style="color: var(--gs-text-muted);">Save as ID</span>
              <input
                v-model="customId"
                type="text"
                class="w-full rounded border px-2.5 py-1.5 text-[12.5px] font-mono outline-none"
                style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
              />
            </label>
            <label class="block space-y-1">
              <span class="text-[11.5px]" style="color: var(--gs-text-muted);">Display Name</span>
              <input
                v-model="customName"
                type="text"
                class="w-full rounded border px-2.5 py-1.5 text-[12.5px] outline-none"
                style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
              />
            </label>
          </div>

          <textarea
            v-model="editorYaml"
            rows="16"
            spellcheck="false"
            aria-label="Pipeline YAML definition"
            class="w-full rounded border p-3 font-mono text-[12px] outline-none resize-y"
            style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
          />

          <div class="flex items-center justify-between gap-3 flex-wrap">
            <div class="text-[12px]" :style="{ color: validationStatus?.ok ? 'var(--gs-success)' : 'var(--gs-danger)' }">
              {{ validationStatus?.message ?? '' }}
            </div>
            <div class="flex items-center gap-2">
              <button
                v-if="selectedPreset && selectedPreset.source !== 'builtin'"
                type="button"
                class="px-3 py-1.5 rounded-[6px] border text-[12px] cursor-pointer"
                style="border-color: var(--gs-danger); color: var(--gs-danger);"
                @click="removeCustomPreset(selectedPreset.id)"
              >
                Delete
              </button>
              <button
                type="button"
                class="px-3 py-1.5 rounded-[6px] border text-[12px] cursor-pointer"
                style="border-color: var(--gs-border-default); color: var(--gs-text-primary);"
                @click="validateYaml"
              >
                Validate
              </button>
              <button
                type="button"
                :disabled="busy"
                class="px-4 py-1.5 rounded-[6px] text-[12px] font-semibold cursor-pointer disabled:opacity-50"
                style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
                @click="savePreset"
              >
                Save Preset
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

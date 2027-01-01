<script setup lang="ts">
import { computed, ref } from 'vue';

const props = withDefaults(
  defineProps<{
    markdown: string | null;
    waitingApproval?: boolean;
    busy?: boolean;
    stealth?: boolean;
  }>(),
  {
    waitingApproval: false,
    busy: false,
    stealth: false,
  },
);

const emit = defineEmits<{
  approve: [note: string];
  requestChanges: [note: string];
}>();

const note = ref('');

interface PlanLine {
  kind: 'h1' | 'h2' | 'check' | 'bullet' | 'code' | 'text';
  text: string;
  checked?: boolean;
}

const lines = computed<PlanLine[]>(() => {
  if (!props.markdown) return [];
  return props.markdown.split(/\r?\n/).map((line) => {
    if (line.startsWith('## ')) return { kind: 'h2', text: line.slice(3) };
    if (line.startsWith('# ')) return { kind: 'h1', text: line.slice(2) };
    const chk = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
    if (chk) return { kind: 'check', checked: chk[1]!.toLowerCase() === 'x', text: chk[2]! };
    if (/^\s*[-*]\s+/.test(line)) return { kind: 'bullet', text: line.replace(/^\s*[-*]\s+/, '') };
    if (line.trim().startsWith('```')) return { kind: 'code', text: line };
    return { kind: 'text', text: line };
  });
});
</script>

<template>
  <div
    class="rounded-[8px] border overflow-hidden"
    style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);"
  >
    <div
      class="flex items-center justify-between px-4 py-2.5 border-b"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
    >
      <div class="flex items-center gap-2">
        <span class="text-[12.5px] font-semibold" style="color: var(--gs-text-primary);">
          Implementation Plan
        </span>
        <span
          v-if="waitingApproval"
          class="text-[10.5px] px-1.5 py-0.5 rounded font-medium"
          style="background: rgba(212, 148, 58, 0.16); color: var(--gs-warning);"
        >
          Approval required
        </span>
      </div>
    </div>

    <div class="p-4 space-y-1.5 text-[13px] max-h-96 overflow-y-auto">
      <div v-if="lines.length === 0" class="text-[12.5px]" style="color: var(--gs-text-muted);">
        No plan markdown recorded for this run yet.
      </div>
      <template v-else v-for="(line, idx) in lines" :key="idx">
        <h3 v-if="line.kind === 'h1'" class="text-[15px] font-semibold pt-2" style="color: var(--gs-text-primary);">
          {{ line.text }}
        </h3>
        <h4 v-else-if="line.kind === 'h2'" class="text-[13.5px] font-semibold pt-2" style="color: var(--gs-accent-primary);">
          {{ line.text }}
        </h4>
        <div v-else-if="line.kind === 'check'" class="flex items-start gap-2 pl-1">
          <span class="font-mono text-[12px]" :style="{ color: line.checked ? 'var(--gs-success)' : 'var(--gs-text-muted)' }">
            {{ line.checked ? '☑' : '☐' }}
          </span>
          <span :style="{ color: line.checked ? 'var(--gs-text-secondary)' : 'var(--gs-text-primary)' }">
            {{ line.text }}
          </span>
        </div>
        <div v-else-if="line.kind === 'bullet'" class="flex items-start gap-2 pl-2" style="color: var(--gs-text-primary);">
          <span style="color: var(--gs-text-muted);">•</span>
          <span>{{ line.text }}</span>
        </div>
        <div v-else-if="line.kind === 'code'" class="font-mono text-[11px]" style="color: var(--gs-text-muted);">
          {{ line.text }}
        </div>
        <p v-else-if="line.text.trim()" style="color: var(--gs-text-secondary);">
          {{ line.text }}
        </p>
      </template>
    </div>

    <div
      v-if="waitingApproval"
      class="border-t p-3 space-y-2"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
    >
      <textarea
        v-model="note"
        rows="2"
        aria-label="Plan review note"
        :placeholder="props.stealth ? 'Optional note or revision feedback…' : 'Optional note or requested changes…'"
        class="w-full rounded border px-2.5 py-1.5 text-[12.5px] outline-none resize-none"
        style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
      />
      <div class="flex items-center justify-end gap-2">
        <button
          type="button"
          :disabled="busy"
          class="px-3 py-1.5 rounded-[6px] border text-[12px] font-medium cursor-pointer disabled:opacity-50"
          style="border-color: var(--gs-danger); color: var(--gs-danger);"
          @click="emit('requestChanges', note)"
        >
          {{ props.stealth ? 'Revise Plan' : 'Request Changes' }}
        </button>
        <button
          type="button"
          :disabled="busy"
          class="px-3 py-1.5 rounded-[6px] text-[12px] font-semibold cursor-pointer disabled:opacity-50"
          style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
          @click="emit('approve', note)"
        >
          Approve Plan
        </button>
      </div>
    </div>
  </div>
</template>

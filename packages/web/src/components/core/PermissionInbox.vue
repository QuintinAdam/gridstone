<script setup lang="ts">
import type { PermissionRecord } from '@gridstone/core';
import { reactive, ref } from 'vue';

const props = defineProps<{
  permissions: readonly PermissionRecord[];
  compact?: boolean;
}>();

const emit = defineEmits<{
  decide: [payload: { id: string; decision: 'allow_once' | 'allow_session' | 'deny'; note?: string }];
  openRun: [runId: string];
}>();

const notes = reactive<Record<string, string>>({});
const busyId = ref<string | null>(null);

async function submit(
  id: string,
  decision: 'allow_once' | 'allow_session' | 'deny',
): Promise<void> {
  busyId.value = id;
  try {
    emit('decide', { id, decision, note: notes[id]?.trim() || undefined });
  } finally {
    busyId.value = null;
  }
}

function categoryBadgeColor(cat: PermissionRecord['category']): string {
  switch (cat) {
    case 'plan_approval':
      return 'var(--gs-info)';
    case 'repo_config_trust':
    case 'pii_override':
      return 'var(--gs-warning)';
    case 'pr_merge':
      return 'var(--gs-accent-primary)';
    default:
      return 'var(--gs-text-secondary)';
  }
}

function formatDetailArgv(detail: Record<string, unknown>): string | null {
  if (Array.isArray(detail.argv)) {
    return detail.argv.join(' ');
  }
  if (detail.commands && typeof detail.commands === 'object') {
    return JSON.stringify(detail.commands, null, 2);
  }
  return null;
}
</script>

<template>
  <div class="space-y-3">
    <div
      v-if="props.permissions.length === 0"
      class="rounded-[8px] border p-6 text-center text-[12.5px]"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle); color: var(--gs-text-muted);"
    >
      Inbox clear — no approvals waiting.
    </div>

    <div
      v-for="perm in props.permissions"
      :key="perm.id"
      class="rounded-[8px] border overflow-hidden"
      style="background: var(--gs-bg-elevated); border-color: var(--gs-border-default);"
    >
      <div class="px-4 py-3 flex items-start justify-between gap-3">
        <div class="min-w-0 space-y-1">
          <div class="flex items-center gap-2 flex-wrap">
            <span
              class="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded font-semibold"
              :style="{
                background: 'var(--gs-bg-subtle)',
                color: categoryBadgeColor(perm.category),
              }"
            >
              {{ perm.category.replace('_', ' ') }}
            </span>
            <span class="text-[13px] font-semibold" style="color: var(--gs-text-primary);">
              {{ perm.title }}
            </span>
          </div>
          <p v-if="typeof perm.detail.summary === 'string'" class="text-[12px]" style="color: var(--gs-text-secondary);">
            {{ perm.detail.summary }}
          </p>
        </div>

        <button
          v-if="perm.runId"
          type="button"
          class="text-[11px] shrink-0 cursor-pointer hover:underline"
          style="color: var(--gs-accent-primary);"
          @click="emit('openRun', perm.runId!)"
        >
          View run →
        </button>
      </div>

      <!-- Trust Hash / argv diff preview -->
      <div
        v-if="!props.compact && formatDetailArgv(perm.detail)"
        class="mx-4 mb-3 p-2.5 rounded border font-mono text-[11.5px] whitespace-pre-wrap"
        style="background: var(--gs-bg-canvas); border-color: var(--gs-border-subtle); color: var(--gs-text-secondary);"
      >
        {{ formatDetailArgv(perm.detail) }}
      </div>

      <div
        v-if="!props.compact"
        class="px-4 pb-3"
      >
        <input
          v-model="notes[perm.id]"
          type="text"
          aria-label="Optional decision note"
          placeholder="Optional decision note…"
          class="w-full rounded border px-2.5 py-1.5 text-[12px] outline-none"
          style="background: var(--gs-bg-canvas); border-color: var(--gs-border-subtle); color: var(--gs-text-primary);"
        />
      </div>

      <div
        class="px-4 py-2.5 border-t flex items-center justify-end gap-2"
        style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
      >
        <button
          type="button"
          :disabled="busyId === perm.id"
          class="px-2.5 py-1 rounded-[6px] border text-[12px] font-medium cursor-pointer disabled:opacity-50"
          style="border-color: var(--gs-danger); color: var(--gs-danger);"
          @click="submit(perm.id, 'deny')"
        >
          Deny
        </button>
        <button
          v-if="perm.category === 'tool_exec'"
          type="button"
          :disabled="busyId === perm.id"
          class="px-2.5 py-1 rounded-[6px] border text-[12px] font-medium cursor-pointer disabled:opacity-50"
          style="border-color: var(--gs-border-default); color: var(--gs-text-primary);"
          @click="submit(perm.id, 'allow_session')"
        >
          Approve Session
        </button>
        <button
          type="button"
          :disabled="busyId === perm.id"
          class="px-3 py-1 rounded-[6px] text-[12px] font-semibold cursor-pointer disabled:opacity-50"
          style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
          @click="submit(perm.id, 'allow_once')"
        >
          {{ perm.category === 'plan_approval' ? 'Approve Plan' : 'Approve Once' }}
        </button>
      </div>
    </div>
  </div>
</template>

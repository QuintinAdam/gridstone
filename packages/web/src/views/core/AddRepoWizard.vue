<script setup lang="ts">
import { ref } from 'vue';
import { type RepoWithTrust, type ScanCandidate, apiClient } from '../../api/client';
import { useGridstoneStore } from '../../stores/gridstone';

const emit = defineEmits<{
  done: [repoId: string];
  cancel: [];
}>();

const store = useGridstoneStore();
const mode = ref<'local' | 'scan' | 'clone'>('local');
const localPath = ref('');
const scanParentDir = ref('');
const cloneUrl = ref('');
const cloneTargetDir = ref('');
const candidates = ref<ScanCandidate[]>([]);
const scannedOnce = ref(false);
const addedRepo = ref<RepoWithTrust | null>(null);
const approveTrust = ref(true);
const busy = ref(false);
const error = ref<string | null>(null);

async function runScan(): Promise<void> {
  if (!scanParentDir.value.trim()) return;
  busy.value = true;
  error.value = null;
  try {
    const res = await apiClient.scanRepos(scanParentDir.value.trim());
    candidates.value = res.candidates;
    scannedOnce.value = true;
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}

async function addLocal(repoPath: string): Promise<void> {
  busy.value = true;
  error.value = null;
  try {
    const res = await apiClient.addRepo({ path: repoPath });
    addedRepo.value = { ...res.repo, trustStatus: res.trustStatus };
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}

async function runClone(): Promise<void> {
  if (!cloneUrl.value.trim() || !cloneTargetDir.value.trim()) return;
  busy.value = true;
  error.value = null;
  try {
    const res = await apiClient.cloneRepo(cloneUrl.value.trim(), cloneTargetDir.value.trim());
    addedRepo.value = { ...res.repo, trustStatus: res.trustStatus };
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}

async function finalizeSave(): Promise<void> {
  if (!addedRepo.value) return;
  busy.value = true;
  error.value = null;
  try {
    if (addedRepo.value.trustStatus?.quarantined && approveTrust.value && addedRepo.value.trustStatus.localHash) {
      await apiClient.trustRepo(addedRepo.value.id, addedRepo.value.trustStatus.localHash);
    }
    await store.refreshRepos();
    emit('done', addedRepo.value.id);
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="p-6 max-w-3xl mx-auto space-y-6">
    <div class="flex items-center justify-between">
      <div>
        <h1 class="text-[20px] font-semibold" style="color: var(--gs-text-primary); font-family: var(--gs-font-display);">
          Add Repository
        </h1>
        <p class="text-[12.5px]" style="color: var(--gs-text-muted);">
          Auto-detect stack, test commands, and review `.gridstone.json` Trust Hash in under 60 seconds.
        </p>
      </div>
      <button
        type="button"
        class="text-[12px] cursor-pointer hover:underline"
        style="color: var(--gs-text-muted);"
        @click="emit('cancel')"
      >
        Cancel
      </button>
    </div>

    <!-- Step 1: Source selection -->
    <div v-if="!addedRepo" class="space-y-4">
      <div class="flex items-center gap-2">
        <button
          v-for="tab in ([['local', 'Local Folder'], ['scan', 'Scan Parent Dir'], ['clone', 'Clone Git URL']] as const)"
          :key="tab[0]"
          type="button"
          class="px-3 py-1.5 rounded-[6px] border text-[12px] font-medium cursor-pointer"
          :style="
            mode === tab[0]
              ? 'background: var(--gs-accent-tint); border-color: var(--gs-accent-primary); color: var(--gs-accent-primary);'
              : 'background: var(--gs-bg-surface); border-color: var(--gs-border-default); color: var(--gs-text-secondary);'
          "
          @click="mode = tab[0]"
        >
          {{ tab[1] }}
        </button>
      </div>

      <div
        class="rounded-[8px] border p-5 space-y-4"
        style="background: var(--gs-bg-surface); border-color: var(--gs-border-default);"
      >
        <template v-if="mode === 'local'">
          <label class="block space-y-1.5">
            <span class="text-[12px] font-medium" style="color: var(--gs-text-secondary);">Repository path</span>
            <input
              v-model="localPath"
              type="text"
              placeholder="/Users/you/Code/my-repo"
              class="w-full rounded border px-3 py-2 text-[13px] font-mono outline-none"
              style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
            />
          </label>
          <button
            type="button"
            :disabled="busy || !localPath.trim()"
            class="px-4 py-2 rounded-[6px] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
            style="background: var(--gs-accent-primary); color: #0D0F12;"
            @click="addLocal(localPath.trim())"
          >
            {{ busy ? 'Inspecting…' : 'Detect Stack & Preview' }}
          </button>
        </template>

        <template v-else-if="mode === 'scan'">
          <div class="flex gap-2">
            <input
              v-model="scanParentDir"
              type="text"
              placeholder="/Users/you/Code"
              class="flex-1 rounded border px-3 py-2 text-[13px] font-mono outline-none"
              style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
            />
            <button
              type="button"
              :disabled="busy || !scanParentDir.trim()"
              class="px-4 py-2 rounded-[6px] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
              style="background: var(--gs-accent-primary); color: #0D0F12;"
              @click="runScan"
            >
              Scan
            </button>
          </div>
          <div v-if="candidates.length > 0" class="space-y-2 max-h-72 overflow-y-auto">
            <div
              v-for="cand in candidates"
              :key="cand.path"
              class="flex items-center justify-between px-3 py-2 rounded border"
              style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);"
            >
              <div class="min-w-0">
                <div class="text-[13px] font-medium" style="color: var(--gs-text-primary);">{{ cand.name }}</div>
                <div class="text-[11px] font-mono truncate" style="color: var(--gs-text-muted);">
                  {{ cand.stack.languages.join(', ') || 'Unknown stack' }} · {{ cand.path }}
                </div>
              </div>
              <button
                type="button"
                :disabled="cand.registered || busy"
                class="px-2.5 py-1 rounded text-[11.5px] font-medium border cursor-pointer disabled:opacity-50"
                style="border-color: var(--gs-border-gold); color: var(--gs-accent-primary);"
                @click="addLocal(cand.path)"
              >
                {{ cand.registered ? 'Added' : 'Select' }}
              </button>
            </div>
          </div>
          <div
            v-else-if="scannedOnce && !busy"
            class="rounded border border-dashed px-4 py-5 text-center text-[12px]"
            style="border-color: var(--gs-border-default); color: var(--gs-text-muted);"
          >
            No git repositories found under that directory. Verify the path or switch to Local Folder.
          </div>
        </template>

        <template v-else>
          <label class="block space-y-1">
            <span class="text-[12px] font-medium" style="color: var(--gs-text-secondary);">Git URL (https/git/ssh)</span>
            <input
              v-model="cloneUrl"
              type="text"
              placeholder="https://github.com/org/repo.git"
              class="w-full rounded border px-3 py-2 text-[13px] font-mono outline-none"
              style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
            />
          </label>
          <label class="block space-y-1">
            <span class="text-[12px] font-medium" style="color: var(--gs-text-secondary);">Target parent directory</span>
            <input
              v-model="cloneTargetDir"
              type="text"
              placeholder="/Users/you/Code"
              class="w-full rounded border px-3 py-2 text-[13px] font-mono outline-none"
              style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
            />
          </label>
          <button
            type="button"
            :disabled="busy || !cloneUrl.trim() || !cloneTargetDir.trim()"
            class="px-4 py-2 rounded-[6px] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
            style="background: var(--gs-accent-primary); color: #0D0F12;"
            @click="runClone"
          >
            {{ busy ? 'Cloning…' : 'Clone & Detect Stack' }}
          </button>
        </template>
      </div>
    </div>

    <!-- Step 2: Stack Auto-Detection Preview + Trust Hash Approval -->
    <div
      v-else
      class="rounded-[8px] border p-5 space-y-5"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-default);"
    >
      <div class="flex items-center justify-between">
        <div>
          <h2 class="text-[16px] font-semibold" style="color: var(--gs-text-primary);">{{ addedRepo.name }}</h2>
          <p class="text-[11.5px] font-mono" style="color: var(--gs-text-muted);">{{ addedRepo.path }}</p>
        </div>
        <span class="text-[11px] font-mono px-2 py-0.5 rounded" style="background: var(--gs-bg-subtle); color: var(--gs-text-secondary);">
          branch: {{ addedRepo.defaultBranch }}
        </span>
      </div>

      <div class="grid grid-cols-2 gap-4 text-[12.5px]">
        <div class="rounded border p-3" style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);">
          <div class="text-[11px] uppercase tracking-wider mb-1" style="color: var(--gs-text-muted);">Detected Languages</div>
          <div style="color: var(--gs-text-primary);">
            {{ addedRepo.stack.languages.join(', ') || 'None detected' }}
          </div>
        </div>
        <div class="rounded border p-3" style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);">
          <div class="text-[11px] uppercase tracking-wider mb-1" style="color: var(--gs-text-muted);">Frameworks</div>
          <div style="color: var(--gs-text-primary);">
            {{ addedRepo.stack.frameworks.join(', ') || 'None detected' }}
          </div>
        </div>
      </div>

      <div class="rounded border p-3 space-y-1.5" style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);">
        <div class="text-[11px] uppercase tracking-wider" style="color: var(--gs-text-muted);">Proposed Safe Commands (argv[])</div>
        <div
          v-for="(argv, key) in addedRepo.stack.proposedCommands"
          :key="key"
          class="font-mono text-[12px]"
          style="color: var(--gs-text-secondary);"
        >
          <span style="color: var(--gs-accent-primary);">{{ key }}:</span> {{ argv.join(' ') }}
        </div>
      </div>

      <!-- Trust Hash Card -->
      <div
        v-if="addedRepo.trustStatus?.quarantined"
        class="rounded-[8px] border p-4 space-y-2"
        style="background: rgba(212, 148, 58, 0.08); border-color: var(--gs-warning);"
      >
        <div class="text-[12.5px] font-semibold" style="color: var(--gs-warning);">
          .gridstone.json executable fields quarantined
        </div>
        <p class="text-[12px]" style="color: var(--gs-text-secondary);">
          Fields: <span class="font-mono">{{ addedRepo.trustStatus.quarantinedFields.join(', ') }}</span>
        </p>
        <p class="text-[11px] font-mono break-all" style="color: var(--gs-text-muted);">
          SHA-256: {{ addedRepo.trustStatus.localHash }}
        </p>
        <label class="flex items-center gap-2 pt-1 text-[12.5px] cursor-pointer" style="color: var(--gs-text-primary);">
          <input v-model="approveTrust" type="checkbox" />
          <span>Approve this Trust Hash and enable repo-local executable fields</span>
        </label>
      </div>

      <div class="flex justify-end gap-2">
        <button
          type="button"
          class="px-3 py-1.5 rounded-[6px] border text-[12px] cursor-pointer"
          style="border-color: var(--gs-border-default); color: var(--gs-text-secondary);"
          @click="addedRepo = null"
        >
          Back
        </button>
        <button
          type="button"
          :disabled="busy"
          class="px-4 py-1.5 rounded-[6px] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
          style="background: var(--gs-accent-primary); color: #0D0F12;"
          @click="finalizeSave"
        >
          Save Repository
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
  </div>
</template>

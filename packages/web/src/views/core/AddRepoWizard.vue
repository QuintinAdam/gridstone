<script setup lang="ts">
import { computed, ref } from 'vue';
import { type RepoPreviewResponse, type ScanCandidate, apiClient } from '../../api/client';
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
const previewRepo = ref<(RepoPreviewResponse & { id?: string; persisted: boolean }) | null>(null);
const approveTrust = ref(true);
const busy = ref(false);
const error = ref<string | null>(null);
const quickScanDirs = ['~/Code', '~/Projects', '~/Developer'] as const;

const desktopBridge = computed(() =>
  typeof window !== 'undefined' ? window.gridstoneDesktop : undefined,
);
const canBrowseFolder = computed(() => Boolean(desktopBridge.value?.pickDirectory));

async function browseFolder(target: 'local' | 'scan' | 'clone'): Promise<void> {
  const picker = desktopBridge.value?.pickDirectory;
  if (!picker) return;
  try {
    const picked = await picker();
    if (!picked) return;
    if (target === 'local') {
      localPath.value = picked;
    } else if (target === 'scan') {
      scanParentDir.value = picked;
      void runScan();
    } else {
      cloneTargetDir.value = picked;
    }
  } catch (err) {
    error.value = (err as Error).message;
  }
}

function quickScan(dir: string): void {
  scanParentDir.value = dir;
  void runScan();
}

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

async function inspectLocal(repoPath: string): Promise<void> {
  if (!repoPath.trim()) return;
  busy.value = true;
  error.value = null;
  try {
    const res = await apiClient.previewRepo(repoPath.trim());
    previewRepo.value = { ...res, persisted: false };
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
    previewRepo.value = {
      id: res.repo.id,
      name: res.repo.name,
      path: res.repo.path,
      defaultBranch: res.repo.defaultBranch,
      stack: res.repo.stack,
      trustStatus: res.trustStatus,
      persisted: true,
    };
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}

async function finalizeSave(): Promise<void> {
  if (!previewRepo.value) return;
  busy.value = true;
  error.value = null;
  try {
    let savedId = previewRepo.value.id;
    let trustStatus = previewRepo.value.trustStatus;
    if (!previewRepo.value.persisted || !savedId) {
      const res = await apiClient.addRepo({
        path: previewRepo.value.path,
        name: previewRepo.value.name,
        defaultBranch: previewRepo.value.defaultBranch,
      });
      savedId = res.repo.id;
      trustStatus = res.trustStatus;
    }
    if (trustStatus?.quarantined && approveTrust.value && trustStatus.localHash) {
      await apiClient.trustRepo(savedId, trustStatus.localHash);
    }
    await store.refreshRepos();
    emit('done', savedId);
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
    <div v-if="!previewRepo" class="space-y-4">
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
            <div class="flex gap-2">
              <input
                v-model="localPath"
                type="text"
                placeholder="~/Code/my-repo"
                class="flex-1 rounded border px-3 py-2 text-[13px] font-mono outline-none"
                style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
                @keydown.enter="inspectLocal(localPath)"
              />
              <button
                v-if="canBrowseFolder"
                type="button"
                :disabled="busy"
                class="px-3 py-2 rounded-[6px] border text-[12px] font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
                style="border-color: var(--gs-border-default); color: var(--gs-text-primary); background: var(--gs-bg-elevated);"
                @click="browseFolder('local')"
              >
                Browse Folder…
              </button>
            </div>
          </label>
          <button
            type="button"
            :disabled="busy || !localPath.trim()"
            class="px-4 py-2 rounded-[6px] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
            style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
            @click="inspectLocal(localPath)"
          >
            {{ busy ? 'Inspecting…' : 'Detect Stack & Preview' }}
          </button>
        </template>

        <template v-else-if="mode === 'scan'">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-[11px]" style="color: var(--gs-text-muted);">Quick scan:</span>
            <button
              v-for="dir in quickScanDirs"
              :key="dir"
              type="button"
              :disabled="busy"
              class="px-2 py-0.5 rounded-full border font-mono text-[11px] cursor-pointer disabled:opacity-50 hover:opacity-90"
              :style="
                scanParentDir === dir
                  ? 'background: var(--gs-accent-tint); border-color: var(--gs-accent-primary); color: var(--gs-accent-primary);'
                  : 'background: var(--gs-bg-elevated); border-color: var(--gs-border-default); color: var(--gs-text-secondary);'
              "
              @click="quickScan(dir)"
            >
              {{ dir }}
            </button>
          </div>
          <div class="flex gap-2">
            <input
              v-model="scanParentDir"
              type="text"
              placeholder="~/Code"
              class="flex-1 rounded border px-3 py-2 text-[13px] font-mono outline-none"
              style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
              @keydown.enter="runScan"
            />
            <button
              v-if="canBrowseFolder"
              type="button"
              :disabled="busy"
              class="px-3 py-2 rounded-[6px] border text-[12px] font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
              style="border-color: var(--gs-border-default); color: var(--gs-text-primary); background: var(--gs-bg-elevated);"
              @click="browseFolder('scan')"
            >
              Browse Folder…
            </button>
            <button
              type="button"
              :disabled="busy || !scanParentDir.trim()"
              class="px-4 py-2 rounded-[6px] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
              style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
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
                @click="inspectLocal(cand.path)"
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
              @keydown.enter="runClone"
            />
          </label>
          <label class="block space-y-1">
            <span class="text-[12px] font-medium" style="color: var(--gs-text-secondary);">Target parent directory</span>
            <div class="flex gap-2">
              <input
                v-model="cloneTargetDir"
                type="text"
                placeholder="~/Code"
                class="flex-1 rounded border px-3 py-2 text-[13px] font-mono outline-none"
                style="background: var(--gs-bg-canvas); border-color: var(--gs-border-default); color: var(--gs-text-primary);"
                @keydown.enter="runClone"
              />
              <button
                v-if="canBrowseFolder"
                type="button"
                :disabled="busy"
                class="px-3 py-2 rounded-[6px] border text-[12px] font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
                style="border-color: var(--gs-border-default); color: var(--gs-text-primary); background: var(--gs-bg-elevated);"
                @click="browseFolder('clone')"
              >
                Browse Folder…
              </button>
            </div>
          </label>
          <button
            type="button"
            :disabled="busy || !cloneUrl.trim() || !cloneTargetDir.trim()"
            class="px-4 py-2 rounded-[6px] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
            style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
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
          <h2 class="text-[16px] font-semibold" style="color: var(--gs-text-primary);">{{ previewRepo.name }}</h2>
          <p class="text-[11.5px] font-mono" style="color: var(--gs-text-muted);">{{ previewRepo.path }}</p>
        </div>
        <span class="text-[11px] font-mono px-2 py-0.5 rounded" style="background: var(--gs-bg-subtle); color: var(--gs-text-secondary);">
          branch: {{ previewRepo.defaultBranch }}
        </span>
      </div>

      <div class="grid grid-cols-2 gap-4 text-[12.5px]">
        <div class="rounded border p-3" style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);">
          <div class="text-[11px] uppercase tracking-wider mb-1" style="color: var(--gs-text-muted);">Detected Languages</div>
          <div style="color: var(--gs-text-primary);">
            {{ previewRepo.stack.languages.join(', ') || 'None detected' }}
          </div>
        </div>
        <div class="rounded border p-3" style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);">
          <div class="text-[11px] uppercase tracking-wider mb-1" style="color: var(--gs-text-muted);">Frameworks</div>
          <div style="color: var(--gs-text-primary);">
            {{ previewRepo.stack.frameworks.join(', ') || 'None detected' }}
          </div>
        </div>
      </div>

      <div class="rounded border p-3 space-y-1.5" style="background: var(--gs-bg-elevated); border-color: var(--gs-border-subtle);">
        <div class="text-[11px] uppercase tracking-wider" style="color: var(--gs-text-muted);">Proposed Safe Commands (argv[])</div>
        <div
          v-for="(argv, key) in previewRepo.stack.proposedCommands"
          :key="key"
          class="font-mono text-[12px]"
          style="color: var(--gs-text-secondary);"
        >
          <span style="color: var(--gs-accent-primary);">{{ key }}:</span> {{ argv.join(' ') }}
        </div>
      </div>

      <!-- Trust Hash Card -->
      <div
        v-if="previewRepo.trustStatus?.quarantined"
        class="rounded-[8px] border p-4 space-y-2"
        style="background: rgba(212, 148, 58, 0.08); border-color: var(--gs-warning);"
      >
        <div class="text-[12.5px] font-semibold" style="color: var(--gs-warning);">
          .gridstone.json executable fields quarantined
        </div>
        <p class="text-[12px]" style="color: var(--gs-text-secondary);">
          Fields: <span class="font-mono">{{ previewRepo.trustStatus.quarantinedFields.join(', ') }}</span>
        </p>
        <p class="text-[11px] font-mono break-all" style="color: var(--gs-text-muted);">
          SHA-256: {{ previewRepo.trustStatus.localHash }}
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
          @click="previewRepo = null"
        >
          Back
        </button>
        <button
          type="button"
          :disabled="busy"
          class="px-4 py-1.5 rounded-[6px] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
          style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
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

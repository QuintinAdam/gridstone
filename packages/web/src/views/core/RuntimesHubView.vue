<script setup lang="ts">
import type { HealthPingResult, RuntimeId } from '@gridstone/core';
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { apiClient } from '../../api/client';
import { useGridstoneStore } from '../../stores/gridstone';

const store = useGridstoneStore();
const scanning = ref(false);
const doctorError = ref<string | null>(null);
const pingResults = reactive<Record<string, HealthPingResult>>({});
const latestPingMode = reactive<Record<string, 'control_plane' | 'minimal_inference'>>({});
const pingErrors = reactive<Record<string, string>>({});
const pingBusy = reactive<Record<string, boolean>>({});
const loginBusy = reactive<Record<string, boolean>>({});
const loginNotice = reactive<Record<string, string>>({});
const copiedId = ref<string | null>(null);
let lastAutoRefreshAt = 0;

const desktopBridge = computed(() =>
  typeof window !== 'undefined' ? window.gridstoneDesktop : undefined,
);
const canOpenTerminal = computed(() => Boolean(desktopBridge.value?.openRuntimeLogin));

async function runDoctorScan(): Promise<void> {
  if (scanning.value) return;
  scanning.value = true;
  doctorError.value = null;
  lastAutoRefreshAt = Date.now();
  try {
    await store.refreshDoctor(false);
  } catch (err) {
    doctorError.value = (err as Error).message;
  } finally {
    scanning.value = false;
  }
}

function handleWindowFocus(): void {
  if (Date.now() - lastAutoRefreshAt < 1500) return;
  void runDoctorScan();
}

onMounted(() => {
  if (!store.doctorReport) void runDoctorScan();
  window.addEventListener('focus', handleWindowFocus);
});

onBeforeUnmount(() => {
  window.removeEventListener('focus', handleWindowFocus);
});

async function openSignInTerminal(id: RuntimeId): Promise<void> {
  const opener = desktopBridge.value?.openRuntimeLogin;
  if (!opener) return;
  loginBusy[id] = true;
  delete pingErrors[id];
  delete loginNotice[id];
  try {
    const res = await opener(id);
    if (!res.launched) {
      if (res.copied) {
        copiedId.value = id;
        loginNotice[id] =
          res.message ?? `Copied login command${res.command ? `: ${res.command}` : ''} to clipboard.`;
        setTimeout(() => {
          if (copiedId.value === id) copiedId.value = null;
        }, 1800);
      } else if (res.error) {
        pingErrors[id] = res.error;
      } else {
        pingErrors[id] = 'Could not launch terminal.';
      }
    }
  } catch (err) {
    pingErrors[id] = (err as Error).message;
  } finally {
    loginBusy[id] = false;
  }
}

async function ping(id: RuntimeId, mode: 'control_plane' | 'minimal_inference'): Promise<void> {
  pingBusy[`${id}:${mode}`] = true;
  delete pingErrors[id];
  try {
    pingResults[`${id}:${mode}`] = await apiClient.pingRuntime(id, mode);
    latestPingMode[id] = mode;
  } catch (err) {
    pingErrors[id] = (err as Error).message;
  } finally {
    pingBusy[`${id}:${mode}`] = false;
  }
}

function getLatestPingResult(id: RuntimeId): HealthPingResult | null {
  const mode = latestPingMode[id];
  if (mode && pingResults[`${id}:${mode}`]) {
    return pingResults[`${id}:${mode}`]!;
  }
  return pingResults[`${id}:minimal_inference`] ?? pingResults[`${id}:control_plane`] ?? null;
}

async function copyCmd(id: string, cmd: readonly string[]): Promise<void> {
  delete pingErrors[id];
  try {
    await navigator.clipboard.writeText(cmd.join(' '));
    copiedId.value = id;
    loginNotice[id] = 'Login command copied to clipboard.';
    setTimeout(() => {
      if (copiedId.value === id) copiedId.value = null;
    }, 1500);
  } catch {
    pingErrors[id] = 'Clipboard access failed. Copy the command above manually.';
  }
}

function authBadgeColor(state: string): string {
  if (state === 'authenticated') return 'var(--gs-success)';
  if (state === 'not_installed' || state === 'daemon_stopped') return 'var(--gs-text-muted)';
  if (state === 'expired' || state === 'unauthenticated') return 'var(--gs-warning)';
  return 'var(--gs-danger)';
}

function getDoctorEntry(id: RuntimeId) {
  return store.doctorReport?.runtimes.find((r) => r.runtimeId === id) ?? null;
}
</script>

<template>
  <div class="p-6 max-w-5xl mx-auto space-y-5">
    <div class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-[20px] font-semibold" style="color: var(--gs-text-primary); font-family: var(--gs-font-display);">
          Runtimes &amp; Sign-In Hub
        </h1>
        <p class="text-[12.5px]" style="color: var(--gs-text-muted);">
          Read-only probes across all 9 supported runtimes. Credentials are never printed or read directly.
        </p>
      </div>
      <button
        type="button"
        :disabled="scanning"
        class="px-3.5 py-1.5 rounded-[6px] text-[12px] font-semibold cursor-pointer disabled:opacity-50"
        style="background: var(--gs-accent-primary); color: var(--gs-text-on-accent);"
        @click="runDoctorScan"
      >
        {{ scanning ? 'Scanning…' : 'Run Doctor Probe' }}
      </button>
    </div>

    <div
      v-if="doctorError"
      role="alert"
      class="flex items-center justify-between gap-2 rounded-[6px] border px-3 py-2 text-[12px]"
      style="background: rgba(214, 90, 95, 0.12); border-color: var(--gs-danger); color: var(--gs-danger);"
    >
      <span>Doctor probe failed: {{ doctorError }}</span>
      <button
        type="button"
        class="text-[11px] px-1.5 py-0.5 rounded cursor-pointer hover:opacity-80 shrink-0"
        aria-label="Dismiss doctor error"
        @click="doctorError = null"
      >
        ✕
      </button>
    </div>

    <div
      v-if="store.runtimes.length === 0"
      class="rounded-[8px] border border-dashed p-8 text-center text-[12.5px]"
      style="border-color: var(--gs-border-default); color: var(--gs-text-muted);"
    >
      No runtimes registered yet. Run a Doctor Probe after starting the daemon.
    </div>

    <div v-else class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      <div
        v-for="rt in store.runtimes"
        :key="rt.id"
        class="rounded-[8px] border p-4 flex flex-col gap-3"
        style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
      >
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="text-[13.5px] font-semibold" style="color: var(--gs-text-primary);">
              {{ rt.capabilities.displayName }}
            </div>
            <div class="text-[11px] font-mono" style="color: var(--gs-text-muted);">
              {{ rt.id }}
              <span v-if="getDoctorEntry(rt.id)?.auth.version">
                · v{{ getDoctorEntry(rt.id)?.auth.version }}
              </span>
            </div>
          </div>

          <span
            v-if="rt.capabilities.supportsIronmanMode"
            class="text-[10px] px-1.5 py-0.5 rounded font-medium"
            style="background: var(--gs-accent-tint); color: var(--gs-accent-primary); border: 1px solid var(--gs-border-gold);"
          >
            {{ store.stealthMode ? 'Local-Only' : 'Ironman' }}
          </span>
        </div>

        <!-- Auth status -->
        <div v-if="getDoctorEntry(rt.id)" class="space-y-1 text-[12px]">
          <div class="flex items-center justify-between">
            <span style="color: var(--gs-text-muted);">State</span>
            <span
              class="font-medium font-mono text-[11.5px]"
              :style="{ color: authBadgeColor(getDoctorEntry(rt.id)?.auth.state ?? 'not_installed') }"
            >
              {{ getDoctorEntry(rt.id)?.auth.state }}
            </span>
          </div>
          <div
            v-if="getDoctorEntry(rt.id)?.auth.accountLabel"
            class="flex items-center justify-between"
          >
            <span style="color: var(--gs-text-muted);">Account</span>
            <span class="font-mono text-[11.5px] truncate ml-2" style="color: var(--gs-text-secondary);">
              {{ getDoctorEntry(rt.id)?.auth.accountLabel }}
            </span>
          </div>

          <!-- Login command -->
          <div
            v-if="getDoctorEntry(rt.id)?.auth.loginCommand?.length"
            class="mt-2 space-y-1.5"
          >
            <div
              class="p-2 rounded border flex items-center justify-between gap-2"
              style="background: var(--gs-bg-canvas); border-color: var(--gs-border-subtle);"
            >
              <code class="text-[11px] font-mono truncate" style="color: var(--gs-text-secondary);">
                {{ getDoctorEntry(rt.id)?.auth.loginCommand?.join(' ') }}
              </code>
              <button
                type="button"
                class="text-[10.5px] shrink-0 cursor-pointer"
                style="color: var(--gs-accent-primary);"
                :aria-label="`Copy login command for ${rt.capabilities.displayName}`"
                @click="copyCmd(rt.id, getDoctorEntry(rt.id)?.auth.loginCommand ?? [])"
              >
                {{ copiedId === rt.id ? 'Copied' : 'Copy' }}
              </button>
            </div>
            <button
              v-if="canOpenTerminal"
              type="button"
              :disabled="loginBusy[rt.id]"
              class="w-full py-1 rounded border text-[11.5px] font-medium cursor-pointer disabled:opacity-50"
              style="background: var(--gs-accent-tint); border-color: var(--gs-border-gold); color: var(--gs-accent-primary);"
              @click="openSignInTerminal(rt.id)"
            >
              {{ loginBusy[rt.id] ? 'Opening Terminal…' : 'Sign In (Terminal)' }}
            </button>
          </div>
        </div>

        <!-- Ping actions -->
        <div class="mt-auto pt-2 border-t flex items-center gap-2" style="border-color: var(--gs-border-subtle);">
          <button
            type="button"
            :disabled="pingBusy[`${rt.id}:control_plane`]"
            class="flex-1 py-1 rounded border text-[11.5px] cursor-pointer disabled:opacity-50"
            style="border-color: var(--gs-border-default); color: var(--gs-text-secondary);"
            @click="ping(rt.id, 'control_plane')"
          >
            Ping ($0)
          </button>
          <button
            type="button"
            :disabled="pingBusy[`${rt.id}:minimal_inference`]"
            class="flex-1 py-1 rounded border text-[11.5px] cursor-pointer disabled:opacity-50"
            style="border-color: var(--gs-border-default); color: var(--gs-text-secondary);"
            @click="ping(rt.id, 'minimal_inference')"
          >
            Smoke Test
          </button>
        </div>

        <div
          v-if="loginNotice[rt.id]"
          class="text-[11px] font-mono"
          style="color: var(--gs-success);"
        >
          {{ loginNotice[rt.id] }}
        </div>
        <div
          v-if="pingErrors[rt.id]"
          role="alert"
          class="text-[11px] font-mono"
          style="color: var(--gs-danger);"
        >
          {{ pingErrors[rt.id] }}
        </div>
        <div
          v-else-if="getLatestPingResult(rt.id)"
          class="text-[11px] font-mono"
          :style="{
            color: getLatestPingResult(rt.id)?.ok
              ? 'var(--gs-success)'
              : 'var(--gs-danger)',
          }"
        >
          {{
            getLatestPingResult(rt.id)?.ok
              ? `OK · ${getLatestPingResult(rt.id)?.latencyMs}ms`
              : getLatestPingResult(rt.id)?.errorMessage ?? 'Ping failed'
          }}
        </div>
      </div>
    </div>
  </div>
</template>

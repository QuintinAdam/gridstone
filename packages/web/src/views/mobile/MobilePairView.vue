<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { GridstoneMark } from '../../icons';
import { DEVICE_TOKEN_STORAGE_KEY } from './types';

const props = withDefaults(
  defineProps<{
    deviceName?: string;
    redirectTo?: string;
  }>(),
  {
    deviceName: 'Mobile Browser',
    redirectTo: '/m/',
  },
);

const emit = defineEmits<{
  paired: [token: string];
  error: [message: string];
}>();

const status = ref<'idle' | 'exchanging' | 'success' | 'error'>('idle');
const message = ref('Reading pairing code from link...');
const manualCode = ref('');

function readCodeFromHash(): string | null {
  if (typeof window === 'undefined') return null;
  const rawHash = window.location.hash.replace(/^#/, '');
  if (!rawHash) return null;
  const params = new URLSearchParams(rawHash);
  const code = params.get('code');
  return code && code.trim().length > 0 ? code.trim() : null;
}

function clearHashFragment(): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

async function exchangeCode(code: string) {
  const trimmed = code.trim();
  if (!trimmed) {
    status.value = 'error';
    message.value = 'Missing pairing code. Scan a fresh QR code from your desktop.';
    return;
  }

  status.value = 'exchanging';
  message.value = 'Verifying pairing code with Gridstone server...';

  try {
    const res = await fetch('/api/pair/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: trimmed,
        deviceName: props.deviceName,
      }),
    });

    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error ?? `Pairing failed (HTTP ${res.status})`);
    }

    const data = (await res.json()) as { token?: string };
    if (!data.token) {
      throw new Error('Server did not return a device bearer token.');
    }

    // Store bearer token in localStorage and scrub code fragment from URL bar
    try {
      window.localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, data.token);
    } catch {
      // Ignore storage access errors in private browsing
    }
    clearHashFragment();

    status.value = 'success';
    message.value = 'Device paired. Redirecting...';
    emit('paired', data.token);

    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        window.location.replace(props.redirectTo);
      }, 400);
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unable to complete pairing.';
    status.value = 'error';
    message.value = detail;
    emit('error', detail);
  }
}

onMounted(() => {
  const code = readCodeFromHash();
  if (code) {
    void exchangeCode(code);
  } else {
    status.value = 'idle';
    message.value = 'Enter the pairing code or scan the QR code shown on desktop.';
  }
});
</script>

<template>
  <main
    class="min-h-[100dvh] flex items-center justify-center p-6"
    style="
      background-color: var(--gs-bg-canvas);
      color: var(--gs-text-primary);
    "
  >
    <div
      class="w-full max-w-sm rounded-[10px] border p-6 space-y-5 text-center"
      style="
        background-color: var(--gs-bg-surface);
        border-color: var(--gs-border-default);
      "
    >
      <div class="flex flex-col items-center gap-2">
        <GridstoneMark :size="36" />
        <h1 class="text-lg font-semibold tracking-tight">Pair Device</h1>
        <p
          class="text-xs leading-relaxed"
          :style="{
            color:
              status === 'error'
                ? 'var(--gs-danger)'
                : status === 'success'
                  ? 'var(--gs-success)'
                  : 'var(--gs-text-secondary)',
          }"
        >
          {{ message }}
        </p>
      </div>

      <form
        v-if="status === 'idle' || status === 'error'"
        class="space-y-3 text-left"
        @submit.prevent="exchangeCode(manualCode)"
      >
        <div class="space-y-1">
          <label
            for="gs-pair-code"
            class="text-xs font-medium block"
            style="color: var(--gs-text-secondary)"
          >
            Pairing Code
          </label>
          <input
            id="gs-pair-code"
            v-model="manualCode"
            type="text"
            autocomplete="one-time-code"
            class="w-full min-h-[44px] rounded-md border px-3 text-sm tracking-wider"
            style="
              background-color: var(--gs-bg-canvas);
              border-color: var(--gs-border-default);
              color: var(--gs-text-primary);
              font-family: var(--gs-font-mono);
            "
            placeholder="Paste pairing code..."
          />
        </div>

        <button
          type="submit"
          :disabled="!manualCode.trim()"
          class="w-full min-h-[44px] rounded-md border text-sm font-semibold cursor-pointer disabled:opacity-45"
          style="
            background-color: var(--gs-accent-primary);
            border-color: var(--gs-accent-primary);
            color: var(--gs-text-on-accent);
          "
        >
          Connect Device
        </button>
      </form>

      <div
        v-else-if="status === 'exchanging'"
        class="text-xs py-2"
        style="color: var(--gs-text-muted)"
      >
        Establishing secure local session...
      </div>
    </div>
  </main>
</template>

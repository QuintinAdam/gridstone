<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { PairedDevice } from './types';

const props = withDefaults(
  defineProps<{
    open: boolean;
    qrDataUrl?: string | null;
    pairingUrl?: string | null;
    expiresInSec?: number;
    devices?: readonly PairedDevice[];
    loading?: boolean;
    error?: string | null;
    scope?: 'mobile' | 'readonly';
  }>(),
  {
    qrDataUrl: null,
    pairingUrl: null,
    expiresInSec: 60,
    devices: () => [],
    loading: false,
    error: null,
    scope: 'mobile',
  },
);

const emit = defineEmits<{
  close: [];
  refresh: [scope: 'mobile' | 'readonly'];
  revoke: [deviceId: string];
  'update:scope': [scope: 'mobile' | 'readonly'];
}>();

const selectedScope = computed({
  get: () => props.scope,
  set: (value: 'mobile' | 'readonly') => {
    emit('update:scope', value);
    emit('refresh', value);
  },
});

const remainingSec = ref(props.expiresInSec);
const copiedUrl = ref(false);
let countdownTimer: ReturnType<typeof setInterval> | null = null;

function stopCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function startCountdown(seconds: number) {
  stopCountdown();
  remainingSec.value = Math.max(0, Math.floor(seconds));
  if (!props.open || remainingSec.value <= 0) return;
  countdownTimer = setInterval(() => {
    remainingSec.value = Math.max(0, remainingSec.value - 1);
    if (remainingSec.value === 0) {
      stopCountdown();
    }
  }, 1000);
}

watch(
  [() => props.open, () => props.pairingUrl, () => props.expiresInSec],
  ([isOpen, url, secs]) => {
    if (isOpen && url) {
      startCountdown(secs);
    } else {
      stopCountdown();
    }
  },
  { immediate: true },
);

const activeDevices = computed(() => props.devices.filter((d) => !d.revokedAt));

function formatLastUsed(ts: number | null): string {
  if (!ts) return 'Never';
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function copyUrl() {
  if (!props.pairingUrl) return;
  try {
    await navigator.clipboard.writeText(props.pairingUrl);
    copiedUrl.value = true;
    setTimeout(() => {
      copiedUrl.value = false;
    }, 1500);
  } catch {
    // Clipboard unavailable
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.open) {
    emit('close');
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => {
  stopCountdown();
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="props.open"
      class="fixed inset-0 z-50 flex items-center justify-center p-4"
      style="background-color: rgba(0, 0, 0, 0.65)"
      role="dialog"
      aria-modal="true"
      aria-label="Pair Mobile Device"
      @click.self="emit('close')"
    >
      <div
        class="w-full max-w-lg rounded-[10px] border overflow-hidden"
        style="
          background-color: var(--gs-bg-surface);
          border-color: var(--gs-border-default);
          color: var(--gs-text-primary);
          box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5);
        "
      >
        <header
          class="flex items-center justify-between gap-3 px-5 py-4 border-b"
          style="border-color: var(--gs-border-subtle)"
        >
          <div>
            <h2 class="text-base font-semibold tracking-tight">Pair Mobile Device</h2>
            <p class="text-xs mt-0.5" style="color: var(--gs-text-muted)">
              Scan to link your phone over the local network with a scoped bearer token.
            </p>
          </div>
          <button
            type="button"
            class="rounded-md border px-2.5 py-1 text-xs cursor-pointer"
            style="
              border-color: var(--gs-border-default);
              color: var(--gs-text-secondary);
            "
            aria-label="Close pairing dialog"
            @click="emit('close')"
          >
            Esc
          </button>
        </header>

        <div class="p-5 space-y-5">
          <!-- QR Preview & Countdown -->
          <div class="flex flex-col sm:flex-row items-center gap-4">
            <div
              class="w-40 h-40 rounded-lg border flex items-center justify-center p-2 shrink-0"
              style="
                background-color: #ffffff;
                border-color: var(--gs-border-default);
              "
            >
              <img
                v-if="props.qrDataUrl && remainingSec > 0"
                :src="props.qrDataUrl"
                alt="Mobile pairing QR code"
                class="w-full h-full object-contain"
              />
              <div
                v-else-if="props.loading"
                class="text-xs text-center"
                style="color: #4e5259"
              >
                Generating...
              </div>
              <div
                v-else
                class="text-xs text-center space-y-2"
                style="color: #4e5259"
              >
                <div>{{ remainingSec === 0 ? 'Code expired' : 'No QR ready' }}</div>
                <button
                  type="button"
                  class="px-2 py-1 rounded border text-[11px] font-medium cursor-pointer"
                  style="border-color: #845e17; color: #845e17"
                  @click="emit('refresh', selectedScope)"
                >
                  Regenerate
                </button>
              </div>
            </div>

            <div class="flex-1 min-w-0 space-y-2.5 w-full">
              <div class="flex items-center justify-between gap-2 text-xs">
                <label for="gs-pairing-scope" style="color: var(--gs-text-secondary)">Access scope</label>
                <select
                  id="gs-pairing-scope"
                  v-model="selectedScope"
                  class="rounded border px-2 py-1 text-xs"
                  style="
                    background-color: var(--gs-bg-canvas);
                    border-color: var(--gs-border-default);
                    color: var(--gs-text-primary);
                  "
                >
                  <option value="mobile">Mobile (approve &amp; launch)</option>
                  <option value="readonly">Read-only (view only)</option>
                </select>
              </div>

              <div class="flex items-center justify-between text-xs">
                <span style="color: var(--gs-text-secondary)">Pairing code expires in</span>
                <span
                  class="font-semibold tabular-nums"
                  :style="{
                    color: remainingSec <= 10 ? 'var(--gs-danger)' : 'var(--gs-accent-primary)',
                  }"
                >
                  {{ remainingSec }}s
                </span>
              </div>

              <div
                v-if="props.pairingUrl"
                class="rounded border px-2.5 py-2 text-[11px] break-all"
                style="
                  background-color: var(--gs-bg-canvas);
                  border-color: var(--gs-border-subtle);
                  color: var(--gs-text-secondary);
                  font-family: var(--gs-font-mono);
                "
              >
                {{ props.pairingUrl }}
              </div>

              <div
                v-if="props.error"
                role="alert"
                class="text-xs rounded border px-2.5 py-1.5"
                style="
                  border-color: var(--gs-danger);
                  color: var(--gs-danger);
                "
              >
                {{ props.error }}
              </div>

              <div class="flex items-center gap-2">
                <button
                  v-if="props.pairingUrl"
                  type="button"
                  class="px-2.5 py-1 rounded border text-xs font-medium cursor-pointer"
                  style="
                    background-color: var(--gs-bg-elevated);
                    border-color: var(--gs-border-default);
                    color: var(--gs-text-primary);
                  "
                  @click="copyUrl"
                >
                  {{ copiedUrl ? 'Copied URL' : 'Copy URL' }}
                </button>
                <button
                  type="button"
                  class="px-2.5 py-1 rounded border text-xs font-medium cursor-pointer"
                  style="
                    background-color: transparent;
                    border-color: var(--gs-border-default);
                    color: var(--gs-text-secondary);
                  "
                  @click="emit('refresh', selectedScope)"
                >
                  Refresh Code
                </button>
              </div>
            </div>
          </div>

          <!-- Paired Devices List -->
          <div class="space-y-2 pt-3 border-t" style="border-color: var(--gs-border-subtle)">
            <div class="flex items-center justify-between">
              <h3
                class="text-[11px] font-semibold uppercase tracking-wider"
                style="color: var(--gs-text-muted)"
              >
                Paired Devices ({{ activeDevices.length }})
              </h3>
            </div>

            <div
              v-if="activeDevices.length === 0"
              class="text-xs py-3 text-center rounded border border-dashed"
              style="border-color: var(--gs-border-subtle); color: var(--gs-text-muted)"
            >
              No paired devices yet.
            </div>

            <div v-else class="space-y-1.5 max-h-44 overflow-y-auto">
              <div
                v-for="device in activeDevices"
                :key="device.id"
                class="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-xs"
                style="
                  background-color: var(--gs-bg-elevated);
                  border-color: var(--gs-border-subtle);
                "
              >
                <div class="min-w-0">
                  <div class="font-medium truncate">{{ device.deviceName }}</div>
                  <div class="text-[11px] tabular-nums" style="color: var(--gs-text-muted)">
                    {{ device.scope }} · Last used {{ formatLastUsed(device.lastUsedAt) }}
                    <span v-if="device.lastIp"> · {{ device.lastIp }}</span>
                  </div>
                </div>
                <button
                  type="button"
                  class="rounded border px-2 py-1 text-[11px] font-medium cursor-pointer shrink-0"
                  style="
                    border-color: var(--gs-border-subtle);
                    color: var(--gs-danger);
                  "
                  @click="emit('revoke', device.id)"
                >
                  Revoke
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

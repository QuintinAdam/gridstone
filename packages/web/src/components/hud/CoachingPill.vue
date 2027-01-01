<script setup lang="ts">
import { ref } from 'vue';

const props = withDefaults(
  defineProps<{
    tip: string;
    why: string;
    tone?: 'info' | 'warning' | 'gold' | 'success';
    defaultExpanded?: boolean;
    dismissible?: boolean;
  }>(),
  {
    tone: 'gold',
    defaultExpanded: false,
    dismissible: true,
  },
);

const emit = defineEmits<{
  dismiss: [];
}>();

const expanded = ref(props.defaultExpanded);
const dismissed = ref(false);

const TONE_COLOR: Record<typeof props.tone, string> = {
  info: 'var(--gs-info)',
  warning: 'var(--gs-warning)',
  gold: 'var(--gs-accent-primary)',
  success: 'var(--gs-success)',
};

function handleDismiss() {
  dismissed.value = true;
  emit('dismiss');
}
</script>

<template>
  <div
    v-if="!dismissed"
    class="rounded-md border text-xs transition-colors"
    :style="{
      backgroundColor: 'var(--gs-bg-elevated)',
      borderColor: 'var(--gs-border-subtle)',
      color: 'var(--gs-text-primary)',
    }"
    role="note"
  >
    <div class="flex items-center gap-2 px-2.5 py-1.5">
      <span
        class="inline-block w-1.5 h-1.5 rounded-full shrink-0"
        :style="{ backgroundColor: TONE_COLOR[props.tone] }"
        aria-hidden="true"
      />
      <span class="font-medium leading-snug flex-1 min-w-0">
        {{ props.tip }}
      </span>
      <button
        type="button"
        class="text-[11px] font-medium px-1.5 py-0.5 rounded cursor-pointer shrink-0 hover:opacity-85 border"
        style="
          border-color: var(--gs-border-default);
          color: var(--gs-text-secondary);
        "
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        {{ expanded ? 'Hide' : 'Why?' }}
      </button>
      <button
        v-if="props.dismissible"
        type="button"
        class="text-[11px] px-1 rounded cursor-pointer shrink-0 hover:opacity-80"
        style="color: var(--gs-text-muted)"
        aria-label="Dismiss tip"
        @click="handleDismiss"
      >
        ✕
      </button>
    </div>

    <div
      v-if="expanded"
      class="px-3 pb-2.5 pt-1.5 border-t text-[11px] leading-relaxed"
      style="
        border-color: var(--gs-border-subtle);
        color: var(--gs-text-secondary);
      "
    >
      {{ props.why }}
    </div>
  </div>
</template>

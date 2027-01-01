<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { CollectionCategory, CollectionLogItem, CollectionRarity } from '@gridstone/core';
import { t } from '../../i18n/stealth';
import { COLLECTION_CATALOG, COLLECTION_CATEGORIES } from '../../plugins/catalog';

const props = withDefaults(
  defineProps<{
    open: boolean;
    items: readonly CollectionLogItem[];
    stealth?: boolean;
  }>(),
  {
    stealth: false,
  },
);

const emit = defineEmits<{
  close: [];
  openRun: [runId: string];
}>();

const activeCategory = ref<CollectionCategory>('craftsmanship');

const RARITY_STYLES: Record<CollectionRarity, { label: string; color: string }> = {
  common: { label: 'Common', color: 'var(--gs-text-secondary)' },
  uncommon: { label: 'Uncommon', color: 'var(--gs-success)' },
  rare: { label: 'Rare', color: 'var(--gs-info)' },
  epic: { label: 'Epic', color: 'var(--gs-warning)' },
  legendary: { label: 'Legendary', color: 'var(--gs-accent-hover)' },
};

const mergedSlots = computed(() => {
  const byId = new Map(props.items.map((i) => [i.itemId, i]));
  return COLLECTION_CATALOG.map((meta) => {
    const state = byId.get(meta.itemId);
    return {
      ...meta,
      unlockCount: state?.unlockCount ?? 0,
      firstUnlockedAt: state?.firstUnlockedAt ?? null,
      lastUnlockedAt: state?.lastUnlockedAt ?? null,
      evidenceRunId: state?.evidenceRunId ?? null,
      unlocked: (state?.unlockCount ?? 0) > 0,
    };
  });
});

const categoryCounts = computed(() => {
  const counts: Record<CollectionCategory, { unlocked: number; total: number }> = {
    craftsmanship: { unlocked: 0, total: 0 },
    discipline: { unlocked: 0, total: 0 },
    multirepo: { unlocked: 0, total: 0 },
    sovereign: { unlocked: 0, total: 0 },
  };
  for (const slot of mergedSlots.value) {
    counts[slot.category].total += 1;
    if (slot.unlocked) counts[slot.category].unlocked += 1;
  }
  return counts;
});

const totalUnlocked = computed(
  () => mergedSlots.value.filter((s) => s.unlocked).length,
);

const activeSlots = computed(() =>
  mergedSlots.value.filter((slot) => slot.category === activeCategory.value),
);

function formatDate(ts: number | null): string {
  if (!ts) return '';
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.open) {
    emit('close');
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <Teleport to="body">
    <div
      v-if="props.open && !props.stealth"
      class="fixed inset-0 z-50 flex items-center justify-center p-4"
      style="background-color: rgba(0, 0, 0, 0.65)"
      role="dialog"
      aria-modal="true"
      :aria-label="t('hud.collection-log', false)"
      @click.self="emit('close')"
    >
      <div
        class="w-full max-w-2xl rounded-[10px] border overflow-hidden"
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
            <h2
              class="text-base font-semibold tracking-tight"
              style="font-family: var(--gs-font-display)"
            >
              {{ t('hud.collection-log', false) }}
            </h2>
            <p class="text-xs mt-0.5 tabular-nums" style="color: var(--gs-text-muted)">
              {{ totalUnlocked }} / {{ COLLECTION_CATALOG.length }} verified milestones unlocked
            </p>
          </div>
          <button
            type="button"
            class="rounded-md border px-2.5 py-1 text-xs cursor-pointer"
            style="
              border-color: var(--gs-border-default);
              color: var(--gs-text-secondary);
            "
            aria-label="Close Collection Log"
            @click="emit('close')"
          >
            Esc
          </button>
        </header>

        <!-- 4 Category Tabs -->
        <nav
          class="flex flex-wrap gap-1 px-5 pt-3 border-b"
          style="border-color: var(--gs-border-subtle)"
          role="tablist"
        >
          <button
            v-for="cat in COLLECTION_CATEGORIES"
            :key="cat.id"
            type="button"
            role="tab"
            :aria-selected="activeCategory === cat.id"
            class="px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer"
            :style="{
              borderBottomColor:
                activeCategory === cat.id ? 'var(--gs-accent-primary)' : 'transparent',
              color:
                activeCategory === cat.id
                  ? 'var(--gs-text-primary)'
                  : 'var(--gs-text-muted)',
            }"
            @click="activeCategory = cat.id"
          >
            {{ t(cat.key, false) }}
            <span class="ml-1.5 text-[11px] tabular-nums" style="color: var(--gs-text-muted)">
              {{ categoryCounts[cat.id].unlocked }}/{{ categoryCounts[cat.id].total }}
            </span>
          </button>
        </nav>

        <!-- 6 Slots per Category -->
        <div class="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3" role="tabpanel">
          <article
            v-for="slot in activeSlots"
            :key="slot.itemId"
            class="rounded-lg border p-3.5 transition-colors"
            :style="{
              backgroundColor: slot.unlocked ? 'var(--gs-bg-elevated)' : 'var(--gs-bg-canvas)',
              borderColor: slot.unlocked ? 'var(--gs-border-gold)' : 'var(--gs-border-subtle)',
              opacity: slot.unlocked ? 1 : 0.72,
            }"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <h3 class="text-[13px] font-semibold truncate">
                  {{ slot.name }}
                </h3>
                <span
                  class="inline-block text-[10px] font-semibold uppercase tracking-wider mt-0.5"
                  :style="{ color: RARITY_STYLES[slot.rarity].color }"
                >
                  {{ RARITY_STYLES[slot.rarity].label }}
                </span>
              </div>

              <span
                class="rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums border shrink-0"
                :style="{
                  borderColor: slot.unlocked
                    ? 'var(--gs-accent-primary)'
                    : 'var(--gs-border-default)',
                  color: slot.unlocked ? 'var(--gs-accent-hover)' : 'var(--gs-text-muted)',
                }"
              >
                {{ slot.unlocked ? `×${slot.unlockCount}` : 'Locked' }}
              </span>
            </div>

            <p class="text-xs mt-2 leading-relaxed" style="color: var(--gs-text-secondary)">
              {{ slot.description }}
            </p>

            <div
              v-if="slot.unlocked"
              class="flex items-center justify-between gap-2 mt-3 pt-2 border-t text-[11px]"
              style="border-color: var(--gs-border-subtle); color: var(--gs-text-muted)"
            >
              <span class="tabular-nums">{{ formatDate(slot.firstUnlockedAt) }}</span>
              <button
                v-if="slot.evidenceRunId"
                type="button"
                class="underline underline-offset-2 cursor-pointer"
                style="color: var(--gs-accent-primary)"
                @click="emit('openRun', slot.evidenceRunId)"
              >
                Evidence →
              </button>
            </div>
          </article>
        </div>
      </div>
    </div>
  </Teleport>
</template>

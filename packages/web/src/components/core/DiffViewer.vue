<script setup lang="ts">
import { useVirtualizer } from '@tanstack/vue-virtual';
import { type HighlighterCore, createHighlighterCore } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

interface DiffToken {
  content: string;
  color?: string;
}

interface DiffLine {
  index: number;
  raw: string;
  kind: 'add' | 'del' | 'hunk' | 'meta' | 'ctx';
}

const props = withDefaults(
  defineProps<{
    diff: string;
    emptyText?: string;
  }>(),
  {
    emptyText: 'No working-tree diff recorded yet.',
  },
);

const scrollEl = ref<HTMLElement | null>(null);
const highlightedLines = ref<Map<number, DiffToken[]>>(new Map());
const useHighlight = ref(true);
const activeShikiTheme = ref<'vitesse-dark' | 'vitesse-light'>(readShikiTheme());
let themeObserver: MutationObserver | null = null;

function readShikiTheme(): 'vitesse-dark' | 'vitesse-light' {
  if (typeof document === 'undefined') return 'vitesse-dark';
  const root = document.documentElement;
  if (root.getAttribute('data-theme') === 'parchment-light' || root.style.colorScheme === 'light') {
    return 'vitesse-light';
  }
  return 'vitesse-dark';
}

const parsedLines = computed<DiffLine[]>(() => {
  if (!props.diff) return [];
  const rawLines = props.diff.split(/\r?\n/);
  return rawLines.map((raw, index) => {
    let kind: DiffLine['kind'] = 'ctx';
    if (raw.startsWith('diff --git') || raw.startsWith('index ') || raw.startsWith('--- ') || raw.startsWith('+++ ')) {
      kind = 'meta';
    } else if (raw.startsWith('@@')) {
      kind = 'hunk';
    } else if (raw.startsWith('+')) {
      kind = 'add';
    } else if (raw.startsWith('-')) {
      kind = 'del';
    }
    return { index, raw, kind };
  });
});

const stats = computed(() => {
  let additions = 0;
  let deletions = 0;
  for (const line of parsedLines.value) {
    if (line.kind === 'add') additions++;
    else if (line.kind === 'del') deletions++;
  }
  return { additions, deletions };
});

const virtualizerOptions = computed(() => ({
  count: parsedLines.value.length,
  getScrollElement: () => scrollEl.value,
  estimateSize: () => 20,
  overscan: 30,
}));

const virtualizer = useVirtualizer(virtualizerOptions);

let highlighterPromise: Promise<HighlighterCore> | null = null;

async function highlightDiff(): Promise<void> {
  if (!props.diff || parsedLines.value.length > 5000 || !useHighlight.value) {
    highlightedLines.value = new Map();
    return;
  }
  try {
    if (!highlighterPromise) {
      highlighterPromise = createHighlighterCore({
        themes: [
          import('shiki/themes/vitesse-dark.mjs'),
          import('shiki/themes/vitesse-light.mjs'),
        ],
        langs: [import('shiki/langs/diff.mjs')],
        engine: createJavaScriptRegexEngine(),
      });
    }
    const highlighter = await highlighterPromise;
    if (!highlighter) return;
    const { tokens } = highlighter.codeToTokens(props.diff, {
      lang: 'diff',
      theme: activeShikiTheme.value,
    });
    const map = new Map<number, DiffToken[]>();
    for (let i = 0; i < tokens.length; i++) {
      const row = tokens[i];
      if (!row) continue;
      map.set(
        i,
        row.map((t) => ({ content: t.content, color: t.color })),
      );
    }
    highlightedLines.value = map;
  } catch {
    // Graceful fallback to plain mode
    useHighlight.value = false;
    highlightedLines.value = new Map();
  }
}

onMounted(() => {
  activeShikiTheme.value = readShikiTheme();
  void highlightDiff();
  if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    themeObserver = new MutationObserver(() => {
      const next = readShikiTheme();
      if (next !== activeShikiTheme.value) {
        activeShikiTheme.value = next;
      }
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'style'],
    });
  }
});
onBeforeUnmount(() => {
  themeObserver?.disconnect();
  themeObserver = null;
});
watch([() => props.diff, activeShikiTheme], () => void highlightDiff());

function rowBg(kind: DiffLine['kind']): string {
  if (kind === 'add') return 'rgba(62, 155, 110, 0.14)';
  if (kind === 'del') return 'rgba(214, 90, 95, 0.14)';
  if (kind === 'hunk') return 'rgba(106, 150, 196, 0.12)';
  return 'transparent';
}

function rowColor(kind: DiffLine['kind']): string {
  if (kind === 'add') return 'var(--gs-success)';
  if (kind === 'del') return 'var(--gs-danger)';
  if (kind === 'hunk') return 'var(--gs-info)';
  if (kind === 'meta') return 'var(--gs-text-muted)';
  return 'var(--gs-text-primary)';
}
</script>

<template>
  <div
    class="flex flex-col h-full rounded-[8px] border overflow-hidden"
    style="background: var(--gs-bg-canvas); border-color: var(--gs-border-subtle);"
  >
    <div
      class="flex items-center justify-between px-3 py-2 border-b text-[12px]"
      style="background: var(--gs-bg-surface); border-color: var(--gs-border-subtle);"
    >
      <div class="flex items-center gap-3 tabular-nums font-mono">
        <span style="color: var(--gs-text-secondary);">{{ parsedLines.length }} lines</span>
        <span style="color: var(--gs-success);">+{{ stats.additions }}</span>
        <span style="color: var(--gs-danger);">−{{ stats.deletions }}</span>
      </div>
      <button
        type="button"
        class="text-[11px] px-2 py-0.5 rounded border cursor-pointer"
        style="border-color: var(--gs-border-default); color: var(--gs-text-secondary);"
        :aria-pressed="useHighlight"
        aria-label="Toggle diff syntax highlighting"
        @click="useHighlight = !useHighlight; highlightDiff()"
      >
        {{ useHighlight ? 'Syntax: ON' : 'Plain' }}
      </button>
    </div>

    <div ref="scrollEl" class="flex-1 overflow-auto font-mono text-[12px]" style="font-family: var(--gs-font-mono);">
      <div
        v-if="parsedLines.length === 0"
        class="p-6 text-center text-[12px]"
        style="color: var(--gs-text-muted);"
      >
        {{ props.emptyText }}
      </div>
      <div
        v-else
        class="relative w-full"
        :style="{ height: `${virtualizer.getTotalSize()}px` }"
      >
        <div
          v-for="vRow in virtualizer.getVirtualItems()"
          :key="vRow.index"
          class="absolute top-0 left-0 w-full flex items-center gap-2 px-3 leading-[20px] whitespace-pre"
          :style="{
            transform: `translateY(${vRow.start}px)`,
            height: '20px',
            background: rowBg(parsedLines[vRow.index]!.kind),
            color: rowColor(parsedLines[vRow.index]!.kind),
          }"
        >
          <span class="w-10 text-right shrink-0 select-none text-[10.5px] tabular-nums" style="color: var(--gs-text-muted);">
            {{ vRow.index + 1 }}
          </span>
          <span v-if="useHighlight && highlightedLines.has(vRow.index)">
            <span
              v-for="(token, tIdx) in highlightedLines.get(vRow.index)"
              :key="tIdx"
              :style="token.color ? { color: token.color } : undefined"
            >{{ token.content }}</span>
          </span>
          <span v-else>{{ parsedLines[vRow.index]!.raw }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

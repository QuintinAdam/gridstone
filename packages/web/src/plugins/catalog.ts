import type {
  ClueStep,
  CollectionCategory,
  CollectionRarity,
  GridstonePlugin,
  IronmanMode,
  MasteryBracket,
  PluginCategory,
  SkillId,
  SkillProgress,
} from '@gridstone/core';
import { type StealthKey, t } from '../i18n/stealth';

export type { GridstonePlugin, PluginCategory };

export const SKILL_IDS = [
  'architecture',
  'smithing',
  'warding',
  'slayer',
  'alchemy',
  'agility',
  'diplomacy',
  'runecrafting',
] as const satisfies readonly SkillId[];

export const CLUE_STEPS = [
  'observe',
  'hypothesize',
  'gather_evidence',
  'verify_root_cause',
  'recommend_fix',
] as const satisfies readonly ClueStep[];

export const BUILTIN_PLUGINS: readonly GridstonePlugin[] = [
  {
    id: 'xp-drops',
    name: 'XP Drops',
    version: '0.1.0',
    description: 'Subtle floating XP gains earned from verified engineering outcomes.',
    category: 'progression',
    defaultEnabled: true,
    stealthHidden: true,
    permissions: ['ledger:read', 'runs:subscribe', 'ui:toast'],
    defaultSettings: { durationMs: 1200, compact: false },
  },
  {
    id: 'skill-grid-drawer',
    name: 'Skill Grid',
    version: '0.1.0',
    description: '8-skill engineering grid drawer with mastery brackets and progress.',
    category: 'progression',
    defaultEnabled: true,
    stealthHidden: true,
    permissions: ['ledger:read', 'ui:sidebar-panel', 'ui:command-palette'],
    defaultSettings: { showProgressBars: true, showBracket: true },
  },
  {
    id: 'audio-chimes',
    name: 'Audio Chimes',
    version: '0.1.0',
    description: 'Optional subtle audio chimes for level-ups and verified completions.',
    category: 'appearance',
    defaultEnabled: false,
    stealthHidden: true,
    permissions: ['runs:subscribe', 'audio:play'],
    defaultSettings: { volume: 0.35, muted: false },
  },
  {
    id: 'collection-log',
    name: 'Collection Log',
    version: '0.1.0',
    description: '24 verified milestone slots across four engineering categories.',
    category: 'progression',
    defaultEnabled: true,
    stealthHidden: true,
    permissions: ['ledger:read', 'ui:sidebar-panel', 'ui:command-palette'],
    defaultSettings: { hideLockedDescriptions: false },
  },
  {
    id: 'slayer-queue',
    name: 'Slayer Queue',
    stealthName: 'Issue Queue',
    version: '0.1.0',
    description: 'Assigned GitHub issues and aged TODO items with streak multipliers.',
    stealthDescription: 'Assigned GitHub issues and aged TODO items with resolution tracking.',
    category: 'workflow',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['ledger:read', 'git:read', 'github:read', 'ui:sidebar-panel', 'network:egress'],
    defaultSettings: { minTodoAgeDays: 30, autoSyncIssues: false },
  },
  {
    id: 'clue-trails',
    name: 'Clue Trails',
    stealthName: 'Root-Cause Investigation',
    version: '0.1.0',
    description: '5-step read-only diagnostic mode locking edits until root-cause verification.',
    stealthDescription:
      '5-step read-only diagnostic workflow locking edits until root-cause verification.',
    category: 'workflow',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['ledger:read', 'runs:subscribe', 'git:read', 'ui:sidebar-panel'],
    defaultSettings: { requireRootCauseEvidence: true },
  },
  {
    id: 'ironman-badge',
    name: 'Ironman Mode',
    stealthName: 'Local-Only Mode',
    version: '0.1.0',
    description: 'Loopback-only inference barrier enforcing zero remote egress.',
    stealthDescription: 'Loopback-only inference barrier enforcing zero remote egress.',
    category: 'safety',
    defaultEnabled: false,
    stealthHidden: false,
    permissions: ['ledger:read', 'runs:subscribe', 'ui:header-pill'],
    defaultSettings: { strictStreak: false },
  },
  {
    id: 'instructive-coach',
    name: 'Instructive Coach',
    stealthName: 'Engineering Coach',
    version: '0.1.0',
    description: 'Calm inline engineering guidance explaining why each guardrail matters.',
    stealthDescription: 'Calm inline engineering guidance explaining why each guardrail matters.',
    category: 'coaching',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['runs:subscribe', 'ui:toast', 'ui:header-pill'],
    defaultSettings: { expandByDefault: false },
  },
  {
    id: 'cost-watchdog',
    name: 'Cost Watchdog',
    stealthName: 'Budget Monitor',
    version: '0.1.0',
    description: 'Tracks live spend, model tier routing hints, and daily ceilings.',
    stealthDescription: 'Tracks live spend, model tier routing hints, and daily ceilings.',
    category: 'safety',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['ledger:read', 'runs:subscribe', 'ui:header-pill', 'ui:toast'],
    defaultSettings: { warnAtPct: 75, hardCapPct: 100 },
  },
  {
    id: 'drift-radar',
    name: 'Drift Radar',
    stealthName: 'Scope Guard',
    version: '0.1.0',
    description: 'Detects edits outside the approved implementation plan.',
    stealthDescription: 'Detects edits outside the approved implementation plan.',
    category: 'safety',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['runs:subscribe', 'git:read', 'ui:header-pill', 'ui:toast'],
    defaultSettings: { failOn: 'major_drift' },
  },
  {
    id: 'pr-watch-hud',
    name: 'PR Watch HUD',
    stealthName: 'PR & CI Status',
    version: '0.1.0',
    description: 'Monitors pull request checks, review threads, and merge readiness.',
    stealthDescription: 'Monitors PR checks, review threads, and merge readiness.',
    category: 'workflow',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['runs:subscribe', 'github:read', 'ui:sidebar-panel', 'network:egress'],
    defaultSettings: { pollIntervalSec: 60 },
  },
  {
    id: 'keyboard-cadence',
    name: 'Keyboard Cadence',
    stealthName: 'Keyboard Shortcuts',
    version: '0.1.0',
    description: 'Non-intrusive hotkey hints for rapid command-center navigation.',
    stealthDescription: 'Non-intrusive hotkey hints for rapid command-center navigation.',
    category: 'coaching',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['ui:command-palette'],
    defaultSettings: { showHints: true },
  },
] as const;

export const PLUGIN_CATEGORIES: readonly { id: PluginCategory | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'progression', label: 'Progression' },
  { id: 'workflow', label: 'Workflow' },
  { id: 'safety', label: 'Safety' },
  { id: 'coaching', label: 'Coaching' },
  { id: 'appearance', label: 'Appearance' },
];

export function getDefaultEnabledPlugins(): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  for (const plugin of BUILTIN_PLUGINS) {
    map[plugin.id] = plugin.defaultEnabled;
  }
  return map;
}

// ---------------------------------------------------------------------------
// Retro-crisp Web Audio API chime synthesizer (zero external audio files)
// ---------------------------------------------------------------------------

export type ChimeKind = 'xp' | 'levelup' | 'green' | 'alert';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function scheduleStonePing(
  ctx: AudioContext,
  freqHz: number,
  startOffsetSec: number,
  durationSec: number,
  peakGain: number,
  wave: OscillatorType = 'triangle',
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const overtone = ctx.createOscillator();
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();

  // Warm carved-stone lowpass contour
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(4800, freqHz * 3.5), now);
  filter.frequency.exponentialRampToValueAtTime(Math.max(400, freqHz * 1.4), now + durationSec);

  osc.type = wave;
  osc.frequency.setValueAtTime(freqHz, now);

  // Subtle harmonic knock
  overtone.type = 'sine';
  overtone.frequency.setValueAtTime(freqHz * 2.005, now);

  const overtoneGain = ctx.createGain();
  overtoneGain.gain.setValueAtTime(0.18, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(peakGain, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(filter);
  overtone.connect(overtoneGain);
  overtoneGain.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  overtone.start(now);
  osc.stop(now + durationSec + 0.02);
  overtone.stop(now + durationSec + 0.02);
}

export function playChime(
  kind: ChimeKind,
  options: { volume?: number; muted?: boolean } = {},
): void {
  if (options.muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const vol = Math.max(0.02, Math.min(0.6, options.volume ?? 0.2));

  try {
    switch (kind) {
      case 'xp':
        // Single crisp acoustic stone ping (D5)
        scheduleStonePing(ctx, 587.33, 0, 0.14, vol * 0.5, 'sine');
        break;
      case 'green':
        // Calm ascending fifth (D5 -> A5)
        scheduleStonePing(ctx, 587.33, 0, 0.16, vol * 0.45, 'triangle');
        scheduleStonePing(ctx, 880.0, 0.09, 0.24, vol * 0.5, 'sine');
        break;
      case 'levelup':
        // Restrained brass-stone triad arpeggio (D4 -> F#4 -> A4 -> D5)
        scheduleStonePing(ctx, 293.66, 0, 0.22, vol * 0.42, 'triangle');
        scheduleStonePing(ctx, 369.99, 0.09, 0.22, vol * 0.44, 'triangle');
        scheduleStonePing(ctx, 440.0, 0.18, 0.26, vol * 0.48, 'triangle');
        scheduleStonePing(ctx, 587.33, 0.28, 0.52, vol * 0.58, 'sine');
        break;
      case 'alert':
        // Low muted double stone knock (A3 -> F3)
        scheduleStonePing(ctx, 220.0, 0, 0.14, vol * 0.55, 'triangle');
        scheduleStonePing(ctx, 174.61, 0.12, 0.2, vol * 0.45, 'triangle');
        break;
    }
  } catch {
    // Audio playback can fail silently when blocked by autoplay policy
  }
}

// ---------------------------------------------------------------------------
// Browser-safe 1-99 XP curve math (mirrors packages/progression/src/curve.ts)
// ---------------------------------------------------------------------------

export const MAX_LEVEL = 99;
export const MAX_SKILL_XP = 200_000_000;
export const MAX_TOTAL_LEVEL = MAX_LEVEL * SKILL_IDS.length; // 792

export interface MasteryBracketInfo {
  id: MasteryBracket;
  label: string;
  minLevel: number;
  maxLevel: number;
  color: string;
}

export const MASTERY_BRACKETS: readonly MasteryBracketInfo[] = [
  { id: 'bronze', label: 'Bronze', minLevel: 1, maxLevel: 19, color: '#9E7B56' },
  { id: 'iron', label: 'Iron', minLevel: 20, maxLevel: 39, color: '#8E96A0' },
  { id: 'mithril', label: 'Mithril', minLevel: 40, maxLevel: 59, color: '#6A96C4' },
  { id: 'adamant', label: 'Adamant', minLevel: 60, maxLevel: 74, color: '#3E9B6E' },
  { id: 'rune', label: 'Rune', minLevel: 75, maxLevel: 89, color: '#58B4C9' },
  { id: 'masterwork', label: 'Masterwork', minLevel: 90, maxLevel: 99, color: '#C89B3C' },
];

function computeXpForLevel(level: number): number {
  const target = Math.floor(level);
  if (target <= 1) return 0;
  let points = 0;
  for (let l = 1; l < target; l++) {
    points += Math.floor(l + 300 * 2 ** (l / 7));
  }
  return Math.floor(points / 4);
}

const XP_BY_LEVEL: readonly number[] = (() => {
  const table: number[] = [0];
  for (let level = 1; level <= MAX_LEVEL; level++) {
    table[level] = computeXpForLevel(level);
  }
  return table;
})();

export function xpForLevel(level: number): number {
  if (!Number.isFinite(level) || level <= 1) return 0;
  const intLevel = Math.floor(level);
  if (intLevel <= MAX_LEVEL) return XP_BY_LEVEL[intLevel] ?? 0;
  return computeXpForLevel(intLevel);
}

export function levelForXp(xp: number): number {
  if (!Number.isFinite(xp) || xp <= 0) return 1;
  const safeXp = Math.min(Math.floor(xp), MAX_SKILL_XP);
  let low = 1;
  let high = MAX_LEVEL;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if ((XP_BY_LEVEL[mid] ?? 0) <= safeXp) low = mid;
    else high = mid - 1;
  }
  return low;
}

export function getMasteryBracket(level: number): MasteryBracketInfo {
  const clamped = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  return (
    MASTERY_BRACKETS.find((b) => clamped >= b.minLevel && clamped <= b.maxLevel) ??
    MASTERY_BRACKETS[0]!
  );
}

export function progressPctForXp(xp: number): number {
  const safeXp = Math.max(0, Math.min(Math.floor(xp), MAX_SKILL_XP));
  const level = levelForXp(safeXp);
  if (level >= MAX_LEVEL) return 100;
  const floorXp = xpForLevel(level);
  const ceilXp = xpForLevel(level + 1);
  const span = ceilXp - floorXp;
  if (span <= 0) return 100;
  return Math.max(0, Math.min(100, Math.round(((safeXp - floorXp) / span) * 10000) / 100));
}

export function percentOfLevel99(xp: number): number {
  const safeXp = Math.max(0, Math.min(Math.floor(xp), MAX_SKILL_XP));
  const max99 = xpForLevel(MAX_LEVEL);
  return Math.max(0, Math.min(100, Math.round((safeXp / max99) * 10000) / 100));
}

export function slayerStreakMultiplier(streakCount: number): number {
  const n = Math.floor(streakCount);
  if (n <= 0) return 1;
  if (n % 100 === 0) return 10;
  if (n % 50 === 0) return 5;
  if (n % 10 === 0) return 2.5;
  return 1;
}

export const SKILL_TOOLTIPS: Readonly<Record<SkillId, string>> = {
  architecture:
    'Verified via approved plans merged cleanly and completed root-cause investigations.',
  smithing: 'Verified via focused isolated-worktree merges and green pipeline completions.',
  warding: 'Verified via Red→Green test proofs, secret catches, and honored drift breakers.',
  slayer: 'Verified via assigned issues and aged TODO/FIXME items closed through merged PRs.',
  alchemy: 'Verified via economy/local model routing, context compaction, and runs under ceiling.',
  agility: 'Verified via concurrent green worktrees, clean rebases, and linked multi-repo PRs.',
  diplomacy: 'Verified via resolved review threads, first-pass approvals, and clean PR summaries.',
  runecrafting:
    'Verified via validated custom skills, pipelines, hooks, and conformance-tested plugins.',
};

// ---------------------------------------------------------------------------
// 24-Slot Collection Log catalog metadata (4 tabs x 6 slots)
// ---------------------------------------------------------------------------

export interface CollectionSlotMeta {
  itemId: string;
  category: CollectionCategory;
  name: string;
  description: string;
  rarity: CollectionRarity;
}

export const COLLECTION_CATALOG: readonly CollectionSlotMeta[] = [
  // Craftsmanship (6)
  {
    itemId: 'first-stone-laid',
    category: 'craftsmanship',
    name: 'First Stone Laid',
    description: 'Complete your first verified green merge.',
    rarity: 'common',
  },
  {
    itemId: 'first-zero-drift-pr',
    category: 'craftsmanship',
    name: 'First Zero-Drift PR',
    description: 'Merge a pull request with zero unplanned file drift.',
    rarity: 'common',
  },
  {
    itemId: 'ten-green-merges',
    category: 'craftsmanship',
    name: '10 Green Merges',
    description: 'Merge 10 pull requests with green verification checks.',
    rarity: 'uncommon',
  },
  {
    itemId: 'clean-sweep',
    category: 'craftsmanship',
    name: 'Clean Sweep',
    description: 'Pass lint, typecheck, tests, and audit in a single run.',
    rarity: 'rare',
  },
  {
    itemId: 'red-to-green',
    category: 'craftsmanship',
    name: 'Red to Green',
    description: 'Submit a verified failing-test to passing-test proof.',
    rarity: 'common',
  },
  {
    itemId: 'first-pass-counsel',
    category: 'craftsmanship',
    name: 'First-Pass Counsel',
    description: 'Earn a first-pass PR approval without revision cycles.',
    rarity: 'uncommon',
  },
  // Discipline & Safety (6)
  {
    itemId: 'pii-guard-save',
    category: 'discipline',
    name: 'PII Guard Save',
    description: 'Catch and remediate a secret or PII finding before merge.',
    rarity: 'uncommon',
  },
  {
    itemId: 'circuit-breaker-honored',
    category: 'discipline',
    name: 'Circuit Breaker Honored',
    description: 'Respect a drift or budget breaker stop instead of forcing through.',
    rarity: 'common',
  },
  {
    itemId: 'budget-alchemist',
    category: 'discipline',
    name: 'Budget Alchemist',
    description: 'Ship a verified run strictly beneath its budget ceiling.',
    rarity: 'uncommon',
  },
  {
    itemId: 'lean-context',
    category: 'discipline',
    name: 'Lean Context',
    description: 'Compact context below 80% before a green verified completion.',
    rarity: 'common',
  },
  {
    itemId: 'right-sized-tier',
    category: 'discipline',
    name: 'Right-Sized Tier',
    description: 'Use an economy or local model tier for a verified audit or task.',
    rarity: 'uncommon',
  },
  {
    itemId: 'zero-force-etiquette',
    category: 'discipline',
    name: 'Zero-Force Etiquette',
    description: 'Merge a reviewed PR without any post-review force-push.',
    rarity: 'common',
  },
  // Multi-Repo & Flow (6)
  {
    itemId: 'multi-repo-day',
    category: 'multirepo',
    name: 'Multi-Repo Day',
    description: 'Complete verified runs across 2+ repositories in one UTC day.',
    rarity: 'uncommon',
  },
  {
    itemId: 'twin-anvils',
    category: 'multirepo',
    name: 'Twin Anvils',
    description: 'Land 2+ concurrent isolated worktrees with green checks.',
    rarity: 'uncommon',
  },
  {
    itemId: 'linked-bridges',
    category: 'multirepo',
    name: 'Linked Bridges',
    description: 'Merge coordinated pull requests linked across repositories.',
    rarity: 'rare',
  },
  {
    itemId: 'slayer-decade',
    category: 'multirepo',
    name: 'Slayer Decade',
    description: 'Complete 10 verified issue tasks.',
    rarity: 'rare',
  },
  {
    itemId: 'slayer-century',
    category: 'multirepo',
    name: 'Slayer Century',
    description: 'Complete 100 verified issue tasks.',
    rarity: 'epic',
  },
  {
    itemId: 'master-detective',
    category: 'multirepo',
    name: 'Master Detective',
    description: 'Verify root causes across 5 completed investigations.',
    rarity: 'epic',
  },
  // Sovereign & Custom (6)
  {
    itemId: 'ironman-ship',
    category: 'sovereign',
    name: 'Ironman Ship',
    description: 'Complete a verified run with zero remote inference egress.',
    rarity: 'rare',
  },
  {
    itemId: 'hardcore-decade',
    category: 'sovereign',
    name: 'Hardcore Decade',
    description: 'Achieve an unbroken streak of 10 strict local-only runs.',
    rarity: 'epic',
  },
  {
    itemId: 'first-custom-pipeline',
    category: 'sovereign',
    name: 'First Custom Pipeline',
    description: 'Merge a PR executed through a custom pipeline definition.',
    rarity: 'uncommon',
  },
  {
    itemId: 'rune-artisan',
    category: 'sovereign',
    name: 'Rune Artisan',
    description: 'Validate a custom reusable skill across green runs.',
    rarity: 'rare',
  },
  {
    itemId: 'plugin-architect',
    category: 'sovereign',
    name: 'Plugin Architect',
    description: 'Ship a conformance-tested Gridstone plugin.',
    rarity: 'epic',
  },
  {
    itemId: 'halfway-there',
    category: 'sovereign',
    name: 'Halfway There (Lv 92)',
    description: 'Reach threshold 92 in any skill — halfway to 99.',
    rarity: 'legendary',
  },
];

export const COLLECTION_CATEGORIES: readonly { id: CollectionCategory; key: StealthKey }[] = [
  { id: 'craftsmanship', key: 'collection.craftsmanship' },
  { id: 'discipline', key: 'collection.discipline' },
  { id: 'multirepo', key: 'collection.multirepo' },
  { id: 'sovereign', key: 'collection.sovereign' },
];

// ---------------------------------------------------------------------------
// Clue Trail 5-step metadata
// ---------------------------------------------------------------------------

export interface ClueStepInfo {
  step: ClueStep;
  number: number;
  labelKey: StealthKey;
  description: string;
  readOnly: boolean;
}

export const CLUE_STEP_METADATA: readonly ClueStepInfo[] = CLUE_STEPS.map((step, idx) => {
  const descriptions: Record<ClueStep, string> = {
    observe: 'Record the exact failing behavior, logs, and reproduction signal.',
    hypothesize: 'Formulate testable hypotheses ranked by likelihood.',
    gather_evidence: 'Inspect code paths, diffs, and logs without mutating source files.',
    verify_root_cause: 'Confirm the single root cause with reproducible evidence.',
    recommend_fix: 'Draft the minimal fix plan and unlock source edits upon approval.',
  };
  return {
    step,
    number: idx + 1,
    labelKey: `clue.step.${step}` as StealthKey,
    description: descriptions[step],
    readOnly: step !== 'recommend_fix',
  };
});

// ---------------------------------------------------------------------------
// Pure-SVG 520x220 GitHub Profile Skill Card renderer (zero external deps)
// ---------------------------------------------------------------------------

export type SkillCardTheme = 'dark' | 'light' | 'stealth';

export interface SkillCardInput {
  handle: string;
  skills: ReadonlyArray<Pick<SkillProgress, 'skillId' | 'level' | 'xp' | 'progressPct'>>;
  collectionUnlocked?: number;
  collectionTotal?: number;
  ironmanMode?: IronmanMode;
  theme?: SkillCardTheme;
  stealth?: boolean;
}

interface CardPalette {
  bgCanvas: string;
  bgCard: string;
  borderOuter: string;
  borderCell: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  barTrack: string;
  barFill: string;
  gridLine: string;
  hcAccent: string;
}

const CARD_PALETTES: Readonly<Record<SkillCardTheme, CardPalette>> = {
  dark: {
    bgCanvas: '#0D0F12',
    bgCard: '#14171C',
    borderOuter: '#313845',
    borderCell: '#232832',
    textPrimary: '#EDE6D6',
    textSecondary: '#B5AC9B',
    textMuted: '#91897B',
    accent: '#C89B3C',
    barTrack: '#242A33',
    barFill: '#C89B3C',
    gridLine: 'rgba(237,230,214,0.04)',
    hcAccent: '#D65A5F',
  },
  light: {
    bgCanvas: '#F6F2E9',
    bgCard: '#EFE9DC',
    borderOuter: '#C9BFA9',
    borderCell: '#DED6C5',
    textPrimary: '#1A1C1F',
    textSecondary: '#4E5259',
    textMuted: '#62666E',
    accent: '#845E17',
    barTrack: '#E6DFCF',
    barFill: '#845E17',
    gridLine: 'rgba(26,28,31,0.05)',
    hcAccent: '#A62D33',
  },
  stealth: {
    bgCanvas: '#0F1115',
    bgCard: '#171A21',
    borderOuter: '#343B49',
    borderCell: '#242934',
    textPrimary: '#E8ECF2',
    textSecondary: '#A7B0C0',
    textMuted: '#858FA0',
    accent: '#8BA4C8',
    barTrack: '#272C37',
    barFill: '#8BA4C8',
    gridLine: 'rgba(232,236,242,0.04)',
    hcAccent: '#DE6267',
  },
};

const SKILL_ICON_PATHS: Readonly<Record<SkillId, string>> = {
  architecture: 'M4 4h16v4H8v12H4V4zm6 6h10l-10 10V10z',
  smithing: 'M3 10h12l4-2v3l-3 2v4h3v2H5v-2h3v-4L3 10zm13-6l4 2-1.5 3-4-2L16 4z',
  warding: 'M12 3l8 3.5v6c0 4.5-3.4 7.7-8 9-4.6-1.3-8-4.5-8-9v-6L12 3zm-3 9l2.2 2.2L15.5 10',
  slayer: 'M12 2l2.2 7.5H20l-4.5 3L12 22l-3.5-9.5L4 9.5h5.8L12 2z',
  alchemy: 'M9 3h6v2h-1v4.2l5 8.8c.4.8-.1 2-1 2H6c-.9 0-1.4-1.2-1-2l5-8.8V5H9V3zm-1.6 12h9.2',
  agility: 'M6 19V9l-3 3m3-3l3 3m9 7V5l-3 3m3-3l3 3M6 14h12',
  diplomacy: 'M8 5l4 2.5v4.5L8 14.5 4 12V7.5L8 5zm8 4.5l4 2.5v4.5L16 19l-4-2.5V12l4-2.5z',
  runecrafting: 'M6 3h12l2 3v12l-2 3H6l-2-3V6l2-3zm6 4v10m-4-5h8m-4-2l2 2-2 2-2-2 2-2z',
};

const IRONMAN_VISOR_PATH =
  'M12 2l7 4v7c0 4-3 7.2-7 9-4-1.8-7-5-7-9V6l7-4zm-4.5 8h9v2H13v5h-2v-5H7.5v-2z';
const HARDCORE_CREST_PATH = 'M6 4l4 2.5M18 4l-4 2.5';
const GRIDSTONE_MARK_PATH =
  'M12 2l9 5.2v9.6L12 22l-9-5.2V7.2L12 2zm0 4.5v11m-5.5-7.8L12 12.8l5.5-3.1';

function escapeXml(raw: string): string {
  // Strip illegal XML 1.0 control characters before entity escaping
  let sanitized = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if ((code >= 0x20 && code !== 0x7f) || code === 0x09 || code === 0x0a || code === 0x0d) {
      sanitized += raw[i]!;
    }
  }
  return sanitized
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function clampFinite(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function truncateText(raw: string, maxChars: number): string {
  const trimmed = raw.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, Math.max(1, maxChars - 1))}…`;
}

export function renderSkillCardSvg(input: SkillCardInput): string {
  const stealth = Boolean(input.stealth) || input.theme === 'stealth';
  const variant: SkillCardTheme = stealth ? 'stealth' : (input.theme ?? 'dark');
  const palette = CARD_PALETTES[variant];

  const bySkill = new Map(input.skills.map((s) => [s.skillId, s]));
  const orderedSkills = SKILL_IDS.map((skillId) => {
    const entry = bySkill.get(skillId);
    return {
      skillId,
      level: Math.floor(clampFinite(entry?.level, 1, 99, 1)),
      xp: Math.floor(clampFinite(entry?.xp, 0, Number.MAX_SAFE_INTEGER, 0)),
      progressPct: clampFinite(entry?.progressPct, 0, 100, 0),
    };
  });

  const totalLevel = orderedSkills.reduce((sum, s) => sum + s.level, 0);
  const totalXp = orderedSkills.reduce((sum, s) => sum + s.xp, 0);
  const collectionTotal = Math.floor(
    clampFinite(input.collectionTotal, 1, Number.MAX_SAFE_INTEGER, COLLECTION_CATALOG.length),
  );
  const collectionUnlocked = Math.floor(
    clampFinite(input.collectionUnlocked, 0, collectionTotal, 0),
  );
  const ironmanMode: IronmanMode = input.ironmanMode ?? 'none';
  const maxHandleChars = ironmanMode === 'none' ? 34 : 20;
  const handle = escapeXml(truncateText(input.handle.trim() || 'engineer', maxHandleChars));
  const handleClipWidth = ironmanMode === 'none' ? 316 : 206;

  const titleText = escapeXml(t('card.title', stealth));
  const subtitleText = escapeXml(t('card.subtitle', stealth));
  const totalLabel = escapeXml(t('card.total-label', stealth));
  const collectionLabel = escapeXml(t('card.collection-label', stealth));
  const xpLabel = escapeXml(t('card.xp-label', stealth));

  const badgeSvg =
    ironmanMode === 'none'
      ? ''
      : (() => {
          const badgeLabel = escapeXml(
            t(
              ironmanMode === 'hardcore' ? 'card.ironman.hardcore' : 'card.ironman.standard',
              stealth,
            ),
          );
          const stroke = ironmanMode === 'hardcore' ? palette.hcAccent : palette.accent;
          const crest =
            ironmanMode === 'hardcore'
              ? `<path d="${HARDCORE_CREST_PATH}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="square"/>`
              : '';
          return `
    <g transform="translate(274, 16)">
      <rect x="0" y="0" width="98" height="22" rx="4" fill="${palette.bgCanvas}" stroke="${stroke}" stroke-width="1"/>
      <g transform="translate(6, 3) scale(0.67)">
        <path d="${IRONMAN_VISOR_PATH}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="miter"/>
        ${crest}
      </g>
      <text x="27" y="14.5" font-size="9" font-weight="600" letter-spacing="0.06em" fill="${stroke}">${badgeLabel}</text>
    </g>`;
        })();

  const cellWidth = 120;
  const cellHeight = 46;
  const startX = 14;
  const startY = 66;
  const gapX = 6;
  const gapY = 6;

  const skillCellsSvg = orderedSkills
    .map((skill, idx) => {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const x = startX + col * (cellWidth + gapX);
      const y = startY + row * (cellHeight + gapY);
      const rawLabel = t(`skill.${skill.skillId}`, stealth);
      const label = escapeXml(rawLabel);
      const labelFontSize = rawLabel.length > 16 ? '7' : rawLabel.length > 12 ? '8.2' : '9.5';
      const barWidth = 104;
      const fillWidth = Math.max(
        0,
        Math.min(barWidth, Math.round((skill.progressPct / 100) * barWidth)),
      );
      return `
    <g transform="translate(${x}, ${y})">
      <rect x="0" y="0" width="${cellWidth}" height="${cellHeight}" rx="5" fill="${palette.bgCanvas}" stroke="${palette.borderCell}" stroke-width="1"/>
      <g transform="translate(6, 8) scale(0.6)">
        <path d="${SKILL_ICON_PATHS[skill.skillId]}" fill="none" stroke="${palette.accent}" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter"/>
      </g>
      <text x="23" y="19" font-size="${labelFontSize}" font-weight="500" fill="${palette.textSecondary}" clip-path="url(#gs-skill-label-clip)">${label}</text>
      <text x="113" y="21" font-size="12.5" font-weight="700" text-anchor="end" fill="${palette.textPrimary}">${skill.level}</text>
      <rect x="8" y="32" width="${barWidth}" height="4" rx="2" fill="${palette.barTrack}"/>
      <rect x="8" y="32" width="${fillWidth}" height="4" rx="2" fill="${palette.barFill}"/>
    </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="220" viewBox="0 0 520 220" role="img" aria-label="${titleText} — ${handle}">
  <defs>
    <pattern id="gs-grid" width="20" height="20" patternUnits="userSpaceOnUse">
      <path d="M 20 0 L 0 0 0 20" fill="none" stroke="${palette.gridLine}" stroke-width="1"/>
    </pattern>
    <clipPath id="gs-handle-clip">
      <rect x="58" y="14" width="${handleClipWidth}" height="24"/>
    </clipPath>
    <clipPath id="gs-skill-label-clip">
      <rect x="23" y="4" width="72" height="24"/>
    </clipPath>
  </defs>
  <rect x="0" y="0" width="520" height="220" rx="8" fill="${palette.bgCanvas}"/>
  <rect x="0" y="0" width="520" height="220" rx="8" fill="url(#gs-grid)"/>
  <rect x="0.75" y="0.75" width="518.5" height="218.5" rx="7.5" fill="none" stroke="${palette.borderOuter}" stroke-width="1.5"/>
  <rect x="14" y="12" width="492" height="44" rx="6" fill="${palette.bgCard}" stroke="${palette.borderCell}" stroke-width="1"/>
  <g transform="translate(24, 21) scale(1.08)">
    <path d="${GRIDSTONE_MARK_PATH}" fill="none" stroke="${palette.accent}" stroke-width="1.6" stroke-linejoin="miter"/>
  </g>
  <g font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif">
    <text x="58" y="30" font-size="13" font-weight="700" letter-spacing="0.08em" fill="${palette.textPrimary}" clip-path="url(#gs-handle-clip)">${handle}</text>
    <text x="58" y="45" font-size="9" font-weight="500" letter-spacing="0.1em" fill="${palette.textMuted}">${titleText} · ${subtitleText}</text>
    ${badgeSvg}
    <text x="494" y="29" font-size="8.5" font-weight="600" letter-spacing="0.08em" text-anchor="end" fill="${palette.textMuted}">${totalLabel}</text>
    <text x="494" y="47" font-size="15" font-weight="700" text-anchor="end" fill="${palette.accent}">${totalLevel} / ${MAX_TOTAL_LEVEL}</text>
    ${skillCellsSvg}
    <rect x="14" y="172" width="492" height="34" rx="5" fill="${palette.bgCard}" stroke="${palette.borderCell}" stroke-width="1"/>
    <text x="26" y="193" font-size="9.5" font-weight="600" letter-spacing="0.08em" fill="${palette.textMuted}">${collectionLabel}</text>
    <text x="150" y="193" font-size="12" font-weight="700" fill="${palette.textPrimary}">${collectionUnlocked} / ${collectionTotal}</text>
    <text x="372" y="193" font-size="9.5" font-weight="600" letter-spacing="0.08em" text-anchor="end" fill="${palette.textMuted}">${xpLabel}</text>
    <text x="494" y="193" font-size="12" font-weight="700" text-anchor="end" fill="${palette.textPrimary}">${totalXp.toLocaleString('en-US')}</text>
  </g>
</svg>`;
}

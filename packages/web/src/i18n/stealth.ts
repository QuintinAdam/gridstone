import { onScopeDispose, readonly, ref, watch } from 'vue';

export const FORBIDDEN_IN_STEALTH_REGEX =
  /xp\b|slayer|clue trail|ironman|\bquests?\b|collection log|runecraft|warding|smithing|alchemy|level \d+|masterwork|\bbronze\b|\bmithril\b|\badamant\b|\brune\b|\blvl\s+\d+\b|\bboss\b|\bguild\b|bank preset|\bforge\b/i;

export const STEALTH_STORAGE_KEY = 'gridstone:stealth';

export interface StealthEntry {
  default: string;
  stealth: string;
}

export const STEALTH_DICTIONARY = {
  // Presets & workflows
  'preset.full-quest': { default: 'Full Quest', stealth: 'Standard Pipeline' },
  'preset.quick-strike': { default: 'Quick Strike', stealth: 'Focused Task' },
  'preset.slayer-task': { default: 'Slayer Task', stealth: 'Issue Fix' },
  'preset.clue-trail': { default: 'Clue Trail', stealth: 'Root-Cause Investigation' },
  'preset.review-only': { default: 'Review Only', stealth: 'Code Review' },
  'workflow.slayer-queue': { default: 'Slayer Queue', stealth: 'Issue Queue' },
  'workflow.bank-presets': { default: 'Bank Presets', stealth: 'Run Presets' },
  'workflow.forge': { default: 'Forge', stealth: 'Implementation Run' },
  'workflow.warding-check': { default: 'Warding Check', stealth: 'Verification Check' },
  'workflow.guild': { default: 'Guild', stealth: 'Summary' },
  'workflow.profile-card': { default: 'Skill Card', stealth: 'Engineering Summary' },

  // Modes
  'mode.ironman': { default: 'Ironman Mode', stealth: 'Local-Only Mode' },
  'mode.ironman.short': { default: 'Ironman', stealth: 'Local-Only' },
  'mode.ironman.hardcore': {
    default: 'Hardcore Ironman',
    stealth: 'Local-Only (Strict Streak)',
  },
  'mode.ironman.off': { default: 'Off', stealth: 'Standard' },
  'mode.stealth.enable': { default: 'Enable Stealth Mode', stealth: 'Exit Neutral Terminology' },
  'mode.stealth.label': { default: 'RPG View', stealth: 'Neutral View' },

  // 8 Skills
  'skill.architecture': { default: 'Architecture', stealth: 'Planning & Design' },
  'skill.smithing': { default: 'Smithing', stealth: 'Implementation' },
  'skill.warding': { default: 'Warding', stealth: 'Verification & Safety' },
  'skill.slayer': { default: 'Slayer', stealth: 'Issue Resolution' },
  'skill.alchemy': { default: 'Alchemy', stealth: 'Budget & Context' },
  'skill.agility': { default: 'Agility', stealth: 'Parallel Flow' },
  'skill.diplomacy': { default: 'Diplomacy', stealth: 'Code Review' },
  'skill.runecrafting': { default: 'Runecrafting', stealth: 'Automation' },

  // HUD / Progression surfaces
  'hud.xp-drops': { default: 'XP Drops', stealth: 'Activity Log' },
  'hud.skill-grid': { default: 'Skill Grid', stealth: 'Metrics Overview' },
  'hud.total-level': { default: 'Total Level', stealth: 'Composite Score' },
  'hud.collection-log': { default: 'Collection Log', stealth: 'Milestones' },
  'hud.drift-radar': { default: 'Drift Radar', stealth: 'Scope Guard' },
  'hud.alchemy-meter': { default: 'Alchemy Meter', stealth: 'Budget & Model Efficiency' },
  'hud.cost-watchdog': { default: 'Cost Watchdog', stealth: 'Budget Monitor' },
  'hud.pr-watch': { default: 'PR Watch HUD', stealth: 'PR & CI Status' },
  'hud.verified-xp': { default: 'Verified XP', stealth: 'Verified Outcomes' },
  'hud.level-up': { default: 'Level Up', stealth: 'Threshold Reached' },
  'hud.mastery-bracket': { default: 'Mastery Bracket', stealth: 'Maturity Tier' },
  'hud.plugins': { default: 'Plugins', stealth: 'Modules' },
  'hud.stealth-hidden': { default: 'Hidden in Stealth', stealth: 'Hidden in Neutral View' },

  // Plugins
  'plugin.xp-drops.name': { default: 'XP Drops', stealth: 'Outcome Feed' },
  'plugin.xp-drops.desc': {
    default: 'Subtle floating XP gains earned from verified outcomes.',
    stealth: 'Compact feed of verified engineering outcomes.',
  },
  'plugin.skill-grid-drawer.name': { default: 'Skill Grid', stealth: 'Engineering Metrics' },
  'plugin.skill-grid-drawer.desc': {
    default: '8-skill engineering grid drawer with mastery brackets.',
    stealth: 'Summary drawer of eight core engineering quality metrics.',
  },
  'plugin.audio-chimes.name': { default: 'Audio Chimes', stealth: 'Notification Sounds' },
  'plugin.audio-chimes.desc': {
    default: 'Optional subtle audio chimes on level-ups and completions.',
    stealth: 'Optional audio alerts on completed checks and runs.',
  },
  'plugin.collection-log.name': { default: 'Collection Log', stealth: 'Milestone Archive' },
  'plugin.collection-log.desc': {
    default: '24 verified milestone slots across four engineering categories.',
    stealth: '24 verified engineering milestones across four categories.',
  },
  'plugin.slayer-queue.name': { default: 'Slayer Queue', stealth: 'Issue Queue' },
  'plugin.slayer-queue.desc': {
    default: 'Assigned issues and aged TODO items with streak multipliers.',
    stealth: 'Assigned issues and aged TODO items with resolution tracking.',
  },
  'plugin.clue-trails.name': { default: 'Clue Trails', stealth: 'Root-Cause Investigation' },
  'plugin.clue-trails.desc': {
    default: '5-step read-only diagnostic mode unlocked after root-cause proof.',
    stealth: '5-step read-only diagnostic workflow unlocked after root-cause verification.',
  },
  'plugin.ironman-badge.name': { default: 'Ironman Mode', stealth: 'Local-Only Mode' },
  'plugin.ironman-badge.desc': {
    default: 'Loopback-only inference barrier with zero remote egress.',
    stealth: 'Loopback-only inference barrier with zero remote egress.',
  },
  'plugin.instructive-coach.name': { default: 'Instructive Coach', stealth: 'Engineering Coach' },
  'plugin.instructive-coach.desc': {
    default: 'Calm inline tips explaining why each guardrail matters.',
    stealth: 'Calm inline tips explaining why each guardrail matters.',
  },
  'plugin.cost-watchdog.name': { default: 'Cost Watchdog', stealth: 'Budget Monitor' },
  'plugin.cost-watchdog.desc': {
    default: 'Live spend tracking, routing suggestions, and budget ceilings.',
    stealth: 'Live spend tracking, routing suggestions, and budget ceilings.',
  },
  'plugin.drift-radar.name': { default: 'Drift Radar', stealth: 'Scope Guard' },
  'plugin.drift-radar.desc': {
    default: 'Detects edits outside the approved implementation plan.',
    stealth: 'Detects edits outside the approved implementation plan.',
  },
  'plugin.pr-watch-hud.name': { default: 'PR Watch HUD', stealth: 'PR & CI Status' },
  'plugin.pr-watch-hud.desc': {
    default: 'Tracks pull request checks, review threads, and merge readiness.',
    stealth: 'Tracks PR checks, review threads, and merge readiness.',
  },
  'plugin.keyboard-cadence.name': { default: 'Keyboard Cadence', stealth: 'Keyboard Shortcuts' },
  'plugin.keyboard-cadence.desc': {
    default: 'Non-intrusive hotkey hints for rapid navigation.',
    stealth: 'Non-intrusive hotkey hints for rapid navigation.',
  },

  // Clue Trail 5 steps
  'clue.step.observe': { default: 'Observe', stealth: 'Observe' },
  'clue.step.hypothesize': { default: 'Hypothesize', stealth: 'Hypothesize' },
  'clue.step.gather_evidence': { default: 'Gather Evidence', stealth: 'Gather Evidence' },
  'clue.step.verify_root_cause': { default: 'Verify Root Cause', stealth: 'Verify Root Cause' },
  'clue.step.recommend_fix': { default: 'Recommend Fix', stealth: 'Recommend Fix' },
  'clue.locked': {
    default: 'Read-only until Step 5 approval',
    stealth: 'Read-only until Step 5 approval',
  },
  'clue.unlocked': {
    default: 'Edits unlocked — root cause verified',
    stealth: 'Edits unlocked — root cause verified',
  },

  // Slayer controls
  'slayer.defer': { default: 'Defer Task', stealth: 'Defer Issue' },
  'slayer.abandon': { default: 'Abandon Task', stealth: 'Drop Issue' },
  'slayer.launch': { default: 'Launch Fix', stealth: 'Start Fix' },
  'slayer.blocklist': { default: 'Block List', stealth: 'Excluded Filters' },

  // Export card labels
  'card.title': { default: 'GRIDSTONE', stealth: 'GRIDSTONE' },
  'card.subtitle': { default: 'VERIFIED SKILL LEDGER', stealth: 'ENGINEERING SUMMARY' },
  'card.total-label': { default: 'TOTAL LEVEL', stealth: 'SCORE INDEX' },
  'card.collection-label': { default: 'COLLECTION LOG', stealth: 'MILESTONES' },
  'card.xp-label': { default: 'VERIFIED XP', stealth: 'VERIFIED POINTS' },
  'card.ironman.standard': { default: 'IRONMAN', stealth: 'LOCAL-ONLY' },
  'card.ironman.hardcore': { default: 'HC IRONMAN', stealth: 'STRICT LOCAL' },

  // Collection Log categories
  'collection.craftsmanship': { default: 'Craftsmanship', stealth: 'Code Quality' },
  'collection.discipline': { default: 'Discipline & Safety', stealth: 'Safety & Discipline' },
  'collection.multirepo': { default: 'Multi-Repo & Flow', stealth: 'Multi-Repo Delivery' },
  'collection.sovereign': { default: 'Sovereign & Custom', stealth: 'Local & Automation' },

  // Mobile navigation
  'mobile.tab.inbox': { default: 'Inbox', stealth: 'Inbox' },
  'mobile.tab.runs': { default: 'Runs', stealth: 'Runs' },
  'mobile.tab.launch': { default: 'Launch', stealth: 'Launch' },
  'mobile.tab.guild': { default: 'Guild', stealth: 'Summary' },

  // Coaching messages
  'coach.worktree-isolated.pill': {
    default: 'Worktree isolated — main checkout untouched.',
    stealth: 'Worktree isolated — main checkout untouched.',
  },
  'coach.worktree-isolated.why': {
    default:
      'Prevents dirty working-tree collisions and lets parallel tasks run cleanly without stashing your active work.',
    stealth:
      'Prevents dirty working-tree collisions and lets parallel tasks run cleanly without stashing your active work.',
  },
  'coach.context-75.pill': {
    default: 'Context at 75% — compact before next edit.',
    stealth: 'Context at 75% — compact before next edit.',
  },
  'coach.context-75.why': {
    default:
      'Long transcripts dilute attention on invariants and inflate cost quadratically. Compacting distills constraints into a crisp handoff.',
    stealth:
      'Long transcripts dilute attention on invariants and inflate cost quadratically. Compacting distills constraints into a crisp handoff.',
  },
  'coach.model-tier-routing.pill': {
    default: 'Economy/local model recommended for drift check.',
    stealth: 'Economy/local model recommended for scope check.',
  },
  'coach.model-tier-routing.why': {
    default:
      'Diff boundary audits rarely benefit from frontier reasoning. Fast/local models cut spend 70-90% with equal signal.',
    stealth:
      'Diff boundary audits rarely benefit from frontier reasoning. Fast/local models cut spend 70-90% with equal signal.',
  },
  'coach.drift-breaker.pill': {
    default: 'Paused: {count} files touched outside approved plan.',
    stealth: 'Paused: {count} files touched outside approved plan.',
  },
  'coach.drift-breaker.why': {
    default:
      'Unplanned edits across unrelated modules cause regressions and painful reviews. Expand scope intentionally or revert before resuming.',
    stealth:
      'Unplanned edits across unrelated modules cause regressions and painful reviews. Expand scope intentionally or revert before resuming.',
  },
  'coach.clue-lock.pill': {
    default: 'Read-only through Step 4 — verify root cause first.',
    stealth: 'Read-only through Step 4 — verify root cause first.',
  },
  'coach.clue-lock.why': {
    default:
      'Patching before reproducing masks symptoms. Confirm the failing signal first; edits unlock automatically at Step 5.',
    stealth:
      'Patching before reproducing masks symptoms. Confirm the failing signal first; edits unlock automatically at Step 5.',
  },
  'coach.ironman-guard.pill': {
    default: 'Cloud egress blocked — Ironman Mode active.',
    stealth: 'Cloud egress blocked — Local-Only Mode active.',
  },
  'coach.ironman-guard.why': {
    default:
      'Local-Only Mode enforces zero remote inference calls at the runtime proxy. Choose a local Ollama/MLX endpoint or disable the toggle.',
    stealth:
      'Local-Only Mode enforces zero remote inference calls at the runtime proxy. Choose a local Ollama/MLX endpoint or disable the toggle.',
  },
  'coach.xp-verification.pill': {
    default: '+{amount} Warding XP — Verified Red→Green proof.',
    stealth: 'Verified test-first regression check passed.',
  },
  'coach.xp-verification.why': {
    default: 'Earned from verified outcomes only — never from token volume or unverified runs.',
    stealth: 'Recorded from verified checks only — never from token volume or unverified runs.',
  },
} as const satisfies Record<string, StealthEntry>;

export type StealthKey = keyof typeof STEALTH_DICTIONARY;

export function t(
  key: StealthKey,
  stealth = false,
  vars?: Record<string, string | number>,
): string {
  const entry = STEALTH_DICTIONARY[key];
  const template = stealth ? entry.stealth : entry.default;
  if (!vars) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    const replacement = vars[name];
    return replacement !== undefined ? String(replacement) : match;
  });
}

export function isStealthClean(text: string): boolean {
  return !FORBIDDEN_IN_STEALTH_REGEX.test(text);
}

export function findStealthViolations(text: string): string[] {
  const globalRegex = new RegExp(FORBIDDEN_IN_STEALTH_REGEX.source, 'gi');
  return [...text.matchAll(globalRegex)].map((match) => match[0]);
}

export function assertStealthSafe(text: string): void {
  const violations = findStealthViolations(text);
  if (violations.length > 0) {
    throw new Error(`Stealth terminology leak detected: ${violations.join(', ')}`);
  }
}

export function applyStealthAttribute(enabled: boolean): void {
  if (typeof document === 'undefined') return;
  if (enabled) {
    document.documentElement.setAttribute('data-stealth', 'true');
  } else {
    document.documentElement.removeAttribute('data-stealth');
  }
}

function readInitialStealth(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    const param = params.get('stealth');
    if (param === '1' || param === 'true') {
      return true;
    }
    if (param === '0' || param === 'false') {
      return false;
    }
  } catch {
    // Ignore malformed query strings
  }
  try {
    return window.localStorage.getItem(STEALTH_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

// Singleton shared reactive state across all components
const sharedStealth = ref<boolean>(readInitialStealth());
let listenerRefCount = 0;

if (typeof document !== 'undefined') {
  applyStealthAttribute(sharedStealth.value);
}

watch(
  sharedStealth,
  (enabled) => {
    applyStealthAttribute(enabled);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STEALTH_STORAGE_KEY, enabled ? 'true' : 'false');
      } catch {
        // Ignore storage restrictions
      }
    }
  },
  { flush: 'sync' },
);

function handleStealthKeydown(event: KeyboardEvent): void {
  const isMod = event.metaKey || event.ctrlKey;
  if (isMod && event.shiftKey && event.key.toLowerCase() === 's') {
    event.preventDefault();
    sharedStealth.value = !sharedStealth.value;
  }
}

export interface UseStealthModeOptions {
  bindShortcut?: boolean;
}

export function useStealthMode(options: UseStealthModeOptions = {}) {
  const shouldBind = options.bindShortcut ?? true;

  if (shouldBind && typeof window !== 'undefined') {
    if (listenerRefCount === 0) {
      window.addEventListener('keydown', handleStealthKeydown);
    }
    listenerRefCount += 1;

    onScopeDispose(() => {
      listenerRefCount = Math.max(0, listenerRefCount - 1);
      if (listenerRefCount === 0) {
        window.removeEventListener('keydown', handleStealthKeydown);
      }
    });
  }

  function setStealth(enabled: boolean): void {
    sharedStealth.value = enabled;
  }

  function toggleStealth(): boolean {
    sharedStealth.value = !sharedStealth.value;
    return sharedStealth.value;
  }

  function translate(key: StealthKey, vars?: Record<string, string | number>): string {
    return t(key, sharedStealth.value, vars);
  }

  return {
    stealth: readonly(sharedStealth),
    setStealth,
    toggleStealth,
    t: translate,
  };
}

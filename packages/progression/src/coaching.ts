import { type StealthKey, t } from './stealth.js';

export type CoachingSignalId =
  | 'worktree-isolated'
  | 'context-75'
  | 'model-tier-routing'
  | 'drift-breaker'
  | 'clue-lock'
  | 'ironman-guard'
  | 'xp-verification';

export interface CoachingTipDefinition {
  id: CoachingSignalId;
  category: 'workflow' | 'context' | 'budget' | 'safety' | 'progression';
  pillKey: StealthKey;
  whyKey: StealthKey;
  stealthHidden: boolean;
}

export interface RenderedCoachingTip {
  id: CoachingSignalId;
  category: CoachingTipDefinition['category'];
  pill: string;
  why: string;
  stealthHidden: boolean;
}

export const COACHING_CATALOG: readonly CoachingTipDefinition[] = [
  {
    id: 'worktree-isolated',
    category: 'workflow',
    pillKey: 'coach.worktree-isolated.pill',
    whyKey: 'coach.worktree-isolated.why',
    stealthHidden: false,
  },
  {
    id: 'context-75',
    category: 'context',
    pillKey: 'coach.context-75.pill',
    whyKey: 'coach.context-75.why',
    stealthHidden: false,
  },
  {
    id: 'model-tier-routing',
    category: 'budget',
    pillKey: 'coach.model-tier-routing.pill',
    whyKey: 'coach.model-tier-routing.why',
    stealthHidden: false,
  },
  {
    id: 'drift-breaker',
    category: 'safety',
    pillKey: 'coach.drift-breaker.pill',
    whyKey: 'coach.drift-breaker.why',
    stealthHidden: false,
  },
  {
    id: 'clue-lock',
    category: 'workflow',
    pillKey: 'coach.clue-lock.pill',
    whyKey: 'coach.clue-lock.why',
    stealthHidden: false,
  },
  {
    id: 'ironman-guard',
    category: 'safety',
    pillKey: 'coach.ironman-guard.pill',
    whyKey: 'coach.ironman-guard.why',
    stealthHidden: false,
  },
  {
    id: 'xp-verification',
    category: 'progression',
    pillKey: 'coach.xp-verification.pill',
    whyKey: 'coach.xp-verification.why',
    stealthHidden: true,
  },
] as const;

const COACHING_MAP = new Map<CoachingSignalId, CoachingTipDefinition>(
  COACHING_CATALOG.map((tip) => [tip.id, tip]),
);

export interface CoachingOptions {
  stealth?: boolean;
  vars?: Record<string, string | number>;
}

export function getCoachingTip(
  id: CoachingSignalId,
  options: CoachingOptions = {},
): RenderedCoachingTip | null {
  const def = COACHING_MAP.get(id);
  if (!def) return null;
  if (options.stealth && def.stealthHidden) return null;
  return {
    id: def.id,
    category: def.category,
    pill: t(def.pillKey, { stealth: options.stealth, vars: options.vars }),
    why: t(def.whyKey, { stealth: options.stealth, vars: options.vars }),
    stealthHidden: def.stealthHidden,
  };
}

export function getAllCoachingTips(options: CoachingOptions = {}): RenderedCoachingTip[] {
  const tips: RenderedCoachingTip[] = [];
  for (const def of COACHING_CATALOG) {
    if (options.stealth && def.stealthHidden) continue;
    tips.push({
      id: def.id,
      category: def.category,
      pill: t(def.pillKey, { stealth: options.stealth, vars: options.vars }),
      why: t(def.whyKey, { stealth: options.stealth, vars: options.vars }),
      stealthHidden: def.stealthHidden,
    });
  }
  return tips;
}

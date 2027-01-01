import { type MasteryBracket, SKILL_IDS, type SkillId, type SkillProgress } from '@gridstone/core';

export { SKILL_IDS };
export type { MasteryBracket, SkillId, SkillProgress };

export const MAX_LEVEL = 99;
export const MAX_VIRTUAL_LEVEL = 126;
export const MAX_SKILL_XP = 200_000_000;
export const MAX_TOTAL_LEVEL = MAX_LEVEL * SKILL_IDS.length; // 792

export interface MasteryBracketDefinition {
  id: MasteryBracket;
  label: string;
  minLevel: number;
  maxLevel: number;
  standardMultiplier: number;
  runecraftingMultiplier: number;
}

export const MASTERY_BRACKETS: readonly MasteryBracketDefinition[] = [
  {
    id: 'bronze',
    label: 'Bronze',
    minLevel: 1,
    maxLevel: 19,
    standardMultiplier: 1.0,
    runecraftingMultiplier: 1.0,
  },
  {
    id: 'iron',
    label: 'Iron',
    minLevel: 20,
    maxLevel: 39,
    standardMultiplier: 1.5,
    runecraftingMultiplier: 1.25,
  },
  {
    id: 'mithril',
    label: 'Mithril',
    minLevel: 40,
    maxLevel: 59,
    standardMultiplier: 2.5,
    runecraftingMultiplier: 1.75,
  },
  {
    id: 'adamant',
    label: 'Adamant',
    minLevel: 60,
    maxLevel: 74,
    standardMultiplier: 4.5,
    runecraftingMultiplier: 2.5,
  },
  {
    id: 'rune',
    label: 'Rune',
    minLevel: 75,
    maxLevel: 89,
    standardMultiplier: 8.5,
    runecraftingMultiplier: 4.0,
  },
  {
    id: 'masterwork',
    label: 'Masterwork',
    minLevel: 90,
    maxLevel: 99,
    standardMultiplier: 14.0,
    runecraftingMultiplier: 6.0,
  },
] as const;

/**
 * Exact OSRS 1-99 exponential XP formula:
 * XP(L) = floor( (1/4) * sum_{l=1}^{L-1} floor(l + 300 * 2^(l/7)) )
 */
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
  const table: number[] = [0]; // index 0 unused; table[1] = 0
  for (let level = 1; level <= MAX_LEVEL; level++) {
    table[level] = computeXpForLevel(level);
  }
  return table;
})();

export function xpForLevel(level: number): number {
  if (Number.isNaN(level) || level <= 1) return 0;
  if (level === Number.POSITIVE_INFINITY) {
    return computeXpForLevel(MAX_VIRTUAL_LEVEL);
  }
  const intLevel = Math.min(Math.floor(level), MAX_VIRTUAL_LEVEL);
  if (intLevel <= MAX_LEVEL) {
    return XP_BY_LEVEL[intLevel] ?? 0;
  }
  return computeXpForLevel(intLevel);
}

export function levelForXp(xp: number): number {
  if (Number.isNaN(xp) || xp <= 0) return 1;
  if (xp === Number.POSITIVE_INFINITY) return MAX_LEVEL;
  const safeXp = Math.min(Math.floor(xp), MAX_SKILL_XP);
  let low = 1;
  let high = MAX_LEVEL;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if ((XP_BY_LEVEL[mid] ?? 0) <= safeXp) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low;
}

export function clampSkillXp(xp: number): number {
  if (Number.isNaN(xp) || xp <= 0) return 0;
  if (xp === Number.POSITIVE_INFINITY) return MAX_SKILL_XP;
  return Math.min(Math.floor(xp), MAX_SKILL_XP);
}

export function bracketForLevel(level: number): MasteryBracket {
  const safeLevel = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  for (const bracket of MASTERY_BRACKETS) {
    if (safeLevel >= bracket.minLevel && safeLevel <= bracket.maxLevel) {
      return bracket.id;
    }
  }
  return 'masterwork';
}

export function getMasteryBracket(level: number): MasteryBracketDefinition {
  const id = bracketForLevel(level);
  return MASTERY_BRACKETS.find((b) => b.id === id) ?? MASTERY_BRACKETS[0]!;
}

export function bracketMultiplier(skillId: SkillId, level: number): number {
  const def = getMasteryBracket(level);
  return skillId === 'runecrafting' ? def.runecraftingMultiplier : def.standardMultiplier;
}

export function nextLevelXp(level: number): number | null {
  const safeLevel = Math.floor(level);
  if (safeLevel >= MAX_LEVEL) return null;
  if (safeLevel < 1) return xpForLevel(2);
  return xpForLevel(safeLevel + 1);
}

export function xpToNextLevel(xp: number): number | null {
  const safeXp = clampSkillXp(xp);
  const level = levelForXp(safeXp);
  const next = nextLevelXp(level);
  if (next === null) return null;
  return Math.max(0, next - safeXp);
}

export function xpDeltaForLevel(level: number): number {
  const safeLevel = Math.floor(level);
  if (safeLevel <= 1) return 0;
  return xpForLevel(safeLevel) - xpForLevel(safeLevel - 1);
}

export function progressPctForXp(xp: number): number {
  const safeXp = clampSkillXp(xp);
  const level = levelForXp(safeXp);
  if (level >= MAX_LEVEL) return 100;
  const floorXp = xpForLevel(level);
  const ceilXp = xpForLevel(level + 1);
  const span = ceilXp - floorXp;
  if (span <= 0) return 100;
  const pct = ((safeXp - floorXp) / span) * 100;
  return Math.max(0, Math.min(100, Math.round(pct * 100) / 100));
}

export function percentOfLevel99(xp: number): number {
  const safeXp = clampSkillXp(xp);
  const max99 = xpForLevel(MAX_LEVEL);
  const pct = (safeXp / max99) * 100;
  return Math.max(0, Math.min(100, Math.round(pct * 100) / 100));
}

export function buildSkillProgress(
  skillId: SkillId,
  xp: number,
  updatedAt: number = Date.now(),
): SkillProgress {
  const safeXp = clampSkillXp(xp);
  const level = levelForXp(safeXp);
  return {
    skillId,
    xp: safeXp,
    level,
    bracket: bracketForLevel(level),
    nextLevelXp: nextLevelXp(level),
    progressPct: progressPctForXp(safeXp),
    updatedAt,
  };
}

export function computeTotalLevel(
  skills: ReadonlyArray<Pick<SkillProgress, 'level'>> | Partial<Record<SkillId, number>>,
): number {
  if (Array.isArray(skills)) {
    return skills.reduce((sum, s) => sum + Math.max(1, Math.min(MAX_LEVEL, s.level)), 0);
  }
  return SKILL_IDS.reduce((sum, id) => {
    const val = (skills as Partial<Record<SkillId, number>>)[id];
    const lvl = typeof val === 'number' ? val : 1;
    return sum + Math.max(1, Math.min(MAX_LEVEL, Math.floor(lvl)));
  }, 0);
}

export function computeTotalXp(skills: ReadonlyArray<Pick<SkillProgress, 'xp'>>): number {
  return skills.reduce((sum, s) => sum + clampSkillXp(s.xp), 0);
}

/**
 * Estimates days needed to reach `targetLevel` from `currentXp` given an
 * average daily base XP rate (before Mastery Bracket multiplier).
 * Returns 0 if already at/above target, or null if rate <= 0 or horizon exceeds maxDays.
 */
export function estimateDaysToLevel(
  currentXp: number,
  targetLevel: number,
  dailyBaseXp: number,
  skillId: SkillId = 'smithing',
): number | null {
  if (!Number.isFinite(dailyBaseXp) || dailyBaseXp <= 0) return null;
  const clampedTarget = Math.max(1, Math.min(MAX_LEVEL, Math.floor(targetLevel)));
  const targetXp = xpForLevel(clampedTarget);
  let xp = clampSkillXp(currentXp);
  if (xp >= targetXp) return 0;

  let days = 0;
  const maxDays = 365 * 50;
  while (xp < targetXp && days < maxDays) {
    const level = levelForXp(xp);
    const mult = bracketMultiplier(skillId, level);
    const effectiveDaily = dailyBaseXp * mult;
    const nextThreshold = Math.min(targetXp, xpForLevel(Math.min(MAX_LEVEL, level + 1)));
    const remaining = nextThreshold - xp;
    const stepDays = remaining / effectiveDaily;
    if (stepDays >= 1) {
      const whole = Math.floor(stepDays);
      days += whole;
      xp += whole * effectiveDaily;
    } else {
      // Finish the level boundary or target within the current day
      days += stepDays;
      xp = nextThreshold;
    }
  }
  if (xp < targetXp) return null;
  return Math.ceil(days);
}

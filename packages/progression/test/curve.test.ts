import { SKILL_IDS } from '@gridstone/core';
import { describe, expect, it } from 'vitest';
import {
  MASTERY_BRACKETS,
  MAX_LEVEL,
  MAX_SKILL_XP,
  MAX_TOTAL_LEVEL,
  MAX_VIRTUAL_LEVEL,
  bracketForLevel,
  bracketMultiplier,
  buildSkillProgress,
  clampSkillXp,
  computeTotalLevel,
  computeTotalXp,
  estimateDaysToLevel,
  levelForXp,
  nextLevelXp,
  percentOfLevel99,
  progressPctForXp,
  xpDeltaForLevel,
  xpForLevel,
  xpToNextLevel,
} from '../src/curve.js';

describe('OSRS 1-99 XP curve', () => {
  it('matches all verified milestone XP values exactly', () => {
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(2)).toBe(83);
    expect(xpForLevel(10)).toBe(1_154);
    expect(xpForLevel(20)).toBe(4_470);
    expect(xpForLevel(40)).toBe(37_224);
    expect(xpForLevel(50)).toBe(101_333);
    expect(xpForLevel(60)).toBe(273_742);
    expect(xpForLevel(70)).toBe(737_627);
    expect(xpForLevel(75)).toBe(1_210_421);
    expect(xpForLevel(85)).toBe(3_258_594);
    expect(xpForLevel(92)).toBe(6_517_253);
    expect(xpForLevel(99)).toBe(13_034_431);
  });

  it('enforces MAX_TOTAL_LEVEL === 792 and 92 is half of 99', () => {
    expect(MAX_LEVEL).toBe(99);
    expect(SKILL_IDS).toHaveLength(8);
    expect(MAX_TOTAL_LEVEL).toBe(792);
    expect(percentOfLevel99(xpForLevel(85))).toBe(25);
    expect(percentOfLevel99(xpForLevel(92))).toBe(50);
    expect(percentOfLevel99(xpForLevel(99))).toBe(100);
  });

  it('inverts xpForLevel accurately via levelForXp and handles bounds', () => {
    expect(levelForXp(-100)).toBe(1);
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(82)).toBe(1);
    expect(levelForXp(83)).toBe(2);
    expect(levelForXp(6_517_252)).toBe(91);
    expect(levelForXp(6_517_253)).toBe(92);
    expect(levelForXp(13_034_431)).toBe(99);
    expect(levelForXp(MAX_SKILL_XP + 999)).toBe(99);

    for (let lvl = 1; lvl <= MAX_LEVEL; lvl++) {
      expect(levelForXp(xpForLevel(lvl))).toBe(lvl);
      if (lvl > 1) {
        expect(levelForXp(xpForLevel(lvl) - 1)).toBe(lvl - 1);
      }
    }
  });

  it('computes deltas, nextLevelXp, xpToNextLevel, and progressPct', () => {
    expect(xpDeltaForLevel(1)).toBe(0);
    expect(xpDeltaForLevel(2)).toBe(83);
    expect(xpDeltaForLevel(99)).toBe(1_228_825);
    expect(nextLevelXp(1)).toBe(83);
    expect(nextLevelXp(98)).toBe(13_034_431);
    expect(nextLevelXp(99)).toBeNull();
    expect(xpToNextLevel(0)).toBe(83);
    expect(xpToNextLevel(50)).toBe(33);
    expect(xpToNextLevel(13_034_431)).toBeNull();
    expect(progressPctForXp(0)).toBe(0);
    expect(progressPctForXp(13_034_431)).toBe(100);
  });

  it('scales Mastery Bracket multipliers slower for runecrafting', () => {
    expect(MASTERY_BRACKETS).toHaveLength(6);
    const levels = [1, 20, 40, 60, 75, 92];
    const standardMults = levels.map((l) => bracketMultiplier('smithing', l));
    const rcMults = levels.map((l) => bracketMultiplier('runecrafting', l));
    expect(standardMults).toEqual([1.0, 1.5, 2.5, 4.5, 8.5, 14.0]);
    expect(rcMults).toEqual([1.0, 1.25, 1.75, 2.5, 4.0, 6.0]);

    expect(bracketForLevel(19)).toBe('bronze');
    expect(bracketForLevel(20)).toBe('iron');
    expect(bracketForLevel(59)).toBe('mithril');
    expect(bracketForLevel(60)).toBe('adamant');
    expect(bracketForLevel(89)).toBe('rune');
    expect(bracketForLevel(90)).toBe('masterwork');
  });

  it('builds SkillProgress, computes totals, and estimates pacing days', () => {
    const skills = SKILL_IDS.map((id) => buildSkillProgress(id, xpForLevel(50), 1_000));
    expect(computeTotalLevel(skills)).toBe(400);
    expect(computeTotalXp(skills)).toBe(xpForLevel(50) * 8);
    expect(computeTotalLevel({ smithing: 99, warding: 92 })).toBe(99 + 92 + 6);

    const standardDays = estimateDaysToLevel(0, 99, 1_500, 'smithing');
    const rcDays = estimateDaysToLevel(0, 99, 1_500, 'runecrafting');
    expect(standardDays).not.toBeNull();
    expect(rcDays).not.toBeNull();
    expect(rcDays!).toBeGreaterThan(standardDays!);
    expect(estimateDaysToLevel(xpForLevel(50), 50, 1_000, 'smithing')).toBe(0);
    expect(estimateDaysToLevel(0, 50, 0, 'smithing')).toBeNull();
    expect(estimateDaysToLevel(0, 99, 1, 'smithing')).toBeNull();
  });

  it('handles +Infinity, -Infinity, NaN, and bounds xpForLevel at MAX_VIRTUAL_LEVEL', () => {
    expect(levelForXp(Number.POSITIVE_INFINITY)).toBe(MAX_LEVEL);
    expect(levelForXp(Number.NEGATIVE_INFINITY)).toBe(1);
    expect(levelForXp(Number.NaN)).toBe(1);
    expect(clampSkillXp(Number.POSITIVE_INFINITY)).toBe(MAX_SKILL_XP);
    expect(clampSkillXp(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(clampSkillXp(Number.NaN)).toBe(0);
    expect(xpForLevel(1e9)).toBe(xpForLevel(MAX_VIRTUAL_LEVEL));
    expect(xpForLevel(Number.POSITIVE_INFINITY)).toBe(xpForLevel(MAX_VIRTUAL_LEVEL));
    expect(xpForLevel(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(xpForLevel(Number.NaN)).toBe(0);
  });
});

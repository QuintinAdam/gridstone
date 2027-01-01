import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_IN_STEALTH_REGEX,
  assertStealthSafe,
  getAllStealthKeys,
  isStealthClean,
  t,
} from '../src/stealth.js';

describe('Stealth Mode dictionary & zero-leakage gate', () => {
  it('returns zero forbidden RPG matches across every dictionary key in stealth mode', () => {
    const keys = getAllStealthKeys();
    expect(keys.length).toBeGreaterThan(40);

    for (const key of keys) {
      const value = t(key, { stealth: true, vars: { count: 2, amount: 400 } });
      expect(
        FORBIDDEN_IN_STEALTH_REGEX.test(value),
        `Stealth leak for key "${key}": "${value}"`,
      ).toBe(false);
      expect(isStealthClean(value)).toBe(true);
    }
  });

  it('translates core presets and modes cleanly', () => {
    expect(t('preset.full-quest', { stealth: false })).toBe('Full Quest');
    expect(t('preset.full-quest', { stealth: true })).toBe('Standard Pipeline');
    expect(t('preset.quick-strike', { stealth: true })).toBe('Focused Task');
    expect(t('preset.slayer-task', { stealth: true })).toBe('Issue Fix');
    expect(t('preset.clue-trail', { stealth: true })).toBe('Root-Cause Investigation');
    expect(t('mode.ironman', { stealth: true })).toBe('Local-Only Mode');
    expect(t('mode.ironman.hardcore', { stealth: true })).toBe('Local-Only (Strict Streak)');
  });

  it('detects forbidden terms in assertStealthSafe without false-positives on request/question', () => {
    expect(() => assertStealthSafe('Earned 400 XP on Slayer Task')).toThrow();
    expect(() => assertStealthSafe('Reached Level 42 in Runecrafting')).toThrow();
    expect(() => assertStealthSafe('Reached lvl 99 in Masterwork tier')).toThrow();
    expect(() => assertStealthSafe('Bronze mithril adamant rune guild forge boss')).toThrow();
    expect(() => assertStealthSafe('Open bank preset now')).toThrow();
    expect(() => assertStealthSafe('Pull request question answered cleanly.')).not.toThrow();
    expect(() => assertStealthSafe('Standard Pipeline passed all checks.')).not.toThrow();
  });
});

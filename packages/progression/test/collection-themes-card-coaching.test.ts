import { SKILL_IDS } from '@gridstone/core';
import { describe, expect, it } from 'vitest';
import { escapeXml, renderSkillCardSvg } from '../src/card-svg.js';
import { getAllCoachingTips, getCoachingTip } from '../src/coaching.js';
import {
  COLLECTION_CATALOG,
  TOTAL_COLLECTION_SLOTS,
  createEmptyCollectionMetrics,
  evaluateCollectionLog,
  getCollectionSummary,
} from '../src/collection.js';
import { buildSkillProgress, xpForLevel } from '../src/curve.js';
import { FORBIDDEN_IN_STEALTH_REGEX } from '../src/stealth.js';
import {
  BUILTIN_THEMES,
  HIGH_CONTRAST_THEME,
  contrastRatio,
  lintTheme,
  validateCustomTheme,
} from '../src/themes.js';

describe('Collection Log (24 slots)', () => {
  it('defines 24 unique milestones (6 per category) and evaluates deterministically', () => {
    expect(TOTAL_COLLECTION_SLOTS).toBe(24);
    expect(new Set(COLLECTION_CATALOG.map((c) => c.itemId)).size).toBe(24);

    const emptyRes = evaluateCollectionLog(createEmptyCollectionMetrics());
    expect(emptyRes.unlockedCount).toBe(0);
    const summary = getCollectionSummary(emptyRes.items);
    expect(summary.byCategory.craftsmanship.total).toBe(6);
    expect(summary.byCategory.discipline.total).toBe(6);
    expect(summary.byCategory.multirepo.total).toBe(6);
    expect(summary.byCategory.sovereign.total).toBe(6);

    const metrics = createEmptyCollectionMetrics();
    metrics.greenMerges = 10;
    metrics.zeroDriftPrs = 1;
    metrics.ironmanShips = 1;
    metrics.highestSkillLevel = 92;

    const first = evaluateCollectionLog(metrics, [], 1_000, 'run-1');
    expect(first.unlockedCount).toBe(5);
    expect(first.newlyUnlocked).toHaveLength(5);

    // Re-evaluating preserves existing unlocks without re-emitting newlyUnlocked
    const second = evaluateCollectionLog(metrics, first.items, 2_000, 'run-2');
    expect(second.unlockedCount).toBe(5);
    expect(second.newlyUnlocked).toHaveLength(0);
    expect(second.items.find((i) => i.itemId === 'halfway-there')?.firstUnlockedAt).toBe(1_000);
  });
});

describe('WCAG 2.1 theme suite', () => {
  it('verifies all 4 built-in themes pass automated contrast lint', () => {
    expect(BUILTIN_THEMES).toHaveLength(4);
    for (const theme of BUILTIN_THEMES) {
      const report = lintTheme(theme);
      expect(report.errors, `Theme ${theme.id} errors`).toEqual([]);
      expect(report.warnings, `Theme ${theme.id} warnings`).toEqual([]);
      expect(report.ok, `Theme ${theme.id} failed WCAG lint`).toBe(true);
    }

    // High Contrast enforces >= 7.0:1 AAA on every readable token
    const hcReport = lintTheme(HIGH_CONTRAST_THEME);
    expect(hcReport.minRequired).toBe(7.0);
    for (const check of hcReport.checks) {
      expect(check.ratio).toBeGreaterThanOrEqual(7.0);
    }
  });

  it('computes accurate contrast ratios and lints custom themes', () => {
    expect(contrastRatio('#FFFFFF', '#000000')).toBe(21);
    expect(contrastRatio('#EDE6D6', '#0D0F12')).toBeCloseTo(15.44, 1);

    const badCustom = validateCustomTheme({
      id: 'low-contrast-custom',
      name: 'Bad Theme',
      mode: 'dark',
      tokens: {
        '--gs-bg-canvas': '#111111',
        '--gs-text-primary': '#222222',
      },
    });
    expect(badCustom.lint?.ok).toBe(false);
    expect(badCustom.lint?.warnings.length).toBeGreaterThan(0);

    const cssInject = validateCustomTheme({
      id: 'inject-theme',
      name: 'Evil',
      mode: 'dark',
      tokens: {
        '--gs-bg-canvas': '#000000; background: url(https://evil.example/x)',
      },
    });
    expect(cssInject.valid).toBe(false);
  });
});

describe('renderSkillCardSvg()', () => {
  const sampleSkills = SKILL_IDS.map((id, idx) =>
    buildSkillProgress(id, xpForLevel(10 + idx * 10)),
  );

  it('renders valid 520x220 self-contained SVGs for dark, light, and stealth variants', () => {
    for (const theme of ['dark', 'light', 'stealth'] as const) {
      const svg = renderSkillCardSvg({
        handle: 'alex',
        skills: sampleSkills,
        collectionUnlocked: 12,
        ironmanMode: theme === 'stealth' ? 'hardcore' : 'standard',
        theme,
      });

      expect(svg).toMatch(
        /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="520" height="220"/,
      );
      expect(svg).toContain('viewBox="0 0 520 220"');
      expect(svg.endsWith('</svg>')).toBe(true);

      // No external URLs or dangerous elements (ignoring standard SVG namespace URI)
      const withoutXmlns = svg.replace('xmlns="http://www.w3.org/2000/svg"', '');
      expect(withoutXmlns).not.toMatch(/https?:\/\//i);
      expect(svg).not.toMatch(/<image\b/i);
      expect(svg).not.toMatch(/@import/i);
      expect(svg).not.toMatch(/<link\b/i);
      expect(svg).not.toMatch(/<script\b/i);

      if (theme === 'stealth') {
        expect(FORBIDDEN_IN_STEALTH_REGEX.test(svg)).toBe(false);
      }
    }
  });

  it('XML-escapes untrusted usernames to prevent XSS', () => {
    const xss = '<script>alert("xss" & \'1\')</script>\u0000';
    expect(escapeXml(xss)).toBe(
      '&lt;script&gt;alert(&quot;xss&quot; &amp; &apos;1&apos;)&lt;/script&gt;',
    );
    const svg = renderSkillCardSvg({
      handle: xss,
      skills: sampleSkills,
      theme: 'dark',
    });
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
  });

  it('truncates/clips long handles, scales long stealth labels, and guards non-finite numbers', () => {
    const svg = renderSkillCardSvg({
      handle: 'a-very-long-engineering-handle-exceeding-header-width',
      skills: [
        {
          skillId: 'warding',
          level: Number.NaN,
          xp: Number.POSITIVE_INFINITY,
          progressPct: Number.NaN,
        },
      ],
      collectionUnlocked: Number.POSITIVE_INFINITY,
      ironmanMode: 'hardcore',
      theme: 'stealth',
      stealth: true,
    });
    expect(svg).toContain('clipPath id="gs-handle-clip"');
    expect(svg).toContain('clipPath id="gs-skill-label-clip"');
    expect(svg).toContain('…');
    expect(svg).toContain('font-size="7"');
    expect(svg).not.toContain('NaN');
    expect(svg).not.toContain('Infinity');
  });
});

describe('Instructive coaching catalog', () => {
  it('keeps pills concise, calm, and stealth-safe', () => {
    const defaultTips = getAllCoachingTips({ stealth: false });
    expect(defaultTips).toHaveLength(7);

    const stealthTips = getAllCoachingTips({ stealth: true, vars: { count: 2, amount: 400 } });
    expect(stealthTips.find((t) => t.id === 'xp-verification')).toBeUndefined();
    expect(getCoachingTip('xp-verification', { stealth: true })).toBeNull();

    for (const tip of stealthTips) {
      expect(tip.pill.split(/\s+/).length).toBeLessThanOrEqual(12);
      expect(tip.pill).not.toContain('!');
      expect(FORBIDDEN_IN_STEALTH_REGEX.test(tip.pill)).toBe(false);
      expect(FORBIDDEN_IN_STEALTH_REGEX.test(tip.why)).toBe(false);
    }
  });
});

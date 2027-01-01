import type { ThemeDefinition } from '@gridstone/core';
import { z } from 'zod';

export type { ThemeDefinition };

export const OBSIDIAN_STONE_THEME: ThemeDefinition = {
  id: 'obsidian-stone',
  name: 'Obsidian Stone',
  mode: 'dark',
  tokens: {
    '--gs-bg-canvas': '#0D0F12',
    '--gs-bg-surface': '#14171C',
    '--gs-bg-elevated': '#1B1F26',
    '--gs-bg-subtle': '#242A33',
    '--gs-border-subtle': '#232832',
    '--gs-border-default': '#313845',
    '--gs-border-gold': 'rgba(200,155,60,0.34)',
    '--gs-text-primary': '#EDE6D6',
    '--gs-text-secondary': '#B5AC9B',
    '--gs-text-muted': '#9D9587',
    '--gs-text-faint': '#978F81',
    '--gs-accent-primary': '#C89B3C',
    '--gs-accent-hover': '#E0B85A',
    '--gs-success': '#44A677',
    '--gs-danger': '#E26B70',
    '--gs-warning': '#D4943A',
    '--gs-info': '#6A96C4',
    '--gs-focus-ring': '#C89B3C',
  },
};

export const PARCHMENT_LIGHT_THEME: ThemeDefinition = {
  id: 'parchment-light',
  name: 'Parchment Light',
  mode: 'light',
  tokens: {
    '--gs-bg-canvas': '#F6F2E9',
    '--gs-bg-surface': '#EFE9DC',
    '--gs-bg-elevated': '#FFFFFF',
    '--gs-bg-subtle': '#E6DFCF',
    '--gs-border-subtle': '#DED6C5',
    '--gs-border-default': '#C9BFA9',
    '--gs-border-gold': 'rgba(154,112,32,0.42)',
    '--gs-text-primary': '#1A1C1F',
    '--gs-text-secondary': '#4E5259',
    '--gs-text-muted': '#5B5F67',
    '--gs-text-faint': '#5E626A',
    '--gs-accent-primary': '#7E5914',
    '--gs-accent-hover': '#704D0D',
    '--gs-success': '#1E6F49',
    '--gs-danger': '#A62D33',
    '--gs-warning': '#8C5810',
    '--gs-info': '#2C5E92',
    '--gs-focus-ring': '#7E5914',
  },
};

export const IRON_SLATE_THEME: ThemeDefinition = {
  id: 'iron-slate',
  name: 'Iron Slate',
  mode: 'dark',
  tokens: {
    '--gs-bg-canvas': '#0F1115',
    '--gs-bg-surface': '#171A21',
    '--gs-bg-elevated': '#1E222B',
    '--gs-bg-subtle': '#272C37',
    '--gs-border-subtle': '#242934',
    '--gs-border-default': '#343B49',
    '--gs-border-gold': 'rgba(139,164,200,0.34)',
    '--gs-text-primary': '#E8ECF2',
    '--gs-text-secondary': '#A7B0C0',
    '--gs-text-muted': '#919BAC',
    '--gs-text-faint': '#8993A4',
    '--gs-accent-primary': '#8BA4C8',
    '--gs-accent-hover': '#A9BFE0',
    '--gs-success': '#45A77A',
    '--gs-danger': '#E57075',
    '--gs-warning': '#DDA14A',
    '--gs-info': '#6FA0D8',
    '--gs-focus-ring': '#8BA4C8',
  },
};

export const HIGH_CONTRAST_THEME: ThemeDefinition = {
  id: 'high-contrast',
  name: 'High Contrast',
  mode: 'dark',
  isHighContrast: true,
  tokens: {
    '--gs-bg-canvas': '#000000',
    '--gs-bg-surface': '#0B0D10',
    '--gs-bg-elevated': '#14181F',
    '--gs-bg-subtle': '#1E242E',
    '--gs-border-subtle': '#525A66',
    '--gs-border-default': '#737D8C',
    '--gs-border-gold': '#F5C85B',
    '--gs-text-primary': '#FFFFFF',
    '--gs-text-secondary': '#E5E0D5',
    '--gs-text-muted': '#BEB8AC',
    '--gs-text-faint': '#B6B0A4',
    '--gs-accent-primary': '#F5C85B',
    '--gs-accent-hover': '#FFD87A',
    '--gs-success': '#5CE09B',
    '--gs-danger': '#FF9095',
    '--gs-warning': '#FFC057',
    '--gs-info': '#80BFFF',
    '--gs-focus-ring': '#F5C85B',
  },
};

export const BUILTIN_THEMES: readonly ThemeDefinition[] = [
  OBSIDIAN_STONE_THEME,
  PARCHMENT_LIGHT_THEME,
  IRON_SLATE_THEME,
  HIGH_CONTRAST_THEME,
] as const;

export const BUILTIN_THEME_MAP: ReadonlyMap<string, ThemeDefinition> = new Map(
  BUILTIN_THEMES.map((theme) => [theme.id, theme]),
);

export function getTheme(id: string): ThemeDefinition | undefined {
  return BUILTIN_THEME_MAP.get(id);
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function parseHexColor(color: string): RgbColor | null {
  const trimmed = color.trim();
  const shortMatch = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (shortMatch) {
    const hex = shortMatch[1]!;
    return {
      r: Number.parseInt(hex[0]! + hex[0]!, 16),
      g: Number.parseInt(hex[1]! + hex[1]!, 16),
      b: Number.parseInt(hex[2]! + hex[2]!, 16),
    };
  }
  const fullMatch = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (fullMatch) {
    const hex = fullMatch[1]!;
    return {
      r: Number.parseInt(hex.slice(0, 2), 16),
      g: Number.parseInt(hex.slice(2, 4), 16),
      b: Number.parseInt(hex.slice(4, 6), 16),
    };
  }
  return null;
}

function linearizeChannel(byte: number): number {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * WCAG 2.1 relative luminance for a hex color (`#RGB` or `#RRGGBB`).
 */
export function relativeLuminance(hex: string): number {
  const rgb = parseHexColor(hex);
  if (!rgb) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  return (
    0.2126 * linearizeChannel(rgb.r) +
    0.7152 * linearizeChannel(rgb.g) +
    0.0722 * linearizeChannel(rgb.b)
  );
}

/**
 * WCAG 2.1 contrast ratio between two hex colors (1.0 to 21.0).
 */
export function contrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

export type WcagGrade = 'AAA' | 'AA' | 'AA-large' | 'fail';

export function wcagGrade(ratio: number): WcagGrade {
  if (ratio >= 7.0) return 'AAA';
  if (ratio >= 4.5) return 'AA';
  if (ratio >= 3.0) return 'AA-large';
  return 'fail';
}

export interface ContrastCheckResult {
  foregroundToken: string;
  backgroundToken: string;
  foreground: string;
  background: string;
  ratio: number;
  grade: WcagGrade;
  minRequired: number;
  passed: boolean;
}

export interface ThemeLintReport {
  themeId: string;
  ok: boolean;
  minRequired: number;
  checks: ContrastCheckResult[];
  warnings: string[];
  errors: string[];
}

const READABLE_FG_TOKENS = [
  '--gs-text-primary',
  '--gs-text-secondary',
  '--gs-text-muted',
  '--gs-text-faint',
  '--gs-accent-primary',
  '--gs-accent-hover',
  '--gs-success',
  '--gs-danger',
  '--gs-warning',
  '--gs-info',
] as const;

const BACKGROUND_TOKENS = [
  '--gs-bg-canvas',
  '--gs-bg-surface',
  '--gs-bg-elevated',
  '--gs-bg-subtle',
] as const;

export function lintTheme(theme: ThemeDefinition): ThemeLintReport {
  const minRequired = theme.isHighContrast ? 7.0 : 4.5;
  const checks: ContrastCheckResult[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];

  const canvas = theme.tokens['--gs-bg-canvas'];
  if (!canvas || !parseHexColor(canvas)) {
    errors.push('Missing or invalid --gs-bg-canvas hex color.');
    return { themeId: theme.id, ok: false, minRequired, checks, warnings, errors };
  }

  const backgrounds = BACKGROUND_TOKENS.map((bgToken) => ({
    token: bgToken,
    color: theme.tokens[bgToken],
  })).filter((bg): bg is { token: (typeof BACKGROUND_TOKENS)[number]; color: string } => {
    if (!bg.color) return false;
    if (!parseHexColor(bg.color)) {
      errors.push(`Invalid hex color for token ${bg.token}: ${bg.color}`);
      return false;
    }
    return true;
  });

  for (const fgToken of READABLE_FG_TOKENS) {
    const fg = theme.tokens[fgToken];
    if (!fg) {
      warnings.push(`Missing recommended token ${fgToken}.`);
      continue;
    }
    if (!parseHexColor(fg)) {
      errors.push(`Invalid hex color for token ${fgToken}: ${fg}`);
      continue;
    }
    for (const bg of backgrounds) {
      const ratio = contrastRatio(fg, bg.color);
      const grade = wcagGrade(ratio);
      const passed = ratio >= minRequired;
      checks.push({
        foregroundToken: fgToken,
        backgroundToken: bg.token,
        foreground: fg,
        background: bg.color,
        ratio,
        grade,
        minRequired,
        passed,
      });
      if (!passed) {
        warnings.push(
          `Low contrast: ${fgToken} (${fg}) on ${bg.token} (${bg.color}) is ${ratio}:1 (minimum ${minRequired}:1).`,
        );
      }
    }
  }

  return {
    themeId: theme.id,
    ok: errors.length === 0 && warnings.length === 0,
    minRequired,
    checks,
    warnings,
    errors,
  };
}

export const CustomThemeSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,62}$/, 'Theme id must be lowercase kebab-case (2-63 chars)'),
  name: z.string().min(1).max(64),
  mode: z.enum(['dark', 'light']),
  isHighContrast: z.boolean().optional(),
  tokens: z.record(z.string().regex(/^--gs-[a-z0-9-]+$/), z.string().min(1).max(64)),
});

export interface ThemeValidationResult {
  valid: boolean;
  theme?: ThemeDefinition;
  lint?: ThemeLintReport;
  issues: string[];
}

export function validateCustomTheme(raw: unknown): ThemeValidationResult {
  const parsed = CustomThemeSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      valid: false,
      issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    };
  }
  // Reject CSS injection characters in token values
  const dangerous = parsed.data.tokens;
  const badValues: string[] = [];
  for (const [k, v] of Object.entries(dangerous)) {
    if (/[;{}<>@\\]|url\s*\(|expression\s*\(/i.test(v)) {
      badValues.push(`Disallowed CSS sequence in token ${k}`);
    }
  }
  if (badValues.length > 0) {
    return { valid: false, issues: badValues };
  }
  const lint = lintTheme(parsed.data);
  return {
    valid: lint.errors.length === 0,
    theme: parsed.data,
    lint,
    issues: [...lint.errors, ...lint.warnings],
  };
}

export function themeToCssVars(theme: ThemeDefinition): string {
  const lines = Object.entries(theme.tokens).map(([token, value]) => `  ${token}: ${value};`);
  return `:root[data-gs-theme="${theme.id}"] {\n${lines.join('\n')}\n}`;
}

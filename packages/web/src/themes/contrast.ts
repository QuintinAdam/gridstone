import type { ThemeDefinition } from '@gridstone/core';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export type WcagGrade = 'AAA' | 'AA' | 'AA-large' | 'fail';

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

export interface CustomThemeValidationResult {
  valid: boolean;
  theme?: ThemeDefinition;
  lint?: ThemeLintReport;
  issues: string[];
}

const READABLE_FG_TOKENS = [
  '--gs-text-primary',
  '--gs-text-secondary',
  '--gs-text-muted',
  '--gs-accent-primary',
  '--gs-accent-hover',
  '--gs-success',
  '--gs-danger',
  '--gs-warning',
  '--gs-info',
] as const;

const THEME_ID_REGEX = /^[a-z0-9][a-z0-9-]{1,62}$/;
const TOKEN_NAME_REGEX = /^--gs-[a-z0-9-]+$/;
const DANGEROUS_CSS_VALUE_REGEX = /[;{}<>@\\]|url\s*\(|expression\s*\(|javascript\s*:|import\b/i;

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

export function contrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

export function wcagGrade(ratio: number): WcagGrade {
  if (ratio >= 7.0) return 'AAA';
  if (ratio >= 4.5) return 'AA';
  if (ratio >= 3.0) return 'AA-large';
  return 'fail';
}

export function isSafeCssValue(value: string): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 64) return false;
  return !DANGEROUS_CSS_VALUE_REGEX.test(trimmed);
}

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
    const ratio = contrastRatio(fg, canvas);
    const grade = wcagGrade(ratio);
    const passed = ratio >= minRequired;
    checks.push({
      foregroundToken: fgToken,
      backgroundToken: '--gs-bg-canvas',
      foreground: fg,
      background: canvas,
      ratio,
      grade,
      minRequired,
      passed,
    });
    if (!passed) {
      warnings.push(
        `Low contrast: ${fgToken} (${fg}) on --gs-bg-canvas (${canvas}) is ${ratio.toFixed(2)}:1 (minimum ${minRequired.toFixed(1)}:1).`,
      );
    }
  }

  const elevated = theme.tokens['--gs-bg-elevated'];
  const textPrimary = theme.tokens['--gs-text-primary'];
  if (elevated && textPrimary && parseHexColor(elevated) && parseHexColor(textPrimary)) {
    const elevatedRatio = contrastRatio(textPrimary, elevated);
    const grade = wcagGrade(elevatedRatio);
    const passed = elevatedRatio >= minRequired;
    checks.push({
      foregroundToken: '--gs-text-primary',
      backgroundToken: '--gs-bg-elevated',
      foreground: textPrimary,
      background: elevated,
      ratio: elevatedRatio,
      grade,
      minRequired,
      passed,
    });
    if (!passed) {
      warnings.push(
        `Low contrast: --gs-text-primary (${textPrimary}) on --gs-bg-elevated (${elevated}) is ${elevatedRatio.toFixed(2)}:1 (minimum ${minRequired.toFixed(1)}:1).`,
      );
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

export function validateCustomTheme(raw: unknown): CustomThemeValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, issues: ['Theme definition must be a JSON object.'] };
  }

  const record = raw as Record<string, unknown>;
  const issues: string[] = [];

  const id = record.id;
  if (typeof id !== 'string' || !THEME_ID_REGEX.test(id)) {
    issues.push('id: Must be lowercase kebab-case (2-63 chars).');
  }

  const name = record.name;
  if (typeof name !== 'string' || name.trim().length === 0 || name.length > 64) {
    issues.push('name: Must be a non-empty string (max 64 chars).');
  }

  const mode = record.mode;
  if (mode !== 'dark' && mode !== 'light') {
    issues.push('mode: Must be "dark" or "light".');
  }

  const isHighContrast = record.isHighContrast;
  if (isHighContrast !== undefined && typeof isHighContrast !== 'boolean') {
    issues.push('isHighContrast: Must be a boolean when provided.');
  }

  const tokensRaw = record.tokens;
  const tokens: Record<string, string> = {};
  if (!tokensRaw || typeof tokensRaw !== 'object' || Array.isArray(tokensRaw)) {
    issues.push('tokens: Must be an object mapping --gs-* tokens to color values.');
  } else {
    for (const [key, val] of Object.entries(tokensRaw as Record<string, unknown>)) {
      if (!TOKEN_NAME_REGEX.test(key)) {
        issues.push(`tokens.${key}: Token names must start with "--gs-".`);
        continue;
      }
      if (typeof val !== 'string' || !isSafeCssValue(val)) {
        issues.push(`tokens.${key}: Disallowed or unsafe CSS value.`);
        continue;
      }
      tokens[key] = val.trim();
    }
  }

  if (issues.length > 0) {
    return { valid: false, issues };
  }

  const theme: ThemeDefinition = {
    id: id as string,
    name: (name as string).trim(),
    mode: mode as 'dark' | 'light',
    isHighContrast: isHighContrast as boolean | undefined,
    tokens,
  };

  const lint = lintTheme(theme);
  return {
    valid: lint.errors.length === 0,
    theme,
    lint,
    issues: [...lint.errors, ...lint.warnings],
  };
}

export function validateCustomThemeJson(jsonText: string): CustomThemeValidationResult {
  const trimmed = jsonText.trim();
  if (!trimmed) {
    return { valid: false, issues: ['Input is empty.'] };
  }
  if (/@import|url\s*\(|expression\s*\(/i.test(trimmed)) {
    return {
      valid: false,
      issues: ['External @import, url(), or expression() directives are blocked for security.'],
    };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return validateCustomTheme(parsed);
  } catch (err) {
    return {
      valid: false,
      issues: [`Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`],
    };
  }
}

export function validateCustomThemeCss(
  cssText: string,
  meta: { id?: string; name?: string; mode?: 'dark' | 'light' } = {},
): CustomThemeValidationResult {
  const trimmed = cssText.trim();
  if (!trimmed) {
    return { valid: false, issues: ['CSS input is empty.'] };
  }

  if (/@import\b|url\s*\(|expression\s*\(|javascript\s*:|<\s*\/?\s*script/i.test(trimmed)) {
    return {
      valid: false,
      issues: [
        'Blocked unsafe CSS directive: external @import, url(), expression(), and script tags are forbidden.',
      ],
    };
  }

  // Strip block comments safely before extracting declarations
  const withoutComments = trimmed.replace(/\/\*[\s\S]*?\*\//g, '');
  const tokens: Record<string, string> = {};
  const issues: string[] = [];

  const declarationRegex = /(--gs-[a-z0-9-]+)\s*:\s*([^;{}]+);?/gi;
  let match = declarationRegex.exec(withoutComments);
  while (match !== null) {
    const key = match[1]!.toLowerCase();
    const val = match[2]!.trim();
    if (!isSafeCssValue(val)) {
      issues.push(`Unsafe CSS value rejected for ${key}.`);
    } else {
      tokens[key] = val;
    }
    match = declarationRegex.exec(withoutComments);
  }

  if (Object.keys(tokens).length === 0) {
    issues.push('No valid --gs-* CSS custom properties found.');
    return { valid: false, issues };
  }

  if (issues.length > 0) {
    return { valid: false, issues };
  }

  // Infer light vs dark mode if not supplied
  let inferredMode: 'dark' | 'light' = meta.mode ?? 'dark';
  const canvas = tokens['--gs-bg-canvas'];
  if (!meta.mode && canvas && parseHexColor(canvas)) {
    inferredMode = relativeLuminance(canvas) > 0.45 ? 'light' : 'dark';
  }

  const theme: ThemeDefinition = {
    id: meta.id && THEME_ID_REGEX.test(meta.id) ? meta.id : 'custom-css',
    name: meta.name?.trim() || 'Custom CSS Theme',
    mode: inferredMode,
    tokens,
  };

  const lint = lintTheme(theme);
  return {
    valid: lint.errors.length === 0,
    theme,
    lint,
    issues: [...lint.errors, ...lint.warnings],
  };
}

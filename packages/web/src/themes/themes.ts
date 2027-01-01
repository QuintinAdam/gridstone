import type { ThemeDefinition } from '@gridstone/core';
import { isSafeCssValue } from './contrast';

export type { ThemeDefinition };

export const THEME_STORAGE_KEY = 'gridstone:theme';
export const CUSTOM_THEME_STORAGE_KEY = 'gridstone:custom-theme';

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
    '--gs-border-gold': 'rgba(200, 155, 60, 0.34)',
    '--gs-text-primary': '#EDE6D6',
    '--gs-text-secondary': '#B5AC9B',
    '--gs-text-muted': '#9D9587',
    '--gs-text-faint': '#978F81',
    '--gs-text-on-accent': '#0D0F12',
    '--gs-accent-primary': '#C89B3C',
    '--gs-accent-hover': '#E0B85A',
    '--gs-accent-tint': 'rgba(200, 155, 60, 0.12)',
    '--gs-success': '#44A677',
    '--gs-danger': '#E26B70',
    '--gs-danger-fill': '#C74B50',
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
    '--gs-border-gold': 'rgba(154, 112, 32, 0.42)',
    '--gs-text-primary': '#1A1C1F',
    '--gs-text-secondary': '#4E5259',
    '--gs-text-muted': '#5B5F67',
    '--gs-text-faint': '#5E626A',
    '--gs-text-on-accent': '#FFFFFF',
    '--gs-accent-primary': '#7E5914',
    '--gs-accent-hover': '#704D0D',
    '--gs-accent-tint': 'rgba(132, 94, 23, 0.12)',
    '--gs-success': '#1E6F49',
    '--gs-danger': '#A62D33',
    '--gs-danger-fill': '#A62D33',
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
    '--gs-border-gold': 'rgba(139, 164, 200, 0.34)',
    '--gs-text-primary': '#E8ECF2',
    '--gs-text-secondary': '#A7B0C0',
    '--gs-text-muted': '#919BAC',
    '--gs-text-faint': '#8993A4',
    '--gs-text-on-accent': '#0D0F12',
    '--gs-accent-primary': '#8BA4C8',
    '--gs-accent-hover': '#A9BFE0',
    '--gs-accent-tint': 'rgba(139, 164, 200, 0.12)',
    '--gs-success': '#45A77A',
    '--gs-danger': '#E57075',
    '--gs-danger-fill': '#C94F54',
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
    '--gs-text-on-accent': '#0D0F12',
    '--gs-accent-primary': '#F5C85B',
    '--gs-accent-hover': '#FFD87A',
    '--gs-accent-tint': 'rgba(245, 200, 91, 0.16)',
    '--gs-success': '#5CE09B',
    '--gs-danger': '#FF9095',
    '--gs-danger-fill': '#C73E44',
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

export const THEME_DESCRIPTIONS: Readonly<Record<string, string>> = {
  'obsidian-stone': 'Warm parchment & burnished gold inlaid on carved basalt.',
  'parchment-light': 'Architectural vellum with iron-ink typography and warm ochre.',
  'iron-slate': 'Cool executive dark slate with forged steel accents.',
  'high-contrast': 'WCAG AAA contrast with visible structural borders and gold focus.',
};

export const BUILTIN_THEME_MAP: ReadonlyMap<string, ThemeDefinition> = new Map(
  BUILTIN_THEMES.map((theme) => [theme.id, theme]),
);

const ALL_TOKEN_KEYS = Array.from(
  new Set(BUILTIN_THEMES.flatMap((theme) => Object.keys(theme.tokens))),
);

export function getTheme(id: string): ThemeDefinition | undefined {
  return BUILTIN_THEME_MAP.get(id);
}

export function getStoredThemeId(): string {
  if (typeof window === 'undefined') return OBSIDIAN_STONE_THEME.id;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored && stored.trim().length > 0) return stored.trim();
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return OBSIDIAN_STONE_THEME.id;
}

export function applyTheme(
  themeId: string,
  customTokens?: Record<string, string>,
): ThemeDefinition {
  const base = getTheme(themeId) ?? OBSIDIAN_STONE_THEME;
  const resolvedTokens: Record<string, string> = { ...base.tokens };

  if (customTokens) {
    for (const [key, value] of Object.entries(customTokens)) {
      if (key.startsWith('--gs-') && isSafeCssValue(value)) {
        resolvedTokens[key] = value.trim();
      }
    }
  }

  const effectiveTheme: ThemeDefinition = {
    ...base,
    id: customTokens && !BUILTIN_THEME_MAP.has(themeId) ? themeId : base.id,
    tokens: resolvedTokens,
  };

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.setAttribute('data-theme', effectiveTheme.id);
    root.style.colorScheme = effectiveTheme.mode;

    for (const key of ALL_TOKEN_KEYS) {
      const value = resolvedTokens[key];
      if (value) {
        root.style.setProperty(key, value);
      } else {
        root.style.removeProperty(key);
      }
    }

    for (const [key, value] of Object.entries(resolvedTokens)) {
      root.style.setProperty(key, value);
    }

    const themeColor = resolvedTokens['--gs-bg-canvas'];
    if (themeColor) {
      let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (!meta) {
        meta = document.createElement('meta');
        meta.name = 'theme-color';
        document.head.appendChild(meta);
      }
      meta.content = themeColor;
    }
  }

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, effectiveTheme.id);
      if (customTokens) {
        window.localStorage.setItem(CUSTOM_THEME_STORAGE_KEY, JSON.stringify(customTokens));
      } else if (BUILTIN_THEME_MAP.has(themeId)) {
        window.localStorage.removeItem(CUSTOM_THEME_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access errors
    }
  }

  return effectiveTheme;
}

export function restoreStoredTheme(): ThemeDefinition {
  const themeId = getStoredThemeId();
  if (typeof window === 'undefined') return OBSIDIAN_STONE_THEME;
  try {
    const rawCustom = window.localStorage.getItem(CUSTOM_THEME_STORAGE_KEY);
    if (rawCustom) {
      const parsed = JSON.parse(rawCustom) as Record<string, string>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return applyTheme(themeId, parsed);
      }
    }
  } catch {
    // Fall back to base theme
  }
  return applyTheme(themeId);
}

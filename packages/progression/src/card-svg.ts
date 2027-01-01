import { type IronmanMode, SKILL_IDS, type SkillId, type SkillProgress } from '@gridstone/core';
import { TOTAL_COLLECTION_SLOTS } from './collection.js';
import { MAX_TOTAL_LEVEL, computeTotalLevel, computeTotalXp } from './curve.js';
import { t } from './stealth.js';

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

/**
 * Geometric 24x24 inline `<path>` icons matching BRAND_GUIDE.md Section 5.
 * Pure vector geometry — zero external assets.
 */
export const SKILL_ICON_PATHS: Readonly<Record<SkillId, string>> = {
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

/**
 * Escapes untrusted text for safe XML 1.0 text/attribute interpolation
 * and strips illegal XML control characters.
 */
export function escapeXml(raw: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally stripping XML-illegal control bytes
  const sanitized = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  return sanitized
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatNumber(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return safe.toLocaleString('en-US');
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

  const totalLevel = computeTotalLevel(orderedSkills);
  const totalXp = computeTotalXp(orderedSkills);
  const collectionTotal = Math.floor(
    clampFinite(input.collectionTotal, 1, Number.MAX_SAFE_INTEGER, TOTAL_COLLECTION_SLOTS),
  );
  const collectionUnlocked = Math.floor(
    clampFinite(input.collectionUnlocked, 0, collectionTotal, 0),
  );
  const ironmanMode: IronmanMode = input.ironmanMode ?? 'none';
  const maxHandleChars = ironmanMode === 'none' ? 34 : 20;
  const rawHandle = input.handle.trim() || 'engineer';
  const handle = escapeXml(truncateText(rawHandle, maxHandleChars));
  const handleClipWidth = ironmanMode === 'none' ? 316 : 206;

  const titleText = escapeXml(t('card.title', { stealth }));
  const subtitleText = escapeXml(t('card.subtitle', { stealth }));
  const totalLabel = escapeXml(t('card.total-label', { stealth }));
  const collectionLabel = escapeXml(t('card.collection-label', { stealth }));
  const xpLabel = escapeXml(t('card.xp-label', { stealth }));

  const ironmanBadgeSvg =
    ironmanMode === 'none'
      ? ''
      : (() => {
          const badgeLabel = escapeXml(
            t(ironmanMode === 'hardcore' ? 'card.ironman.hardcore' : 'card.ironman.standard', {
              stealth,
            }),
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
      const rawLabel = t(`skill.${skill.skillId}`, { stealth });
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
    ${ironmanBadgeSvg}
    <text x="494" y="29" font-size="8.5" font-weight="600" letter-spacing="0.08em" text-anchor="end" fill="${palette.textMuted}">${totalLabel}</text>
    <text x="494" y="47" font-size="15" font-weight="700" text-anchor="end" fill="${palette.accent}">${totalLevel} / ${MAX_TOTAL_LEVEL}</text>
    ${skillCellsSvg}
    <rect x="14" y="172" width="492" height="34" rx="5" fill="${palette.bgCard}" stroke="${palette.borderCell}" stroke-width="1"/>
    <text x="26" y="193" font-size="9.5" font-weight="600" letter-spacing="0.08em" fill="${palette.textMuted}">${collectionLabel}</text>
    <text x="150" y="193" font-size="12" font-weight="700" fill="${palette.textPrimary}">${collectionUnlocked} / ${collectionTotal}</text>
    <text x="372" y="193" font-size="9.5" font-weight="600" letter-spacing="0.08em" text-anchor="end" fill="${palette.textMuted}">${xpLabel}</text>
    <text x="494" y="193" font-size="12" font-weight="700" text-anchor="end" fill="${palette.textPrimary}">${formatNumber(totalXp)}</text>
  </g>
</svg>`;
}

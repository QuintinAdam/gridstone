#!/usr/bin/env node
/**
 * Export standalone Gridstone SVG icons, mode badges, favicon, tray template,
 * and sample Skill Cards (dark & light) from canonical geometry and @gridstone/progression.
 *
 * Output:
 *   - assets/icons/*.svg
 *   - docs/sample-skill-card-dark.svg
 *   - docs/sample-skill-card-light.svg
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSkillProgress,
  computeTotalLevel,
  nextLevelXp,
  renderSkillCardSvg,
  xpForLevel,
} from '../packages/progression/dist/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ICONS_DIR = path.join(ROOT, 'assets', 'icons');
const DOCS_DIR = path.join(ROOT, 'docs');

const GOLD = '#C89B3C';
const GOLD_BRIGHT = '#E0B85A';
const OBSIDIAN = '#14171C';
const CANVAS = '#0D0F12';
const GRID_FAINT = '#7D7668';
const HC_CRIMSON = '#D65A5F';

function svgWrap(
  body,
  { width = 24, height = 24, viewBox = '0 0 24 24', label, stroke, strokeWidth = 1.5 } = {},
) {
  const attrs = [
    'xmlns="http://www.w3.org/2000/svg"',
    `viewBox="${viewBox}"`,
    `width="${width}"`,
    `height="${height}"`,
    'fill="none"',
    stroke ? `stroke="${stroke}"` : null,
    stroke ? `stroke-width="${strokeWidth}"` : null,
    'stroke-linecap="square"',
    'stroke-linejoin="miter"',
    label ? 'role="img"' : null,
    label ? `aria-label="${label}"` : null,
  ].filter(Boolean);

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg ${attrs.join(' ')}>\n${body}\n</svg>\n`;
}

function buildLogoSvg({ size = 24, monochrome = false, label = 'Gridstone' } = {}) {
  const body = monochrome
    ? `  <!-- Isometric chamfered keystone (monochrome template) -->
  <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.5"/>
  <!-- Incised 3x3 isometric drafting grid -->
  <g stroke="currentColor" stroke-width="0.9" stroke-opacity="0.72">
    <path d="M6 8.7L12 12L18 8.7"/>
    <path d="M6 15.3L12 18.6L18 15.3"/>
    <path d="M9 5.3L15 8.7L15 15.3"/>
    <path d="M15 5.3L9 8.7L9 15.3"/>
  </g>
  <!-- Central intersecting joints -->
  <path d="M12 6.5V17.5M7.2 9.25L12 12L16.8 9.25" stroke="currentColor" stroke-width="1.5"/>
  <!-- Central diamond node -->
  <polygon points="12,10.2 13.8,12 12,13.8 10.2,12" fill="currentColor" stroke="none"/>`
    : `  <!-- Isometric chamfered obsidian keystone -->
  <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" fill="${OBSIDIAN}" stroke="${GOLD}" stroke-width="1.5"/>
  <!-- Incised 3x3 isometric drafting grid -->
  <g stroke="${GRID_FAINT}" stroke-width="0.9" stroke-opacity="0.72">
    <path d="M6 8.7L12 12L18 8.7"/>
    <path d="M6 15.3L12 18.6L18 15.3"/>
    <path d="M9 5.3L15 8.7L15 15.3"/>
    <path d="M15 5.3L9 8.7L9 15.3"/>
  </g>
  <!-- Burnished gold inlay across central intersecting joints -->
  <path d="M12 6.5V17.5M7.2 9.25L12 12L16.8 9.25" stroke="${GOLD_BRIGHT}" stroke-width="1.5"/>
  <!-- Central diamond node -->
  <polygon points="12,10.2 13.8,12 12,13.8 10.2,12" fill="${GOLD_BRIGHT}" stroke="none"/>`;

  return svgWrap(body, { width: size, height: size, label });
}

const ICONS = {
  'gridstone-logo.svg': buildLogoSvg({ size: 24, monochrome: false, label: 'Gridstone Logo' }),
  'favicon.svg': buildLogoSvg({ size: 16, monochrome: false, label: 'Gridstone' }),
  'tray-template.svg': buildLogoSvg({ size: 24, monochrome: true, label: 'Gridstone Tray Icon' }),

  // 8 Skill Icons (exact geometry from packages/web/src/icons/SkillIcon.vue)
  'architecture.svg': svgWrap(
    `  <!-- Architecture: Intersecting T-square and 45° set-square framing a 2x2 blueprint corner -->
  <path d="M3 4H21V8H8V21H3V4Z" fill="${GOLD}" fill-opacity="0.14"/>
  <polygon points="10.5,20 20,10.5 20,20" fill="${GOLD}" fill-opacity="0.14"/>
  <path d="M14.5 20V16M16 14.5H20" stroke-width="1.15"/>`,
    { stroke: GOLD, label: 'Architecture' },
  ),
  'smithing.svg': svgWrap(
    `  <!-- Smithing: Flat-topped anvil with diagonal hammer head poised above strike face -->
  <path d="M3 12H16L20 10V13L17 15V19H19.5V21H5.5V19H8V15L3 12Z" fill="${GOLD}" fill-opacity="0.14"/>
  <path d="M13 5.5L17.5 3L19.5 6.5L15 9L13 5.5Z" fill="${GOLD}" fill-opacity="0.14"/>
  <path d="M14 7.5L9.5 10"/>`,
    { stroke: GOLD, label: 'Smithing' },
  ),
  'warding.svg': svgWrap(
    `  <!-- Warding: Angular hexagonal stone shield with inner border and centered checkmark notch -->
  <polygon points="12,2.5 20,6 20,13 12,21.5 4,13 4,6" fill="${GOLD}" fill-opacity="0.14"/>
  <polygon points="12,5.5 17,7.8 17,12.2 12,18 7,12.2 7,7.8" stroke-width="1" opacity="0.65"/>
  <path d="M9 11.8L11.2 14L15.2 9.5"/>`,
    { stroke: GOLD, label: 'Warding' },
  ),
  'slayer.svg': svgWrap(
    `  <!-- Slayer: Faceted vertical blade intersecting a sharp diamond reticle -->
  <polygon points="12,3 20.5,11.5 12,20 3.5,11.5" fill="${GOLD}" fill-opacity="0.14"/>
  <path d="M12 2L14 14H10L12 2Z" fill="${GOLD}" fill-opacity="0.18"/>
  <path d="M8.5 14H15.5M12 14V21.5"/>`,
    { stroke: GOLD, label: 'Slayer' },
  ),
  'alchemy.svg': svgWrap(
    `  <!-- Alchemy: Faceted octagonal flask with horizontal meniscus line and fulcrum bar -->
  <path d="M9 3H15M10 3V8.5L4 16.5L6.5 20.5H17.5L20 16.5L14 8.5V3"/>
  <polygon points="6.5,14.5 17.5,14.5 20,16.5 17.5,20.5 6.5,20.5 4,16.5" fill="${GOLD}" fill-opacity="0.14" stroke="none"/>
  <path d="M6.2 14.5H17.8"/>
  <path d="M8.5 17.5H15.5" stroke-width="1.15"/>`,
    { stroke: GOLD, label: 'Alchemy' },
  ),
  'agility.svg': svgWrap(
    `  <!-- Agility: Twin parallel worktree branch rails splitting into crisp upward chevrons -->
  <path d="M6 20V8L12 4L18 8V20" stroke-opacity="0.25" fill="none"/>
  <path d="M6.5 20V8.5M17.5 20V6"/>
  <path d="M3.5 11.5L6.5 8.5L9.5 11.5"/>
  <path d="M14.5 9L17.5 6L20.5 9"/>
  <path d="M6.5 16L12 12L17.5 16" fill="${GOLD}" fill-opacity="0.14"/>`,
    { stroke: GOLD, label: 'Agility' },
  ),
  'diplomacy.svg': svgWrap(
    `  <!-- Diplomacy: Two interlocked hexagonal seals joined by a diamond clasp -->
  <polygon points="8,4.5 12.5,7 12.5,12.5 8,15 3.5,12.5 3.5,7" fill="${GOLD}" fill-opacity="0.14"/>
  <polygon points="16,9 20.5,11.5 20.5,17 16,19.5 11.5,17 11.5,11.5" fill="${GOLD}" fill-opacity="0.14"/>
  <polygon points="12,10 14,12 12,14 10,12" fill="${CANVAS}" stroke="${GOLD}"/>`,
    { stroke: GOLD, label: 'Diplomacy' },
  ),
  'runecrafting.svg': svgWrap(
    `  <!-- Runecrafting: Tall carved stone tablet with angular orthogonal circuit-glyph and central node -->
  <polygon points="7,2.5 17,2.5 19.5,5.5 19.5,18.5 17,21.5 7,21.5 4.5,18.5 4.5,5.5" fill="${GOLD}" fill-opacity="0.14"/>
  <path d="M12 6V18M8 9.5H16M8 14.5H16" stroke-width="1.25"/>
  <rect x="10.2" y="10.2" width="3.6" height="3.6" transform="rotate(45 12 12)" fill="${GOLD}" stroke="${GOLD}"/>`,
    { stroke: GOLD, label: 'Runecrafting' },
  ),

  // 4 Mode Badges (exact geometry from packages/web/src/icons/ModeBadgeIcon.vue)
  'ironman.svg': svgWrap(
    `  <!-- Ironman: Angular brushed-iron visor silhouette with vertical T-slit and chamfered crown -->
  <polygon points="12,3 18.5,6.5 18.5,14 15,19.5 12,21 9,19.5 5.5,14 5.5,6.5" fill="${GOLD}" fill-opacity="0.14"/>
  <path d="M8.5 10.5H15.5M12 10.5V16.5"/>
  <path d="M9 6.5L12 5L15 6.5" stroke-width="1.15"/>`,
    { stroke: GOLD, label: 'Ironman Local-Only Mode' },
  ),
  'hcim.svg': svgWrap(
    `  <!-- HCIM: Crested visor with twin angled crest bars -->
  <polygon points="12,4.5 18.5,8 18.5,14.5 15,19.5 12,21.5 9,19.5 5.5,14.5 5.5,8" fill="${HC_CRIMSON}" fill-opacity="0.16"/>
  <path d="M5.5 4L10 6.5M18.5 4L14 6.5" stroke-width="1.65"/>
  <path d="M8.5 11.5H15.5M12 11.5V17.5"/>`,
    { stroke: HC_CRIMSON, label: 'Hardcore Ironman Mode' },
  ),
  'slayer-badge.svg': svgWrap(
    `  <!-- Slayer: Notched pentagonal stone crest with three diagonal tally incisions -->
  <polygon points="4.5,3.5 19.5,3.5 19.5,14.5 12,21 4.5,14.5" fill="${GOLD}" fill-opacity="0.14"/>
  <path d="M8 7.5L11.5 13M10.5 7L14 12.5M13 7.5L16.5 13"/>
  <path d="M9.5 15.5H14.5" stroke-width="1.15"/>`,
    { stroke: GOLD, label: 'Slayer Task Badge' },
  ),
  'clue-trail.svg': svgWrap(
    `  <!-- Clue Trail: Folded blueprint scroll overlaid with an octagonal prism -->
  <path d="M4 5H17V19H4V5Z" fill="${GOLD}" fill-opacity="0.14"/>
  <path d="M17 5L20 8V19H17"/>
  <path d="M7 9H12M7 12.5H10" stroke-width="1.15"/>
  <polygon points="13.5,11 16.5,11 18.5,13 18.5,16 16.5,18 13.5,18 11.5,16 11.5,13" fill="${CANVAS}" stroke="${GOLD}"/>
  <path d="M18 17.5L21 20.5"/>`,
    { stroke: GOLD, label: 'Clue Trail Badge' },
  ),
};

function xpForLevelWithProgress(level, fraction) {
  const floor = xpForLevel(level);
  const ceil = nextLevelXp(level);
  if (ceil === null) return floor;
  return Math.round(floor + (ceil - floor) * fraction);
}

function validateSvg(name, svg) {
  const problems = [];
  if (!svg.includes('<svg') || !svg.includes('</svg>')) {
    problems.push('missing <svg>...</svg> envelope');
  }
  if (/<image\b/i.test(svg)) problems.push('contains <image>');
  if (/<foreignObject\b/i.test(svg)) problems.push('contains <foreignObject>');
  if (/<script\b/i.test(svg)) problems.push('contains <script>');
  if (/\bvar\(--/i.test(svg)) problems.push('contains unresolved CSS var()');
  // Allow only standard SVG XML namespace
  const stripped = svg
    .replace(/\bxmlns(?::[a-z]+)?="http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)"/gi, '')
    .replace(/\bxmlns(?::[a-z]+)?='http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)'/gi, '');
  const externalUrls = stripped.match(/https?:\/\/[^\s"'<>)]+/gi) ?? [];
  if (externalUrls.length > 0) {
    problems.push(`external URLs: ${externalUrls.join(', ')}`);
  }
  // Basic balanced tag check for key SVG elements
  const opens = (svg.match(/<(?!\?|!|\/)[a-zA-Z][\w:-]*(?=[\s/>])/g) ?? []).length;
  const selfClosing = (svg.match(/<[^>]*\/>/g) ?? []).length;
  const closes = (svg.match(/<\/[a-zA-Z][\w:-]*>/g) ?? []).length;
  if (opens - selfClosing !== closes) {
    problems.push(
      `unbalanced XML tags (opens=${opens}, selfClosing=${selfClosing}, closes=${closes})`,
    );
  }
  if (problems.length > 0) {
    throw new Error(`Invalid SVG ${name}: ${problems.join('; ')}`);
  }
}

function main() {
  fs.mkdirSync(ICONS_DIR, { recursive: true });
  fs.mkdirSync(DOCS_DIR, { recursive: true });

  const written = [];

  for (const [filename, content] of Object.entries(ICONS)) {
    validateSvg(filename, content);
    const outPath = path.join(ICONS_DIR, filename);
    fs.writeFileSync(outPath, content, 'utf8');
    written.push({ file: `assets/icons/${filename}`, bytes: Buffer.byteLength(content, 'utf8') });
  }

  // Generate sample Skill Cards (dark & light) using @gridstone/progression
  const skillTargets = [
    { skillId: 'architecture', level: 59, frac: 0.62 },
    { skillId: 'smithing', level: 68, frac: 0.74 },
    { skillId: 'warding', level: 62, frac: 0.48 },
    { skillId: 'slayer', level: 54, frac: 0.35 },
    { skillId: 'alchemy', level: 51, frac: 0.81 },
    { skillId: 'agility', level: 48, frac: 0.29 },
    { skillId: 'diplomacy', level: 45, frac: 0.56 },
    { skillId: 'runecrafting', level: 25, frac: 0.44 },
  ];

  const skills = skillTargets.map((s) =>
    buildSkillProgress(s.skillId, xpForLevelWithProgress(s.level, s.frac)),
  );
  const totalLevel = computeTotalLevel(skills);
  if (totalLevel !== 412) {
    throw new Error(`Expected total level 412, got ${totalLevel}`);
  }

  for (const theme of ['dark', 'light']) {
    const rawSvg = renderSkillCardSvg({
      handle: 'demo-builder',
      skills,
      collectionUnlocked: 14,
      collectionTotal: 24,
      ironmanMode: 'standard',
      theme,
      stealth: false,
    });
    const svg = rawSvg.startsWith('<?xml')
      ? `${rawSvg}\n`
      : `<?xml version="1.0" encoding="UTF-8"?>\n${rawSvg}\n`;
    const filename = `sample-skill-card-${theme}.svg`;
    validateSvg(filename, svg);
    const outPath = path.join(DOCS_DIR, filename);
    fs.writeFileSync(outPath, svg, 'utf8');
    written.push({ file: `docs/${filename}`, bytes: Buffer.byteLength(svg, 'utf8') });
  }

  console.log(
    `Exported ${written.length} validated standalone SVGs (Total Level ${totalLevel} / 792):`,
  );
  for (const entry of written) {
    console.log(`  - ${entry.file} (${entry.bytes} B)`);
  }
}

main();

#!/usr/bin/env node
/**
 * Record 1080p Gridstone promo videos & GitHub README preview GIF.
 *
 * Outputs in docs/promo/:
 *   1. gridstone-launch.mp4          (45-55s, 1920x1080, H.264 yuv420p crf 22 +faststart)
 *   2. gridstone-preview.gif         (14-16s, 960x540, 12fps, two-pass palette < 6 MB)
 *   3. gridstone-social-stealth.mp4  (18-20s, 1920x1080, H.264 yuv420p crf 22 +faststart)
 *   4. gridstone-social-runtimes.mp4 (18-20s, 1920x1080, H.264 yuv420p crf 22 +faststart)
 *
 * Also extracts 3 verification frames into /tmp/gs-promo-check/ and prints
 * ffprobe summaries for every output file.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { COLLECTION_CATALOG, nextLevelXp, xpForLevel } from '../packages/progression/dist/index.js';
import { createGridstoneServer } from '../packages/server/dist/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const STATIC_DIR = path.join(ROOT, 'packages', 'web', 'dist');
const PROMO_DIR = path.join(ROOT, 'docs', 'promo');
const CHECK_DIR = '/tmp/gs-promo-check';
const HERO_PATH = path.join(ROOT, 'docs', 'hero-banner.png');
const CARD_DARK_PATH = path.join(ROOT, 'docs', 'sample-skill-card-dark.svg');
const CARD_LIGHT_PATH = path.join(ROOT, 'docs', 'sample-skill-card-light.svg');

function resolveChromiumExecutable() {
  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) return undefined;
  } catch {
    // Fall through
  }
  const cacheDir = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  if (fs.existsSync(cacheDir)) {
    const candidates = fs
      .readdirSync(cacheDir)
      .filter((entry) => /^chromium-\d+$/.test(entry))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    for (const dir of candidates) {
      const bin = path.join(
        cacheDir,
        dir,
        'chrome-mac-arm64',
        'Google Chrome for Testing.app',
        'Contents',
        'MacOS',
        'Google Chrome for Testing',
      );
      if (fs.existsSync(bin)) return bin;
    }
  }
  const systemChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  return fs.existsSync(systemChrome) ? systemChrome : undefined;
}

function runFfmpeg(args) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    stdio: 'pipe',
  });
}

function probeMedia(filePath) {
  const out = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,pix_fmt,width,height,r_frame_rate:format=duration,size',
      '-of',
      'json',
      filePath,
    ],
    { encoding: 'utf8' },
  );
  const parsed = JSON.parse(out);
  const stream = parsed.streams?.[0] ?? {};
  const format = parsed.format ?? {};
  return {
    codec: stream.codec_name ?? '?',
    pixFmt: stream.pix_fmt ?? '?',
    width: stream.width ?? 0,
    height: stream.height ?? 0,
    fps: stream.r_frame_rate ?? '?',
    duration: Number(format.duration ?? 0),
    bytes: Number(format.size ?? fs.statSync(filePath).size),
  };
}

function xpForLevelWithFraction(level, fraction) {
  const floor = xpForLevel(level);
  const ceil = nextLevelXp(level);
  if (ceil === null) return floor;
  return Math.round(floor + (ceil - floor) * fraction);
}

function initPreviewGitRepo(parentDir) {
  const repoDir = path.join(parentDir, 'beacon-ledger');
  fs.mkdirSync(path.join(repoDir, 'src', 'components'), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, 'package.json'),
    JSON.stringify(
      {
        name: 'beacon-ledger',
        version: '1.4.0',
        type: 'module',
        scripts: {
          dev: 'vite',
          build: 'vite build',
          typecheck: 'vue-tsc --noEmit',
          lint: 'biome check .',
          test: 'vitest run',
        },
        dependencies: { vue: '^3.5.13', hono: '^4.7.0' },
        devDependencies: {
          typescript: '^5.8.0',
          vite: '^6.2.0',
          vitest: '^3.1.1',
          '@biomejs/biome': '^1.9.4',
        },
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(path.join(repoDir, 'tsconfig.json'), '{ "compilerOptions": {} }\n');
  fs.writeFileSync(path.join(repoDir, 'src', 'index.ts'), 'export const version = "1.4.0";\n');
  fs.writeFileSync(
    path.join(repoDir, 'src', 'components', 'LedgerTable.vue'),
    '<template><section>Ledger</section></template>\n',
  );
  fs.writeFileSync(
    path.join(repoDir, 'AGENTS.md'),
    '# Beacon Ledger\n\n- Run `pnpm lint` and `pnpm test` before completing any change.\n',
  );
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'dev@example.invalid'], {
    cwd: repoDir,
    stdio: 'pipe',
  });
  execFileSync('git', ['config', 'user.name', 'Demo Builder'], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: repoDir, stdio: 'pipe' });
  return fs.realpathSync(repoDir);
}

function enrichDemoState(server) {
  const { db } = server;
  const now = Date.now();
  const repos = db.listRepos();
  const acme = repos.find((r) => r.name === 'acme-api') ?? repos[0];
  const forge = repos.find((r) => r.name === 'forge-web') ?? repos[1] ?? repos[0];
  const vault = repos.find((r) => r.name === 'vault-cli') ?? repos[2] ?? repos[0];

  const skillLevels = [
    ['architecture', 59, 0.62],
    ['smithing', 68, 0.74],
    ['warding', 62, 0.48],
    ['slayer', 54, 0.35],
    ['alchemy', 51, 0.81],
    ['agility', 48, 0.29],
    ['diplomacy', 45, 0.56],
    ['runecrafting', 25, 0.44],
  ];
  for (const [skillId, level, frac] of skillLevels) {
    db.setSkillXp(skillId, xpForLevelWithFraction(level, frac), level);
  }

  for (const item of COLLECTION_CATALOG.slice(0, 14)) {
    db.unlockCollectionItem(
      item.itemId,
      { category: item.category, name: item.name, rarity: item.rarity },
      'demo-run-001',
    );
  }

  const run3 = db.createRun({
    id: 'demo-run-003',
    repoId: vault.id,
    presetId: 'slayer-task',
    title: 'Fix retry backoff jitter overflow',
    prompt: 'Clamp exponential backoff timer and add regression test.',
    status: 'completed',
    ironmanMode: 'standard',
    branch: 'fix/retry-jitter-clamp',
    worktreePath: vault.path,
    runtimeDefault: 'ollama',
    modelDefault: 'qwen2.5-coder:14b',
    budgetUsd: 0.0,
    startedAt: now - 7_200_000,
    finishedAt: now - 6_500_000,
    createdAt: now - 7_200_000,
  });

  const run4 = db.createRun({
    id: 'demo-run-004',
    repoId: acme.id,
    presetId: 'quick-strike',
    title: 'Validate webhook HMAC signature timing-safe',
    prompt: 'Use crypto.timingSafeEqual and reject stale timestamps > 5m.',
    status: 'running',
    ironmanMode: 'none',
    branch: 'feat/hmac-timing-safe',
    worktreePath: acme.path,
    runtimeDefault: 'claude',
    modelDefault: 'claude-sonnet-4-5',
    budgetUsd: 3.0,
    startedAt: now - 240_000,
    createdAt: now - 240_000,
  });

  db.createStage({
    id: 'demo-stage-4a',
    runId: run4.id,
    stageKey: 'implement',
    label: 'Implement',
    lane: 'default',
    status: 'running',
    runtime: 'claude',
    model: 'claude-sonnet-4-5',
    turnsUsed: 4,
    costUsd: 0.18,
    startedAt: now - 220_000,
  });

  db.createPermission({
    id: 'demo-perm-002',
    runId: run4.id,
    stageId: 'demo-stage-4a',
    repoId: acme.id,
    category: 'tool_exec',
    title: 'edit_file: src/middleware/webhook.ts',
    detail: {
      tool: 'edit_file',
      path: 'src/middleware/webhook.ts',
      summary: 'Replace string equality with crypto.timingSafeEqual and add 300s timestamp guard',
    },
  });

  db.recordCostEntry({
    runId: run4.id,
    stageId: 'demo-stage-4a',
    repoId: acme.id,
    runtime: 'claude',
    model: 'claude-sonnet-4-5',
    inputTokens: 21400,
    outputTokens: 5800,
    cacheReadTokens: 11200,
    cacheWriteTokens: 0,
    costUsd: 0.1842,
    source: 'reported',
    pricingVersion: 'v1',
    ts: now - 120_000,
  });

  db.createRun({
    id: 'demo-run-005',
    repoId: forge.id,
    presetId: 'review-only',
    title: 'Audit modal focus traps & aria-labels',
    prompt: 'Review all overlay dialogs for keyboard accessibility regressions.',
    status: 'completed',
    ironmanMode: 'none',
    branch: 'chore/a11y-dialog-audit',
    worktreePath: forge.path,
    runtimeDefault: 'gemini',
    modelDefault: 'gemini-2.5-pro',
    budgetUsd: 1.5,
    startedAt: now - 14_400_000,
    finishedAt: now - 13_900_000,
    createdAt: now - 14_400_000,
  });

  return { run3, run4 };
}

/**
 * Inject or update a sleek Obsidian Stone + burnished gold caption bar.
 * Set `neutral: true` during Stealth Mode so caption uses cool slate & zero RPG wording.
 */
async function setCaption(page, { eyebrow, title, subtitle, neutral = false }) {
  await page.evaluate(
    ({ eyebrow, title, subtitle, neutral }) => {
      let el = document.getElementById('gs-promo-caption');
      if (!el) {
        el = document.createElement('div');
        el.id = 'gs-promo-caption';
        Object.assign(el.style, {
          position: 'fixed',
          left: '50%',
          transform: 'translateX(-50%)',
          bottom: '18px',
          zIndex: '99999',
          display: 'flex',
          alignItems: 'center',
          gap: '14px',
          padding: '9px 20px',
          borderRadius: '8px',
          maxWidth: '760px',
          whiteSpace: 'nowrap',
          backdropFilter: 'blur(14px)',
          WebkitBackdropFilter: 'blur(14px)',
          fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', Inter, sans-serif",
          boxShadow: '0 12px 32px rgba(0, 0, 0, 0.65)',
          pointerEvents: 'none',
        });
        document.body.appendChild(el);
      }
      const accent = neutral ? '#8BA4C8' : '#C89B3C';
      const border = neutral ? 'rgba(139, 164, 200, 0.5)' : 'rgba(200, 155, 60, 0.55)';
      el.style.background = 'rgba(13, 15, 18, 0.90)';
      el.style.border = `1px solid ${border}`;
      el.innerHTML = `
        <div style="width: 3px; height: 34px; border-radius: 2px; background: ${accent}; flex-shrink: 0;"></div>
        <div style="display: flex; flex-direction: column; gap: 2px;">
          <div style="font-size: 9.5px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: ${accent};">${eyebrow}</div>
          <div style="font-size: 14px; font-weight: 600; color: #EDE6D6; letter-spacing: -0.01em;">${title}</div>
          ${subtitle ? `<div style="font-size: 11px; color: #B5AC9B;">${subtitle}</div>` : ''}
        </div>
      `;
    },
    { eyebrow, title, subtitle, neutral },
  );
}

async function clearCaption(page) {
  await page.evaluate(() => {
    document.getElementById('gs-promo-caption')?.remove();
  });
}

class SceneRecorder {
  constructor(workDir, name) {
    this.dir = path.join(workDir, `scene-${name}`);
    this.name = name;
    this.entries = [];
    this.index = 0;
    fs.mkdirSync(this.dir, { recursive: true });
  }

  async snap(page, durationSec) {
    this.index += 1;
    const file = path.join(this.dir, `f-${String(this.index).padStart(4, '0')}.png`);
    await page.screenshot({ path: file, type: 'png' });
    this.entries.push({ file, durationSec });
    return file;
  }

  async burst(page, frames, intervalMs, totalDurationSec) {
    const perFrame = totalDurationSec / frames;
    for (let i = 0; i < frames; i++) {
      await this.snap(page, perFrame);
      if (i < frames - 1) {
        await page.waitForTimeout(intervalMs);
      }
    }
  }

  encode(outMp4, { fps = 30 } = {}) {
    if (this.entries.length === 0) throw new Error(`Scene ${this.name} has no frames`);
    const listFile = path.join(this.dir, 'concat.txt');
    const lines = [];
    for (const entry of this.entries) {
      lines.push(`file '${entry.file}'`);
      lines.push(`duration ${entry.durationSec.toFixed(4)}`);
    }
    // Repeat final file per ffmpeg concat demuxer spec
    lines.push(`file '${this.entries[this.entries.length - 1].file}'`);
    fs.writeFileSync(listFile, `${lines.join('\n')}\n`, 'utf8');

    runFfmpeg([
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listFile,
      '-vf',
      `scale=1920:1080:flags=lanczos,fps=${fps},format=yuv420p`,
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '16',
      '-an',
      outMp4,
    ]);
    return this.entries.reduce((sum, e) => sum + e.durationSec, 0);
  }
}

function encodeStillCard(pngPath, outMp4, durationSec, { fps = 30 } = {}) {
  runFfmpeg([
    '-loop',
    '1',
    '-i',
    pngPath,
    '-vf',
    `scale=1920:1080:flags=lanczos,fps=${fps},format=yuv420p`,
    '-t',
    durationSec.toFixed(3),
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '16',
    '-an',
    outMp4,
  ]);
  return durationSec;
}

function encodeZoomCard(pngPath, outMp4, durationSec, { fps = 30, zoomEnd = 1.045 } = {}) {
  const totalFrames = Math.round(durationSec * fps);
  const step = (zoomEnd - 1) / Math.max(1, totalFrames - 1);
  runFfmpeg([
    '-loop',
    '1',
    '-i',
    pngPath,
    '-vf',
    `scale=1920:1080:flags=lanczos,zoompan=z='min(${zoomEnd.toFixed(4)},1+${step.toFixed(7)}*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=1920x1080:fps=${fps},format=yuv420p`,
    '-t',
    durationSec.toFixed(3),
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '16',
    '-an',
    outMp4,
  ]);
  return durationSec;
}

function concatWithXfade(clips, outMp4, { fadeDur = 0.45, crf = 22, fps = 30 } = {}) {
  if (clips.length === 1) {
    runFfmpeg([
      '-i',
      clips[0].path,
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      String(crf),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-an',
      outMp4,
    ]);
    return;
  }

  const inputs = [];
  for (const clip of clips) {
    inputs.push('-i', clip.path);
  }

  const filters = [];
  let accDuration = clips[0].duration;
  let prevLabel = '[0:v]';

  for (let i = 1; i < clips.length; i++) {
    const offset = Math.max(0.1, accDuration - fadeDur);
    const outLabel = i === clips.length - 1 ? '[vout]' : `[vx${i}]`;
    filters.push(
      `${prevLabel}[${i}:v]xfade=transition=fade:duration=${fadeDur.toFixed(3)}:offset=${offset.toFixed(3)}${outLabel}`,
    );
    accDuration = offset + clips[i].duration;
    prevLabel = outLabel;
  }

  runFfmpeg([
    ...inputs,
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[vout]',
    '-r',
    String(fps),
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    String(crf),
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-an',
    outMp4,
  ]);
}

function renderHeroHtml(heroDataUri) {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1280px; height: 720px; overflow: hidden;
    background: #0D0F12;
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', Inter, sans-serif;
  }
  .frame {
    position: relative; width: 100%; height: 100%;
    display: flex; align-items: center; justify-content: center;
    background: radial-gradient(circle at 32% 50%, #171B22 0%, #0D0F12 72%);
  }
  .hero {
    width: 100%; height: 100%; object-fit: cover; display: block;
  }
  .rim {
    position: absolute; inset: 14px;
    border: 1px solid rgba(200, 155, 60, 0.28);
    border-radius: 6px;
    pointer-events: none;
  }
  .pill {
    position: absolute; right: 64px; bottom: 54px;
    padding: 8px 16px; border-radius: 6px;
    background: rgba(13, 15, 18, 0.86);
    border: 1px solid rgba(200, 155, 60, 0.45);
    color: #EDE6D6; font-size: 11px; font-weight: 600; letter-spacing: 0.14em;
    text-transform: uppercase;
  }
  .pill span { color: #C89B3C; }
</style></head>
<body>
  <div class="frame">
    <img class="hero" src="${heroDataUri}" alt="Gridstone" />
    <div class="rim"></div>
    <div class="pill"><span>9 Runtimes</span> · Local-First · MIT Open Source</div>
  </div>
</body>
</html>`;
}

function renderOutroHtml(darkSvgDataUri, lightSvgDataUri, { eyebrow, headline, subline }) {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1280px; height: 720px; overflow: hidden;
    background: #0D0F12;
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', Inter, sans-serif;
    color: #EDE6D6;
  }
  .wrap {
    width: 100%; height: 100%;
    position: relative;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 28px;
    background:
      linear-gradient(rgba(237,230,214,0.03) 1px, transparent 1px),
      linear-gradient(90deg, rgba(237,230,214,0.03) 1px, transparent 1px),
      radial-gradient(circle at 50% 42%, #191E26 0%, #0D0F12 72%);
    background-size: 36px 36px, 36px 36px, 100% 100%;
  }
  .rim {
    position: absolute; inset: 14px;
    border: 1px solid rgba(200, 155, 60, 0.28);
    border-radius: 6px;
  }
  .eyebrow {
    font-size: 11px; font-weight: 700; letter-spacing: 0.18em;
    color: #C89B3C; text-transform: uppercase;
  }
  .headline {
    font-size: 40px; font-weight: 700; letter-spacing: 0.04em;
    color: #EDE6D6; line-height: 1.08; text-align: center;
  }
  .cards {
    display: flex; gap: 28px; align-items: center; justify-content: center;
  }
  .card-frame {
    padding: 8px;
    border-radius: 12px;
    background: #14171C;
    border: 1px solid rgba(200, 155, 60, 0.42);
    box-shadow: 0 22px 54px rgba(0, 0, 0, 0.65);
  }
  .card-frame img {
    display: block; width: 520px; height: 220px; border-radius: 8px;
  }
  .cta {
    display: flex; align-items: center; gap: 16px;
    font-size: 13px; letter-spacing: 0.08em; color: #B5AC9B;
  }
  .badge {
    padding: 6px 14px; border-radius: 5px;
    background: rgba(200, 155, 60, 0.14);
    border: 1px solid rgba(200, 155, 60, 0.55);
    color: #E0B85A; font-weight: 600; font-size: 12px;
    font-family: ui-monospace, 'SF Mono', Menlo, monospace;
    letter-spacing: 0.02em;
  }
</style></head>
<body>
  <div class="wrap">
    <div class="rim"></div>
    <div style="text-align:center; display:flex; flex-direction:column; gap:8px;">
      <div class="eyebrow">${eyebrow}</div>
      <div class="headline">${headline}</div>
    </div>
    <div class="cards">
      <div class="card-frame"><img src="${darkSvgDataUri}" alt="Dark Skill Card" /></div>
      <div class="card-frame"><img src="${lightSvgDataUri}" alt="Light Skill Card" /></div>
    </div>
    <div class="cta">
      <span>${subline}</span>
      <span class="badge">gridstone.dev</span>
    </div>
  </div>
</body>
</html>`;
}

function buildGifFromMp4(srcMp4, outGif, workDir) {
  const palettePath = path.join(workDir, 'palette.png');
  const attempts = [
    { width: 960, fps: 12, maxColors: 128, dither: 'none' },
    { width: 900, fps: 12, maxColors: 96, dither: 'bayer:bayer_scale=5' },
    { width: 900, fps: 10, maxColors: 64, dither: 'none' },
    { width: 800, fps: 10, maxColors: 64, dither: 'none' },
  ];
  for (const cfg of attempts) {
    runFfmpeg([
      '-i',
      srcMp4,
      '-vf',
      `fps=${cfg.fps},scale=${cfg.width}:-1:flags=lanczos,palettegen=max_colors=${cfg.maxColors}:stats_mode=diff`,
      palettePath,
    ]);
    runFfmpeg([
      '-i',
      srcMp4,
      '-i',
      palettePath,
      '-lavfi',
      `fps=${cfg.fps},scale=${cfg.width}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=${cfg.dither}:diff_mode=rectangle`,
      outGif,
    ]);
    const bytes = fs.statSync(outGif).size;
    if (bytes <= 5.8 * 1024 * 1024) {
      return { bytes, cfg };
    }
    console.log(
      `  GIF ${(bytes / 1048576).toFixed(2)} MB > 5.8 MB target, retrying smaller palette...`,
    );
  }
  return { bytes: fs.statSync(outGif).size, cfg: attempts[attempts.length - 1] };
}

async function waitSettle(page, ms = 350) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(ms);
}

async function main() {
  for (const required of [
    path.join(STATIC_DIR, 'index.html'),
    HERO_PATH,
    CARD_DARK_PATH,
    CARD_LIGHT_PATH,
  ]) {
    if (!fs.existsSync(required)) {
      throw new Error(`Missing required asset: ${required}`);
    }
  }

  fs.mkdirSync(PROMO_DIR, { recursive: true });
  fs.mkdirSync(CHECK_DIR, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-promo-work-'));
  const tmpHome = path.join(workDir, 'home');
  const previewRepoPath = initPreviewGitRepo(workDir);

  const server = createGridstoneServer({
    homeDir: tmpHome,
    host: '127.0.0.1',
    port: 0,
    staticDir: STATIC_DIR,
    seedDemo: true,
    manageLockFile: false,
  });

  const info = await server.start();
  const { run4 } = enrichDemoState(server);

  const browser = await chromium.launch({
    headless: true,
    executablePath: resolveChromiumExecutable(),
  });

  const heroDataUri = `data:image/png;base64,${fs.readFileSync(HERO_PATH).toString('base64')}`;
  const cardDarkUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    fs.readFileSync(CARD_DARK_PATH, 'utf8'),
  )}`;
  const cardLightUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    fs.readFileSync(CARD_LIGHT_PATH, 'utf8'),
  )}`;

  try {
    // 1280x720 CSS @ 1.5x => exact 1920x1080 lossless 16:9 PNG pixels!
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1.5,
      colorScheme: 'dark',
    });
    const page = await ctx.newPage();

    console.log('Recording 1080p promo scenes...');

    // ── Scene: Intro Hero Banner ────────────────────────────────────────────
    const heroPng = path.join(workDir, 'card-hero.png');
    await page.setContent(renderHeroHtml(heroDataUri), { waitUntil: 'load' });
    await page.waitForTimeout(150);
    await page.screenshot({ path: heroPng, type: 'png' });

    const introLongMp4 = path.join(workDir, 'scene-intro-long.mp4');
    const introShortMp4 = path.join(workDir, 'scene-intro-short.mp4');
    const introGifMp4 = path.join(workDir, 'scene-intro-gif.mp4');
    encodeZoomCard(heroPng, introLongMp4, 4.0, { zoomEnd: 1.04 });
    encodeZoomCard(heroPng, introShortMp4, 2.5, { zoomEnd: 1.03 });
    encodeStillCard(heroPng, introGifMp4, 2.2, { fps: 30 });

    // ── Scene: Outro Skill Card Showcase ────────────────────────────────────
    const outroPng = path.join(workDir, 'card-outro.png');
    await page.setContent(
      renderOutroHtml(cardDarkUri, cardLightUri, {
        eyebrow: 'Exportable SVG Skill Cards · Zero External URLs',
        headline: 'GRIDSTONE',
        subline: 'Local-First Multi-Repo AI Agent Command Center · MIT',
      }),
      { waitUntil: 'load' },
    );
    await page.waitForTimeout(150);
    await page.screenshot({ path: outroPng, type: 'png' });

    const outroLongMp4 = path.join(workDir, 'scene-outro-long.mp4');
    const outroShortMp4 = path.join(workDir, 'scene-outro-short.mp4');
    const outroGifMp4 = path.join(workDir, 'scene-outro-gif.mp4');
    encodeZoomCard(outroPng, outroLongMp4, 6.4, { zoomEnd: 1.035 });
    encodeZoomCard(outroPng, outroShortMp4, 2.9, { zoomEnd: 1.02 });
    encodeStillCard(outroPng, outroGifMp4, 2.8, { fps: 30 });

    // Authenticate against live demo server
    await page.goto(`${info.url}/auth/local?token=${encodeURIComponent(info.localToken)}`, {
      waitUntil: 'domcontentloaded',
    });
    await page.locator('main').getByRole('heading', { name: 'Command Center' }).waitFor();
    await waitSettle(page, 450);

    // ── Scene: 60s Repo Onboarding (/add-repo) ──────────────────────────────
    const sOnboarding = new SceneRecorder(workDir, 'onboarding');
    await page.goto(`${info.url}/add-repo`, { waitUntil: 'domcontentloaded' });
    await waitSettle(page, 350);
    await setCaption(page, {
      eyebrow: '01 · 60-Second Onboarding',
      title: 'Add any local repo with zero manual config',
      subtitle: 'Auto-detects languages, frameworks, docs & safe argv[] commands.',
    });
    await sOnboarding.snap(page, 1.4);

    const pathInput = page.getByPlaceholder('/Users/you/Code/my-repo');
    await pathInput.fill(previewRepoPath);
    await sOnboarding.snap(page, 1.2);

    await page.getByRole('button', { name: 'Detect Stack & Preview' }).click();
    await page.getByRole('heading', { name: 'beacon-ledger' }).waitFor({ timeout: 10000 });
    await waitSettle(page, 300);
    await setCaption(page, {
      eyebrow: '01 · Stack Auto-Detection',
      title: 'Detected beacon-ledger · Vue, Vite, Vitest, Hono',
      subtitle: 'Review Trust Hash & proposed commands before saving.',
    });
    await sOnboarding.snap(page, 4.6);
    const onboardingMp4 = path.join(workDir, 'scene-onboarding.mp4');
    const onboardingDur = sOnboarding.encode(onboardingMp4);

    // ── Scene: Multi-Runtime Sign-In Hub (/runtimes) ────────────────────────
    const sRuntimes = new SceneRecorder(workDir, 'runtimes');
    await page.goto(`${info.url}/runtimes`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').getByRole('heading', { name: 'Runtimes & Sign-In Hub' }).waitFor();
    await waitSettle(page, 500);
    await setCaption(page, {
      eyebrow: '02 · Multi-Runtime Sign-In Hub',
      title: '9 runtimes, one command center',
      subtitle: 'claude · agy · pi · omp · codex · gemini · ollama · local-openai · mock',
    });
    await sRuntimes.snap(page, 3.0);

    const mockCard = page
      .locator('main div.rounded-\\[8px\\]')
      .filter({ hasText: 'Mock Runtime' })
      .first();
    await mockCard.getByRole('button', { name: 'Ping ($0)' }).click();
    await mockCard
      .getByText(/OK · \d+ms/)
      .waitFor({ timeout: 5000 })
      .catch(() => {});
    await page.waitForTimeout(200);
    await setCaption(page, {
      eyebrow: '02 · Read-Only Auth Probes',
      title: 'Health pings & [redacted] credential hygiene',
      subtitle: 'One-click copy sign-in commands. Credentials are never read or printed.',
    });
    await sRuntimes.snap(page, 5.2);
    const runtimesMp4 = path.join(workDir, 'scene-runtimes.mp4');
    const runtimesDur = sRuntimes.encode(runtimesMp4);

    // ── Scene: Ironman Local-Only Mode (for Social Runtimes cutdown) ────────
    const sIronman = new SceneRecorder(workDir, 'ironman');
    await page.goto(`${info.url}/`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').getByRole('heading', { name: 'Command Center' }).waitFor();
    await waitSettle(page, 350);
    await setCaption(page, {
      eyebrow: 'Ironman Local-Only Mode',
      title: 'Enforce zero-egress loopback inference',
      subtitle: 'Hard-blocks cloud runtimes across every pipeline & scheduled run.',
    });
    await sIronman.snap(page, 1.5);

    const ironmanHeaderBtn = page.locator('header button[aria-expanded]').first();
    await ironmanHeaderBtn.click();
    await page.waitForTimeout(250);
    await sIronman.snap(page, 1.6);

    // Select Standard Ironman
    await page
      .locator('header section')
      .getByRole('button', { name: /Ironman/i })
      .first()
      .click()
      .catch(async () => {
        await page.request.patch(`${info.url}/api/settings`, { data: { ironmanMode: 'standard' } });
      });
    await page.waitForTimeout(400);
    await sIronman.snap(page, 1.5);

    // Dismiss popover and try launching cloud runtime to show fail-closed alert
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    await page.getByLabel('Runtime').selectOption('claude');
    await page.getByLabel('Task prompt').fill('Verify Ironman local-only block');
    await page.getByRole('button', { name: 'Launch', exact: true }).click();
    await page
      .getByRole('alert')
      .waitFor({ timeout: 5000 })
      .catch(() => {});
    await page.waitForTimeout(200);
    await setCaption(page, {
      eyebrow: 'Fail-Closed Guardrail',
      title: 'Cloud runtimes blocked while Ironman is active',
      subtitle: 'Ollama, MLX/local-openai & local loopback remain ready at $0.',
    });
    await sIronman.snap(page, 2.4);

    // Reset Ironman back off
    await page.request.patch(`${info.url}/api/settings`, { data: { ironmanMode: 'none' } });
    const ironmanMp4 = path.join(workDir, 'scene-ironman.mp4');
    const ironmanDur = sIronman.encode(ironmanMp4);

    // ── Scene: Full Quest Pipeline + Plan/Permission Inbox ──────────────────
    const sPipeline = new SceneRecorder(workDir, 'pipeline-inbox');
    await page.goto(`${info.url}/pipelines`, { waitUntil: 'domcontentloaded' });
    await waitSettle(page, 400);
    await setCaption(page, {
      eyebrow: '03 · Verified Pipelines',
      title: '14-stage Full Quest DAG + YAML editor',
      subtitle: 'Plan approval, drift guardrails, browser QA & PII checks built in.',
    });
    await sPipeline.snap(page, 4.6);

    await page.goto(`${info.url}/inbox`, { waitUntil: 'domcontentloaded' });
    await waitSettle(page, 400);
    await setCaption(page, {
      eyebrow: '03 · Needs You Inbox',
      title: 'Human-in-the-loop Plan & Tool gates',
      subtitle: 'Approve Once, Approve Session, or Deny from desktop or mobile.',
    });
    await sPipeline.snap(page, 4.4);
    const pipelineMp4 = path.join(workDir, 'scene-pipeline-inbox.mp4');
    const pipelineDur = sPipeline.encode(pipelineMp4);

    // ── Scene: Floating XP Drops & 8-Skill Grid Drawer ──────────────────────
    const sXpSkills = new SceneRecorder(workDir, 'xp-skills');
    const sXpGif = new SceneRecorder(workDir, 'xp-gif');
    await page.goto(`${info.url}/`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').getByRole('heading', { name: 'Command Center' }).waitFor();
    await waitSettle(page, 450);

    await setCaption(page, {
      eyebrow: '04 · Progression Engine',
      title: 'Earned from verified merges, green tests & audits',
      subtitle: 'Real-time XP drops float in as stages finish.',
    });
    await sXpSkills.snap(page, 1.3);

    // Open Skill Grid drawer
    const skillGridBtn = page
      .locator('header')
      .getByRole('button', { name: /Skill Grid/i })
      .first();
    await skillGridBtn.click();
    await waitSettle(page, 350);
    await sXpSkills.snap(page, 1.5);
    await sXpGif.snap(page, 1.5);

    // Broadcast live XP Drops over WebSocket!
    const drops = [
      {
        skillId: 'smithing',
        deltaXp: 450,
        reason: 'Verified PR merged',
        level: 68,
        totalXp: 615420,
      },
      {
        skillId: 'warding',
        deltaXp: 320,
        reason: 'PII & lint checks green',
        level: 62,
        totalXp: 344810,
      },
      {
        skillId: 'architecture',
        deltaXp: 280,
        reason: 'Plan approved first pass',
        level: 59,
        totalXp: 256100,
      },
    ];
    for (const d of drops) {
      server.db.appendEvent({
        runId: run4.id,
        stageId: 'demo-stage-4a',
        kind: 'xp',
        payload: { ...d, leveledUp: false },
      });
      await page.waitForTimeout(320);
      await sXpSkills.burst(page, 3, 180, 0.9);
    }

    await setCaption(page, {
      eyebrow: '04 · 8 Engineering Skills · 2×4 Grid',
      title: 'Total Level 412 / 792 · Mithril Tier',
      subtitle: '14 / 24 Collection Log milestones unlocked.',
    });
    await sXpSkills.snap(page, 3.3);
    await sXpGif.snap(page, 3.2);

    const xpSkillsMp4 = path.join(workDir, 'scene-xp-skills.mp4');
    const xpSkillsDur = sXpSkills.encode(xpSkillsMp4);

    // Shorter trimmed version for social cutdown
    const xpSocialMp4 = path.join(workDir, 'scene-xp-social.mp4');
    runFfmpeg([
      '-i',
      xpSkillsMp4,
      '-t',
      '7.8',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '16',
      '-an',
      xpSocialMp4,
    ]);

    const xpGifMp4 = path.join(workDir, 'scene-xp-gif.mp4');
    const xpGifDur = sXpGif.encode(xpGifMp4);

    // ── Scene: 1-Click Stealth Mode (Cmd+Shift+S) ───────────────────────────
    const sStealth = new SceneRecorder(workDir, 'stealth');
    const sStealthGif = new SceneRecorder(workDir, 'stealth-gif');

    // Close drawer first so before/after transformation is dramatic
    await skillGridBtn.click().catch(() => {});
    await waitSettle(page, 250);
    await clearCaption(page);
    await setCaption(page, {
      eyebrow: '05 · 1-Click Stealth Mode (⌘⇧S)',
      title: 'Ready for client calls & executive screen shares',
      subtitle: 'Toggle once to strip every gamified label instantly.',
      neutral: false,
    });
    await sStealth.snap(page, 2.2);
    await sStealthGif.snap(page, 1.4);

    // Flip Stealth Mode ON!
    const stealthToggle = page.getByTestId('stealth-toggle');
    await stealthToggle.click();
    await page.waitForFunction(
      () => document.documentElement.getAttribute('data-stealth') === 'true',
    );
    await waitSettle(page, 250);

    // Switch caption to NEUTRAL (zero RPG wording!)
    await setCaption(page, {
      eyebrow: 'Neutral Presentation · ⌘⇧S',
      title: 'Clean engineering terminology across every screen',
      subtitle: 'Standard Pipeline · Issue Queue · Root-Cause Investigation · Run Presets.',
      neutral: true,
    });

    // Double-check zero RPG words anywhere on page including our caption
    const stealthCheckText = await page.evaluate(() => document.body.innerText);
    const forbidden =
      /\bxp\b|slayer|clue trail|ironman|\bquest|collection log|runecraft|warding|smithing|alchemy|level \d+|rpg/gi;
    const leaks = stealthCheckText.match(forbidden) ?? [];
    if (leaks.length > 0) {
      console.warn(`  [WARN] Stealth promo frame words matched: ${[...new Set(leaks)].join(', ')}`);
    }

    await sStealth.snap(page, 5.4);
    await sStealthGif.snap(page, 2.9);

    const stealthMp4 = path.join(workDir, 'scene-stealth.mp4');
    const stealthDur = sStealth.encode(stealthMp4);

    const stealthSocialMp4 = path.join(workDir, 'scene-stealth-social.mp4');
    runFfmpeg([
      '-i',
      stealthMp4,
      '-t',
      '7.1',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '16',
      '-an',
      stealthSocialMp4,
    ]);

    const stealthGifMp4 = path.join(workDir, 'scene-stealth-gif.mp4');
    const stealthGifDur = sStealthGif.encode(stealthGifMp4);

    await ctx.close();

    // ── Assemble Deliverable 1: gridstone-launch.mp4 (~48s) ─────────────────
    console.log('Assembling gridstone-launch.mp4...');
    const launchMp4 = path.join(PROMO_DIR, 'gridstone-launch.mp4');
    concatWithXfade(
      [
        { path: introLongMp4, duration: 4.0 },
        { path: onboardingMp4, duration: onboardingDur },
        { path: runtimesMp4, duration: runtimesDur },
        { path: pipelineMp4, duration: pipelineDur },
        { path: xpSkillsMp4, duration: xpSkillsDur },
        { path: stealthMp4, duration: stealthDur },
        { path: outroLongMp4, duration: 6.4 },
      ],
      launchMp4,
      { fadeDur: 0.45, crf: 22, fps: 30 },
    );

    // ── Assemble Deliverable 2: gridstone-preview.gif (~15s, < 6 MB) ────────
    console.log('Assembling gridstone-preview.gif...');
    const gifMasterMp4 = path.join(workDir, 'gif-master.mp4');
    concatWithXfade(
      [
        { path: introGifMp4, duration: 2.2 },
        { path: path.join(workDir, 'scene-onboarding.mp4'), duration: 2.2 },
        { path: xpGifMp4, duration: xpGifDur },
        { path: stealthGifMp4, duration: stealthGifDur },
        { path: outroGifMp4, duration: 2.8 },
      ],
      gifMasterMp4,
      { fadeDur: 0.3, crf: 20, fps: 12 },
    );
    const previewGif = path.join(PROMO_DIR, 'gridstone-preview.gif');
    const gifRes = buildGifFromMp4(gifMasterMp4, previewGif, workDir);
    console.log(
      `  GIF palette: ${gifRes.cfg.width}px @ ${gifRes.cfg.fps}fps, ${gifRes.cfg.maxColors} colors`,
    );

    // ── Assemble Deliverable 3: gridstone-social-stealth.mp4 (~19s) ─────────
    console.log('Assembling gridstone-social-stealth.mp4...');
    const socialStealthMp4 = path.join(PROMO_DIR, 'gridstone-social-stealth.mp4');
    concatWithXfade(
      [
        { path: introShortMp4, duration: 2.5 },
        { path: xpSocialMp4, duration: 7.8 },
        { path: stealthSocialMp4, duration: 7.1 },
        { path: outroShortMp4, duration: 2.9 },
      ],
      socialStealthMp4,
      { fadeDur: 0.4, crf: 22, fps: 30 },
    );

    // ── Assemble Deliverable 4: gridstone-social-runtimes.mp4 (~19s) ────────
    console.log('Assembling gridstone-social-runtimes.mp4...');
    const socialRuntimesMp4 = path.join(PROMO_DIR, 'gridstone-social-runtimes.mp4');
    concatWithXfade(
      [
        { path: introShortMp4, duration: 2.5 },
        { path: runtimesMp4, duration: runtimesDur },
        { path: ironmanMp4, duration: ironmanDur },
        { path: outroShortMp4, duration: 2.9 },
      ],
      socialRuntimesMp4,
      { fadeDur: 0.4, crf: 22, fps: 30 },
    );

    // ── Extract 3 verification frames into /tmp/gs-promo-check/ ─────────────
    console.log('Extracting verification frames to /tmp/gs-promo-check/...');
    const launchMeta = probeMedia(launchMp4);
    runFfmpeg([
      '-ss',
      '1.5',
      '-i',
      launchMp4,
      '-frames:v',
      '1',
      path.join(CHECK_DIR, 'frame-1-hero.png'),
    ]);
    runFfmpeg([
      '-ss',
      String(Math.min(launchMeta.duration - 10, 31.8)),
      '-i',
      launchMp4,
      '-frames:v',
      '1',
      path.join(CHECK_DIR, 'frame-2-mid.png'),
    ]);
    runFfmpeg([
      '-ss',
      String(Math.max(1, launchMeta.duration - 8.5)),
      '-i',
      launchMp4,
      '-frames:v',
      '1',
      path.join(CHECK_DIR, 'frame-3-stealth.png'),
    ]);

    // ── Print ffprobe report ────────────────────────────────────────────────
    console.log('\n=== PROMO DELIVERABLES VERIFICATION ===');
    for (const file of [launchMp4, previewGif, socialStealthMp4, socialRuntimesMp4]) {
      const m = probeMedia(file);
      const mb = (m.bytes / (1024 * 1024)).toFixed(2);
      console.log(
        `  ${path.basename(file).padEnd(30)} ${m.width}x${m.height}  ${m.codec}/${m.pixFmt}  ${m.fps} fps  ${m.duration.toFixed(2)}s  ${mb} MB`,
      );
    }
    console.log('\nVerification frames written to /tmp/gs-promo-check/:');
    for (const f of ['frame-1-hero.png', 'frame-2-mid.png', 'frame-3-stealth.png']) {
      const p = path.join(CHECK_DIR, f);
      console.log(`  - ${p} (${Math.round(fs.statSync(p).size / 1024)} KB)`);
    }
  } finally {
    await browser.close();
    await Promise.race([server.stop(), new Promise((resolve) => setTimeout(resolve, 3000))]);
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

#!/usr/bin/env node
/**
 * Capture crisp 2x high-DPI screenshots of Gridstone's live demo-seeded UI
 * into docs/screenshots/*.png using cached Playwright Chromium.
 *
 * Screenshots:
 *   1. home-dark.png        (1280x800 @2x, Obsidian Stone)
 *   2. home-light.png       (1280x800 @2x, Parchment Light)
 *   3. stealth-mode.png     (1280x800 @2x, 1-Click Stealth Mode active)
 *   4. skill-grid.png       (1280x800 @2x, 2x4 8-Skill Grid drawer open)
 *   5. pipeline-builder.png (1280x800 @2x, /pipelines full-quest DAG + YAML)
 *   6. add-repo-wizard.png  (1280x800 @2x, /add-repo live stack preview)
 *   7. runtimes-hub.png     (1280x800 @2x, /runtimes 9 runtimes & Sign-In Hub)
 *   8. mobile-inbox.png     (390x844  @2x, /m/ mobile Inbox with pending approval)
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
const OUT_DIR = path.join(ROOT, 'docs', 'screenshots');
const STATIC_DIR = path.join(ROOT, 'packages', 'web', 'dist');

function resolveChromiumExecutable() {
  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) {
      return undefined;
    }
  } catch {
    // Fall through to cache discovery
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
      if (fs.existsSync(bin)) {
        return bin;
      }
    }
  }

  const systemChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (fs.existsSync(systemChrome)) {
    return systemChrome;
  }

  return undefined;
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
        dependencies: {
          vue: '^3.5.13',
          hono: '^4.7.0',
        },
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
    '# Beacon Ledger\n\n- Run `pnpm lint` and `pnpm test` before completing any change.\n- Keep API schemas validated with Zod.\n',
  );
  fs.writeFileSync(
    path.join(repoDir, 'DESIGN.md'),
    '# Design Tokens\n\nObsidian surfaces, high-contrast ink, 4px grid.\n',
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

  // Rich multi-year levels across all 8 skills (Total 412 / 792)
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

  // Unlock 14 Collection Log milestones
  const catalogToUnlock = COLLECTION_CATALOG.slice(0, 14);
  for (const item of catalogToUnlock) {
    db.unlockCollectionItem(
      item.itemId,
      { category: item.category, name: item.name, rarity: item.rarity },
      'demo-run-001',
    );
  }

  // Add realistic completed & active runs so Command Center fleet looks alive
  const run3 = db.createRun({
    id: 'demo-run-003',
    repoId: vault.id,
    presetId: 'slayer-task',
    title: 'Fix retry backoff jitter overflow on Windows',
    prompt: 'Clamp exponential backoff timer and add regression unit test.',
    status: 'completed',
    ironmanMode: 'standard',
    branch: 'fix/retry-jitter-clamp',
    worktreePath: vault.path,
    runtimeDefault: 'ollama',
    modelDefault: 'qwen2.5-coder:14b',
    budgetUsd: 0.0,
    planMarkdown: '## Plan\n- [x] Clamp max delay to 30s\n- [x] Add property test for overflow',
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
    planMarkdown: '## Plan\n- [x] Extract verifySignature helper\n- [ ] Add replay-window tests',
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

  // Add a pending tool approval prompt alongside the seeded plan approval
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

  // Add extra cost points so Cost view & HUD totals feel realistic
  db.recordCostEntry({
    runId: run3.id,
    stageId: null,
    repoId: vault.id,
    runtime: 'ollama',
    model: 'qwen2.5-coder:14b',
    inputTokens: 12400,
    outputTokens: 3100,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0,
    source: 'local_free',
    pricingVersion: 'v1',
    ts: now - 6_500_000,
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

  // Extra completed run on forge-web for rich history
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

  // Extra active Slayer tasks
  server.orchestrator.createSlayerTask({
    repoId: forge.id,
    title: 'Split oversized CommandPalette keyboard listener',
    sourceRef: 'gh#219',
    difficulty: 'hard',
    rewardXp: 1100,
  });
  server.orchestrator.createSlayerTask({
    repoId: vault.id,
    title: 'Trim unused serde derive features in Cargo.toml',
    sourceRef: 'gh#87',
    difficulty: 'easy',
    rewardXp: 350,
  });
}

async function waitSettle(page, ms = 450) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(ms);
}

async function main() {
  if (!fs.existsSync(path.join(STATIC_DIR, 'index.html'))) {
    throw new Error(`Built web assets not found at ${STATIC_DIR}. Run pnpm build first.`);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gridstone-shots-'));
  const tmpHome = path.join(tmpRoot, 'home');
  const previewRepoPath = initPreviewGitRepo(tmpRoot);

  const server = createGridstoneServer({
    homeDir: tmpHome,
    host: '127.0.0.1',
    port: 0,
    staticDir: STATIC_DIR,
    seedDemo: true,
    manageLockFile: false,
  });

  const info = await server.start();
  enrichDemoState(server);

  const executablePath = resolveChromiumExecutable();
  const browser = await chromium.launch({
    headless: true,
    executablePath,
  });

  const captured = [];

  try {
    // ── Desktop context (1280x800 @2x) ──────────────────────────────────────
    const desktopCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
      colorScheme: 'dark',
    });
    const page = await desktopCtx.newPage();

    // Authenticate
    await page.goto(`${info.url}/auth/local?token=${encodeURIComponent(info.localToken)}`, {
      waitUntil: 'domcontentloaded',
    });
    await page.locator('main').getByRole('heading', { name: 'Command Center' }).waitFor();
    await waitSettle(page, 600);

    // 1. home-dark.png (Obsidian Stone, clean Command Center without right drawer blocking)
    await page.screenshot({ path: path.join(OUT_DIR, 'home-dark.png') });
    captured.push('home-dark.png');

    // 2. skill-grid.png (2x4 8-Skill Grid drawer open on Obsidian Stone)
    const skillGridBtn = page
      .locator('header')
      .getByRole('button', { name: /Skill Grid/i })
      .first();
    if (await skillGridBtn.isVisible().catch(() => false)) {
      await skillGridBtn.click();
    } else {
      await page
        .getByRole('button', { name: /Skill Grid/i })
        .first()
        .click();
    }
    await page
      .locator('aside')
      .getByText('Smithing')
      .first()
      .waitFor({ timeout: 5000 })
      .catch(() => {});
    await waitSettle(page, 400);
    await page.screenshot({ path: path.join(OUT_DIR, 'skill-grid.png') });
    captured.push('skill-grid.png');

    // Close right drawer for subsequent clean shots
    await skillGridBtn.click().catch(() => {});
    await waitSettle(page, 250);

    // 3. stealth-mode.png (1-Click Stealth Mode active — zero RPG wording visible!)
    const stealthToggle = page.getByTestId('stealth-toggle');
    await stealthToggle.click();
    await page.waitForFunction(
      () => document.documentElement.getAttribute('data-stealth') === 'true',
    );
    await waitSettle(page, 450);

    // Verify zero RPG wording leaked into stealth-mode.png
    const bodyText = await page.evaluate(() => document.body.innerText);
    const forbidden =
      /\bxp\b|slayer|clue trail|ironman|\bquest|collection log|runecraft|warding|smithing|alchemy|level \d+/gi;
    const matches = bodyText.match(forbidden) ?? [];
    if (matches.length > 0) {
      console.warn(
        `  [WARN] Stealth text matches found on dashboard: ${[...new Set(matches)].join(', ')}`,
      );
    }
    await page.screenshot({ path: path.join(OUT_DIR, 'stealth-mode.png') });
    captured.push('stealth-mode.png');

    // Turn stealth mode off
    await stealthToggle.click();
    await page.waitForFunction(
      () => document.documentElement.getAttribute('data-stealth') !== 'true',
    );
    await waitSettle(page, 300);

    // 4. home-light.png (Parchment Light theme)
    await page.goto(`${info.url}/themes`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('radio', { name: /Parchment Light/i }).click();
    await page.waitForFunction(
      () => document.documentElement.getAttribute('data-theme') === 'parchment-light',
    );
    await page.goto(`${info.url}/`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').getByRole('heading', { name: 'Command Center' }).waitFor();
    await waitSettle(page, 500);
    await page.screenshot({ path: path.join(OUT_DIR, 'home-light.png') });
    captured.push('home-light.png');

    // Switch back to Obsidian Stone for remaining dark shots
    await page.goto(`${info.url}/themes`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('radio', { name: /Obsidian Stone/i }).click();
    await page.waitForFunction(
      () => document.documentElement.getAttribute('data-theme') === 'obsidian-stone',
    );

    // 5. pipeline-builder.png (/pipelines showing full-quest visual DAG + YAML)
    await page.goto(`${info.url}/pipelines`, { waitUntil: 'domcontentloaded' });
    await waitSettle(page, 550);
    await page.screenshot({ path: path.join(OUT_DIR, 'pipeline-builder.png') });
    captured.push('pipeline-builder.png');

    // 6. add-repo-wizard.png (/add-repo showing live auto-detected stack preview)
    await page.goto(`${info.url}/add-repo`, { waitUntil: 'domcontentloaded' });
    await page.getByPlaceholder('/Users/you/Code/my-repo').fill(previewRepoPath);
    await page.getByRole('button', { name: 'Detect Stack & Preview' }).click();
    await page.getByRole('heading', { name: 'beacon-ledger' }).waitFor({ timeout: 10000 });
    await waitSettle(page, 450);
    await page.screenshot({ path: path.join(OUT_DIR, 'add-repo-wizard.png') });
    captured.push('add-repo-wizard.png');

    // 7. runtimes-hub.png (/runtimes showing all 9 runtimes & Sign-In Hub)
    await page.goto(`${info.url}/runtimes`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').getByRole('heading', { name: 'Runtimes & Sign-In Hub' }).waitFor();
    // Ping mock runtime so one green OK pill is live
    const mockCard = page
      .locator('main div.rounded-\\[8px\\]')
      .filter({ hasText: 'Mock Runtime' })
      .first();
    await mockCard
      .getByRole('button', { name: 'Ping ($0)' })
      .click()
      .catch(() => {});
    await waitSettle(page, 600);
    await page.screenshot({ path: path.join(OUT_DIR, 'runtimes-hub.png') });
    captured.push('runtimes-hub.png');

    await desktopCtx.close();

    // ── Mobile context (390x844 @2x) ─────────────────────────────────────────
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      colorScheme: 'dark',
    });
    const mPage = await mobileCtx.newPage();

    // Mint pairing code and exchange into /m/
    await mPage.request.post(`${info.url}/auth/local`, { data: { token: info.localToken } });
    const pairRes = await mPage.request.post(`${info.url}/api/pair/create`, {
      data: { scope: 'mobile' },
    });
    const pairData = await pairRes.json();
    await mPage.goto(`${info.url}/m/pair#code=${encodeURIComponent(pairData.code)}`, {
      waitUntil: 'domcontentloaded',
    });
    await mPage.waitForURL(new RegExp(`^${info.url}/m/?$`));
    await mPage.getByRole('heading', { name: 'Pending Approvals' }).waitFor();
    await waitSettle(mPage, 500);
    await mPage.screenshot({ path: path.join(OUT_DIR, 'mobile-inbox.png') });
    captured.push('mobile-inbox.png');

    await mobileCtx.close();
  } finally {
    await browser.close();
    await Promise.race([server.stop(), new Promise((resolve) => setTimeout(resolve, 3000))]);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log(`Captured ${captured.length} high-DPI screenshots in docs/screenshots/:`);
  for (const name of captured) {
    const stat = fs.statSync(path.join(OUT_DIR, name));
    console.log(`  - ${name} (${Math.round(stat.size / 1024)} KB)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import {
  type GridstoneServerInstance,
  createGridstoneServer,
} from '../packages/server/dist/index.js';

const STEALTH_FORBIDDEN_RE =
  /\bxp\b|slayer|clue trail|ironman|\bquests?\b|collection log|runecraft|warding|smithing|alchemy|level \d+|masterwork|\bbronze\b|\bmithril\b|\badamant\b|\brune\b|\blvl\s+\d+\b|\bboss\b|\bguild\b|bank preset|\bforge\b/i;

const ALL_RUNTIMES = [
  'claude',
  'agy',
  'pi',
  'omp',
  'codex',
  'gemini',
  'ollama',
  'local-openai',
  'mock',
] as const;

const STEALTH_ROUTES = [
  '/',
  '/inbox',
  '/pipelines',
  '/bank-presets',
  '/costs',
  '/runtimes',
  '/slayer',
  '/clue-trails',
  '/plugins',
  '/themes',
  '/skill-card',
] as const;

function initTempGitRepo(rootDir: string): string {
  const repoDir = path.join(rootDir, 'demo-app');
  fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, 'package.json'),
    JSON.stringify(
      {
        name: 'demo-app',
        version: '0.1.0',
        type: 'module',
        scripts: {
          lint: 'node -e "process.exit(0)"',
          test: 'node -e "process.exit(0)"',
          typecheck: 'node -e "process.exit(0)"',
        },
        devDependencies: {
          typescript: '^5.8.0',
          vitest: '^3.1.1',
        },
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(path.join(repoDir, 'tsconfig.json'), '{ "compilerOptions": {} }\n');
  fs.writeFileSync(path.join(repoDir, 'src', 'index.ts'), 'export const value = 1;\n');
  fs.writeFileSync(
    path.join(repoDir, 'AGENTS.md'),
    '# Demo App\n\nKeep changes minimal and verified.\n',
  );

  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'test@example.invalid'], {
    cwd: repoDir,
    stdio: 'pipe',
  });
  execFileSync('git', ['config', 'user.name', 'Test Engineer'], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: repoDir, stdio: 'pipe' });
  return repoDir;
}

function findExternalSvgRefs(svg: string): string[] {
  const findings: string[] = [];
  if (/<image\b/i.test(svg)) {
    findings.push('contains <image> element');
  }
  if (/<foreignObject\b/i.test(svg)) {
    findings.push('contains <foreignObject> element');
  }
  // Allow only the standard SVG XML namespace declaration on xmlns / xmlns:xlink
  const withoutStdXmlns = svg
    .replace(/\bxmlns(?::[a-z]+)?="http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)"/gi, '')
    .replace(/\bxmlns(?::[a-z]+)?='http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)'/gi, '');
  const urls = withoutStdXmlns.match(/https?:\/\/[^\s"'<>)]+/gi) ?? [];
  for (const url of urls) {
    findings.push(`external URL: ${url}`);
  }
  return findings;
}

async function authenticateLocal(page: Page, baseUrl: string, localToken: string): Promise<void> {
  await page.goto(`${baseUrl}/auth/local?token=${encodeURIComponent(localToken)}`, {
    waitUntil: 'domcontentloaded',
  });
  await expect(page.locator('main').getByRole('heading', { name: 'Command Center' })).toBeVisible();
}

function attachErrorCollectors(page: Page): {
  pageErrors: string[];
  server5xx: string[];
  consoleErrors: string[];
} {
  const pageErrors: string[] = [];
  const server5xx: string[] = [];
  const consoleErrors: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('response', (res) => {
    if (res.status() >= 500) {
      server5xx.push(`${res.status()} ${res.url()}`);
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  return { pageErrors, server5xx, consoleErrors };
}

test.describe('Gridstone E2E Suite', () => {
  let tmpRoot: string;
  let gridstoneHome: string;
  let tempRepoPath: string;
  let server: GridstoneServerInstance;
  let baseUrl: string;
  let localToken: string;
  let createdRunId = '';
  let forkedRunId = '';

  test.beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gridstone-e2e-'));
    gridstoneHome = path.join(tmpRoot, 'home');
    tempRepoPath = initTempGitRepo(tmpRoot);

    const staticDir = path.resolve(process.cwd(), 'packages/web/dist');
    expect(fs.existsSync(path.join(staticDir, 'index.html'))).toBe(true);

    server = createGridstoneServer({
      homeDir: gridstoneHome,
      host: '127.0.0.1',
      port: 0,
      staticDir,
      manageLockFile: false,
    });
    const info = await server.start();
    baseUrl = info.url;
    localToken = info.localToken;
  });

  test.afterAll(async () => {
    if (server) {
      // Bound stop() because tool_exec waiters can hang stopAll() (documented bug)
      await Promise.race([
        server.stop(),
        new Promise<void>((resolve) => setTimeout(resolve, 3_000)),
      ]);
    }
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('1. Obsidian Stone dark happy path: repo, runtimes, full-quest, approvals, XP, HUD, fork, Ironman, SVG card', async ({
    page,
  }) => {
    const { pageErrors, server5xx } = attachErrorCollectors(page);
    await authenticateLocal(page, baseUrl, localToken);

    // Default theme check
    const initialTheme = await page.evaluate(() => ({
      dataTheme: document.documentElement.getAttribute('data-theme'),
      bgCanvas: getComputedStyle(document.documentElement)
        .getPropertyValue('--gs-bg-canvas')
        .trim()
        .toLowerCase(),
    }));
    expect(initialTheme.dataTheme).toBe('obsidian-stone');
    expect(initialTheme.bgCanvas).toBe('#0d0f12');

    // Add-Repo Wizard
    await page.getByRole('button', { name: '+ Add Your First Repo' }).click();
    await expect(
      page.locator('main').getByRole('heading', { name: 'Add Repository' }),
    ).toBeVisible();
    await page.getByPlaceholder('~/Code/my-repo').fill(tempRepoPath);
    await page.getByRole('button', { name: 'Detect Stack & Preview' }).click();

    await expect(page.getByRole('heading', { name: 'demo-app' })).toBeVisible();
    const previewText = await page.locator('main').innerText();
    expect(previewText).toMatch(/typescript|javascript/i);
    await page.getByRole('button', { name: 'Save Repository' }).click();
    await expect(
      page.locator('main').getByRole('heading', { name: 'Command Center' }),
    ).toBeVisible();

    // Runtimes & Sign-In Hub: all 9 runtimes + 1-click Health Ping on mock
    await page.getByRole('button', { name: 'Runtimes', exact: true }).click();
    await expect(
      page.locator('main').getByRole('heading', { name: 'Runtimes & Sign-In Hub' }),
    ).toBeVisible();
    for (const rt of ALL_RUNTIMES) {
      await expect(page.locator('main').getByText(rt, { exact: true }).first()).toBeVisible();
    }
    const mockCard = page
      .locator('main div.rounded-\\[8px\\]')
      .filter({ hasText: 'Mock Runtime' })
      .first();
    await mockCard.getByRole('button', { name: 'Ping ($0)' }).click();
    await expect(mockCard.getByText(/OK · \d+ms/)).toBeVisible();

    // Launch full-quest run on temp repo using mock runtime
    await page.getByRole('button', { name: 'Command Center', exact: true }).click();
    await expect(
      page.locator('main').getByRole('heading', { name: 'Command Center' }),
    ).toBeVisible();
    await page.getByLabel('Pipeline preset').selectOption('full-quest');
    await page.getByLabel('Runtime').selectOption('mock');
    await page
      .getByLabel('Task prompt')
      .fill('[scenario:full-quest] Implement verified widget helper');
    await page.getByRole('button', { name: 'Launch', exact: true }).click();

    await page.waitForURL(/\/runs\/[^/]+$/);
    createdRunId = page.url().split('/runs/')[1] ?? '';
    expect(createdRunId).toBeTruthy();

    // Wait for Plan Approval gate in Needs You inbox
    await page.getByRole('button', { name: /Needs You/ }).click();
    await expect(page.locator('main').getByRole('heading', { name: 'Needs You' })).toBeVisible();
    await expect(page.locator('main').getByText('Plan Approval (demo-app)')).toBeVisible({
      timeout: 15_000,
    });
    await page.getByRole('button', { name: 'Approve Plan' }).first().click();

    // Wait for permission prompt (edit_file) in Needs You inbox and approve it via UI,
    // then approve any subsequent tool_exec prompts emitted by later full-quest stages
    await expect(
      page
        .locator('main')
        .getByText(/edit_file/i)
        .first(),
    ).toBeVisible({
      timeout: 15_000,
    });
    await page.getByRole('button', { name: 'Approve Once' }).first().click();

    const deadline = Date.now() + 25_000;
    let lastStatus = 'unknown';
    while (Date.now() < deadline) {
      const statusRes = await page.request.get(`${baseUrl}/api/runs/${createdRunId}`);
      if (statusRes.ok()) {
        const data = (await statusRes.json()) as { run: { status: string } };
        lastStatus = data.run.status;
        if (lastStatus === 'completed' || lastStatus === 'failed' || lastStatus === 'cancelled') {
          break;
        }
      }
      const permsRes = await page.request.get(
        `${baseUrl}/api/permissions?status=pending&runId=${encodeURIComponent(createdRunId)}`,
      );
      if (permsRes.ok()) {
        const pData = (await permsRes.json()) as {
          permissions: Array<{ id: string; category: string }>;
        };
        for (const p of pData.permissions) {
          await page.request.post(`${baseUrl}/api/permissions/${p.id}/decide`, {
            data: { decision: p.category === 'plan_approval' ? 'approve' : 'allow_once' },
          });
        }
      }
      await page.waitForTimeout(250);
    }
    expect(lastStatus).toBe('completed');

    // Anti-gaming invariant: mock runtime completions must not farm verified skill XP
    const xpEventsRes = await page.request.get(`${baseUrl}/api/progression/events`);
    expect(xpEventsRes.ok()).toBe(true);
    const xpEventsData = (await xpEventsRes.json()) as {
      events: Array<{ runId: string; skillId: string; deltaXp: number }>;
    };
    const runXpEvents = xpEventsData.events.filter((e) => e.runId === createdRunId);
    expect(runXpEvents).toHaveLength(0);

    const skillsRes = await page.request.get(`${baseUrl}/api/progression/skills`);
    expect(skillsRes.ok()).toBe(true);
    const skillsData = (await skillsRes.json()) as { totalXp: number; skills: unknown[] };
    expect(skillsData.totalXp).toBe(0);
    expect(skillsData.skills).toHaveLength(8);

    // Confirm Floating XP Drop or skill drawer reflects XP
    await page.getByRole('button', { name: 'Skill Grid' }).click();
    const skillGrid = page.getByRole('complementary', { name: 'Skill Grid' });
    await expect(skillGrid).toBeVisible();
    for (const name of [
      'Architecture',
      'Smithing',
      'Warding',
      'Slayer',
      'Alchemy',
      'Agility',
      'Diplomacy',
      'Runecrafting',
    ]) {
      await expect(skillGrid.getByText(name, { exact: true })).toBeVisible();
    }
    await expect(skillGrid.getByText(new RegExp(`${skillsData.totalXp} XP`))).toBeVisible();
    await page.getByRole('button', { name: 'Close right drawer' }).click();

    // Open 24-Slot Collection Log modal
    await page.getByRole('button', { name: 'Collection Log' }).click();
    const colDialog = page.getByRole('dialog', { name: 'Collection Log' });
    await expect(colDialog).toBeVisible();
    await expect(colDialog.getByText(/\d+ \/ 24 verified milestones unlocked/)).toBeVisible();
    await colDialog.getByRole('button', { name: 'Close Collection Log' }).click();
    await expect(colDialog).toBeHidden();

    // Checkpoint Rewind & Fork UI
    await page.goto(`${baseUrl}/runs/${createdRunId}`);
    await page.getByRole('tab', { name: 'Checkpoints' }).click();
    const rewindBtn = page.getByRole('button', { name: 'Rewind' }).first();
    await expect(rewindBtn).toBeVisible({ timeout: 10_000 });
    page.once('dialog', (dialog) => void dialog.accept());
    await rewindBtn.click();
    await expect(page.getByText(/Rewound working tree to checkpoint/)).toBeVisible();

    await page.getByRole('button', { name: 'Fork…' }).first().click();
    const forkDialog = page.getByRole('dialog');
    await expect(forkDialog.getByText('Fork from Checkpoint')).toBeVisible();
    await forkDialog.locator('select').selectOption('mock');
    await forkDialog.locator('input[placeholder*="claude-sonnet"]').fill('mock-fast');
    await forkDialog.getByRole('button', { name: 'Launch Fork' }).click();

    await page.waitForURL(new RegExp(`/runs/(?!${createdRunId}$)[^/]+$`));
    forkedRunId = page.url().split('/runs/')[1] ?? '';
    expect(forkedRunId).toBeTruthy();
    expect(forkedRunId).not.toBe(createdRunId);
    await expect(page.getByText('model: mock-fast')).toBeVisible();

    // Toggle Ironman Mode -> cloud runtime (claude) blocked, mock allowed
    await page.getByRole('button', { name: 'Command Center', exact: true }).click();
    const ironmanHeaderBtn = page.locator('header').getByRole('button', { name: /Ironman Mode/i });
    await ironmanHeaderBtn.click();
    await page.locator('header').getByRole('radio', { name: 'Ironman', exact: true }).click();
    // Wait for PATCH /api/settings to stick
    await expect
      .poll(async () => {
        const res = await page.request.get(`${baseUrl}/api/settings`);
        const data = (await res.json()) as { settings: { ironmanMode: string } };
        return data.settings.ironmanMode;
      })
      .toBe('standard');
    await page.keyboard.press('Escape');

    // Verify API enforces global Ironman Mode when ironmanMode is omitted
    const reposForIronman = (
      (await (await page.request.get(`${baseUrl}/api/repos`)).json()) as {
        repos: Array<{ id: string }>;
      }
    ).repos;
    const omittedIronmanRes = await page.request.post(`${baseUrl}/api/runs`, {
      data: {
        repoId: reposForIronman[0]!.id,
        presetId: 'quick-strike',
        runtime: 'claude',
        prompt: 'Should be blocked by global Ironman',
      },
    });
    expect(omittedIronmanRes.status()).toBe(403);
    const omittedBody = (await omittedIronmanRes.json()) as { code: string; error: string };
    expect(omittedBody.code).toBe('IRONMAN_VIOLATION');

    // Confirm mock runtime is still allowed while Ironman is enabled
    const mockIronmanRes = await page.request.post(`${baseUrl}/api/runs`, {
      data: {
        repoId: reposForIronman[0]!.id,
        presetId: 'quick-strike',
        runtime: 'mock',
        prompt: '[scenario:ironman-local] Allowed local mock run',
        title: 'Allowed local mock run',
      },
    });
    expect(mockIronmanRes.status()).toBe(201);

    // Turn Ironman back off after verifying API policy
    await page.request.patch(`${baseUrl}/api/settings`, { data: { ironmanMode: 'none' } });

    // Skill Card Exporter (/skill-card) + /api/progression/card.svg
    await page.goto(`${baseUrl}/skill-card`);
    const previewImg = page.locator('img[width="520"][height="220"]');
    await expect(previewImg).toBeVisible();
    const dataSrc = (await previewImg.getAttribute('src')) ?? '';
    expect(dataSrc.startsWith('data:image/svg+xml')).toBe(true);
    const decodedPreviewSvg = decodeURIComponent(dataSrc.split(',')[1] ?? '');
    expect(decodedPreviewSvg).toContain('<svg');
    expect(decodedPreviewSvg).toContain('width="520"');
    expect(decodedPreviewSvg).toContain('height="220"');
    expect(findExternalSvgRefs(decodedPreviewSvg)).toEqual([]);

    const cardRes = await page.request.get(`${baseUrl}/api/progression/card.svg`);
    expect(cardRes.ok()).toBe(true);
    expect(cardRes.headers()['content-type']).toContain('image/svg+xml');
    const serverSvg = await cardRes.text();
    expect(serverSvg).toMatch(/^<svg\b/);
    expect(serverSvg).toContain('width="520"');
    expect(serverSvg).toContain('height="220"');
    expect(serverSvg).toContain('</svg>');
    expect(findExternalSvgRefs(serverSvg)).toEqual([]);

    // Confirm valid XML in browser DOMParser
    const xmlError = await page.evaluate((markup) => {
      const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
      const err = doc.querySelector('parsererror');
      return err ? err.textContent : null;
    }, serverSvg);
    expect(xmlError).toBeNull();

    // Also ensure a Slayer task exists for Stealth Mode test
    const reposData = (await (await page.request.get(`${baseUrl}/api/repos`)).json()) as {
      repos: Array<{ id: string }>;
    };
    await page.request.post(`${baseUrl}/api/progression/slayer`, {
      data: {
        repoId: reposData.repos[0]!.id,
        title: 'Clean up TODO in parser',
        difficulty: 'medium',
        sourceRef: '#101',
      },
    });

    // Command Palette (Cmd+K / Ctrl+K): open, filter, close
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+K' : 'Control+K');
    const paletteDialog = page.getByRole('dialog', { name: 'Command palette' });
    if (!(await paletteDialog.isVisible())) {
      await page.getByRole('button', { name: 'Open command palette' }).first().click();
    }
    await expect(paletteDialog).toBeVisible();
    await paletteDialog.getByRole('textbox', { name: 'Search commands' }).fill('runtimes');
    await expect(paletteDialog.getByText('Runtimes & Sign-In Hub')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(paletteDialog).toBeHidden();

    // Neutral SVG skill card endpoint (?stealth=true vs ?stealth=false)
    const neutralCardRes = await page.request.get(
      `${baseUrl}/api/progression/card.svg?stealth=true&theme=light`,
    );
    expect(neutralCardRes.ok()).toBe(true);
    const neutralSvg = await neutralCardRes.text();
    expect(neutralSvg).toMatch(/^<svg\b/);
    expect(neutralSvg).not.toMatch(STEALTH_FORBIDDEN_RE);
    expect(findExternalSvgRefs(neutralSvg)).toEqual([]);

    const standardCardRes = await page.request.get(
      `${baseUrl}/api/progression/card.svg?stealth=false&theme=dark`,
    );
    expect(standardCardRes.ok()).toBe(true);
    const standardSvg = await standardCardRes.text();
    expect(standardSvg).toMatch(/^<svg\b/);
    expect(findExternalSvgRefs(standardSvg)).toEqual([]);

    // Re-enable global Ironman Mode and test Dashboard Quick Launch UI enforcement
    await page.request.patch(`${baseUrl}/api/settings`, { data: { ironmanMode: 'standard' } });
    await page.goto(`${baseUrl}/`);
    await page.getByLabel('Pipeline preset').selectOption('quick-strike');
    await page.getByLabel('Runtime').selectOption('claude');
    await page.getByLabel('Task prompt').fill('Should be blocked by global Ironman');
    await page.getByRole('button', { name: 'Launch', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(/ironman|local-only|blocked|cloud/i);

    await page.request.patch(`${baseUrl}/api/settings`, { data: { ironmanMode: 'none' } });

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });

  test('2. Theme switching: Parchment Light and High Contrast update data-theme and --gs-bg-canvas', async ({
    page,
  }) => {
    const { pageErrors, server5xx } = attachErrorCollectors(page);
    await authenticateLocal(page, baseUrl, localToken);

    await page.goto(`${baseUrl}/themes`);
    await page.getByRole('radio', { name: /Parchment Light/i }).click();
    const lightState = await page.evaluate(() => ({
      dataTheme: document.documentElement.getAttribute('data-theme'),
      bgCanvas: getComputedStyle(document.documentElement)
        .getPropertyValue('--gs-bg-canvas')
        .trim()
        .toLowerCase(),
    }));
    expect(lightState.dataTheme).toBe('parchment-light');
    expect(lightState.bgCanvas).toBe('#f6f2e9');

    await page.getByRole('radio', { name: /High Contrast/i }).click();
    const hcState = await page.evaluate(() => ({
      dataTheme: document.documentElement.getAttribute('data-theme'),
      bgCanvas: getComputedStyle(document.documentElement)
        .getPropertyValue('--gs-bg-canvas')
        .trim()
        .toLowerCase(),
    }));
    expect(hcState.dataTheme).toBe('high-contrast');
    expect(hcState.bgCanvas).toBe('#000000');

    // Reset back to Obsidian Stone
    await page.getByRole('radio', { name: /Obsidian Stone/i }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme')))
      .toBe('obsidian-stone');

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });

  test('3. Stealth Mode (Cmd+Shift+S / toggle) zero-leakage gate across all primary routes', async ({
    page,
  }) => {
    const { pageErrors, server5xx } = attachErrorCollectors(page);
    await authenticateLocal(page, baseUrl, localToken);

    // Activate Stealth Mode via keyboard shortcut (Control+Shift+S works across Linux/macOS headless)
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+S' : 'Control+Shift+S');
    const stealthToggle = page.getByTestId('stealth-toggle');
    // Fallback check: verify shortcut toggled aria-pressed; if Meta isn't mapped in Chromium headless, click button
    const pressedAfterShortcut = await stealthToggle.getAttribute('aria-pressed');
    if (pressedAfterShortcut !== 'true') {
      await stealthToggle.click();
    }
    await expect(stealthToggle).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-stealth')))
      .toBe('true');

    const leaks: Array<{ route: string; match: string; snippet: string }> = [];
    const routesToCheck: string[] = [...STEALTH_ROUTES];
    if (createdRunId) {
      routesToCheck.push(`/runs/${createdRunId}`);
    }

    for (const route of routesToCheck) {
      await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-stealth')))
        .toBe('true');
      // Ignore only the literal test-fixture mock scenario directives echoed from Test 1's prompts
      const rawBodyText = await page.evaluate(() => document.body.innerText);
      const bodyText = rawBodyText.replace(
        /\[scenario:[a-z-]+\]|scenario-full-quest|\[full-quest\]/gi,
        '',
      );
      const globalRe = new RegExp(STEALTH_FORBIDDEN_RE.source, 'gi');
      for (const m of bodyText.matchAll(globalRe)) {
        const idx = m.index ?? 0;
        const snippet = bodyText
          .slice(Math.max(0, idx - 30), Math.min(bodyText.length, idx + m[0].length + 30))
          .replace(/\s+/g, ' ');
        leaks.push({ route, match: m[0], snippet });
      }
    }

    // Confirm PluginManagerDrawer hides stealthHidden modules in Stealth Mode
    await page.goto(`${baseUrl}/plugins`, { waitUntil: 'networkidle' });
    const mainText = await page.locator('main').innerText();
    expect(mainText).not.toContain('XP Drops');
    expect(mainText).not.toContain('Skill Grid');
    expect(mainText).not.toContain('Audio Chimes');
    expect(mainText).not.toContain('Collection Log');

    // Turn Stealth Mode back off cleanly
    await stealthToggle.click();
    await expect(stealthToggle).toHaveAttribute('aria-pressed', 'false');

    expect(leaks, `Stealth leaks detected:\n${JSON.stringify(leaks, null, 2)}`).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });

  test('4. Mobile /m/ (390x844): pairing exchange, redirect, all 4 bottom tabs, touch layout, zero console/page errors', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const { pageErrors, server5xx, consoleErrors } = attachErrorCollectors(page);

    // Mint pairing code via authenticated request
    const authRes = await page.request.post(`${baseUrl}/auth/local`, {
      data: { token: localToken },
    });
    expect(authRes.ok()).toBe(true);
    const pairRes = await page.request.post(`${baseUrl}/api/pair/create`, {
      data: { scope: 'mobile' },
    });
    expect(pairRes.status()).toBe(201);
    const pairData = (await pairRes.json()) as { code: string; url: string };
    expect(pairData.code).toBeTruthy();

    // Open /m/pair#code=<code> and verify exchange + redirect to /m/
    await page.goto(`${baseUrl}/m/pair#code=${encodeURIComponent(pairData.code)}`);
    await page.waitForURL(new RegExp(`^${baseUrl}/m/?$`));
    expect(page.url()).not.toContain('#code=');

    const tokenStored = await page.evaluate(() =>
      window.localStorage.getItem('gridstone:device-token'),
    );
    expect(tokenStored).toBeTruthy();

    // Verify all 4 bottom tabs render and switch cleanly
    const nav = page.getByRole('navigation', { name: 'Mobile navigation' });
    await expect(nav).toBeVisible();
    const tabButtons = nav.getByRole('button');
    await expect(tabButtons).toHaveCount(4);

    // Check 44px+ touch targets and no horizontal overflow on each tab
    for (let i = 0; i < 4; i++) {
      const btn = tabButtons.nth(i);
      const box = await btn.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      await btn.click();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(overflow).toBe(false);
    }

    // Spot-check tab headings
    await tabButtons.nth(0).click();
    await expect(page.getByRole('heading', { name: 'Pending Approvals' })).toBeVisible();
    await tabButtons.nth(1).click();
    await expect(page.getByRole('heading', { name: 'Runs' })).toBeVisible();
    await tabButtons.nth(2).click();
    await expect(page.getByRole('heading', { name: 'Launch Run' })).toBeVisible();
    await tabButtons.nth(3).click();
    await expect(page.getByRole('heading', { name: /Guild|Summary/ })).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
    expect(consoleErrors).toEqual([]);
    await context.close();
  });
});

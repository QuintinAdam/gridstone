import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RUNTIME_IDS, StateDb } from '@gridstone/core';
import { createGridstoneServer } from '@gridstone/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type CliIo,
  getBooleanFlag,
  getNumberFlag,
  getStringFlag,
  isTailscaleIpv4,
  parseArgs,
  runCli,
  writeDaemonLock,
} from '../src/index.js';

function createBufferIo(): { io: CliIo; getStdout: () => string; getStderr: () => string } {
  let out = '';
  let err = '';
  return {
    io: {
      stdout: (text: string) => {
        out += text;
      },
      stderr: (text: string) => {
        err += text;
      },
      isTty: false,
    },
    getStdout: () => out,
    getStderr: () => err,
  };
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initTempGitRepo(repoDir: string): void {
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
  fs.writeFileSync(
    path.join(repoDir, 'package.json'),
    JSON.stringify({
      name: 'demo-app',
      scripts: { test: 'vitest run', lint: 'biome check .' },
      devDependencies: { typescript: '^5.8.0', vitest: '^3.0.0' },
    }),
    'utf8',
  );
  fs.writeFileSync(path.join(repoDir, 'tsconfig.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(repoDir, 'AGENTS.md'), '# Agent instructions\n', 'utf8');
}

describe('@gridstone/cli', () => {
  let homeDir: string;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = makeTempDir('gridstone-cli-test-');
    homeDir = path.join(tempRoot, 'home');
    fs.mkdirSync(homeDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  describe('parseArgs', () => {
    it('parses commands, positionals, value flags, booleans, aliases, and -- separator', () => {
      const parsed = parseArgs([
        'run',
        'my-repo',
        '--preset',
        'quick-strike',
        '--prompt=Fix bug',
        '--dry-run',
        '--no-open',
        '-p',
        '4400',
        '--',
        '--literal-arg',
      ]);

      expect(parsed.command).toBe('run');
      expect(parsed.positionals).toEqual(['my-repo', '--literal-arg']);
      expect(getStringFlag(parsed.flags, 'preset')).toBe('quick-strike');
      expect(getStringFlag(parsed.flags, 'prompt')).toBe('Fix bug');
      expect(getBooleanFlag(parsed.flags, 'dry-run')).toBe(true);
      expect(getBooleanFlag(parsed.flags, 'open', true)).toBe(false);
      expect(getNumberFlag(parsed.flags, 'port')).toBe(4400);
    });

    it('detects Tailscale CGNAT IPv4 range accurately', () => {
      expect(isTailscaleIpv4('100.64.0.1')).toBe(true);
      expect(isTailscaleIpv4('100.100.42.9')).toBe(true);
      expect(isTailscaleIpv4('100.127.255.254')).toBe(true);
      expect(isTailscaleIpv4('100.63.255.255')).toBe(false);
      expect(isTailscaleIpv4('100.128.0.1')).toBe(false);
      expect(isTailscaleIpv4('127.0.0.1')).toBe(false);
      expect(isTailscaleIpv4('100.64.1.1abc')).toBe(false);
    });

    it('rejects unknown flags and missing values, and accepts values starting with -', () => {
      expect(() => parseArgs(['run', '--unknown-flag'])).toThrow(/Unknown flag/);
      expect(() => parseArgs(['start', '--port'])).toThrow(/requires a value/);
      const parsed = parseArgs([
        'run',
        'repo',
        '--prompt',
        '-leading-dash',
        '--ironman',
        'hardcore',
      ]);
      expect(getStringFlag(parsed.flags, 'prompt')).toBe('-leading-dash');
      expect(getStringFlag(parsed.flags, 'ironman')).toBe('hardcore');
    });
  });

  describe('--help and --version', () => {
    it('prints usage text and exits 0 for --help', async () => {
      const buf = createBufferIo();
      const code = await runCli(['--help'], buf.io);
      expect(code).toBe(0);
      expect(buf.getStdout()).toContain('gridstone');
      expect(buf.getStdout()).toContain('doctor');
      expect(buf.getStdout()).toContain('export-card');
      expect(buf.getStdout()).toContain('pair');
      expect(buf.getStdout()).toContain('presets');
    });

    it('prints version for --version', async () => {
      const buf = createBufferIo();
      const code = await runCli(['--version'], buf.io);
      expect(code).toBe(0);
      expect(buf.getStdout().trim()).toMatch(/^\d+\.\d+\.\d+/);
    });

    it('returns non-zero for unknown command', async () => {
      const buf = createBufferIo();
      const code = await runCli(['nonexistent-cmd'], buf.io);
      expect(code).toBe(1);
      expect(buf.getStderr()).toContain('unknown command');
    });
  });

  describe('doctor', () => {
    it('runs doctor --json --redact returning all 9 runtimes without leaking secrets', async () => {
      const buf = createBufferIo();
      const code = await runCli(['doctor', '--json', '--redact', '--timeout', '1500'], buf.io);
      expect(code).toBe(0);

      const raw = buf.getStdout();
      const report = JSON.parse(raw) as {
        redacted: boolean;
        runtimes: Array<{ runtimeId: string; auth: { state: string } }>;
        summary: { total: number };
      };
      expect(report.redacted).toBe(true);
      expect(report.summary.total).toBe(RUNTIME_IDS.length);
      const ids = report.runtimes.map((r) => r.runtimeId).sort();
      expect(ids).toEqual([...RUNTIME_IDS].sort());
      expect(raw).not.toMatch(/sk-ant-[A-Za-z0-9_-]{10,}|ghp_[A-Za-z0-9]{10,}/);
    });
  });

  describe('add', () => {
    it('registers a temp git repo, detects stack, quarantines .gridstone.json, and trusts with --trust', async () => {
      const repoDir = path.join(tempRoot, 'demo-repo');
      initTempGitRepo(repoDir);
      fs.writeFileSync(
        path.join(repoDir, '.gridstone.json'),
        JSON.stringify({
          version: 1,
          displayName: 'Demo Repo',
          commands: { test: ['node', '-e', 'process.exit(0)'] },
        }),
        'utf8',
      );

      // First add without --trust should quarantine
      const buf1 = createBufferIo();
      const code1 = await runCli(['add', repoDir, '--home', homeDir], buf1.io);
      expect(code1).toBe(0);
      expect(buf1.getStdout()).toContain('demo-repo');
      expect(buf1.getStdout()).toContain('AGENTS.md');
      expect(buf1.getStdout()).toContain('quarantined');

      // Verify persisted in StateDb and repos.json
      const db1 = new StateDb(path.join(homeDir, 'state.db'));
      const saved1 = db1.getRepoByPath(fs.realpathSync(repoDir));
      expect(saved1).not.toBeNull();
      expect(saved1?.trustedLocalHash).toBeNull();
      db1.close();
      expect(fs.existsSync(path.join(homeDir, 'repos.json'))).toBe(true);

      // Re-add with --trust approves trust hash
      const buf2 = createBufferIo();
      const code2 = await runCli(
        ['add', repoDir, '--name', 'Demo Custom', '--trust', '--home', homeDir],
        buf2.io,
      );
      expect(code2).toBe(0);
      expect(buf2.getStdout()).toContain('Demo Custom');
      expect(buf2.getStdout()).toContain('trusted (');

      const db2 = new StateDb(path.join(homeDir, 'state.db'));
      const saved2 = db2.getRepoByPath(fs.realpathSync(repoDir));
      expect(saved2?.trustedLocalHash).toMatch(/^[0-9a-f]{64}$/);
      db2.close();
    });

    it('supports --scan to register multiple git repos in a parent directory', async () => {
      const workspace = path.join(tempRoot, 'workspace');
      initTempGitRepo(path.join(workspace, 'repo-alpha'));
      initTempGitRepo(path.join(workspace, 'repo-beta'));

      const buf = createBufferIo();
      const code = await runCli(['add', workspace, '--scan', '--home', homeDir], buf.io);
      expect(code).toBe(0);
      expect(buf.getStdout()).toContain('Found 2 git repositories');
      expect(buf.getStdout()).toContain('repo-alpha');
      expect(buf.getStdout()).toContain('repo-beta');
    });
  });

  describe('presets', () => {
    it('lists all 5 built-in presets', async () => {
      const buf = createBufferIo();
      const code = await runCli(['presets', 'list', '--home', homeDir], buf.io);
      expect(code).toBe(0);
      const out = buf.getStdout();
      expect(out).toContain('full-quest');
      expect(out).toContain('quick-strike');
      expect(out).toContain('slayer-task');
      expect(out).toContain('clue-trail');
      expect(out).toContain('review-only');
    });

    it('exports and imports a preset YAML cleanly', async () => {
      const exportedPath = path.join(tempRoot, 'quick.yml');
      const expBuf = createBufferIo();
      const expCode = await runCli(
        ['presets', 'export', 'quick-strike', '--out', exportedPath, '--home', homeDir],
        expBuf.io,
      );
      expect(expCode).toBe(0);
      expect(fs.existsSync(exportedPath)).toBe(true);

      const customYaml = fs
        .readFileSync(exportedPath, 'utf8')
        .replace('id: quick-strike', 'id: my-custom-flow')
        .replace('name: Quick Strike', 'name: My Custom Flow');
      const customPath = path.join(tempRoot, 'custom.yml');
      fs.writeFileSync(customPath, customYaml, 'utf8');

      const impBuf = createBufferIo();
      const impCode = await runCli(['presets', 'import', customPath, '--home', homeDir], impBuf.io);
      expect(impCode).toBe(0);
      expect(impBuf.getStdout()).toContain('my-custom-flow');

      const listBuf = createBufferIo();
      await runCli(['presets', 'list', '--home', homeDir], listBuf.io);
      expect(listBuf.getStdout()).toContain('my-custom-flow');
    });
  });

  describe('run --dry-run', () => {
    it('validates DAG with mock runtime and rejects cloud runtimes under --ironman', async () => {
      const repoDir = path.join(tempRoot, 'run-repo');
      initTempGitRepo(repoDir);
      const addBuf = createBufferIo();
      await runCli(['add', repoDir, '--name', 'run-repo', '--home', homeDir], addBuf.io);

      const okBuf = createBufferIo();
      const okCode = await runCli(
        [
          'run',
          'run-repo',
          '--preset',
          'quick-strike',
          '--runtime',
          'mock',
          '--ironman',
          '--dry-run',
          '--home',
          homeDir,
        ],
        okBuf.io,
      );
      expect(okCode).toBe(0);
      expect(okBuf.getStdout()).toContain('DAG and Ironman checks passed');

      const badBuf = createBufferIo();
      const badCode = await runCli(
        [
          'run',
          'run-repo',
          '--preset',
          'quick-strike',
          '--runtime',
          'claude',
          '--ironman',
          '--dry-run',
          '--home',
          homeDir,
        ],
        badBuf.io,
      );
      expect(badCode).toBe(1);
      expect(badBuf.getStderr()).toContain('Ironman');
    });
  });

  describe('export-card', () => {
    it('writes a valid self-contained 520x220 SVG with zero external URLs', async () => {
      const db = new StateDb(path.join(homeDir, 'state.db'));
      db.setSkillXp('smithing', 4_500, 20);
      db.setSkillXp('warding', 1_200, 10);
      db.unlockCollectionItem('first-stone-laid', {
        category: 'craftsmanship',
        name: 'First Stone Laid',
        rarity: 'common',
      });
      db.close();

      const outSvg = path.join(tempRoot, 'cards', 'profile.svg');
      const buf = createBufferIo();
      const code = await runCli(
        [
          'export-card',
          '--out',
          outSvg,
          '--theme',
          'dark',
          '--handle',
          'tester',
          '--home',
          homeDir,
        ],
        buf.io,
      );
      expect(code).toBe(0);
      expect(fs.existsSync(outSvg)).toBe(true);

      const svg = fs.readFileSync(outSvg, 'utf8');
      expect(svg).toContain('<svg');
      expect(svg).toContain('width="520"');
      expect(svg).toContain('height="220"');
      expect(svg).toContain('tester');
      expect(svg).toContain('1 / 24');
      expect(svg).not.toMatch(/href="https?:|src="https?:|url\(https?:|@import/i);
      expect(buf.getStdout()).toContain('bytes');
    });

    it('supports --stealth mode copy scrubbing', async () => {
      const outSvg = path.join(tempRoot, 'stealth.svg');
      const buf = createBufferIo();
      const code = await runCli(
        ['export-card', '--out', outSvg, '--stealth', '--handle', 'dev', '--home', homeDir],
        buf.io,
      );
      expect(code).toBe(0);
      const svg = fs.readFileSync(outSvg, 'utf8');
      expect(svg).not.toMatch(/\bsmithing\b|\bwarding\b|\bslayer\b|\balchemy\b|\brunecraft/i);
      // Must not create state.db when it didn't exist before export-card.
      expect(fs.existsSync(path.join(homeDir, 'state.db'))).toBe(false);
    });
  });

  describe('hardening guards', () => {
    it('refuses overwriting built-in preset IDs and shows stage counts for custom presets', async () => {
      const exportedPath = path.join(tempRoot, 'builtin-copy.yml');
      const expBuf = createBufferIo();
      expect(
        await runCli(
          ['presets', 'export', 'quick-strike', '--out', exportedPath, '--home', homeDir],
          expBuf.io,
        ),
      ).toBe(0);
      const impBuf = createBufferIo();
      expect(await runCli(['presets', 'import', exportedPath, '--home', homeDir], impBuf.io)).toBe(
        1,
      );
      expect(impBuf.getStderr()).toContain('built-in preset');

      const customYaml = fs
        .readFileSync(exportedPath, 'utf8')
        .replace('id: quick-strike', 'id: counted-flow');
      const customPath = path.join(tempRoot, 'counted.yml');
      fs.writeFileSync(customPath, customYaml, 'utf8');
      await runCli(['presets', 'import', customPath, '--home', homeDir], createBufferIo().io);
      const listBuf = createBufferIo();
      await runCli(['presets', 'list', '--home', homeDir], listBuf.io);
      const line = listBuf
        .getStdout()
        .split('\n')
        .find((l) => l.includes('counted-flow'));
      expect(line).toContain('4');
    });

    it('rejects non-positive doctor --timeout values', async () => {
      const buf = createBufferIo();
      const code = await runCli(['doctor', '--timeout', '0'], buf.io);
      expect(code).toBe(1);
      expect(buf.getStderr()).toContain('positive');
    });

    it('fails clearly on run without daemon and pair --tailscale against loopback daemon', async () => {
      const repoDir = path.join(tempRoot, 'live-repo');
      initTempGitRepo(repoDir);
      await runCli(['add', repoDir, '--name', 'live-repo', '--home', homeDir], createBufferIo().io);

      const noDaemonBuf = createBufferIo();
      const noDaemonCode = await runCli(
        ['run', 'live-repo', '--preset', 'quick-strike', '--prompt', 'hi', '--home', homeDir],
        noDaemonBuf.io,
      );
      expect(noDaemonCode).toBe(1);
      expect(noDaemonBuf.getStderr()).toContain('gridstone start');

      writeDaemonLock(homeDir, {
        pid: process.pid,
        host: '127.0.0.1',
        port: 4370,
        token: 'tok',
        url: 'http://127.0.0.1:4370',
      });
      const pairBuf = createBufferIo();
      const pairCode = await runCli(['pair', '--tailscale', '--home', homeDir], pairBuf.io);
      expect(pairCode).toBe(1);
      expect(pairBuf.getStderr()).toContain('gridstone start --tailscale');
    });

    it('submits gridstone run via POST /api/runs when daemon is running', async () => {
      const srv = createGridstoneServer({
        homeDir,
        host: '127.0.0.1',
        port: 0,
        manageLockFile: false,
      });
      const info = await srv.start();
      writeDaemonLock(homeDir, {
        pid: process.pid,
        host: info.host,
        port: info.port,
        token: info.localToken,
        url: info.url,
      });
      try {
        const repoDir = path.join(tempRoot, 'daemon-repo');
        initTempGitRepo(repoDir);
        await runCli(
          ['add', repoDir, '--name', 'daemon-repo', '--home', homeDir],
          createBufferIo().io,
        );
        const runBuf = createBufferIo();
        const runCode = await runCli(
          [
            'run',
            'daemon-repo',
            '--preset',
            'quick-strike',
            '--runtime',
            'mock',
            '--prompt',
            'Run via API',
            '--home',
            homeDir,
          ],
          runBuf.io,
        );
        expect(runCode).toBe(0);
        expect(runBuf.getStdout()).toContain('Launched run');
        const runs = srv.db.listRuns({ limit: 10 });
        expect(runs.some((r) => r.prompt === 'Run via API')).toBe(true);
      } finally {
        await srv.stop();
      }
    });
  });
});

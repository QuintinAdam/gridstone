import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectRepoStack, scanWorkspace } from '../src/detector/index.js';

describe('detector/stack-detector', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-detect-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('detects JS/TS pnpm repo with skills, agent docs, Makefile, and bin helpers', () => {
    const repo = path.join(tmpDir, 'web-app');
    fs.mkdirSync(path.join(repo, '.git', 'refs', 'heads'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/develop\n');
    fs.writeFileSync(
      path.join(repo, 'package.json'),
      JSON.stringify({
        scripts: { test: 'vitest', lint: 'biome check', build: 'vite build' },
        dependencies: { vue: '^3.5.0', hono: '^4.0.0' },
        devDependencies: { typescript: '^5.8.0', vitest: '^3.0.0' },
      }),
    );
    fs.writeFileSync(path.join(repo, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Agents\n');
    fs.writeFileSync(path.join(repo, 'DESIGN.md'), '# Design\n');
    fs.writeFileSync(
      path.join(repo, 'Makefile'),
      '.PHONY: build test\nbuild:\n\techo hi\ntest:\n\techo t\n',
    );
    fs.writeFileSync(path.join(repo, 'mise.toml'), '[tools]\nnode = "22"\n');

    fs.mkdirSync(path.join(repo, 'bin'), { recursive: true });
    const helperPath = path.join(repo, 'bin', 'verify');
    fs.writeFileSync(helperPath, '#!/bin/sh\necho ok\n');
    fs.chmodSync(helperPath, 0o755);

    const skillDir = path.join(repo, '.agents', 'skills', 'code-review');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, 'SKILL.md'),
      '---\nname: code-review\ndescription: Review diffs cleanly\n---\n# Body\n',
    );

    const profile = detectRepoStack(repo);
    expect(profile.languages).toEqual(['javascript', 'typescript']);
    expect(profile.frameworks).toContain('vue');
    expect(profile.frameworks).toContain('hono');
    expect(profile.packageManager).toBe('pnpm');
    expect(profile.defaultBranch).toBe('develop');
    expect(profile.proposedCommands.test).toEqual(['pnpm', 'test']);
    expect(profile.uiGlobs).toContain('**/*.vue');
    expect(profile.agentDocs).toContain('AGENTS.md');
    expect(profile.designDocs).toContain('DESIGN.md');
    expect(profile.hasMakefile).toBe(true);
    expect(profile.makefileTargets).toEqual(['build', 'test']);
    expect(profile.toolchains.node).toBe('22');
    expect(profile.binHelpers).toEqual(['bin/verify']);
    expect(profile.skills).toEqual([
      {
        name: 'code-review',
        description: 'Review diffs cleanly',
        path: '.agents/skills/code-review/SKILL.md',
      },
    ]);
  });

  it('detects Ruby/Rails, Rust, Python, Go, and Terraform stacks', () => {
    const repo = path.join(tmpDir, 'polyglot');
    fs.mkdirSync(repo, { recursive: true });
    fs.mkdirSync(path.join(repo, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'Gemfile'), "gem 'rails'\ngem 'rspec-rails'\ngem 'rubocop'\n");
    fs.writeFileSync(path.join(repo, 'bin', 'rspec'), '#!/bin/sh\n');
    fs.writeFileSync(path.join(repo, 'Cargo.toml'), '[package]\nname = "x"\n');
    fs.writeFileSync(
      path.join(repo, 'pyproject.toml'),
      '[project]\nname = "py"\n[tool.pytest]\n[tool.ruff]\n',
    );
    fs.writeFileSync(path.join(repo, 'uv.lock'), '');
    fs.writeFileSync(path.join(repo, 'go.mod'), 'module example.com/x\n');
    fs.writeFileSync(path.join(repo, 'main.tf'), 'terraform {}\n');
    fs.writeFileSync(path.join(repo, '.tool-versions'), 'ruby 3.4.1\ngo 1.24\n');

    const profile = detectRepoStack(repo);
    expect(profile.languages).toEqual(['go', 'python', 'ruby', 'rust', 'terraform']);
    expect(profile.frameworks).toContain('rails');
    expect(profile.frameworks).toContain('rspec');
    expect(profile.proposedCommands.validate).toEqual(['terraform', 'validate']);
    expect(profile.proposedCommands.format).toEqual(['cargo', 'fmt', '--check']);
    expect(profile.proposedCommands['test:rust']).toEqual(['cargo', 'test']);
    expect(profile.proposedCommands['test:python']).toEqual(['uv', 'run', 'pytest']);
    expect(profile.proposedCommands['test:go']).toEqual(['go', 'test', './...']);
    expect(profile.toolchains.ruby).toBe('3.4.1');
    expect(profile.toolchains.go).toBe('1.24');
    expect(profile.safetyRules.length).toBeGreaterThan(0);
  });

  it('strips comments, separates Justfile targets, detects monorepo markers, and reads commondir/packed-refs', () => {
    const repo = path.join(tmpDir, 'mono');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.git', 'HEAD'), '0123456789abcdef0123456789abcdef01234567\n');
    fs.writeFileSync(
      path.join(repo, '.git', 'packed-refs'),
      '# pack-refs\n0123456789abcdef0123456789abcdef01234567 refs/remotes/origin/master\n',
    );
    fs.writeFileSync(path.join(repo, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    fs.writeFileSync(path.join(repo, 'Gemfile'), "# gem 'rails'\ngem 'sidekiq'\n");
    fs.writeFileSync(path.join(repo, 'pyproject.toml'), '[project]\nname = "demo"\n# django\n');
    fs.writeFileSync(path.join(repo, 'Justfile'), 'build:\n    echo ok\n');

    const profile = detectRepoStack(repo);
    expect(profile.defaultBranch).toBe('master');
    expect(profile.frameworks).not.toContain('rails');
    expect(profile.frameworks).toContain('sidekiq');
    expect(profile.frameworks).not.toContain('django');
    expect(profile.hasMakefile).toBe(false);
    expect(profile.makefileTargets).toEqual([]);
    expect(profile.hasJustfile).toBe(true);
    expect(profile.justfileTargets).toEqual(['build']);
    expect(profile.monorepo).toContain('pnpm-workspace');
  });
});

describe('detector/scanner', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-scan-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('finds git repos up to maxDepth and ignores node_modules/dist', () => {
    const repoA = path.join(tmpDir, 'alpha');
    const repoB = path.join(tmpDir, 'group', 'beta');
    const ignored = path.join(tmpDir, 'node_modules', 'hidden-repo');
    const tooDeep = path.join(tmpDir, 'a', 'b', 'c', 'deep-repo');

    for (const dir of [repoA, repoB, ignored, tooDeep]) {
      fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    }

    const found = scanWorkspace(tmpDir, { maxDepth: 2 });
    expect(found.map((r) => r.name)).toEqual(['alpha', 'beta']);
  });

  it('follows symlinked repo directories with loop protection and tie-breaks duplicate names by path', () => {
    const externalRepo = path.join(tmpDir, 'ext-real');
    fs.mkdirSync(path.join(externalRepo, '.git'), { recursive: true });
    fs.writeFileSync(path.join(externalRepo, '.git', 'HEAD'), 'ref: refs/heads/main\n');

    const scanRoot = path.join(tmpDir, 'root');
    fs.mkdirSync(scanRoot, { recursive: true });
    fs.symlinkSync(externalRepo, path.join(scanRoot, 'linked-repo'));
    fs.symlinkSync(scanRoot, path.join(scanRoot, 'loop'));

    const found = scanWorkspace(scanRoot, { maxDepth: 2 });
    expect(found.map((r) => r.name)).toEqual(['ext-real']);
  });
});

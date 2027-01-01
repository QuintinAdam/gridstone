import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ConfigManager,
  GlobalReposConfigSchema,
  RepoLocalConfigSchema,
  computeTrustHash,
  createDefaultGlobalReposConfig,
  createDefaultSettings,
  partitionLocalConfig,
} from '../src/config/index.js';

describe('config schemas & trust hash quarantine', () => {
  let homeDir: string;
  let repoDir: string;
  let manager: ConfigManager;

  beforeEach(() => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-cfg-home-'));
    repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-cfg-repo-'));
    manager = new ConfigManager({ homeDir });
  });

  afterEach(() => {
    fs.rmSync(homeDir, { recursive: true, force: true });
    fs.rmSync(repoDir, { recursive: true, force: true });
  });

  it('rejects raw shell strings in command configs', () => {
    expect(() =>
      RepoLocalConfigSchema.parse({
        commands: { test: 'npm test && rm -rf /' },
      }),
    ).toThrow();

    expect(() =>
      GlobalReposConfigSchema.parse({
        ...createDefaultGlobalReposConfig(homeDir),
        repos: [
          {
            id: 'r1',
            name: 'r1',
            path: repoDir,
            commands: { lint: 'pnpm lint' },
          },
        ],
      }),
    ).toThrow();

    expect(() =>
      RepoLocalConfigSchema.parse({
        commands: { test: ['node', '-e', 'ok\0bad'] },
      }),
    ).toThrow();
  });

  it('writes repos.json and settings.json with 0600 permissions', () => {
    const settings = createDefaultSettings();
    settings.stealthMode = true;
    manager.writeSettings(settings);

    const reposCfg = createDefaultGlobalReposConfig(homeDir);
    manager.writeReposConfig(reposCfg);

    expect(manager.readSettings().stealthMode).toBe(true);
    expect(manager.readReposConfig().defaults.runtime).toBe('claude');

    const settingsMode = fs.statSync(manager.settingsPath).mode & 0o777;
    const reposMode = fs.statSync(manager.reposConfigPath).mode & 0o777;
    expect(settingsMode).toBe(0o600);
    expect(reposMode).toBe(0o600);
  });

  it('produces deterministic trust hashes independent of key order', () => {
    const a = computeTrustHash({
      displayName: 'Alpha',
      commands: { test: ['pnpm', 'test'], lint: ['pnpm', 'lint'] },
    });
    const b = computeTrustHash({
      displayName: 'Beta renamed',
      commands: { lint: ['pnpm', 'lint'], test: ['pnpm', 'test'] },
    });
    expect(a).toBe(b);
  });

  it('quarantines untrusted executable fields while preserving safe declarative fields', () => {
    const customPresetPath = path.join(repoDir, '.gridstone', 'custom.yaml');
    fs.mkdirSync(path.dirname(customPresetPath), { recursive: true });
    fs.writeFileSync(customPresetPath, 'version: 1\nid: custom\nstages: []\n');

    const localCfg = {
      displayName: 'My Team Repo',
      defaultPreset: 'quick-strike',
      agentDocs: ['AGENTS.md'],
      commands: { test: ['pnpm', 'test'] },
      worktreeCommand: ['scripts/make-wt'],
      presets: { custom: '.gridstone/custom.yaml' },
    };
    fs.writeFileSync(path.join(repoDir, '.gridstone.json'), JSON.stringify(localCfg));

    // Untrusted
    const untrusted = manager.resolveEffectiveRepoConfig(repoDir, { trustedLocalHash: null });
    expect(untrusted.trustStatus.quarantined).toBe(true);
    expect(untrusted.trustStatus.quarantinedFields).toEqual([
      'commands',
      'worktreeCommand',
      'presets',
    ]);
    expect(untrusted.displayName).toBe('My Team Repo');
    expect(untrusted.preset).toBe('quick-strike');
    expect(untrusted.agentDocs).toEqual(['AGENTS.md']);
    expect(untrusted.commands).toEqual({});
    expect(untrusted.worktreeCommand).toBeUndefined();

    // Trusted (includes custom preset file contents in hash)
    const hash = computeTrustHash(localCfg, repoDir);
    const trusted = manager.resolveEffectiveRepoConfig(repoDir, { trustedLocalHash: hash });
    expect(trusted.trustStatus.trusted).toBe(true);
    expect(trusted.trustStatus.quarantined).toBe(false);
    expect(trusted.commands).toEqual({ test: ['pnpm', 'test'] });
    expect(trusted.worktreeCommand).toEqual(['scripts/make-wt']);

    // Mutating custom preset file contents invalidates trust hash
    fs.writeFileSync(customPresetPath, 'version: 1\nid: custom\nstages: [evil]\n');
    const mutatedPreset = manager.resolveEffectiveRepoConfig(repoDir, { trustedLocalHash: hash });
    expect(mutatedPreset.trustStatus.quarantined).toBe(true);

    // Missing/escaping custom preset fails closed
    const escaping = { ...localCfg, presets: { custom: '../outside.yaml' } };
    expect(partitionLocalConfig(escaping, hash, repoDir).quarantined).toBe(true);

    // Mutating executable command invalidates trust hash
    const tampered = { ...localCfg, commands: { test: ['evil-bin'] } };
    const partitioned = partitionLocalConfig(tampered, hash, repoDir);
    expect(partitioned.quarantined).toBe(true);
    expect(partitioned.safeConfig.commands).toBeUndefined();
  });

  it('normalizes empty executable fields, rejects traversal/bad regex, and reports file path on parse errors', () => {
    expect(computeTrustHash({})).toBe(
      computeTrustHash({ commands: {}, worktreeCommand: [], presets: {} }),
    );
    expect(() => RepoLocalConfigSchema.parse({ agentDocs: ['../secret.md'] })).toThrow();
    expect(() => RepoLocalConfigSchema.parse({ skillDirs: ['ok/../bad'] })).toThrow();
    expect(() =>
      RepoLocalConfigSchema.parse({ guardrails: { piiAudit: { extraPatterns: ['[unclosed'] } } }),
    ).toThrow();

    fs.writeFileSync(manager.settingsPath, '{ invalid json');
    expect(() => manager.readSettings()).toThrow(manager.settingsPath);
  });

  it('applies full precedence chain', () => {
    const localCfg = {
      displayName: 'Local',
      commands: { test: ['local-test'], lint: ['local-lint'] },
    };
    fs.writeFileSync(path.join(repoDir, '.gridstone.json'), JSON.stringify(localCfg));
    const effective = manager.resolveEffectiveRepoConfig(repoDir, {
      trustedLocalHash: computeTrustHash(localCfg),
      globalEntry: {
        name: 'GlobalOverride',
        runtime: 'codex',
        commands: { lint: ['global-lint'] },
      },
      runOverride: {
        runtime: 'mock',
        commands: { test: ['run-test'] },
      },
    });

    expect(effective.displayName).toBe('GlobalOverride');
    expect(effective.runtime).toBe('mock');
    expect(effective.commands.test).toEqual(['run-test']);
    expect(effective.commands.lint).toEqual(['global-lint']);
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateDb } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrations.js';
import { hashToken } from '../src/security/tokens.js';
import { SKILL_IDS } from '../src/types/progression.js';

const EXPECTED_TABLES = [
  'bank_presets',
  'checkpoints',
  'collection_log',
  'cost_entries',
  'events',
  'pairing_tokens',
  'permissions',
  'plugin_settings',
  'presets',
  'repos',
  'runs',
  'skills_xp',
  'slayer_tasks',
  'stages',
  'xp_events',
];

describe('StateDb', () => {
  let tmpDir: string;
  let db: StateDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-db-'));
    db = new StateDb(path.join(tmpDir, 'state.db'));
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('initializes WAL mode, user_version=1, all 15 STRICT tables, and 8 seeded skills', () => {
    expect(db.getJournalMode()).toBe('wal');
    expect(db.getSchemaVersion()).toBe(1);
    expect(db.listTables()).toEqual(EXPECTED_TABLES);

    const skills = db.listSkillsXp();
    expect(skills).toHaveLength(8);
    expect(skills.map((s) => s.skillId).sort()).toEqual([...SKILL_IDS].sort());
    for (const s of skills) {
      expect(s.xp).toBe(0);
      expect(s.level).toBe(1);
    }
  });

  it('supports CRUD across repos, presets, bank_presets, runs, stages, checkpoints, permissions', () => {
    const repo = db.upsertRepo({
      id: 'repo-1',
      name: 'demo',
      path: '/tmp/demo',
      defaultBranch: 'main',
      stack: {
        languages: ['typescript'],
        frameworks: ['vitest'],
        defaultBranch: 'main',
        proposedCommands: { test: ['pnpm', 'test'] },
        uiGlobs: [],
        agentDocs: ['AGENTS.md'],
        designDocs: [],
        skills: [],
        toolchains: {},
        hasMakefile: false,
        makefileTargets: [],
        binHelpers: [],
        safetyRules: [],
        detectedAt: Date.now(),
      },
      configOverride: { budgetUsd: 10 },
    });
    expect(repo.id).toBe('repo-1');
    expect(db.getRepoByPath('/tmp/demo')?.name).toBe('demo');
    expect(db.updateRepoTrust('repo-1', 'a'.repeat(64))?.trustedLocalHash).toBe('a'.repeat(64));

    const preset = db.upsertPreset({
      id: 'full-quest',
      name: 'Full Quest',
      description: 'Plan + implement + review',
      source: 'builtin',
      repoId: null,
      definitionYaml: 'version: 1\nid: full-quest\nstages: []\n',
      definitionHash: 'b'.repeat(64),
    });
    expect(preset.id).toBe('full-quest');

    const bank = db.upsertBankPreset({
      id: 'bp-1',
      name: 'Fast TS',
      description: '',
      repoId: 'repo-1',
      runtime: 'claude',
      model: 'claude-sonnet-4-5',
      pipelinePresetId: 'full-quest',
      skills: ['tdd'],
      worktreeMode: 'git-worktree',
      ironmanMode: 'none',
      approvalMode: 'ask',
      budgetUsd: 5,
    });
    expect(bank.skills).toEqual(['tdd']);

    const run = db.createRun({
      id: 'run-1',
      repoId: 'repo-1',
      presetId: 'full-quest',
      title: 'Add parser',
      prompt: 'Build parser',
      runtimeDefault: 'claude',
      budgetUsd: 5,
    });
    expect(run.status).toBe('queued');
    expect(db.updateRun('run-1', { status: 'running', startedAt: Date.now() })?.status).toBe(
      'running',
    );

    const stage = db.createStage({
      id: 'stg-1',
      runId: 'run-1',
      stageKey: 'plan',
      label: 'Plan',
      runtime: 'claude',
    });
    expect(stage.status).toBe('pending');
    expect(db.updateStage('stg-1', { status: 'completed', turnsUsed: 2 })?.turnsUsed).toBe(2);

    const cp = db.createCheckpoint({
      id: 'cp-1',
      runId: 'run-1',
      stageId: 'stg-1',
      label: 'after-plan',
      gitRef: 'refs/gridstone/checkpoints/run-1/cp-1',
      gitTreeSha: '1111',
      gitCommitSha: '2222',
    });
    expect(cp.gitRef).toContain('cp-1');
    expect(db.listCheckpointsForRun('run-1')).toHaveLength(1);

    const perm = db.createPermission({
      id: 'perm-1',
      runId: 'run-1',
      repoId: 'repo-1',
      category: 'plan_approval',
      title: 'Approve plan',
      detail: { summary: 'Looks good?' },
    });
    expect(perm.status).toBe('pending');
    const decided = db.decidePermission('perm-1', 'approved', 'Ship it', 'local-user');
    expect(decided?.status).toBe('approved');
    expect(decided?.decisionNote).toBe('Ship it');
    // Deciding again does not overwrite a decided permission
    expect(db.decidePermission('perm-1', 'denied')?.status).toBe('approved');
  });

  it('micro-batches streaming events and flushes immediately on state transitions or batch size', async () => {
    const flushedBatches: number[] = [];
    db.onEventsFlushed((events) => flushedBatches.push(events.length));

    // Streaming log is buffered
    const seq1 = db.appendEvent({ kind: 'log', payload: { line: 'hello' } });
    expect(seq1).toBeNull();
    expect(db.getPendingEventCount()).toBe(1);
    expect(db.getLatestSeq()).toBe(0);

    // State transition forces immediate flush (including buffered log)
    const seq2 = db.appendEvent({ kind: 'stage_state', payload: { status: 'running' } });
    expect(seq2).toBe(2);
    expect(db.getPendingEventCount()).toBe(0);
    expect(flushedBatches).toEqual([2]);

    // Timer flush after 50ms
    db.appendEvent({ kind: 'log', payload: { line: 'delayed' } });
    expect(db.getPendingEventCount()).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(db.getPendingEventCount()).toBe(0);
    expect(db.getEventsAfter(0)).toHaveLength(3);

    // Batch size >= 100 forces immediate flush
    for (let i = 0; i < 100; i += 1) {
      db.appendEvent({ kind: 'log', payload: { i } });
    }
    expect(db.getPendingEventCount()).toBe(0);
    expect(db.getLatestSeq()).toBe(103);
  });

  it('tracks cost entries atomically and summarizes costs', () => {
    db.upsertRepo({
      id: 'r1',
      name: 'r1',
      path: '/tmp/r1',
      defaultBranch: 'main',
      stack: {
        languages: [],
        frameworks: [],
        defaultBranch: 'main',
        proposedCommands: {},
        uiGlobs: [],
        agentDocs: [],
        designDocs: [],
        skills: [],
        toolchains: {},
        hasMakefile: false,
        makefileTargets: [],
        binHelpers: [],
        safetyRules: [],
        detectedAt: 0,
      },
      configOverride: {},
    });
    db.createRun({
      id: 'run-c1',
      repoId: 'r1',
      presetId: 'quick-strike',
      title: 'Cost test',
      prompt: 'hi',
      runtimeDefault: 'claude',
    });

    db.recordCostEntry({
      runId: 'run-c1',
      stageId: null,
      repoId: 'r1',
      runtime: 'claude',
      model: 'claude-sonnet-4-5',
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0.0105,
      source: 'estimated',
      pricingVersion: 'v1',
    });

    const run = db.getRun('run-c1')!;
    expect(run.totalCostUsd).toBeCloseTo(0.0105, 6);
    expect(run.totalInputTokens).toBe(1000);
    expect(run.totalOutputTokens).toBe(500);

    const summary = db.summarizeCosts({ repoId: 'r1' });
    expect(summary.entryCount).toBe(1);
    expect(summary.totalCostUsd).toBeCloseTo(0.0105, 6);
    expect(summary.byRuntime.claude?.inputTokens).toBe(1000);
  });

  it('deduplicates xp_events idempotently and supports collection, slayer, plugins, pairing', () => {
    const first = db.recordXpEvent(
      {
        skillId: 'smithing',
        runId: null,
        repoId: null,
        deltaXp: 150,
        reason: 'Green commit',
        dedupeKey: 'commit:abc123',
        evidenceType: 'commit',
        evidenceRef: 'abc123',
        meta: {},
        ts: Date.now(),
      },
      (xp) => (xp >= 100 ? 2 : 1),
    );
    expect(first.inserted).toBe(true);
    expect(first.totalXp).toBe(150);
    expect(first.level).toBe(2);
    expect(first.leveledUp).toBe(true);

    const dup = db.recordXpEvent(
      {
        skillId: 'smithing',
        runId: null,
        repoId: null,
        deltaXp: 150,
        reason: 'Green commit',
        dedupeKey: 'commit:abc123',
        evidenceType: 'commit',
        evidenceRef: 'abc123',
        meta: {},
        ts: Date.now(),
      },
      (xp) => (xp >= 100 ? 2 : 1),
    );
    expect(dup.inserted).toBe(false);
    expect(dup.totalXp).toBe(150);
    expect(db.getSkillXp('smithing')?.xp).toBe(150);

    const item = db.unlockCollectionItem('first-commit', {
      category: 'craftsmanship',
      name: 'First Commit',
      rarity: 'common',
    });
    expect(item.unlockCount).toBe(1);

    db.upsertRepo({
      id: 'r-slayer',
      name: 'slayer-repo',
      path: '/tmp/slayer',
      defaultBranch: 'main',
      stack: {
        languages: [],
        frameworks: [],
        defaultBranch: 'main',
        proposedCommands: {},
        uiGlobs: [],
        agentDocs: [],
        designDocs: [],
        skills: [],
        toolchains: {},
        hasMakefile: false,
        makefileTargets: [],
        binHelpers: [],
        safetyRules: [],
        detectedAt: 0,
      },
      configOverride: {},
    });
    const task = db.createSlayerTask({
      id: 'sl-1',
      repoId: 'r-slayer',
      title: 'Fix flaky test',
      difficulty: 'medium',
    });
    expect(db.updateSlayerTask(task.id, { status: 'active' })?.status).toBe('active');
    expect(db.listSlayerTasks('active')).toHaveLength(1);

    db.setPluginSettings('streaks', true, { target: 5 });
    expect(db.getPluginSettings('streaks')?.settings.target).toBe(5);

    const tokenHash = hashToken('device-secret-token');
    const created = db.createPairingToken({
      id: 'pt-1',
      deviceName: 'Phone',
      tokenHash,
      scope: 'mobile',
    });
    expect(created.deviceName).toBe('Phone');
    db.touchPairingToken('pt-1', '127.0.0.1');
    expect(db.getPairingTokenByHash(tokenHash)?.lastIp).toBe('127.0.0.1');
    expect(db.revokePairingToken('pt-1')).toBe(true);
    expect(db.listPairingTokens()).toHaveLength(0);
  });

  it('prunes old log events without deleting state events', () => {
    const oldTs = Date.now() - 40 * 86_400_000;
    db.appendEvent({ kind: 'log', payload: { msg: 'old' }, ts: oldTs }, { immediate: true });
    db.appendEvent({ kind: 'stage_state', payload: { s: 'ok' }, ts: oldTs }, { immediate: true });
    db.appendEvent({ kind: 'log', payload: { msg: 'fresh' } }, { immediate: true });

    const deleted = db.pruneOldLogs(30);
    expect(deleted).toBe(1);
    const remaining = db.getEventsAfter(0);
    expect(remaining).toHaveLength(2);
    expect(remaining.map((e) => e.kind)).toEqual(['stage_state', 'log']);
  });

  it('guards against schema downgrades, distinguishes null vs undefined trust in upsertRepo, isolates bad FK events, and rounds costs', () => {
    const futureDb = new DatabaseSync(':memory:');
    try {
      futureDb.exec('PRAGMA user_version = 999');
      expect(() => runMigrations(futureDb)).toThrow(/downgrade/i);
    } finally {
      futureDb.close();
    }

    const baseStack = {
      languages: [],
      frameworks: [],
      defaultBranch: 'main',
      proposedCommands: {},
      uiGlobs: [],
      agentDocs: [],
      designDocs: [],
      skills: [],
      toolchains: {},
      hasMakefile: false,
      makefileTargets: [],
      binHelpers: [],
      safetyRules: [],
      detectedAt: 0,
    };
    const trustHash = 'c'.repeat(64);
    db.upsertRepo({
      id: 'r-trust',
      name: 'trust-repo',
      path: '/tmp/trust-repo',
      defaultBranch: 'main',
      stack: baseStack,
      configOverride: {},
      trustedLocalHash: trustHash,
      trustedAt: 123,
    });
    // undefined keeps existing trust
    const kept = db.upsertRepo({
      id: 'r-trust',
      name: 'trust-repo-renamed',
      path: '/tmp/trust-repo',
      defaultBranch: 'main',
      stack: baseStack,
      configOverride: {},
    });
    expect(kept.trustedLocalHash).toBe(trustHash);
    // explicit null clears trust
    const cleared = db.upsertRepo({
      id: 'r-trust',
      name: 'trust-repo-renamed',
      path: '/tmp/trust-repo',
      defaultBranch: 'main',
      stack: baseStack,
      configOverride: {},
      trustedLocalHash: null,
      trustedAt: null,
    });
    expect(cleared.trustedLocalHash).toBeNull();
    expect(cleared.trustedAt).toBeNull();

    // Bad FK event is isolated without dropping valid events
    db.appendEvent({ runId: 'nonexistent-run', kind: 'log', payload: { bad: true } });
    db.appendEvent({ runId: null, kind: 'log', payload: { good: true } });
    const flushed = db.flushEvents();
    expect(flushed).toHaveLength(1);
    expect(flushed[0]?.payload).toEqual({ good: true });

    // Cost rounding prevents float drift (0.1 + 0.2)
    db.createRun({
      id: 'run-round',
      repoId: 'r-trust',
      presetId: 'quick-strike',
      title: 'Round',
      prompt: 'hi',
      runtimeDefault: 'claude',
    });
    for (const c of [0.1, 0.2]) {
      db.recordCostEntry({
        runId: 'run-round',
        stageId: null,
        repoId: 'r-trust',
        runtime: 'claude',
        model: 'claude-sonnet-4-5',
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: c,
        source: 'estimated',
        pricingVersion: 'v1',
      });
    }
    expect(db.getRun('run-round')?.totalCostUsd).toBe(0.3);

    // appendEvent after close is a safe no-op
    db.close();
    expect(db.appendEvent({ kind: 'log', payload: { afterClose: true } })).toBeNull();
  });
});

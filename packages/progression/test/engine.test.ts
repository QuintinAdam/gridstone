import { describe, expect, it } from 'vitest';
import { xpForLevel } from '../src/curve.js';
import { DAILY_MICRO_TRIGGER_CAP, DAILY_SECRET_FIX_CAP, ProgressionEngine } from '../src/engine.js';

const BASE_TS = Date.UTC(2026, 5, 1, 12, 0, 0);
const SHA_256 = 'a'.repeat(64);

describe('ProgressionEngine anti-gaming XP evaluator', () => {
  it('awards verified XP across all 8 skills and produces valid events', () => {
    const engine = new ProgressionEngine();

    const results = [
      engine.evaluate(
        {
          skillId: 'architecture',
          action: 'clue_verified',
          repoId: 'r1',
          clueId: 'clue-1',
          tier: 'hard',
        },
        { ts: BASE_TS },
      ),
      engine.evaluate(
        {
          skillId: 'smithing',
          action: 'worktree_pr_merged',
          repoId: 'r1',
          mergeSha: 'm1',
          ciPassed: true,
          logicalHunks: 3,
        },
        { ts: BASE_TS },
      ),
      engine.evaluate(
        {
          skillId: 'warding',
          action: 'red_green_proof',
          repoId: 'r1',
          baseSha: 'b1',
          headSha: 'h1',
          checkId: 'vitest',
          treeHash: 'tree-1',
          redFailedFirst: true,
          greenPassedAfter: true,
        },
        { ts: BASE_TS },
      ),
      engine.evaluate(
        {
          skillId: 'slayer',
          action: 'task_closed',
          repoId: 'r1',
          issueOrTodoRef: 'gh#10',
          mergeSha: 's1',
          difficulty: 'medium',
          issueAgeMinutes: 60,
          streakCount: 10,
        },
        { ts: BASE_TS },
      ),
      engine.evaluate(
        {
          skillId: 'alchemy',
          action: 'ironman_local_run',
          runId: 'run-1',
          repoId: 'r1',
          headSha: 'a1',
          inferenceEgressBytes: 0,
          ciPassed: true,
        },
        { ts: BASE_TS },
      ),
      engine.evaluate(
        {
          skillId: 'agility',
          action: 'parallel_worktrees',
          repoId: 'r1',
          batchId: 'batch-1',
          commitShas: ['c1', 'c2', 'c3'],
          allGreen: true,
        },
        { ts: BASE_TS },
      ),
      engine.evaluate(
        {
          skillId: 'diplomacy',
          action: 'review_threads_resolved',
          repoId: 'r1',
          prNumber: 42,
          mergeSha: 'd1',
          authorLogin: 'alice',
          reviewerLogin: 'bob',
          allThreadsResolved: true,
        },
        { ts: BASE_TS },
      ),
      engine.evaluate(
        {
          skillId: 'runecrafting',
          action: 'conformance_tested_plugin',
          repoId: 'r1',
          contentSha256: SHA_256,
          conformancePassed: true,
        },
        { ts: BASE_TS },
      ),
    ];

    for (const r of results) {
      expect(r.awarded).toBe(true);
      expect(r.deltaXp).toBeGreaterThan(0);
      expect(r.event).not.toBeNull();
    }

    // Verify slayer 10th streak multiplier (650 * 2.5 = 1625)
    expect(results[3]?.deltaXp).toBe(1625);
    // Verify agility 3+ parallel worktrees multiplier (450 * 1.15 = 518)
    expect(results[5]?.deltaXp).toBe(518);
    expect(engine.getEvents()).toHaveLength(8);
    expect(engine.getTotalXp()).toBeGreaterThan(0);
    expect(engine.getTotalLevel()).toBeGreaterThan(8);
  });

  it('rejects raw tokens, LOC bloat, failed runs, whitespace diffs, and unmerged PRs', () => {
    const engine = new ProgressionEngine();
    const baseAction = {
      skillId: 'smithing' as const,
      action: 'worktree_pr_merged' as const,
      repoId: 'r1',
      mergeSha: 'sha-x',
      ciPassed: true,
      logicalHunks: 3,
    };

    expect(engine.evaluate(baseAction, { rawTokensOnly: true }).awarded).toBe(false);
    expect(engine.evaluate(baseAction, { locBloatOnly: true }).awarded).toBe(false);
    expect(engine.evaluate(baseAction, { runStatus: 'failed' }).awarded).toBe(false);
    expect(engine.evaluate(baseAction, { runStatus: 'cancelled' }).awarded).toBe(false);
    expect(engine.evaluate(baseAction, { whitespaceOnlyDiff: true }).awarded).toBe(false);
    expect(engine.evaluate(baseAction, { commentOnlyDiff: true }).awarded).toBe(false);
    expect(engine.evaluate(baseAction, { unmergedSelfClosed: true }).awarded).toBe(false);
    expect(engine.getTotalXp()).toBe(0);
  });

  it('enforces idempotency via dedupeKey and unchanged treeHash check', () => {
    const engine = new ProgressionEngine();
    const first = engine.evaluate(
      {
        skillId: 'warding',
        action: 'red_green_proof',
        repoId: 'r1',
        baseSha: 'b1',
        headSha: 'h1',
        checkId: 'unit',
        treeHash: 'same-tree',
        redFailedFirst: true,
        greenPassedAfter: true,
      },
      { ts: BASE_TS },
    );
    expect(first.awarded).toBe(true);

    const dup = engine.evaluate(
      {
        skillId: 'warding',
        action: 'red_green_proof',
        repoId: 'r1',
        baseSha: 'b1',
        headSha: 'h1',
        checkId: 'unit',
        treeHash: 'other-tree',
        redFailedFirst: true,
        greenPassedAfter: true,
      },
      { ts: BASE_TS },
    );
    expect(dup.awarded).toBe(false);
    expect(dup.reason).toBe('duplicate_dedupe_key');

    const sameTree = engine.evaluate(
      {
        skillId: 'warding',
        action: 'red_green_proof',
        repoId: 'r1',
        baseSha: 'b2',
        headSha: 'h2',
        checkId: 'unit-2',
        treeHash: 'same-tree',
        redFailedFirst: true,
        greenPassedAfter: true,
      },
      { ts: BASE_TS },
    );
    expect(sameTree.awarded).toBe(false);
    expect(sameTree.reason).toBe('unchanged_tree_hash');
  });

  it('caps typo PRs at +75 base XP and enforces minimum entropy gate', () => {
    const engine = new ProgressionEngine();
    const lowEntropy = engine.evaluate({
      skillId: 'smithing',
      action: 'worktree_pr_merged',
      repoId: 'r1',
      mergeSha: 'e1',
      ciPassed: true,
      logicalHunks: 1,
      hasNewPassingTest: false,
    });
    expect(lowEntropy.awarded).toBe(false);
    expect(lowEntropy.reason).toBe('insufficient_entropy');

    const typo = engine.evaluate({
      skillId: 'smithing',
      action: 'worktree_pr_merged',
      repoId: 'r1',
      mergeSha: 'e2',
      ciPassed: true,
      changedLines: 2,
    });
    expect(typo.awarded).toBe(true);
    expect(typo.deltaXp).toBe(75);
  });

  it('enforces daily soft cap (8/day/repo), secret-fix cap (2/day/repo), and compaction cap (2/run)', () => {
    const engine = new ProgressionEngine();
    for (let i = 0; i < DAILY_MICRO_TRIGGER_CAP; i++) {
      const res = engine.evaluate(
        {
          skillId: 'agility',
          action: 'worktree_prune',
          repoId: 'r1',
          batchId: `prune-${i}`,
          commitShas: [`sha-${i}`],
        },
        { ts: BASE_TS },
      );
      expect(res.awarded).toBe(true);
    }
    const overCap = engine.evaluate(
      {
        skillId: 'agility',
        action: 'worktree_prune',
        repoId: 'r1',
        batchId: 'prune-overflow',
        commitShas: ['sha-overflow'],
      },
      { ts: BASE_TS },
    );
    expect(overCap.awarded).toBe(false);
    expect(overCap.reason).toBe('daily_micro_cap_reached');

    // Next UTC day resets cap
    const nextDay = engine.evaluate(
      {
        skillId: 'agility',
        action: 'worktree_prune',
        repoId: 'r1',
        batchId: 'prune-next-day',
        commitShas: ['sha-next-day'],
      },
      { ts: BASE_TS + 86_400_000 },
    );
    expect(nextDay.awarded).toBe(true);

    // Secret fix cap: 2/day/repo
    for (let i = 0; i < DAILY_SECRET_FIX_CAP; i++) {
      expect(
        engine.evaluate(
          {
            skillId: 'warding',
            action: 'secret_fix',
            repoId: 'r2',
            baseSha: `b${i}`,
            headSha: `h${i}`,
            checkId: `sec-${i}`,
          },
          { ts: BASE_TS },
        ).awarded,
      ).toBe(true);
    }
    expect(
      engine.evaluate(
        {
          skillId: 'warding',
          action: 'secret_fix',
          repoId: 'r2',
          baseSha: 'b3',
          headSha: 'h3',
          checkId: 'sec-3',
        },
        { ts: BASE_TS },
      ).reason,
    ).toBe('daily_secret_fix_cap_reached');

    // Compaction cap: 2/run
    for (let i = 1; i <= 2; i++) {
      expect(
        engine.evaluate(
          {
            skillId: 'alchemy',
            action: 'compact_context',
            runId: 'run-c',
            repoId: 'r3',
            headSha: `h${i}`,
            compactionIndex: i,
            contextPctAfter: 55,
            ciPassed: true,
          },
          { ts: BASE_TS },
        ).awarded,
      ).toBe(true);
    }
    expect(
      engine.evaluate(
        {
          skillId: 'alchemy',
          action: 'compact_context',
          runId: 'run-c',
          repoId: 'r3',
          headSha: 'h3',
          compactionIndex: 3,
          contextPctAfter: 50,
          ciPassed: true,
        },
        { ts: BASE_TS },
      ).reason,
    ).toBe('compaction_run_cap_reached');
  });

  it('rejects self-review, young issue streaks, unpassed plans, and slow-scales runecrafting', () => {
    const engine = new ProgressionEngine({
      skillXp: {
        architecture: 0,
        smithing: xpForLevel(92),
        warding: 0,
        slayer: 0,
        alchemy: 0,
        agility: 0,
        diplomacy: 0,
        runecrafting: xpForLevel(92),
      },
    });

    expect(
      engine.evaluate({
        skillId: 'diplomacy',
        action: 'first_pass_approval',
        repoId: 'r1',
        prNumber: 7,
        mergeSha: 'm7',
        authorLogin: 'Alice',
        reviewerLogin: 'alice',
        revisionCount: 0,
      }).reason,
    ).toBe('self_review_forbidden');

    expect(
      engine.evaluate({
        skillId: 'architecture',
        action: 'plan_merged',
        repoId: 'r1',
        sha: 'p1',
        planRunPassed: false,
      }).reason,
    ).toBe('plan_run_not_passed');

    // Young issue (<10 min) excluded from streak multiplier
    const young = engine.evaluate({
      skillId: 'slayer',
      action: 'task_closed',
      repoId: 'r1',
      issueOrTodoRef: 'gh#99',
      mergeSha: 'y1',
      difficulty: 'easy',
      issueAgeMinutes: 3,
      streakCount: 100,
    });
    expect(young.awarded).toBe(true);
    expect(young.deltaXp).toBe(400);

    // Masterwork bracket: smithing 14x vs runecrafting 6x
    const smithRes = engine.evaluate({
      skillId: 'smithing',
      action: 'full_quest_green',
      repoId: 'r1',
      mergeSha: 'mw1',
      ciPassed: true,
    });
    const rcRes = engine.evaluate({
      skillId: 'runecrafting',
      action: 'custom_skill_validated',
      repoId: 'r1',
      contentSha256: SHA_256,
      greenRunsCount: 3,
    });
    expect(smithRes.deltaXp).toBe(300 * 14);
    expect(rcRes.deltaXp).toBe(300 * 6);
  });

  it('blocks A->B->A treeHash replay, persists seenTreeHashes in snapshots, and rejects empty/omitted diffs', () => {
    const engine = new ProgressionEngine();
    expect(
      engine.evaluate({
        skillId: 'warding',
        action: 'red_green_proof',
        repoId: 'r1',
        baseSha: 'b1',
        headSha: 'h1',
        checkId: 'c1',
        treeHash: 'tree-A',
        redFailedFirst: true,
        greenPassedAfter: true,
      }).awarded,
    ).toBe(true);
    expect(
      engine.evaluate({
        skillId: 'warding',
        action: 'red_green_proof',
        repoId: 'r1',
        baseSha: 'b2',
        headSha: 'h2',
        checkId: 'c2',
        treeHash: 'tree-B',
        redFailedFirst: true,
        greenPassedAfter: true,
      }).awarded,
    ).toBe(true);

    const replayA = engine.evaluate({
      skillId: 'warding',
      action: 'red_green_proof',
      repoId: 'r1',
      baseSha: 'b3',
      headSha: 'h3',
      checkId: 'c3',
      treeHash: 'tree-A',
      redFailedFirst: true,
      greenPassedAfter: true,
    });
    expect(replayA.awarded).toBe(false);
    expect(replayA.reason).toBe('unchanged_tree_hash');

    // Hydrated engine retains seenTreeHashes from snapshot
    const hydrated = new ProgressionEngine(engine.exportSnapshot());
    expect(
      hydrated.evaluate({
        skillId: 'warding',
        action: 'red_green_proof',
        repoId: 'r1',
        baseSha: 'b4',
        headSha: 'h4',
        checkId: 'c4',
        treeHash: 'tree-A',
        redFailedFirst: true,
        greenPassedAfter: true,
      }).reason,
    ).toBe('unchanged_tree_hash');

    // Zero changedLines rejected and omitted non-typo entropy rejected
    expect(
      engine.evaluate({
        skillId: 'smithing',
        action: 'worktree_pr_merged',
        repoId: 'r1',
        mergeSha: 'zero-lines',
        ciPassed: true,
        changedLines: 0,
      }).reason,
    ).toBe('insufficient_entropy');
    expect(
      engine.evaluate({
        skillId: 'smithing',
        action: 'worktree_pr_merged',
        repoId: 'r1',
        mergeSha: 'omitted-entropy',
        ciPassed: true,
      }).reason,
    ).toBe('insufficient_entropy');
    expect(
      engine.evaluate({
        skillId: 'architecture',
        action: 'plan_merged',
        repoId: 'r1',
        sha: 'plan-omitted-entropy',
        planRunPassed: true,
      }).reason,
    ).toBe('insufficient_entropy');
    expect(
      engine.evaluate(
        {
          skillId: 'smithing',
          action: 'worktree_pr_merged',
          repoId: 'r1',
          mergeSha: 'empty-status',
          ciPassed: true,
          logicalHunks: 3,
        },
        { runStatus: '' as never },
      ).reason,
    ).toBe('run_not_completed');
  });
});

import { describe, expect, it } from 'vitest';
import { ClueTrailService, rewardXpForClueTier } from '../src/clue.js';
import { IronmanTracker, isLoopbackEndpoint } from '../src/ironman.js';
import { SlayerService, slayerStreakMultiplier } from '../src/slayer.js';

describe('SlayerService', () => {
  it('calculates 10 / 50 / 100 / 250 streak multipliers accurately', () => {
    expect(slayerStreakMultiplier(1)).toBe(1);
    expect(slayerStreakMultiplier(9)).toBe(1);
    expect(slayerStreakMultiplier(10)).toBe(2.5);
    expect(slayerStreakMultiplier(20)).toBe(2.5);
    expect(slayerStreakMultiplier(50)).toBe(5);
    expect(slayerStreakMultiplier(100)).toBe(10);
    expect(slayerStreakMultiplier(250)).toBe(15);
    expect(slayerStreakMultiplier(500)).toBe(15);
  });

  it('scans aged TODO/FIXME items and respects blocklist globs', () => {
    const now = Date.UTC(2026, 6, 1);
    const service = new SlayerService({
      blocklist: { globs: ['vendor/**', '**/*.generated.ts'] },
    });
    const todos = service.scanTodos(
      [
        {
          path: 'src/auth.ts',
          content: '// TODO: tighten session check\nconst x = 1;\n// FIXME: handle null',
          lineDates: {
            1: now - 45 * 86_400_000,
            3: now - 5 * 86_400_000,
          },
        },
        {
          path: 'vendor/lib.ts',
          content: '// TODO: ignored vendored code',
          lastModifiedMs: now - 100 * 86_400_000,
        },
        {
          path: 'src/api.generated.ts',
          content: '// FIXME: ignored generated file',
          lastModifiedMs: now - 100 * 86_400_000,
        },
      ],
      { nowMs: now, minAgeDays: 30 },
    );

    expect(todos).toHaveLength(2);
    expect(todos[0]?.isAged).toBe(true);
    expect(todos[0]?.marker).toBe('TODO');
    expect(todos[1]?.isAged).toBe(false);
    expect(todos[1]?.marker).toBe('FIXME');
  });

  it('parses GitHub issues, filters blocked labels and PRs, and flags <10m age', () => {
    const now = Date.UTC(2026, 6, 1, 12, 0, 0);
    const service = new SlayerService({ blocklist: { labels: ['wontfix'] } });
    const candidates = service.parseGitHubIssues(
      [
        {
          number: 1,
          title: 'Fix parser crash',
          state: 'open',
          labels: ['hard', 'security'],
          createdAt: now - 120 * 60_000,
        },
        {
          number: 2,
          title: 'Brand new issue',
          state: 'open',
          labels: ['easy'],
          createdAt: now - 2 * 60_000,
        },
        {
          number: 3,
          title: 'Ignored',
          state: 'open',
          labels: ['wontfix'],
          createdAt: now - 120 * 60_000,
        },
        {
          number: 4,
          title: 'Pull request',
          state: 'open',
          labels: [],
          createdAt: now - 120 * 60_000,
          isPullRequest: true,
        },
      ],
      { nowMs: now },
    );

    expect(candidates).toHaveLength(2);
    expect(candidates[0]?.difficulty).toBe('hard');
    expect(candidates[0]?.eligibleForStreak).toBe(true);
    expect(candidates[1]?.difficulty).toBe('easy');
    expect(candidates[1]?.eligibleForStreak).toBe(false);
  });

  it('preserves streak on Defer (before edits) and resets streak on Abandon (after edits)', () => {
    const service = new SlayerService({ initialStreak: 9 });
    service.offerTask({ id: 't1', repoId: 'r1', title: 'Task 1', difficulty: 'easy' });
    service.acceptTask('t1');
    const deferred = service.deferTask('t1');
    expect(deferred.ok).toBe(true);
    expect(service.getStreak()).toBe(9);

    service.offerTask({ id: 't2', repoId: 'r1', title: 'Task 2', difficulty: 'medium' });
    service.acceptTask('t2');
    const completed = service.completeTask('t2');
    expect(completed.streakAfter).toBe(10);
    expect(completed.multiplier).toBe(2.5);
    expect(completed.awardedXp).toBe(Math.round(650 * 2.5));

    service.offerTask({ id: 't3', repoId: 'r1', title: 'Task 3', difficulty: 'easy' });
    service.acceptTask('t3');
    service.markEditsStarted('t3');
    expect(service.deferTask('t3').ok).toBe(false);
    const abandoned = service.abandonTask('t3');
    expect(abandoned.previousStreak).toBe(10);
    expect(abandoned.streakAfter).toBe(0);
    expect(service.getBestStreak()).toBe(10);
  });
});

describe('ClueTrailService', () => {
  it('locks source edits through Step 4 and unlocks only after Step 5 approval', () => {
    const service = new ClueTrailService();
    const trail = service.start({ id: 'c1', title: 'Intermittent timeout', tier: 'hard' });
    expect(trail.currentStep).toBe('observe');
    expect(service.canEdit('c1')).toBe(false);
    expect(rewardXpForClueTier('hard')).toBe(950);

    // Cannot approve early
    expect(service.approveFix('c1', 'Try restart').ok).toBe(false);

    expect(service.advance('c1', { note: 'Observed 504 on /sync' }).ok).toBe(true);
    expect(service.canEdit('c1')).toBe(false);

    expect(service.advance('c1', { note: 'Pool exhaustion hypothesis' }).ok).toBe(true);
    expect(service.canEdit('c1')).toBe(false);

    expect(service.advance('c1', { note: 'Logs show unclosed handles' }).ok).toBe(true);
    expect(service.canEdit('c1')).toBe(false);

    // Step 4 requires verifiedRootCause
    expect(service.advance('c1', { note: 'Verified via repro' }).ok).toBe(false);
    expect(
      service.advance('c1', {
        note: 'Verified via repro',
        verifiedRootCause: 'Missing finally release on abort path',
      }).ok,
    ).toBe(true);

    // Still locked at Step 5 until approved
    expect(service.get('c1')?.currentStep).toBe('recommend_fix');
    expect(service.canEdit('c1')).toBe(false);

    const approved = service.approveFix('c1', 'Release connection in finally block');
    expect(approved.ok).toBe(true);
    expect(service.canEdit('c1')).toBe(true);
  });
});

describe('IronmanTracker', () => {
  it('strictly validates loopback endpoints and blocks remote hosts', () => {
    expect(isLoopbackEndpoint('http://127.0.0.1:11434')).toBe(true);
    expect(isLoopbackEndpoint('http://localhost:8080/v1')).toBe(true);
    expect(isLoopbackEndpoint('http://[::1]:11434')).toBe(true);
    expect(isLoopbackEndpoint('unix:///tmp/ollama.sock')).toBe(true);
    expect(isLoopbackEndpoint('/var/run/model.sock')).toBe(true);

    expect(isLoopbackEndpoint('https://api.anthropic.com/v1/messages')).toBe(false);
    expect(isLoopbackEndpoint('http://127.0.0.1@evil.com')).toBe(false);
    expect(isLoopbackEndpoint('http://localhost.evil.com')).toBe(false);
    expect(isLoopbackEndpoint('http://0.0.0.0:11434')).toBe(false);
    expect(isLoopbackEndpoint('unix:///tmp/../etc/passwd')).toBe(false);
  });

  it('tracks Hardcore Ironman streaks and downgrades to Standard on violations', () => {
    const tracker = new IronmanTracker({ mode: 'hardcore' });
    expect(tracker.assertEndpointAllowed('https://api.openai.com').allowed).toBe(false);
    expect(tracker.assertEndpointAllowed('http://127.0.0.1:11434').allowed).toBe(true);

    expect(
      tracker.recordRun({ runId: 'r1', inferenceEgressBytes: 0, ciPassed: true }).streakCount,
    ).toBe(1);
    expect(
      tracker.recordRun({ runId: 'r2', inferenceEgressBytes: 0, ciPassed: true }).streakCount,
    ).toBe(2);

    const fail = tracker.recordRun({
      runId: 'r3',
      inferenceEgressBytes: 0,
      ciPassed: false,
    });
    expect(fail.downgraded).toBe(true);
    expect(fail.mode).toBe('standard');
    expect(fail.downgradeReason).toBe('ci_failure');
    expect(fail.streakCount).toBe(0);
    expect(fail.bestStreak).toBe(2);
    expect(tracker.getMode()).toBe('standard');

    // Standard mode tracks runs with zero egress but does not downgrade further
    const stdOk = tracker.recordRun({ runId: 'r4', inferenceEgressBytes: 0, ciPassed: true });
    expect(stdOk.accepted).toBe(true);
    expect(stdOk.zeroEgressVerified).toBe(true);

    // Switching hardcore -> standard clears streak; switching to none clears downgrade metadata
    tracker.setMode('hardcore');
    expect(
      tracker.recordRun({ runId: 'r5', inferenceEgressBytes: 0, ciPassed: true }).streakCount,
    ).toBe(1);
    tracker.setMode('standard');
    expect(tracker.getState().streakCount).toBe(0);

    tracker.setMode('hardcore');
    tracker.recordRun({ runId: 'r6', inferenceEgressBytes: 0, ciPassed: false });
    expect(tracker.getState().downgradedFrom).toBe('hardcore');
    tracker.setMode('none');
    expect(tracker.getState().downgradedFrom).toBeNull();
    expect(tracker.getState().downgradeReason).toBeNull();
    expect(tracker.getState().downgradedAt).toBeNull();
  });
});

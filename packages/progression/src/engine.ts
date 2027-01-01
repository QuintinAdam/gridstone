import { SKILL_IDS, type SkillId, type SkillProgress, type XpEvent } from '@gridstone/core';
import { type ClueTier, rewardXpForClueTier } from './clue.js';
import {
  MAX_SKILL_XP,
  bracketMultiplier,
  buildSkillProgress,
  clampSkillXp,
  computeTotalLevel,
  computeTotalXp,
  levelForXp,
} from './curve.js';
import {
  MIN_ISSUE_AGE_MINUTES_FOR_STREAK,
  SLAYER_BASE_XP,
  STALE_TODO_XP,
  type SlayerDifficulty,
  slayerStreakMultiplier,
} from './slayer.js';

export const DAILY_MICRO_TRIGGER_CAP = 8;
export const DAILY_SECRET_FIX_CAP = 2;
export const COMPACT_CONTEXT_RUN_CAP = 2;
export const TYPO_PR_MAX_LINES = 3;
export const TYPO_PR_BASE_XP_CAP = 75;
export const MIN_ENTROPY_LOGICAL_HUNKS = 2;
export const STALE_TODO_MIN_AGE_DAYS = 30;
export const MAX_SEEN_TREE_HASHES_PER_KEY = 500;

export type EvidenceType = XpEvent['evidenceType'];

export type ProgressionAction =
  // architecture
  | {
      skillId: 'architecture';
      action: 'plan_merged';
      repoId: string;
      sha: string;
      planRunPassed: boolean;
      logicalHunks?: number;
      hasNewPassingTest?: boolean;
    }
  | {
      skillId: 'architecture';
      action: 'clue_verified';
      repoId: string;
      clueId: string;
      tier: ClueTier;
    }
  | {
      skillId: 'architecture';
      action: 'adr_merged';
      repoId: string;
      sha: string;
    }
  | {
      skillId: 'architecture';
      action: 'clean_multi_module_plan';
      repoId: string;
      sha: string;
      planRunPassed: boolean;
      scopeViolations: number;
    }
  // smithing
  | {
      skillId: 'smithing';
      action: 'worktree_pr_merged';
      repoId: string;
      mergeSha: string;
      ciPassed: boolean;
      changedLines?: number;
      logicalHunks?: number;
      hasNewPassingTest?: boolean;
    }
  | {
      skillId: 'smithing';
      action: 'full_quest_green';
      repoId: string;
      mergeSha: string;
      ciPassed: boolean;
      logicalHunks?: number;
      hasNewPassingTest?: boolean;
    }
  | {
      skillId: 'smithing';
      action: 'net_negative_refactor';
      repoId: string;
      mergeSha: string;
      ciPassed: boolean;
      netLines: number;
      logicalHunks?: number;
      hasNewPassingTest?: boolean;
    }
  | {
      skillId: 'smithing';
      action: 'zero_drift_bonus';
      repoId: string;
      mergeSha: string;
      driftStatus: 'aligned' | 'minor_drift' | 'major_drift';
      ciPassed: boolean;
    }
  // warding
  | {
      skillId: 'warding';
      action: 'red_green_proof';
      repoId: string;
      baseSha: string;
      headSha: string;
      checkId: string;
      treeHash?: string;
      redFailedFirst: boolean;
      greenPassedAfter: boolean;
    }
  | {
      skillId: 'warding';
      action: 'secret_fix';
      repoId: string;
      baseSha: string;
      headSha: string;
      checkId: string;
      treeHash?: string;
    }
  | {
      skillId: 'warding';
      action: 'ci_coverage_gain';
      repoId: string;
      baseSha: string;
      headSha: string;
      checkId: string;
      treeHash?: string;
      coverageDeltaPct: number;
      ciPassed: boolean;
    }
  | {
      skillId: 'warding';
      action: 'drift_breaker_honored';
      repoId: string;
      baseSha: string;
      headSha: string;
      checkId: string;
    }
  // slayer
  | {
      skillId: 'slayer';
      action: 'task_closed';
      repoId: string;
      issueOrTodoRef: string;
      mergeSha: string;
      difficulty: SlayerDifficulty;
      issueAgeMinutes: number;
      streakCount?: number;
    }
  | {
      skillId: 'slayer';
      action: 'stale_todo_cleared';
      repoId: string;
      issueOrTodoRef: string;
      mergeSha: string;
      todoAgeDays: number;
    }
  // alchemy
  | {
      skillId: 'alchemy';
      action: 'smart_routing_under_budget';
      runId: string;
      repoId: string;
      headSha: string;
      underBudget: boolean;
      ciPassed: boolean;
    }
  | {
      skillId: 'alchemy';
      action: 'compact_context';
      runId: string;
      repoId: string;
      headSha: string;
      compactionIndex: number;
      contextPctAfter: number;
      ciPassed: boolean;
    }
  | {
      skillId: 'alchemy';
      action: 'pr_under_ceiling';
      runId: string;
      repoId: string;
      headSha: string;
      underBudget: boolean;
      ciPassed: boolean;
    }
  | {
      skillId: 'alchemy';
      action: 'ironman_local_run';
      runId: string;
      repoId: string;
      headSha: string;
      inferenceEgressBytes: number;
      ciPassed: boolean;
    }
  // agility
  | {
      skillId: 'agility';
      action: 'parallel_worktrees';
      repoId: string;
      batchId: string;
      commitShas: string[];
      allGreen: boolean;
    }
  | {
      skillId: 'agility';
      action: 'clean_rebase';
      repoId: string;
      batchId: string;
      commitShas: string[];
      conflictsCount: number;
    }
  | {
      skillId: 'agility';
      action: 'worktree_prune';
      repoId: string;
      batchId: string;
      commitShas: string[];
    }
  | {
      skillId: 'agility';
      action: 'cross_repo_linked_prs';
      repoId: string;
      batchId: string;
      commitShas: string[];
      repoCount: number;
      allGreen: boolean;
    }
  // diplomacy
  | {
      skillId: 'diplomacy';
      action: 'review_threads_resolved';
      repoId: string;
      prNumber: number;
      mergeSha: string;
      authorLogin: string;
      reviewerLogin: string;
      allThreadsResolved: boolean;
    }
  | {
      skillId: 'diplomacy';
      action: 'pr_evidence_summary';
      repoId: string;
      prNumber: number;
      mergeSha: string;
      hasEvidenceSummary: boolean;
    }
  | {
      skillId: 'diplomacy';
      action: 'first_pass_approval';
      repoId: string;
      prNumber: number;
      mergeSha: string;
      authorLogin: string;
      reviewerLogin: string;
      revisionCount: number;
    }
  | {
      skillId: 'diplomacy';
      action: 'zero_force_push';
      repoId: string;
      prNumber: number;
      mergeSha: string;
      forcePushCount: number;
    }
  // runecrafting
  | {
      skillId: 'runecrafting';
      action: 'custom_skill_validated';
      repoId: string;
      contentSha256: string;
      greenRunsCount: number;
    }
  | {
      skillId: 'runecrafting';
      action: 'custom_pipeline_merged';
      repoId: string;
      contentSha256: string;
      mergeSha: string;
    }
  | {
      skillId: 'runecrafting';
      action: 'hook_validated';
      repoId: string;
      contentSha256: string;
      greenRunsCount: number;
    }
  | {
      skillId: 'runecrafting';
      action: 'conformance_tested_plugin';
      repoId: string;
      contentSha256: string;
      conformancePassed: boolean;
    }
  | {
      skillId: 'runecrafting';
      action: 'new_repo_reuse';
      repoId: string;
      contentSha256: string;
      targetRepoId: string;
    };

export interface EvaluationGuards {
  runId?: string | null;
  runStatus?: 'completed' | 'failed' | 'cancelled' | 'paused' | 'running' | 'circuit_open';
  whitespaceOnlyDiff?: boolean;
  commentOnlyDiff?: boolean;
  unmergedSelfClosed?: boolean;
  rawTokensOnly?: boolean;
  locBloatOnly?: boolean;
  evidenceRef?: string;
  ts?: number;
  meta?: Record<string, unknown>;
}

export type EvaluationRejectionReason =
  | 'run_not_completed'
  | 'raw_tokens_forbidden'
  | 'loc_volume_forbidden'
  | 'whitespace_or_comment_only'
  | 'unmerged_self_closed'
  | 'missing_evidence_ref'
  | 'duplicate_dedupe_key'
  | 'unchanged_tree_hash'
  | 'insufficient_entropy'
  | 'daily_micro_cap_reached'
  | 'daily_secret_fix_cap_reached'
  | 'compaction_run_cap_reached'
  | 'plan_run_not_passed'
  | 'ci_not_green'
  | 'scope_violation'
  | 'drift_not_aligned'
  | 'not_net_negative'
  | 'red_green_incomplete'
  | 'no_coverage_gain'
  | 'todo_not_stale'
  | 'not_under_budget'
  | 'context_not_compacted'
  | 'egress_violation'
  | 'insufficient_distinct_commits'
  | 'self_review_forbidden'
  | 'force_push_occurred'
  | 'threads_unresolved'
  | 'missing_evidence_summary'
  | 'not_first_pass'
  | 'insufficient_green_runs'
  | 'conformance_not_passed'
  | 'invalid_content_hash';

export interface EvaluationResult {
  awarded: boolean;
  deltaXp: number;
  baseXp: number;
  multiplier: number;
  reason: EvaluationRejectionReason | string;
  dedupeKey: string;
  event: XpEvent | null;
  progress: SkillProgress;
}

function utcDayKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function shortHashList(shas: readonly string[]): string {
  return [...new Set(shas.map((s) => s.trim()).filter(Boolean))].sort().join('+');
}

export function buildDedupeKey(action: ProgressionAction): string {
  switch (action.skillId) {
    case 'architecture':
      return action.action === 'clue_verified'
        ? `arch:${action.action}:${action.repoId}:${action.clueId}`
        : `arch:${action.action}:${action.repoId}:${action.sha}`;
    case 'smithing':
      return `smith:${action.action}:${action.repoId}:${action.mergeSha}`;
    case 'warding':
      return `ward:${action.action}:${action.repoId}:${action.baseSha}:${action.headSha}:${action.checkId}`;
    case 'slayer':
      return `slayer:${action.repoId}:${action.issueOrTodoRef}:${action.mergeSha}`;
    case 'alchemy':
      return action.action === 'compact_context'
        ? `alch:${action.action}:${action.runId}:${action.headSha}:${action.compactionIndex}`
        : `alch:${action.action}:${action.runId}:${action.headSha}`;
    case 'agility':
      return `agil:${action.action}:${action.batchId}:${shortHashList(action.commitShas)}`;
    case 'diplomacy':
      return `dipl:${action.action}:${action.repoId}:${action.prNumber}:${action.mergeSha}`;
    case 'runecrafting':
      return action.action === 'new_repo_reuse'
        ? `rc:${action.action}:${action.contentSha256}:${action.targetRepoId}`
        : `rc:${action.action}:${action.contentSha256}:${action.action === 'custom_pipeline_merged' ? action.mergeSha : 'milestone'}`;
  }
}

export interface ProgressionSnapshot {
  skillXp: Record<SkillId, number>;
  dedupeKeys: string[];
  events: XpEvent[];
  seenTreeHashes?: Record<string, string[]>;
}

export class ProgressionEngine {
  private readonly skillXp = new Map<SkillId, number>();
  private readonly dedupeKeys = new Set<string>();
  private readonly seenTreeHashes = new Map<string, Set<string>>(); // repoId:action -> bounded history of treeHashes
  private readonly dailyMicroCounts = new Map<string, number>(); // day:repoId -> count
  private readonly dailySecretFixCounts = new Map<string, number>(); // day:repoId -> count
  private readonly compactionRunCounts = new Map<string, number>(); // runId -> count
  private readonly events: XpEvent[] = [];

  constructor(initial?: Partial<ProgressionSnapshot>) {
    for (const id of SKILL_IDS) {
      this.skillXp.set(id, clampSkillXp(initial?.skillXp?.[id] ?? 0));
    }
    for (const key of initial?.dedupeKeys ?? []) {
      this.dedupeKeys.add(key);
    }
    if (initial?.seenTreeHashes) {
      for (const [treeKey, hashes] of Object.entries(initial.seenTreeHashes)) {
        for (const hash of hashes) {
          if (typeof hash === 'string' && hash.length > 0) {
            this.recordTreeHash(treeKey, hash);
          }
        }
      }
    }
    for (const ev of initial?.events ?? []) {
      this.events.push({ ...ev });
      this.dedupeKeys.add(ev.dedupeKey);
      if (
        ev.skillId === 'warding' &&
        typeof ev.meta?.action === 'string' &&
        typeof ev.meta?.treeHash === 'string' &&
        ev.meta.treeHash.length > 0
      ) {
        this.recordTreeHash(`${ev.repoId}:${ev.meta.action}`, ev.meta.treeHash);
      }
    }
  }

  private recordTreeHash(treeKey: string, treeHash: string): void {
    let seen = this.seenTreeHashes.get(treeKey);
    if (!seen) {
      seen = new Set<string>();
      this.seenTreeHashes.set(treeKey, seen);
    }
    if (seen.has(treeHash)) {
      seen.delete(treeHash);
    } else if (seen.size >= MAX_SEEN_TREE_HASHES_PER_KEY) {
      const oldest = seen.values().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
    seen.add(treeHash);
  }

  getProgress(skillId: SkillId, updatedAt: number = Date.now()): SkillProgress {
    return buildSkillProgress(skillId, this.skillXp.get(skillId) ?? 0, updatedAt);
  }

  getAllProgress(updatedAt: number = Date.now()): SkillProgress[] {
    return SKILL_IDS.map((id) => this.getProgress(id, updatedAt));
  }

  getTotalLevel(): number {
    return computeTotalLevel(this.getAllProgress());
  }

  getTotalXp(): number {
    return computeTotalXp(this.getAllProgress());
  }

  getEvents(): XpEvent[] {
    return this.events.map((ev) => ({ ...ev, meta: { ...ev.meta } }));
  }

  exportSnapshot(): ProgressionSnapshot {
    const xpObj = {} as Record<SkillId, number>;
    for (const id of SKILL_IDS) {
      xpObj[id] = this.skillXp.get(id) ?? 0;
    }
    const seenTreeHashes: Record<string, string[]> = {};
    for (const [treeKey, hashes] of this.seenTreeHashes.entries()) {
      seenTreeHashes[treeKey] = [...hashes].slice(-MAX_SEEN_TREE_HASHES_PER_KEY);
    }
    return {
      skillXp: xpObj,
      dedupeKeys: [...this.dedupeKeys],
      events: this.getEvents(),
      seenTreeHashes,
    };
  }

  evaluate(action: ProgressionAction, guards: EvaluationGuards = {}): EvaluationResult {
    const ts = guards.ts ?? Date.now();
    const dedupeKey = buildDedupeKey(action);
    const currentProgress = this.getProgress(action.skillId, ts);

    const reject = (reason: EvaluationRejectionReason): EvaluationResult => ({
      awarded: false,
      deltaXp: 0,
      baseXp: 0,
      multiplier: 0,
      reason,
      dedupeKey,
      event: null,
      progress: currentProgress,
    });

    // Global anti-gaming constitution checks
    if (guards.rawTokensOnly) return reject('raw_tokens_forbidden');
    if (guards.locBloatOnly) return reject('loc_volume_forbidden');
    if (guards.whitespaceOnlyDiff || guards.commentOnlyDiff) {
      return reject('whitespace_or_comment_only');
    }
    if (guards.unmergedSelfClosed) return reject('unmerged_self_closed');
    if (guards.runStatus !== undefined && guards.runStatus !== 'completed') {
      return reject('run_not_completed');
    }

    const evidenceRef = guards.evidenceRef?.trim() ?? defaultEvidenceRef(action);
    if (!evidenceRef) {
      return reject('missing_evidence_ref');
    }

    if (this.dedupeKeys.has(dedupeKey)) {
      return reject('duplicate_dedupe_key');
    }

    const dayKey = `${utcDayKey(ts)}:${action.repoId}`;
    let baseXp = 0;
    let extraMultiplier = 1;
    let evidenceType: XpEvent['evidenceType'] = 'commit';
    let label = '';
    let isMicroTrigger = false;

    const passesEntropy = (
      logicalHunks?: number,
      hasNewPassingTest?: boolean,
      allowOmitted = false,
    ): boolean => {
      if (logicalHunks === undefined && hasNewPassingTest === undefined) return allowOmitted;
      return Boolean(hasNewPassingTest) || (logicalHunks ?? 0) >= MIN_ENTROPY_LOGICAL_HUNKS;
    };

    switch (action.skillId) {
      case 'architecture': {
        if (action.action === 'plan_merged') {
          if (!action.planRunPassed) return reject('plan_run_not_passed');
          if (!passesEntropy(action.logicalHunks, action.hasNewPassingTest)) {
            return reject('insufficient_entropy');
          }
          baseXp = 400;
          evidenceType = 'pr_merge';
          label = 'Approved plan merged with passing run';
        } else if (action.action === 'clue_verified') {
          baseXp = rewardXpForClueTier(action.tier);
          evidenceType = 'clue';
          label = `Clue trail verified (${action.tier})`;
        } else if (action.action === 'adr_merged') {
          baseXp = 250;
          evidenceType = 'artifact';
          label = 'Architecture decision record merged';
        } else {
          if (!action.planRunPassed) return reject('plan_run_not_passed');
          if (action.scopeViolations > 0) return reject('scope_violation');
          baseXp = 200;
          evidenceType = 'pr_merge';
          label = 'Zero-scope-violation multi-module plan';
          isMicroTrigger = true;
        }
        break;
      }

      case 'smithing': {
        if (action.action === 'worktree_pr_merged') {
          if (!action.ciPassed) return reject('ci_not_green');
          if (action.changedLines !== undefined && action.changedLines <= 0) {
            return reject('insufficient_entropy');
          }
          const isTypo =
            action.changedLines !== undefined &&
            action.changedLines > 0 &&
            action.changedLines < TYPO_PR_MAX_LINES;
          if (isTypo) {
            baseXp = TYPO_PR_BASE_XP_CAP;
            label = 'Minor typo PR merged (capped)';
            isMicroTrigger = true;
          } else {
            if (!passesEntropy(action.logicalHunks, action.hasNewPassingTest)) {
              return reject('insufficient_entropy');
            }
            baseXp = 450;
            label = 'Isolated worktree PR merged with green CI';
          }
          evidenceType = 'pr_merge';
        } else if (action.action === 'full_quest_green') {
          if (!action.ciPassed) return reject('ci_not_green');
          if (!passesEntropy(action.logicalHunks, action.hasNewPassingTest, true)) {
            return reject('insufficient_entropy');
          }
          baseXp = 300;
          evidenceType = 'pr_merge';
          label = 'Full pipeline completed green';
        } else if (action.action === 'net_negative_refactor') {
          if (!action.ciPassed) return reject('ci_not_green');
          if (action.netLines >= 0) return reject('not_net_negative');
          if (!passesEntropy(action.logicalHunks, action.hasNewPassingTest)) {
            return reject('insufficient_entropy');
          }
          baseXp = 350;
          evidenceType = 'pr_merge';
          label = 'Net-negative refactor PR merged';
        } else {
          if (!action.ciPassed) return reject('ci_not_green');
          if (action.driftStatus !== 'aligned') return reject('drift_not_aligned');
          baseXp = 150;
          evidenceType = 'ci_check';
          label = 'Zero-drift merge bonus';
          isMicroTrigger = true;
        }
        break;
      }

      case 'warding': {
        const treeKey = `${action.repoId}:${action.action}`;
        if ('treeHash' in action && action.treeHash) {
          if (this.seenTreeHashes.get(treeKey)?.has(action.treeHash)) {
            return reject('unchanged_tree_hash');
          }
        }
        if (action.action === 'red_green_proof') {
          if (!action.redFailedFirst || !action.greenPassedAfter) {
            return reject('red_green_incomplete');
          }
          baseXp = 400;
          evidenceType = 'red_green';
          label = 'Verified Red→Green proof';
        } else if (action.action === 'secret_fix') {
          const used = this.dailySecretFixCounts.get(dayKey) ?? 0;
          if (used >= DAILY_SECRET_FIX_CAP) {
            return reject('daily_secret_fix_cap_reached');
          }
          baseXp = 250;
          evidenceType = 'secret_fix';
          label = 'Secret/PII finding caught and fixed';
          isMicroTrigger = true;
        } else if (action.action === 'ci_coverage_gain') {
          if (!action.ciPassed) return reject('ci_not_green');
          if (action.coverageDeltaPct <= 0) return reject('no_coverage_gain');
          baseXp = 300;
          evidenceType = 'ci_check';
          label = 'CI green with coverage increase';
        } else {
          baseXp = 150;
          evidenceType = 'ci_check';
          label = 'Drift circuit breaker honored';
          isMicroTrigger = true;
        }
        break;
      }

      case 'slayer': {
        if (action.action === 'task_closed') {
          baseXp = SLAYER_BASE_XP[action.difficulty];
          evidenceType = 'pr_merge';
          if (
            action.issueAgeMinutes >= MIN_ISSUE_AGE_MINUTES_FOR_STREAK &&
            action.streakCount &&
            action.streakCount > 0
          ) {
            extraMultiplier = slayerStreakMultiplier(action.streakCount);
          }
          label = `Slayer task closed (${action.difficulty})`;
        } else {
          if (action.todoAgeDays < STALE_TODO_MIN_AGE_DAYS) {
            return reject('todo_not_stale');
          }
          baseXp = STALE_TODO_XP;
          evidenceType = 'commit';
          label = 'Stale TODO/FIXME cleared (>30d)';
          isMicroTrigger = true;
        }
        break;
      }

      case 'alchemy': {
        if (action.action === 'smart_routing_under_budget') {
          if (!action.ciPassed) return reject('ci_not_green');
          if (!action.underBudget) return reject('not_under_budget');
          baseXp = 350;
          evidenceType = 'budget';
          label = 'Smart model routing under budget';
        } else if (action.action === 'compact_context') {
          if (!action.ciPassed) return reject('ci_not_green');
          if (action.contextPctAfter >= 80) return reject('context_not_compacted');
          const count = this.compactionRunCounts.get(action.runId) ?? 0;
          if (count >= COMPACT_CONTEXT_RUN_CAP) {
            return reject('compaction_run_cap_reached');
          }
          baseXp = 150;
          evidenceType = 'budget';
          label = 'Context compacted below 80%';
          isMicroTrigger = true;
        } else if (action.action === 'pr_under_ceiling') {
          if (!action.ciPassed) return reject('ci_not_green');
          if (!action.underBudget) return reject('not_under_budget');
          baseXp = 300;
          evidenceType = 'budget';
          label = 'PR delivered under budget ceiling';
        } else {
          if (!action.ciPassed) return reject('ci_not_green');
          if (action.inferenceEgressBytes !== 0) return reject('egress_violation');
          baseXp = 450;
          evidenceType = 'ironman';
          label = 'Ironman local-only verified run';
        }
        break;
      }

      case 'agility': {
        const distinctCommits = new Set(action.commitShas.map((s) => s.trim()).filter(Boolean));
        if (distinctCommits.size === 0) {
          return reject('insufficient_distinct_commits');
        }
        if (action.action === 'parallel_worktrees') {
          if (!action.allGreen) return reject('ci_not_green');
          if (distinctCommits.size < 2) return reject('insufficient_distinct_commits');
          baseXp = 450;
          if (distinctCommits.size >= 3) extraMultiplier = 1.15;
          evidenceType = 'worktree';
          label = `Parallel green worktrees (${distinctCommits.size})`;
        } else if (action.action === 'clean_rebase') {
          if (action.conflictsCount > 0) return reject('ci_not_green');
          baseXp = 200;
          evidenceType = 'worktree';
          label = 'Zero-conflict rebase';
          isMicroTrigger = true;
        } else if (action.action === 'worktree_prune') {
          baseXp = 150;
          evidenceType = 'worktree';
          label = 'Clean worktree prune';
          isMicroTrigger = true;
        } else {
          if (!action.allGreen) return reject('ci_not_green');
          if (action.repoCount < 2 || distinctCommits.size < 2) {
            return reject('insufficient_distinct_commits');
          }
          baseXp = 600;
          evidenceType = 'pr_merge';
          label = 'Cross-repo linked PRs merged';
        }
        break;
      }

      case 'diplomacy': {
        if (action.action === 'review_threads_resolved') {
          if (!action.allThreadsResolved) return reject('threads_unresolved');
          if (action.authorLogin.toLowerCase() === action.reviewerLogin.toLowerCase()) {
            return reject('self_review_forbidden');
          }
          baseXp = 400;
          evidenceType = 'review';
          label = 'All review threads resolved and merged';
        } else if (action.action === 'pr_evidence_summary') {
          if (!action.hasEvidenceSummary) return reject('missing_evidence_summary');
          baseXp = 200;
          evidenceType = 'review';
          label = 'Structured PR evidence summary';
          isMicroTrigger = true;
        } else if (action.action === 'first_pass_approval') {
          if (action.revisionCount > 0) return reject('not_first_pass');
          if (action.authorLogin.toLowerCase() === action.reviewerLogin.toLowerCase()) {
            return reject('self_review_forbidden');
          }
          baseXp = 350;
          evidenceType = 'review';
          label = 'First-pass PR approval';
        } else {
          if (action.forcePushCount > 0) return reject('force_push_occurred');
          baseXp = 125;
          evidenceType = 'review';
          label = 'Zero post-review force-push';
          isMicroTrigger = true;
        }
        break;
      }

      case 'runecrafting': {
        if (!/^[a-f0-9]{64}$/i.test(action.contentSha256)) {
          return reject('invalid_content_hash');
        }
        if (action.action === 'custom_skill_validated') {
          if (action.greenRunsCount < 3) return reject('insufficient_green_runs');
          baseXp = 300;
          evidenceType = 'artifact';
          label = 'Custom skill validated across 3 green runs';
        } else if (action.action === 'custom_pipeline_merged') {
          baseXp = 400;
          evidenceType = 'pr_merge';
          label = 'Custom pipeline merged PR';
        } else if (action.action === 'hook_validated') {
          if (action.greenRunsCount < 5) return reject('insufficient_green_runs');
          baseXp = 250;
          evidenceType = 'artifact';
          label = 'Hook validated across 5 green runs';
        } else if (action.action === 'conformance_tested_plugin') {
          if (!action.conformancePassed) return reject('conformance_not_passed');
          baseXp = 650;
          evidenceType = 'artifact';
          label = 'Conformance-tested plugin shipped';
        } else {
          baseXp = 150;
          evidenceType = 'artifact';
          label = 'Reusable automation adopted in new repo';
          isMicroTrigger = true;
        }
        break;
      }
    }

    // Daily soft cap on micro-triggers (8/UTC day/repo)
    if (isMicroTrigger) {
      const microUsed = this.dailyMicroCounts.get(dayKey) ?? 0;
      if (microUsed >= DAILY_MICRO_TRIGGER_CAP) {
        return reject('daily_micro_cap_reached');
      }
      this.dailyMicroCounts.set(dayKey, microUsed + 1);
    }

    // Commit side-effect counters after all checks pass
    if (action.skillId === 'warding' && action.action === 'secret_fix') {
      this.dailySecretFixCounts.set(dayKey, (this.dailySecretFixCounts.get(dayKey) ?? 0) + 1);
    }
    if (action.skillId === 'warding' && 'treeHash' in action && action.treeHash) {
      this.recordTreeHash(`${action.repoId}:${action.action}`, action.treeHash);
    }
    if (action.skillId === 'alchemy' && action.action === 'compact_context') {
      this.compactionRunCounts.set(
        action.runId,
        (this.compactionRunCounts.get(action.runId) ?? 0) + 1,
      );
    }

    const oldXp = this.skillXp.get(action.skillId) ?? 0;
    const oldLevel = levelForXp(oldXp);
    const tierMult = bracketMultiplier(action.skillId, oldLevel);
    const totalMult = Math.round(tierMult * extraMultiplier * 1000) / 1000;
    const rawDelta = Math.round(baseXp * totalMult);
    const newXp = Math.min(MAX_SKILL_XP, oldXp + rawDelta);
    const deltaXp = newXp - oldXp;
    const newLevel = levelForXp(newXp);
    const leveledUp = newLevel > oldLevel;

    this.skillXp.set(action.skillId, newXp);
    this.dedupeKeys.add(dedupeKey);

    const event: XpEvent = {
      skillId: action.skillId,
      runId: guards.runId ?? ('runId' in action ? action.runId : null),
      repoId: action.repoId,
      deltaXp,
      reason: label,
      dedupeKey,
      evidenceType,
      evidenceRef,
      meta: {
        action: action.action,
        baseXp,
        bracketMultiplier: tierMult,
        extraMultiplier,
        ...(action.skillId === 'warding' && 'treeHash' in action && action.treeHash
          ? { treeHash: action.treeHash }
          : {}),
        ...(guards.meta ?? {}),
      },
      ts,
      leveledUp,
      newLevel: leveledUp ? newLevel : undefined,
    };

    this.events.push(event);

    return {
      awarded: true,
      deltaXp,
      baseXp,
      multiplier: totalMult,
      reason: label,
      dedupeKey,
      event,
      progress: this.getProgress(action.skillId, ts),
    };
  }
}

function defaultEvidenceRef(action: ProgressionAction): string {
  switch (action.skillId) {
    case 'architecture':
      return action.action === 'clue_verified' ? action.clueId : action.sha;
    case 'smithing':
      return action.mergeSha;
    case 'warding':
      return `${action.baseSha}..${action.headSha}:${action.checkId}`;
    case 'slayer':
      return `${action.issueOrTodoRef}@${action.mergeSha}`;
    case 'alchemy':
      return `${action.runId}:${action.headSha}`;
    case 'agility':
      return `${action.batchId}:${shortHashList(action.commitShas)}`;
    case 'diplomacy':
      return `pr#${action.prNumber}@${action.mergeSha}`;
    case 'runecrafting':
      return action.contentSha256;
  }
}

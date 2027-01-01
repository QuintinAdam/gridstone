import type { SlayerDifficulty, SlayerStatus, SlayerTask } from '@gridstone/core';

export type { SlayerDifficulty, SlayerStatus, SlayerTask };

export const SLAYER_BASE_XP: Readonly<Record<SlayerDifficulty, number>> = {
  easy: 400,
  medium: 650,
  hard: 900,
  boss: 900,
} as const;

export const STALE_TODO_XP = 250;
export const DEFAULT_TODO_MIN_AGE_DAYS = 30;
export const MIN_ISSUE_AGE_MINUTES_FOR_STREAK = 10;

export function slayerStreakMultiplier(streakCount: number): number {
  const n = Math.floor(streakCount);
  if (n <= 0) return 1;
  if (n % 250 === 0) return 15;
  if (n % 100 === 0) return 10;
  if (n % 50 === 0) return 5;
  if (n % 10 === 0) return 2.5;
  return 1;
}

export interface SlayerBlocklist {
  labels: string[];
  globs: string[];
}

export interface SourceFileForScan {
  path: string;
  content: string;
  lastModifiedMs?: number;
  lineDates?: Record<number, number>;
}

export interface ScannedTodo {
  path: string;
  line: number;
  marker: 'TODO' | 'FIXME' | 'HACK' | 'XXX';
  text: string;
  ageDays: number;
  isAged: boolean;
  sourceRef: string;
}

export interface RawGitHubIssue {
  number: number;
  title: string;
  state: 'open' | 'closed';
  labels: Array<string | { name: string }>;
  assignees?: Array<string | { login: string }>;
  createdAt: string | number;
  url?: string;
  isPullRequest?: boolean;
  body?: string;
}

export interface SlayerCandidate {
  sourceRef: string;
  title: string;
  difficulty: SlayerDifficulty;
  rewardXp: number;
  ageMinutes: number;
  eligibleForStreak: boolean;
  labels: string[];
}

const TODO_MARKER_REGEX =
  /(?:\/\/|#|\/\*+|\*|--|<!--)\s*\b(TODO|FIXME|HACK|XXX)\b(?:\([^)]*\))?:?\s*(.*)/;

/**
 * Simple bounded glob matcher supporting `*`, `**`, and `?` without ReDoS risk.
 */
function matchGlob(filePath: string, pattern: string): boolean {
  const normPath = filePath.replace(/\\/g, '/');
  const normPat = pattern.replace(/\\/g, '/');
  // Escape regex metacharacters except * and ?
  let regexStr = '^';
  let i = 0;
  while (i < normPat.length) {
    const ch = normPat[i]!;
    if (ch === '*') {
      if (normPat[i + 1] === '*') {
        // Skip consecutive stars
        while (normPat[i + 1] === '*') i += 1;
        if (normPat[i + 1] === '/') {
          regexStr += '(?:.*/)?';
          i += 1;
        } else {
          regexStr += '.*';
        }
      } else {
        regexStr += '[^/]*';
      }
    } else if (ch === '?') {
      regexStr += '[^/]';
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      regexStr += `\\${ch}`;
    } else {
      regexStr += ch;
    }
    i += 1;
  }
  regexStr += '$';
  return new RegExp(regexStr).test(normPath);
}

function inferDifficultyFromLabels(labels: readonly string[]): SlayerDifficulty {
  const lower = labels.map((l) => l.toLowerCase());
  if (lower.some((l) => ['boss', 'epic', 'critical', 'p0', 'architecture'].includes(l))) {
    return 'boss';
  }
  if (lower.some((l) => ['hard', 'complex', 'security', 'p1', 'large'].includes(l))) {
    return 'hard';
  }
  if (lower.some((l) => ['easy', 'good first issue', 'tiny', 'chore', 'typo', 'p3'].includes(l))) {
    return 'easy';
  }
  return 'medium';
}

export interface SlayerTaskOutcome {
  task: SlayerTask;
  streakBefore: number;
  streakAfter: number;
  multiplier: number;
  awardedXp: number;
  countedTowardStreak: boolean;
}

export class SlayerService {
  private readonly tasks = new Map<string, SlayerTask>();
  private readonly taskHasEdits = new Map<string, boolean>();
  private readonly taskIssueAgeMinutes = new Map<string, number>();
  private readonly blockedLabels = new Set<string>();
  private readonly blockedGlobs = new Set<string>();
  private streak = 0;
  private bestStreak = 0;

  constructor(options?: {
    initialStreak?: number;
    bestStreak?: number;
    blocklist?: Partial<SlayerBlocklist>;
  }) {
    this.streak = Math.max(0, Math.floor(options?.initialStreak ?? 0));
    this.bestStreak = Math.max(this.streak, Math.floor(options?.bestStreak ?? 0));
    for (const label of options?.blocklist?.labels ?? []) {
      this.blockedLabels.add(label.toLowerCase());
    }
    for (const glob of options?.blocklist?.globs ?? []) {
      this.blockedGlobs.add(glob);
    }
  }

  getStreak(): number {
    return this.streak;
  }

  getBestStreak(): number {
    return this.bestStreak;
  }

  getBlocklist(): SlayerBlocklist {
    return {
      labels: [...this.blockedLabels],
      globs: [...this.blockedGlobs],
    };
  }

  addBlockedLabel(label: string): void {
    const norm = label.trim().toLowerCase();
    if (norm.length > 0) this.blockedLabels.add(norm);
  }

  removeBlockedLabel(label: string): boolean {
    return this.blockedLabels.delete(label.trim().toLowerCase());
  }

  addBlockedGlob(glob: string): void {
    const norm = glob.trim();
    if (norm.length > 0) this.blockedGlobs.add(norm);
  }

  removeBlockedGlob(glob: string): boolean {
    return this.blockedGlobs.delete(glob.trim());
  }

  isLabelBlocked(label: string): boolean {
    return this.blockedLabels.has(label.trim().toLowerCase());
  }

  isPathBlocked(filePath: string): boolean {
    for (const pattern of this.blockedGlobs) {
      if (matchGlob(filePath, pattern)) return true;
    }
    return false;
  }

  scanTodos(
    files: ReadonlyArray<SourceFileForScan>,
    options: { nowMs?: number; minAgeDays?: number; blocklist?: Partial<SlayerBlocklist> } = {},
  ): ScannedTodo[] {
    const nowMs = options.nowMs ?? Date.now();
    const minAgeDays = options.minAgeDays ?? DEFAULT_TODO_MIN_AGE_DAYS;
    const extraGlobs = options.blocklist?.globs ?? [];
    const results: ScannedTodo[] = [];

    for (const file of files) {
      if (this.isPathBlocked(file.path) || extraGlobs.some((g) => matchGlob(file.path, g))) {
        continue;
      }
      const lines = file.content.split(/\r?\n/);
      for (let idx = 0; idx < lines.length; idx++) {
        const lineNum = idx + 1;
        const line = lines[idx] ?? '';
        const match = TODO_MARKER_REGEX.exec(line);
        if (!match) continue;
        const marker = match[1] as ScannedTodo['marker'];
        const rawText = (match[2] ?? '').replace(/\s*(?:\*\/|-->)\s*$/, '').trim();
        const originMs = file.lineDates?.[lineNum] ?? file.lastModifiedMs ?? nowMs;
        const ageDays = Math.max(0, Math.floor((nowMs - originMs) / 86_400_000));
        results.push({
          path: file.path,
          line: lineNum,
          marker,
          text: rawText || `${marker} marker`,
          ageDays,
          isAged: ageDays >= minAgeDays,
          sourceRef: `${file.path}:${lineNum}`,
        });
      }
    }

    return results;
  }

  parseGitHubIssues(
    issues: ReadonlyArray<RawGitHubIssue>,
    options: { nowMs?: number; blocklist?: Partial<SlayerBlocklist> } = {},
  ): SlayerCandidate[] {
    const nowMs = options.nowMs ?? Date.now();
    const extraBlockedLabels = new Set(
      (options.blocklist?.labels ?? []).map((l) => l.toLowerCase()),
    );
    const candidates: SlayerCandidate[] = [];

    for (const issue of issues) {
      if (issue.state !== 'open' || issue.isPullRequest) continue;
      const labels = issue.labels.map((l) => (typeof l === 'string' ? l : l.name));
      if (labels.some((l) => this.isLabelBlocked(l) || extraBlockedLabels.has(l.toLowerCase()))) {
        continue;
      }
      const createdMs =
        typeof issue.createdAt === 'number' ? issue.createdAt : Date.parse(issue.createdAt);
      const ageMinutes = Number.isFinite(createdMs)
        ? Math.max(0, Math.floor((nowMs - createdMs) / 60_000))
        : 0;
      const difficulty = inferDifficultyFromLabels(labels);
      candidates.push({
        sourceRef: `gh#${issue.number}`,
        title: issue.title.trim(),
        difficulty,
        rewardXp: SLAYER_BASE_XP[difficulty],
        ageMinutes,
        eligibleForStreak: ageMinutes >= MIN_ISSUE_AGE_MINUTES_FOR_STREAK,
        labels,
      });
    }

    return candidates;
  }

  offerTask(input: {
    id: string;
    repoId: string;
    title: string;
    sourceRef?: string | null;
    difficulty: SlayerDifficulty;
    targetCount?: number;
    rewardXp?: number;
    issueAgeMinutes?: number;
    nowMs?: number;
  }): SlayerTask {
    const task: SlayerTask = {
      id: input.id,
      repoId: input.repoId,
      title: input.title,
      sourceRef: input.sourceRef ?? null,
      difficulty: input.difficulty,
      targetCount: Math.max(1, Math.floor(input.targetCount ?? 1)),
      progressCount: 0,
      rewardXp: input.rewardXp ?? SLAYER_BASE_XP[input.difficulty],
      status: 'offered',
      runId: null,
      createdAt: input.nowMs ?? Date.now(),
      completedAt: null,
    };
    this.tasks.set(task.id, task);
    this.taskHasEdits.set(task.id, false);
    this.taskIssueAgeMinutes.set(
      task.id,
      input.issueAgeMinutes ?? MIN_ISSUE_AGE_MINUTES_FOR_STREAK,
    );
    return { ...task };
  }

  acceptTask(taskId: string, runId?: string | null): SlayerTask {
    const task = this.requireTask(taskId);
    if (task.status !== 'offered') {
      throw new Error(`Cannot accept task "${taskId}" in status "${task.status}"`);
    }
    task.status = 'active';
    if (runId !== undefined) task.runId = runId;
    return { ...task };
  }

  markEditsStarted(taskId: string): void {
    this.requireTask(taskId);
    this.taskHasEdits.set(taskId, true);
  }

  /**
   * Defer a task BEFORE edits begin — preserves the current Slayer streak.
   */
  deferTask(
    taskId: string,
  ): { ok: true; task: SlayerTask; streakPreserved: number } | { ok: false; error: string } {
    const task = this.requireTask(taskId);
    if (task.status === 'completed' || task.status === 'abandoned' || task.status === 'skipped') {
      return { ok: false, error: `Cannot defer task "${taskId}" in status "${task.status}"` };
    }
    if (this.taskHasEdits.get(taskId)) {
      return {
        ok: false,
        error: 'Edits have already started; use abandonTask (resets streak) instead of deferTask.',
      };
    }
    task.status = 'skipped';
    return { ok: true, task: { ...task }, streakPreserved: this.streak };
  }

  /**
   * Abandon a task AFTER edits begin (or voluntarily) — resets the Slayer streak to 0.
   */
  abandonTask(taskId: string): { task: SlayerTask; previousStreak: number; streakAfter: 0 } {
    const task = this.requireTask(taskId);
    if (task.status === 'completed') {
      throw new Error(`Cannot abandon already completed task "${taskId}"`);
    }
    const previousStreak = this.streak;
    this.streak = 0;
    task.status = 'abandoned';
    return { task: { ...task }, previousStreak, streakAfter: 0 };
  }

  completeTask(taskId: string, nowMs: number = Date.now()): SlayerTaskOutcome {
    const task = this.requireTask(taskId);
    if (task.status !== 'active' && task.status !== 'offered') {
      throw new Error(`Cannot complete task "${taskId}" in status "${task.status}"`);
    }
    const streakBefore = this.streak;
    const issueAgeMin = this.taskIssueAgeMinutes.get(taskId) ?? MIN_ISSUE_AGE_MINUTES_FOR_STREAK;
    const countedTowardStreak = issueAgeMin >= MIN_ISSUE_AGE_MINUTES_FOR_STREAK;

    if (countedTowardStreak) {
      this.streak += 1;
      if (this.streak > this.bestStreak) this.bestStreak = this.streak;
    }

    const multiplier = countedTowardStreak ? slayerStreakMultiplier(this.streak) : 1;
    const awardedXp = Math.round(task.rewardXp * multiplier);

    task.progressCount = task.targetCount;
    task.status = 'completed';
    task.completedAt = nowMs;

    return {
      task: { ...task },
      streakBefore,
      streakAfter: this.streak,
      multiplier,
      awardedXp,
      countedTowardStreak,
    };
  }

  getTask(taskId: string): SlayerTask | undefined {
    const task = this.tasks.get(taskId);
    return task ? { ...task } : undefined;
  }

  listTasks(status?: SlayerStatus): SlayerTask[] {
    const all = [...this.tasks.values()];
    const filtered = status ? all.filter((t) => t.status === status) : all;
    return filtered.map((t) => ({ ...t }));
  }

  private requireTask(taskId: string): SlayerTask {
    const task = this.tasks.get(taskId);
    if (!task) {
      throw new Error(`Unknown slayer task: ${taskId}`);
    }
    return task;
  }
}

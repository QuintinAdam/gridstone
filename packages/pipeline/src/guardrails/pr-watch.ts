export const PR_WATCH_BACKOFF_SCHEDULE_MS = [15_000, 30_000, 60_000, 120_000] as const;

export interface ParsedCheckRun {
  readonly id: number | string;
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly htmlUrl?: string;
}

export interface PrCheckSummary {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly pending: number;
  readonly allGreen: boolean;
  readonly failedRuns: ParsedCheckRun[];
}

export interface ParsedReviewThread {
  readonly id: string;
  readonly isResolved: boolean;
  readonly path?: string;
  readonly line?: number;
  readonly latestCommentBody?: string;
  readonly author?: string;
}

export interface PrReviewThreadsSummary {
  readonly total: number;
  readonly resolved: number;
  readonly unresolved: number;
  readonly unresolvedThreads: ParsedReviewThread[];
}

export interface EtagPollResponse {
  readonly status: number;
  readonly etag?: string;
  readonly body?: unknown;
}

export interface PrWatchPollOutcome {
  readonly notModified: boolean;
  readonly error?: boolean;
  readonly status?: number;
  readonly etag?: string;
  readonly nextDelayMs: number;
  readonly checks?: PrCheckSummary;
  readonly reviewThreads?: PrReviewThreadsSummary;
  readonly needsAutoFix: boolean;
}

export function getNextBackoffMs(attempt: number): number {
  const safeIndex = Math.max(
    0,
    Math.min(Math.floor(attempt), PR_WATCH_BACKOFF_SCHEDULE_MS.length - 1),
  );
  return PR_WATCH_BACKOFF_SCHEDULE_MS[safeIndex]!;
}

/**
 * Tracks HTTP ETags for conditional `If-None-Match` polling against GitHub APIs.
 */
export class EtagCache {
  private readonly etags = new Map<string, string>();

  get(key: string): string | undefined {
    return this.etags.get(key);
  }

  getHeaders(key: string): Record<string, string> {
    const etag = this.etags.get(key);
    return etag ? { 'If-None-Match': etag } : {};
  }

  update(key: string, etag: string | undefined): void {
    if (etag?.trim()) {
      this.etags.set(key, etag.trim());
    }
  }

  clear(key?: string): void {
    if (key) {
      this.etags.delete(key);
    } else {
      this.etags.clear();
    }
  }
}

const FAILED_CONCLUSIONS = new Set([
  'failure',
  'timed_out',
  'action_required',
  'cancelled',
  'stale',
]);

const PASSED_CONCLUSIONS = new Set(['success', 'neutral', 'skipped']);

export function parseCheckRuns(payload: unknown): PrCheckSummary {
  const record = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const rawRuns = Array.isArray(record.check_runs) ? record.check_runs : [];

  let passed = 0;
  let failed = 0;
  let pending = 0;
  const failedRuns: ParsedCheckRun[] = [];

  for (const item of rawRuns) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const run = item as Record<string, unknown>;
    const parsed: ParsedCheckRun = {
      id: typeof run.id === 'number' || typeof run.id === 'string' ? run.id : '',
      name: typeof run.name === 'string' ? run.name : 'unknown',
      status: typeof run.status === 'string' ? run.status : 'queued',
      conclusion: typeof run.conclusion === 'string' ? run.conclusion : null,
      ...(typeof run.html_url === 'string' ? { htmlUrl: run.html_url } : {}),
    };

    if (parsed.status !== 'completed' || parsed.conclusion === null) {
      pending += 1;
    } else if (FAILED_CONCLUSIONS.has(parsed.conclusion)) {
      failed += 1;
      failedRuns.push(parsed);
    } else if (PASSED_CONCLUSIONS.has(parsed.conclusion)) {
      passed += 1;
    } else {
      pending += 1;
    }
  }

  const total = passed + failed + pending;
  return {
    total,
    passed,
    failed,
    pending,
    allGreen: total > 0 && failed === 0 && pending === 0,
    failedRuns,
  };
}

export function parseReviewThreads(payload: unknown): PrReviewThreadsSummary {
  // Accept either raw GraphQL `data.repository.pullRequest.reviewThreads.nodes`
  // or direct `{ nodes: [...] }` / `{ reviewThreads: { nodes: [...] } }`.
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const data =
    root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : root;
  const repository =
    data.repository && typeof data.repository === 'object'
      ? (data.repository as Record<string, unknown>)
      : data;
  const pullRequest =
    repository.pullRequest && typeof repository.pullRequest === 'object'
      ? (repository.pullRequest as Record<string, unknown>)
      : repository;
  const reviewThreads =
    pullRequest.reviewThreads && typeof pullRequest.reviewThreads === 'object'
      ? (pullRequest.reviewThreads as Record<string, unknown>)
      : pullRequest;

  const nodes = Array.isArray(reviewThreads.nodes) ? reviewThreads.nodes : [];

  let resolved = 0;
  let unresolved = 0;
  const unresolvedThreads: ParsedReviewThread[] = [];

  for (const item of nodes) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const thread = item as Record<string, unknown>;
    const isResolved = thread.isResolved === true;
    const commentsObj =
      thread.comments && typeof thread.comments === 'object'
        ? (thread.comments as Record<string, unknown>)
        : undefined;
    const commentNodes = commentsObj && Array.isArray(commentsObj.nodes) ? commentsObj.nodes : [];
    const lastComment =
      commentNodes.length > 0 && typeof commentNodes[commentNodes.length - 1] === 'object'
        ? (commentNodes[commentNodes.length - 1] as Record<string, unknown>)
        : undefined;
    const authorObj =
      lastComment?.author && typeof lastComment.author === 'object'
        ? (lastComment.author as Record<string, unknown>)
        : undefined;

    const parsed: ParsedReviewThread = {
      id: typeof thread.id === 'string' ? thread.id : '',
      isResolved,
      ...(typeof thread.path === 'string' ? { path: thread.path } : {}),
      ...(typeof thread.line === 'number' ? { line: thread.line } : {}),
      ...(typeof lastComment?.body === 'string' ? { latestCommentBody: lastComment.body } : {}),
      ...(typeof authorObj?.login === 'string' ? { author: authorObj.login } : {}),
    };

    if (isResolved) {
      resolved += 1;
    } else {
      unresolved += 1;
      unresolvedThreads.push(parsed);
    }
  }

  return {
    total: resolved + unresolved,
    resolved,
    unresolved,
    unresolvedThreads,
  };
}

/**
 * Stateful tracker for PR CI & review-thread conditional polling and bounded auto-fix loops.
 */
export class PrWatchTracker {
  readonly etags = new EtagCache();
  readonly maxAutoFixIterations: number;

  private pollAttempt = 0;
  private autoFixIterations = 0;

  constructor(options?: { maxAutoFixIterations?: number }) {
    this.maxAutoFixIterations = Math.max(0, options?.maxAutoFixIterations ?? 2);
  }

  get currentPollAttempt(): number {
    return this.pollAttempt;
  }

  get currentAutoFixIterations(): number {
    return this.autoFixIterations;
  }

  get remainingAutoFixIterations(): number {
    return Math.max(0, this.maxAutoFixIterations - this.autoFixIterations);
  }

  getNextDelayMs(): number {
    return getNextBackoffMs(this.pollAttempt);
  }

  shouldAttemptAutoFix(checks?: PrCheckSummary, reviewThreads?: PrReviewThreadsSummary): boolean {
    if (this.autoFixIterations >= this.maxAutoFixIterations) {
      return false;
    }
    const hasFailedChecks = (checks?.failed ?? 0) > 0;
    const hasUnresolvedThreads = (reviewThreads?.unresolved ?? 0) > 0;
    return hasFailedChecks || hasUnresolvedThreads;
  }

  recordAutoFixIteration(): { allowed: boolean; iteration: number; remaining: number } {
    if (this.autoFixIterations >= this.maxAutoFixIterations) {
      return {
        allowed: false,
        iteration: this.autoFixIterations,
        remaining: 0,
      };
    }
    this.autoFixIterations += 1;
    this.pollAttempt = 0;
    return {
      allowed: true,
      iteration: this.autoFixIterations,
      remaining: this.remainingAutoFixIterations,
    };
  }

  recordPollResult(
    endpointKey: string,
    response: EtagPollResponse,
    options?: {
      parseChecks?: boolean;
      reviewThreadsPayload?: unknown;
    },
  ): PrWatchPollOutcome {
    if (response.status === 304) {
      const nextDelayMs = getNextBackoffMs(this.pollAttempt);
      this.pollAttempt += 1;
      return {
        notModified: true,
        status: response.status,
        etag: this.etags.get(endpointKey),
        nextDelayMs,
        needsAutoFix: false,
      };
    }

    if (response.status === 403 || response.status === 429 || response.status >= 400) {
      const nextDelayMs = getNextBackoffMs(this.pollAttempt);
      this.pollAttempt += 1;
      return {
        notModified: false,
        error: true,
        status: response.status,
        etag: this.etags.get(endpointKey),
        nextDelayMs,
        needsAutoFix: false,
      };
    }

    this.etags.update(endpointKey, response.etag);
    const checks = options?.parseChecks ? parseCheckRuns(response.body) : undefined;
    const reviewThreads =
      options?.reviewThreadsPayload !== undefined
        ? parseReviewThreads(options.reviewThreadsPayload)
        : undefined;

    const needsAutoFix = this.shouldAttemptAutoFix(checks, reviewThreads);
    const delayMs = getNextBackoffMs(0);
    this.pollAttempt = 1;

    return {
      notModified: false,
      status: response.status,
      etag: response.etag ?? this.etags.get(endpointKey),
      nextDelayMs: delayMs,
      checks,
      reviewThreads,
      needsAutoFix,
    };
  }

  resetBackoff(): void {
    this.pollAttempt = 0;
  }
}

export async function pollPrStatus(options: {
  tracker: PrWatchTracker;
  checksEndpoint: string;
  fetchEndpoint: (endpoint: string, headers: Record<string, string>) => Promise<EtagPollResponse>;
  reviewThreadsPayload?: unknown;
}): Promise<PrWatchPollOutcome> {
  const headers = options.tracker.etags.getHeaders(options.checksEndpoint);
  const response = await options.fetchEndpoint(options.checksEndpoint, headers);
  return options.tracker.recordPollResult(options.checksEndpoint, response, {
    parseChecks: true,
    reviewThreadsPayload: options.reviewThreadsPayload,
  });
}

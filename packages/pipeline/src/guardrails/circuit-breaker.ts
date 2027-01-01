import { createHash } from 'node:crypto';
import type { CircuitBreakerConfig } from '@gridstone/core';

export const TOOL_CALL_RING_BUFFER_SIZE = 12;

export const DEFAULT_CIRCUIT_BREAKER_CONFIG: Readonly<Required<CircuitBreakerConfig>> = {
  maxTurnsPerStage: 40,
  maxCostUsd: 5.0,
  maxWallClockMs: 1_800_000,
  identicalToolCallLimit: 3,
  noProgressTurnLimit: 5,
};

export type CircuitBreakerTripReason =
  | 'max_turns'
  | 'max_cost'
  | 'max_wall_clock'
  | 'identical_tool_call'
  | 'no_progress';

export interface CircuitBreakerMetrics {
  readonly turnsUsed: number;
  readonly totalCostUsd: number;
  readonly elapsedMs: number;
  readonly consecutiveNoProgress: number;
  readonly maxDuplicateToolCalls: number;
}

export interface CircuitBreakerStatus {
  readonly open: boolean;
  readonly reason?: CircuitBreakerTripReason;
  readonly detail?: string;
  readonly metrics: CircuitBreakerMetrics;
}

export function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        out[key] = canonicalizeValue(entry);
      }
    }
    return out;
  }
  return value;
}

export function hashToolCall(toolName: string, args: unknown, normalizedResult: string): string {
  const canonicalArgs = JSON.stringify(canonicalizeValue(args ?? {}));
  const cleanResult = normalizedResult.replace(/\s+/g, ' ').trim();
  const payload = `${toolName}\n${canonicalArgs}\n${cleanResult}`;
  return createHash('sha256').update(payload).digest('hex');
}

/**
 * Enforces runaway-loop and budget guardrails for a pipeline run:
 * - maxTurnsPerStage (default 40)
 * - maxCostUsd (default $5.00)
 * - maxWallClockMs (default 30 min)
 * - repeated identical tool-call ring buffer (size 12, trips at >= 3 identical hashes)
 * - noProgressTurnLimit (default 5 consecutive turns with no diff/progress)
 */
export class CircuitBreaker {
  readonly config: Required<CircuitBreakerConfig>;
  private readonly startedAtMs: number;
  private readonly nowFn: () => number;

  private turnsUsed = 0;
  private totalCostUsd = 0;
  private consecutiveNoProgress = 0;
  private readonly toolCallRing: string[] = [];

  private trippedReason?: CircuitBreakerTripReason;
  private trippedDetail?: string;

  constructor(
    config?: Partial<CircuitBreakerConfig>,
    options?: { startedAtMs?: number; nowFn?: () => number },
  ) {
    this.config = {
      maxTurnsPerStage: config?.maxTurnsPerStage ?? DEFAULT_CIRCUIT_BREAKER_CONFIG.maxTurnsPerStage,
      maxCostUsd: config?.maxCostUsd ?? DEFAULT_CIRCUIT_BREAKER_CONFIG.maxCostUsd,
      maxWallClockMs: config?.maxWallClockMs ?? DEFAULT_CIRCUIT_BREAKER_CONFIG.maxWallClockMs,
      identicalToolCallLimit:
        config?.identicalToolCallLimit ?? DEFAULT_CIRCUIT_BREAKER_CONFIG.identicalToolCallLimit,
      noProgressTurnLimit:
        config?.noProgressTurnLimit ?? DEFAULT_CIRCUIT_BREAKER_CONFIG.noProgressTurnLimit,
    };
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.startedAtMs = options?.startedAtMs ?? this.nowFn();
  }

  private getMaxDuplicates(): number {
    const counts = new Map<string, number>();
    let max = 0;
    for (const hash of this.toolCallRing) {
      const next = (counts.get(hash) ?? 0) + 1;
      counts.set(hash, next);
      if (next > max) {
        max = next;
      }
    }
    return max;
  }

  private buildStatus(nowMs?: number): CircuitBreakerStatus {
    const elapsedMs = Math.max(0, (nowMs ?? this.nowFn()) - this.startedAtMs);
    return {
      open: this.trippedReason !== undefined,
      ...(this.trippedReason ? { reason: this.trippedReason } : {}),
      ...(this.trippedDetail ? { detail: this.trippedDetail } : {}),
      metrics: {
        turnsUsed: this.turnsUsed,
        totalCostUsd: this.totalCostUsd,
        elapsedMs,
        consecutiveNoProgress: this.consecutiveNoProgress,
        maxDuplicateToolCalls: this.getMaxDuplicates(),
      },
    };
  }

  private trip(
    reason: CircuitBreakerTripReason,
    detail: string,
    nowMs?: number,
  ): CircuitBreakerStatus {
    if (!this.trippedReason) {
      this.trippedReason = reason;
      this.trippedDetail = detail;
    }
    return this.buildStatus(nowMs);
  }

  recordCost(costUsd: number): CircuitBreakerStatus {
    if (this.trippedReason) {
      return this.buildStatus();
    }
    if (Number.isFinite(costUsd) && costUsd > 0) {
      this.totalCostUsd += costUsd;
    }
    if (this.totalCostUsd > this.config.maxCostUsd) {
      return this.trip(
        'max_cost',
        `Run cost $${this.totalCostUsd.toFixed(4)} exceeded maxCostUsd $${this.config.maxCostUsd.toFixed(4)}`,
      );
    }
    return this.buildStatus();
  }

  recordTurn(options?: {
    costUsd?: number;
    hasProgress?: boolean;
    nowMs?: number;
  }): CircuitBreakerStatus {
    if (this.trippedReason) {
      return this.buildStatus(options?.nowMs);
    }

    this.turnsUsed += 1;

    if (options?.costUsd !== undefined && Number.isFinite(options.costUsd) && options.costUsd > 0) {
      this.totalCostUsd += options.costUsd;
    }

    if (options?.hasProgress === false) {
      this.consecutiveNoProgress += 1;
    } else if (options?.hasProgress === true) {
      this.consecutiveNoProgress = 0;
    }

    const nowMs = options?.nowMs ?? this.nowFn();
    if (nowMs - this.startedAtMs > this.config.maxWallClockMs) {
      return this.trip(
        'max_wall_clock',
        `Elapsed time ${nowMs - this.startedAtMs}ms exceeded maxWallClockMs ${this.config.maxWallClockMs}ms`,
        nowMs,
      );
    }

    if (this.totalCostUsd > this.config.maxCostUsd) {
      return this.trip(
        'max_cost',
        `Run cost $${this.totalCostUsd.toFixed(4)} exceeded maxCostUsd $${this.config.maxCostUsd.toFixed(4)}`,
        nowMs,
      );
    }

    if (this.turnsUsed > this.config.maxTurnsPerStage) {
      return this.trip(
        'max_turns',
        `Turns used (${this.turnsUsed}) exceeded maxTurnsPerStage (${this.config.maxTurnsPerStage})`,
        nowMs,
      );
    }

    if (this.consecutiveNoProgress >= this.config.noProgressTurnLimit) {
      return this.trip(
        'no_progress',
        `Detected ${this.consecutiveNoProgress} consecutive turns without progress (limit: ${this.config.noProgressTurnLimit})`,
        nowMs,
      );
    }

    return this.buildStatus(nowMs);
  }

  recordToolCall(toolName: string, args: unknown, result: string): CircuitBreakerStatus {
    if (this.trippedReason) {
      return this.buildStatus();
    }

    const hash = hashToolCall(toolName, args, result);
    this.toolCallRing.push(hash);
    if (this.toolCallRing.length > TOOL_CALL_RING_BUFFER_SIZE) {
      this.toolCallRing.shift();
    }

    const duplicates = this.toolCallRing.filter((entry) => entry === hash).length;
    if (duplicates >= this.config.identicalToolCallLimit) {
      return this.trip(
        'identical_tool_call',
        `Tool "${toolName}" repeated identical call+result ${duplicates} times within last ${TOOL_CALL_RING_BUFFER_SIZE} calls`,
      );
    }

    return this.buildStatus();
  }

  checkWallClock(nowMs?: number): CircuitBreakerStatus {
    if (this.trippedReason) {
      return this.buildStatus(nowMs);
    }
    const current = nowMs ?? this.nowFn();
    if (current - this.startedAtMs > this.config.maxWallClockMs) {
      return this.trip(
        'max_wall_clock',
        `Elapsed time ${current - this.startedAtMs}ms exceeded maxWallClockMs ${this.config.maxWallClockMs}ms`,
        current,
      );
    }
    return this.buildStatus(current);
  }

  check(nowMs?: number): CircuitBreakerStatus {
    return this.checkWallClock(nowMs);
  }

  /**
   * Resets per-stage counters (turns, tool-call ring buffer, no-progress streak)
   * while preserving run-wide cost and wall-clock limits.
   */
  resetStage(): void {
    this.turnsUsed = 0;
    this.consecutiveNoProgress = 0;
    this.toolCallRing.length = 0;
  }

  getToolCallHistorySize(): number {
    return this.toolCallRing.length;
  }
}

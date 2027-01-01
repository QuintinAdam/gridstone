import type { IronmanMode } from '@gridstone/core';

export type { IronmanMode };

export type HardcoreDowngradeReason =
  | 'ci_failure'
  | 'drift_breaker_tripped'
  | 'secret_leak_blocked'
  | 'egress_violation';

export interface IronmanRunEvidence {
  runId: string;
  inferenceEgressBytes: number;
  ciPassed: boolean;
  driftTripped?: boolean;
  secretLeakBlocked?: boolean;
  ts?: number;
}

export interface IronmanRunOutcome {
  accepted: boolean;
  mode: IronmanMode;
  zeroEgressVerified: boolean;
  streakCount: number;
  bestStreak: number;
  downgraded: boolean;
  downgradeReason: HardcoreDowngradeReason | null;
}

export interface IronmanState {
  mode: IronmanMode;
  streakCount: number;
  bestStreak: number;
  verifiedLocalRuns: number;
  downgradedFrom: 'hardcore' | null;
  downgradeReason: HardcoreDowngradeReason | null;
  downgradedAt: number | null;
  lastRunId: string | null;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);

/**
 * Returns true strictly for loopback hosts (`127.0.0.1`, `::1`, `localhost`)
 * or Unix domain socket paths (`unix://...` or absolute `.sock` path).
 */
export function isLoopbackEndpoint(endpoint: string): boolean {
  const trimmed = endpoint.trim();
  if (trimmed.length === 0) return false;

  if (trimmed.startsWith('unix://')) {
    const socketPath = trimmed.slice('unix://'.length);
    return socketPath.startsWith('/') && !socketPath.includes('..');
  }
  if (trimmed.startsWith('/') && trimmed.endsWith('.sock') && !trimmed.includes('..')) {
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (LOOPBACK_HOSTS.has(hostname)) return true;

  // Allow any IPv4 address strictly in 127.0.0.0/8
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((o) => Number.parseInt(o, 10));
    if (octets.every((n) => n >= 0 && n <= 255) && octets[0] === 127) {
      return true;
    }
  }

  return false;
}

export class IronmanTracker {
  private state: IronmanState;

  constructor(initial?: Partial<IronmanState>) {
    this.state = {
      mode: initial?.mode ?? 'none',
      streakCount: Math.max(0, Math.floor(initial?.streakCount ?? 0)),
      bestStreak: Math.max(0, Math.floor(initial?.bestStreak ?? initial?.streakCount ?? 0)),
      verifiedLocalRuns: Math.max(0, Math.floor(initial?.verifiedLocalRuns ?? 0)),
      downgradedFrom: initial?.downgradedFrom ?? null,
      downgradeReason: initial?.downgradeReason ?? null,
      downgradedAt: initial?.downgradedAt ?? null,
      lastRunId: initial?.lastRunId ?? null,
    };
  }

  getState(): IronmanState {
    return { ...this.state };
  }

  getMode(): IronmanMode {
    return this.state.mode;
  }

  isActive(): boolean {
    return this.state.mode === 'standard' || this.state.mode === 'hardcore';
  }

  isHardcore(): boolean {
    return this.state.mode === 'hardcore';
  }

  setMode(mode: IronmanMode): void {
    const prevMode = this.state.mode;
    this.state.mode = mode;
    if (mode === 'none') {
      this.state.streakCount = 0;
      this.state.downgradedFrom = null;
      this.state.downgradeReason = null;
      this.state.downgradedAt = null;
    } else if (mode === 'standard' && prevMode === 'hardcore') {
      this.state.streakCount = 0;
    } else if (mode === 'hardcore') {
      this.state.downgradedFrom = null;
      this.state.downgradeReason = null;
      this.state.downgradedAt = null;
      this.state.streakCount = 0;
    }
  }

  assertEndpointAllowed(endpoint: string): { allowed: boolean; reason?: string } {
    if (!this.isActive()) return { allowed: true };
    if (isLoopbackEndpoint(endpoint)) return { allowed: true };
    return {
      allowed: false,
      reason: `Remote inference endpoint blocked in ${this.state.mode === 'hardcore' ? 'Hardcore Ironman' : 'Ironman'} mode: ${endpoint}`,
    };
  }

  recordRun(evidence: IronmanRunEvidence): IronmanRunOutcome {
    const ts = evidence.ts ?? Date.now();
    const zeroEgress = evidence.inferenceEgressBytes === 0;
    this.state.lastRunId = evidence.runId;

    if (!this.isActive()) {
      return {
        accepted: evidence.ciPassed,
        mode: this.state.mode,
        zeroEgressVerified: zeroEgress,
        streakCount: this.state.streakCount,
        bestStreak: this.state.bestStreak,
        downgraded: false,
        downgradeReason: null,
      };
    }

    let failureReason: HardcoreDowngradeReason | null = null;
    if (!zeroEgress) {
      failureReason = 'egress_violation';
    } else if (evidence.secretLeakBlocked) {
      failureReason = 'secret_leak_blocked';
    } else if (evidence.driftTripped) {
      failureReason = 'drift_breaker_tripped';
    } else if (!evidence.ciPassed) {
      failureReason = 'ci_failure';
    }

    if (failureReason !== null) {
      let downgraded = false;
      if (this.state.mode === 'hardcore') {
        this.state.mode = 'standard';
        this.state.downgradedFrom = 'hardcore';
        this.state.downgradeReason = failureReason;
        this.state.downgradedAt = ts;
        this.state.streakCount = 0;
        downgraded = true;
      }
      return {
        accepted: false,
        mode: this.state.mode,
        zeroEgressVerified: zeroEgress,
        streakCount: this.state.streakCount,
        bestStreak: this.state.bestStreak,
        downgraded,
        downgradeReason: downgraded ? failureReason : null,
      };
    }

    this.state.verifiedLocalRuns += 1;
    this.state.streakCount += 1;
    if (this.state.streakCount > this.state.bestStreak) {
      this.state.bestStreak = this.state.streakCount;
    }

    return {
      accepted: true,
      mode: this.state.mode,
      zeroEgressVerified: true,
      streakCount: this.state.streakCount,
      bestStreak: this.state.bestStreak,
      downgraded: false,
      downgradeReason: null,
    };
  }
}

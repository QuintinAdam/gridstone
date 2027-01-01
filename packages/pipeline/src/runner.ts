import { createHash, randomUUID } from 'node:crypto';
import {
  type ApprovalMode,
  type CheckpointRecord,
  type DriftCheckResult,
  type NormalizedAgentEvent,
  type PermissionCategory,
  type PermissionDecision,
  type PiiAuditResult,
  type PipelineDefinition,
  type PipelineStageDef,
  type RunStatus,
  type RuntimeAdapter,
  type RuntimeId,
  type StageStatus,
  type TodoReconcileResult,
  type TurnHandle,
  safeSpawn,
} from '@gridstone/core';
import type { CheckpointManager } from './checkpoints.js';
import {
  CircuitBreaker,
  type CircuitBreakerStatus,
  DEFAULT_CIRCUIT_BREAKER_CONFIG,
} from './guardrails/circuit-breaker.js';
import { type DriftJudgeCallback, checkDrift, shouldFailDrift } from './guardrails/drift.js';
import { type OcrCallback, auditMediaForPii } from './guardrails/pii.js';
import { type RuntimeTodoItem, reconcileTodos } from './guardrails/todo.js';
import { type ValidatedPipeline, validatePipeline } from './schema.js';
import { type ArtifactDescriptor, shouldRunStage } from './when.js';

export interface CommandResult {
  readonly argv: string[];
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
}

export interface GateRequest {
  readonly runId: string;
  readonly stageId: string;
  readonly label: string;
  readonly category: PermissionCategory;
  readonly notify: boolean;
  readonly signal: AbortSignal;
}

export interface GateDecision {
  readonly decision: 'approve' | 'deny' | 'cancel';
  readonly note?: string;
}

export interface PermissionRequestContext {
  readonly runId: string;
  readonly stageId: string;
  readonly requestId: string;
  readonly toolName: string;
  readonly summary: string;
  readonly input: Record<string, unknown>;
  readonly riskLevel: 'low' | 'medium' | 'high';
  readonly signal?: AbortSignal;
}

export interface GuardrailOutcome {
  readonly ok: boolean;
  readonly type: NonNullable<PipelineStageDef['guardrail']>['type'];
  readonly result:
    | DriftCheckResult
    | TodoReconcileResult
    | PiiAuditResult[]
    | Record<string, unknown>;
  readonly summary: string;
}

export interface GuardrailContext {
  readonly runId: string;
  readonly stage: PipelineStageDef;
  readonly worktreePath: string;
  readonly planMarkdown: string;
  readonly changedFiles: readonly string[];
  readonly diffStat: string;
  readonly diffText: string;
  readonly artifacts: readonly (ArtifactDescriptor | string)[];
  readonly stageOutputs: ReadonlyMap<string, Record<string, unknown>>;
  readonly signal: AbortSignal;
}

export interface PrWatchContext {
  readonly runId: string;
  readonly stage: PipelineStageDef;
  readonly worktreePath: string;
  readonly branch?: string;
  readonly artifacts: readonly (ArtifactDescriptor | string)[];
  readonly signal: AbortSignal;
}

export interface PrWatchOutcome {
  readonly ok: boolean;
  readonly prNumber?: number;
  readonly prUrl?: string;
  readonly summary: string;
}

export interface StageExecutionResult {
  readonly stageId: string;
  readonly label: string;
  readonly lane: string;
  readonly status: StageStatus;
  readonly runtime: RuntimeId;
  readonly model?: string;
  readonly sessionId?: string;
  readonly turnsUsed: number;
  readonly costUsd: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly output: Record<string, unknown> | null;
  readonly skipReasons?: string[];
  readonly error?: string;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
}

export type PipelineEvent =
  | {
      readonly type: 'run_started';
      readonly runId: string;
      readonly pipelineId: string;
      readonly ts: number;
    }
  | {
      readonly type: 'run_completed' | 'run_failed' | 'run_cancelled' | 'run_circuit_open';
      readonly runId: string;
      readonly pipelineId: string;
      readonly status: RunStatus;
      readonly errorSummary?: string;
      readonly durationMs: number;
      readonly ts: number;
    }
  | {
      readonly type: 'stage_started';
      readonly runId: string;
      readonly stageId: string;
      readonly label: string;
      readonly lane: string;
      readonly runtime: RuntimeId;
      readonly model?: string;
      readonly ts: number;
    }
  | {
      readonly type: 'stage_skipped';
      readonly runId: string;
      readonly stageId: string;
      readonly lane: string;
      readonly reasons: string[];
      readonly ts: number;
    }
  | {
      readonly type: 'stage_waiting_approval';
      readonly runId: string;
      readonly stageId: string;
      readonly label: string;
      readonly category: PermissionCategory;
      readonly ts: number;
    }
  | {
      readonly type: 'stage_completed';
      readonly runId: string;
      readonly stageId: string;
      readonly lane: string;
      readonly turnsUsed: number;
      readonly costUsd: number;
      readonly output?: Record<string, unknown> | null;
      readonly ts: number;
    }
  | {
      readonly type: 'stage_failed' | 'stage_cancelled';
      readonly runId: string;
      readonly stageId: string;
      readonly lane: string;
      readonly error?: string;
      readonly ts: number;
    }
  | {
      readonly type: 'agent_event';
      readonly runId: string;
      readonly stageId: string;
      readonly event: NormalizedAgentEvent;
      readonly ts: number;
    }
  | {
      readonly type: 'command_result';
      readonly runId: string;
      readonly stageId: string;
      readonly result: CommandResult;
      readonly ts: number;
    }
  | {
      readonly type: 'checkpoint_created';
      readonly runId: string;
      readonly stageId: string;
      readonly phase: 'before' | 'after' | 'circuit_open';
      readonly checkpoint: CheckpointRecord;
      readonly ts: number;
    }
  | {
      readonly type: 'guardrail_result';
      readonly runId: string;
      readonly stageId: string;
      readonly outcome: GuardrailOutcome;
      readonly ts: number;
    }
  | {
      readonly type: 'pr_watch_result';
      readonly runId: string;
      readonly stageId: string;
      readonly outcome: PrWatchOutcome;
      readonly ts: number;
    }
  | {
      readonly type: 'circuit_breaker_tripped';
      readonly runId: string;
      readonly stageId: string;
      readonly status: CircuitBreakerStatus;
      readonly ts: number;
    };

export interface PipelineRunContext {
  readonly runId: string;
  readonly worktreePath: string;
  readonly prompt: string;
  readonly branch?: string;
  readonly planMarkdown: string;
  readonly stageOutputs: ReadonlyMap<string, Record<string, unknown>>;
}

export interface PipelineRunOptions {
  readonly pipeline: PipelineDefinition | ValidatedPipeline;
  readonly runId: string;
  readonly worktreePath: string;
  readonly prompt: string;
  readonly runtimeDefault: RuntimeId;
  readonly modelDefault?: string;
  readonly approvalModeDefault?: ApprovalMode;
  readonly ironmanMode?: boolean;
  readonly branch?: string;
  readonly planMarkdown?: string;
  readonly changedFiles?: readonly string[];
  readonly getChangedFiles?: () => Promise<readonly string[]>;
  readonly repoFiles?: readonly string[];
  readonly getRepoFiles?: () => Promise<readonly string[]>;
  readonly artifacts?: readonly (ArtifactDescriptor | string)[];
  readonly getArtifacts?: () => Promise<readonly (ArtifactDescriptor | string)[]>;
  readonly diffStat?: string;
  readonly diffText?: string;
  readonly getDiff?: () => Promise<{ diffStat: string; diffText: string }>;
  readonly runtimeTodos?: readonly RuntimeTodoItem[];
  readonly driftJudge?: DriftJudgeCallback;
  readonly ocrCallback?: OcrCallback;
  readonly commandRegistry?: Readonly<Record<string, readonly string[]>>;
  readonly commandExecutor?: (
    argv: string[],
    cwd: string,
    signal: AbortSignal,
  ) => Promise<CommandResult>;
  readonly resolveAdapter: (runtimeId: RuntimeId) => RuntimeAdapter;
  readonly resolvePromptTemplate?: (
    template: string,
    stage: PipelineStageDef,
    ctx: PipelineRunContext,
  ) => string;
  readonly resolveModelAlias?: (alias: string, runtimeId: RuntimeId) => string | undefined;
  readonly checkpointManager?: CheckpointManager;
  readonly onGate?: (request: GateRequest) => Promise<GateDecision>;
  readonly onPermissionRequest?: (request: PermissionRequestContext) => Promise<PermissionDecision>;
  readonly onGuardrail?: (context: GuardrailContext) => Promise<GuardrailOutcome>;
  readonly onPrWatch?: (context: PrWatchContext) => Promise<PrWatchOutcome>;
  readonly onEvent?: (event: PipelineEvent) => void;
  readonly nowFn?: () => number;
  readonly signal?: AbortSignal;
  readonly maxConcurrency?: number;
}

export interface PipelineRunResult {
  readonly runId: string;
  readonly pipelineId: string;
  readonly status: RunStatus;
  readonly stages: ReadonlyMap<string, StageExecutionResult>;
  readonly checkpoints: CheckpointRecord[];
  readonly guardrails: GuardrailOutcome[];
  readonly totalCostUsd: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly errorSummary?: string;
  readonly durationMs: number;
}

function isValidatedPipeline(
  input: PipelineDefinition | ValidatedPipeline,
): input is ValidatedPipeline {
  return 'definition' in input && 'levels' in input && 'ordered' in input;
}

const DEFAULT_MAX_CONCURRENCY = 4;
const DEFAULT_COMMAND_TIMEOUT_MS = 120_000;
const DEFAULT_COMMAND_MAX_OUTPUT_BYTES = 10 * 1024 * 1024;

async function defaultCommandExecutor(
  argv: string[],
  cwd: string,
  signal: AbortSignal,
): Promise<CommandResult> {
  const startedAt = Date.now();
  const executable = argv[0];
  if (!executable) {
    return {
      argv: [],
      exitCode: 1,
      stdout: '',
      stderr: 'Empty command argv',
      durationMs: 0,
    };
  }

  try {
    const res = await safeSpawn(executable, argv.slice(1), {
      cwd,
      signal,
      timeoutMs: DEFAULT_COMMAND_TIMEOUT_MS,
      maxOutputBytes: DEFAULT_COMMAND_MAX_OUTPUT_BYTES,
    });
    return {
      argv: [...argv],
      exitCode: res.timedOut ? 124 : (res.exitCode ?? 1),
      stdout: res.stdout,
      stderr: res.timedOut && !res.stderr.trim() ? 'Command timed out' : res.stderr,
      durationMs: res.durationMs,
    };
  } catch (err) {
    return {
      argv: [...argv],
      exitCode: 1,
      stdout: '',
      stderr: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - startedAt,
    };
  }
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<PromiseSettledResult<void>[]> {
  const effectiveLimit = Math.max(1, Math.min(limit, items.length || 1));
  const results = new Array<PromiseSettledResult<void>>(items.length);
  let nextIdx = 0;

  const workers = Array.from({ length: effectiveLimit }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      const item = items[idx]!;
      try {
        await fn(item);
        results[idx] = { status: 'fulfilled', value: undefined };
      } catch (reason) {
        results[idx] = { status: 'rejected', reason };
      }
    }
  });

  await Promise.allSettled(workers);
  return results;
}

function raceWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  onAbortValue: () => T,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      resolve(onAbortValue());
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function resolveStageRuntime(stage: PipelineStageDef, runtimeDefault: RuntimeId): RuntimeId {
  if (!stage.runtime || stage.runtime === '${run.runtime}') {
    return runtimeDefault;
  }
  return stage.runtime;
}

function resolveStageModel(
  stage: PipelineStageDef,
  runtimeId: RuntimeId,
  modelDefault: string | undefined,
  resolveAlias?: (alias: string, runtimeId: RuntimeId) => string | undefined,
): string | undefined {
  if (!stage.model) {
    return modelDefault;
  }
  if (stage.model === '${run.model}') {
    return modelDefault;
  }
  if (stage.model === 'fast-cheap') {
    return resolveAlias?.('fast-cheap', runtimeId) ?? modelDefault;
  }
  return stage.model;
}

function isMediaArtifactPath(filePath: string): boolean {
  return /\.(png|jpe?g|webp|gif|mp4|mov|webm|mkv|m4v|avi)$/i.test(filePath);
}

function getArtifactFilePath(artifact: ArtifactDescriptor | string): string | null {
  if (typeof artifact === 'string') {
    return isMediaArtifactPath(artifact) ? artifact : null;
  }
  if (artifact.path && isMediaArtifactPath(artifact.path)) {
    return artifact.path;
  }
  return null;
}

function extractFindingsFromText(finalText: string): unknown[] {
  const candidates: string[] = [];
  const trimmed = finalText.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    candidates.push(trimmed);
  }
  const fencePattern = /```(?:json)?\s*([\s\S]*?)```/gi;
  for (const match of finalText.matchAll(fencePattern)) {
    if (match[1]?.trim()) {
      candidates.push(match[1].trim());
    }
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (Array.isArray(parsed)) {
        return parsed;
      }
      if (
        parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { findings?: unknown }).findings)
      ) {
        return (parsed as { findings: unknown[] }).findings;
      }
    } catch {
      // Plain text or non-JSON fenced block — ignore gracefully.
    }
  }
  return [];
}

function deduplicateReviewFindings(
  stageOutputs: ReadonlyMap<string, Record<string, unknown>>,
  upstreamStageIds?: readonly string[],
): {
  findings: Record<string, unknown>[];
  dedupedCount: number;
} {
  const seen = new Set<string>();
  const unique: Record<string, unknown>[] = [];
  let total = 0;

  const outputsToScan: Record<string, unknown>[] = [];
  if (upstreamStageIds && upstreamStageIds.length > 0) {
    for (const depId of upstreamStageIds) {
      const out = stageOutputs.get(depId);
      if (out) {
        outputsToScan.push(out);
      }
    }
  } else {
    outputsToScan.push(...stageOutputs.values());
  }

  for (const output of outputsToScan) {
    const rawFindings = Array.isArray(output.findings)
      ? output.findings
      : typeof output.finalText === 'string'
        ? extractFindingsFromText(output.finalText)
        : [];
    for (const item of rawFindings) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      total += 1;
      const rec = item as Record<string, unknown>;
      const key = `${String(rec.file ?? '')}:${String(rec.line ?? '')}:${String(
        rec.title ?? rec.message ?? '',
      )
        .toLowerCase()
        .trim()}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(rec);
      }
    }
  }

  return {
    findings: unique,
    dedupedCount: Math.max(0, total - unique.length),
  };
}

/**
 * Executes a validated Gridstone pipeline DAG with parallel fan-out lanes,
 * conditional `when` skipping, human gates, checkpoints, guardrails,
 * circuit breakers, mid-turn steering proxy, and clean cancellation.
 */
export class PipelineRunner {
  private readonly activeTurns = new Map<string, TurnHandle>();
  private abortController = new AbortController();
  private cancelReason?: string;

  /**
   * Sends a mid-turn steering message to an active stage if its runtime supports steering.
   */
  async steerActiveStage(stageId: string, message: string): Promise<boolean> {
    const handle = this.activeTurns.get(stageId);
    if (!handle?.steer) {
      return false;
    }
    await handle.steer(message);
    return true;
  }

  /**
   * Broadcasts a mid-turn steering message to all active stages that support steering.
   */
  async steerAll(message: string): Promise<number> {
    let steered = 0;
    const tasks = [...this.activeTurns.values()].map(async (handle) => {
      if (handle.steer) {
        await handle.steer(message);
        steered += 1;
      }
    });
    await Promise.all(tasks);
    return steered;
  }

  /**
   * Cancels the active pipeline run and requests cancellation on every active TurnHandle.
   */
  async cancel(reason = 'cancelled by caller'): Promise<void> {
    this.cancelReason = reason;
    if (!this.abortController.signal.aborted) {
      this.abortController.abort(reason);
    }
    const handles = [...this.activeTurns.values()];
    await Promise.allSettled(handles.map((handle) => handle.cancel(reason)));
  }

  getActiveStageIds(): string[] {
    return [...this.activeTurns.keys()];
  }

  async run(options: PipelineRunOptions): Promise<PipelineRunResult> {
    // Reset runner cancellation state so instances are safely reusable across runs.
    this.abortController = new AbortController();
    this.cancelReason = undefined;
    this.activeTurns.clear();

    const nowFn = options.nowFn ?? (() => Date.now());
    const runStartedAt = nowFn();
    const maxConcurrency = Math.max(
      1,
      Math.floor(options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY),
    );

    const validated = isValidatedPipeline(options.pipeline)
      ? options.pipeline
      : validatePipeline(options.pipeline);
    const { definition, levels } = validated;

    const emit = (event: PipelineEvent): void => {
      options.onEvent?.(event);
    };

    const onExternalAbort = () => {
      void this.cancel(
        typeof options.signal?.reason === 'string'
          ? options.signal.reason
          : 'aborted by external signal',
      );
    };
    if (options.signal) {
      if (options.signal.aborted) {
        onExternalAbort();
      } else {
        options.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const cbDefaults = definition.defaults?.circuitBreakers;
    const maxCostUsd =
      cbDefaults?.maxCostUsd ??
      definition.defaults?.budgetUsd ??
      DEFAULT_CIRCUIT_BREAKER_CONFIG.maxCostUsd;
    const runBreakerConfig = {
      maxTurnsPerStage:
        cbDefaults?.maxTurnsPerStage ?? DEFAULT_CIRCUIT_BREAKER_CONFIG.maxTurnsPerStage,
      maxCostUsd,
      maxWallClockMs: cbDefaults?.maxWallClockMs ?? DEFAULT_CIRCUIT_BREAKER_CONFIG.maxWallClockMs,
      identicalToolCallLimit:
        cbDefaults?.identicalToolCallLimit ?? DEFAULT_CIRCUIT_BREAKER_CONFIG.identicalToolCallLimit,
      noProgressTurnLimit:
        cbDefaults?.noProgressTurnLimit ?? DEFAULT_CIRCUIT_BREAKER_CONFIG.noProgressTurnLimit,
    };
    const runCostBreaker = new CircuitBreaker(runBreakerConfig, {
      startedAtMs: runStartedAt,
      nowFn,
    });

    const stageResults = new Map<string, StageExecutionResult>();
    const stageStatuses = new Map<string, StageStatus>();
    const stageOutputs = new Map<string, Record<string, unknown>>();
    const failedAncestors = new Map<string, 'failed' | 'cancelled'>();
    const checkpoints: CheckpointRecord[] = [];
    const guardrails: GuardrailOutcome[] = [];

    let totalCostUsd = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let planMarkdown = options.planMarkdown ?? '';
    let circuitOpenReason: string | undefined;
    let lastError: string | undefined;

    const recordCircuitOpen = async (
      stageId: string,
      status: CircuitBreakerStatus,
    ): Promise<void> => {
      if (!circuitOpenReason) {
        circuitOpenReason = status.detail ?? status.reason ?? 'circuit breaker opened';
        emit({
          type: 'circuit_breaker_tripped',
          runId: options.runId,
          stageId,
          status,
          ts: nowFn(),
        });
        if (options.checkpointManager) {
          try {
            const cp = await options.checkpointManager.createCheckpoint({
              runId: options.runId,
              worktreePath: options.worktreePath,
              stageId,
              label: `diagnostic-circuit-open-${stageId}`,
            });
            checkpoints.push(cp);
            emit({
              type: 'checkpoint_created',
              runId: options.runId,
              stageId,
              phase: 'circuit_open',
              checkpoint: cp,
              ts: nowFn(),
            });
          } catch {
            // Diagnostic checkpoint failures should not mask the breaker trip.
          }
        }
        await this.cancel(circuitOpenReason);
      }
    };

    const getChangedFiles = async (): Promise<readonly string[]> => {
      if (options.getChangedFiles) {
        return options.getChangedFiles();
      }
      return options.changedFiles ?? [];
    };

    const getRepoFiles = async (): Promise<readonly string[]> => {
      if (options.getRepoFiles) {
        return options.getRepoFiles();
      }
      return options.repoFiles ?? [];
    };

    const getArtifacts = async (): Promise<readonly (ArtifactDescriptor | string)[]> => {
      if (options.getArtifacts) {
        return options.getArtifacts();
      }
      return options.artifacts ?? [];
    };

    const getDiff = async (): Promise<{ diffStat: string; diffText: string }> => {
      if (options.getDiff) {
        return options.getDiff();
      }
      return {
        diffStat: options.diffStat ?? '',
        diffText: options.diffText ?? '',
      };
    };

    const executeStage = async (stage: PipelineStageDef): Promise<void> => {
      const lane = stage.lane ?? 'default';
      const runtimeId = resolveStageRuntime(stage, options.runtimeDefault);
      const model = resolveStageModel(
        stage,
        runtimeId,
        options.modelDefault,
        options.resolveModelAlias,
      );

      if (this.abortController.signal.aborted) {
        const res: StageExecutionResult = {
          stageId: stage.id,
          label: stage.label,
          lane,
          status: 'cancelled',
          runtime: runtimeId,
          model,
          turnsUsed: 0,
          costUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          output: null,
          error: this.cancelReason ?? 'cancelled',
          startedAt: null,
          finishedAt: nowFn(),
        };
        stageResults.set(stage.id, res);
        stageStatuses.set(stage.id, 'cancelled');
        emit({
          type: 'stage_cancelled',
          runId: options.runId,
          stageId: stage.id,
          lane,
          error: res.error,
          ts: nowFn(),
        });
        return;
      }

      // Evaluate direct and transitive dependency failures/cancellations unless
      // `when.previousStageStatus` explicitly opts into handling them.
      const needs = stage.needs ?? [];
      const failedOrCancelledDeps = needs.filter((depId) => {
        const status = stageStatuses.get(depId);
        return status === 'failed' || status === 'cancelled' || failedAncestors.has(depId);
      });
      const getEffectiveDepStatus = (depId: string): StageStatus | undefined => {
        const raw = stageStatuses.get(depId);
        if (raw === 'failed' || raw === 'cancelled') {
          return raw;
        }
        return failedAncestors.get(depId) ?? raw;
      };
      const handlesFailedDep =
        failedOrCancelledDeps.length > 0 &&
        Boolean(
          stage.when?.previousStageStatus?.some((allowed) =>
            failedOrCancelledDeps.some((depId) => getEffectiveDepStatus(depId) === allowed),
          ),
        );

      if (failedOrCancelledDeps.length > 0 && !handlesFailedDep) {
        const propagatedCause = failedOrCancelledDeps.some(
          (depId) => getEffectiveDepStatus(depId) === 'failed',
        )
          ? 'failed'
          : 'cancelled';
        failedAncestors.set(stage.id, propagatedCause);
        const skipReasons = [
          `Upstream stage(s) did not complete: ${failedOrCancelledDeps.join(', ')}`,
        ];
        stageResults.set(stage.id, {
          stageId: stage.id,
          label: stage.label,
          lane,
          status: 'skipped',
          runtime: runtimeId,
          model,
          turnsUsed: 0,
          costUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          output: null,
          skipReasons,
          startedAt: null,
          finishedAt: nowFn(),
        });
        stageStatuses.set(stage.id, 'skipped');
        emit({
          type: 'stage_skipped',
          runId: options.runId,
          stageId: stage.id,
          lane,
          reasons: skipReasons,
          ts: nowFn(),
        });
        return;
      }

      // Evaluate conditional `when` triggers.
      if (stage.when) {
        const [changedFiles, repoFiles, artifacts] = await Promise.all([
          stage.when.changedGlobs || stage.when.notChangedGlobs ? getChangedFiles() : [],
          stage.when.hasFiles ? getRepoFiles() : [],
          stage.when.hasArtifacts ? getArtifacts() : [],
        ]);
        const effectiveStatuses = new Map(stageStatuses);
        if (handlesFailedDep) {
          for (const depId of failedOrCancelledDeps) {
            const cause = getEffectiveDepStatus(depId);
            if (cause) {
              effectiveStatuses.set(depId, cause);
            }
          }
        }
        const whenResult = shouldRunStage(stage, {
          changedFiles,
          repoFiles,
          artifacts,
          branch: options.branch,
          stageStatuses: effectiveStatuses,
        });
        if (!whenResult.matched) {
          stageResults.set(stage.id, {
            stageId: stage.id,
            label: stage.label,
            lane,
            status: 'skipped',
            runtime: runtimeId,
            model,
            turnsUsed: 0,
            costUsd: 0,
            inputTokens: 0,
            outputTokens: 0,
            output: null,
            skipReasons: whenResult.reasons,
            startedAt: null,
            finishedAt: nowFn(),
          });
          stageStatuses.set(stage.id, 'skipped');
          emit({
            type: 'stage_skipped',
            runId: options.runId,
            stageId: stage.id,
            lane,
            reasons: whenResult.reasons,
            ts: nowFn(),
          });
          return;
        }
      }

      const stageStartedAt = nowFn();
      stageStatuses.set(stage.id, 'running');
      emit({
        type: 'stage_started',
        runId: options.runId,
        stageId: stage.id,
        label: stage.label,
        lane,
        runtime: runtimeId,
        model,
        ts: stageStartedAt,
      });

      let status: StageStatus = 'completed';
      let sessionId: string | undefined;
      let turnsUsed = 0;
      let stageCostUsd = 0;
      let stageInputTokens = 0;
      let stageOutputTokens = 0;
      let output: Record<string, unknown> | null = null;
      let errorMsg: string | undefined;

      try {
        if (stage.checkpointBefore && options.checkpointManager) {
          const cp = await options.checkpointManager.createCheckpoint({
            runId: options.runId,
            worktreePath: options.worktreePath,
            stageId: stage.id,
            label: `before-${stage.id}`,
            runtime: runtimeId,
          });
          checkpoints.push(cp);
          emit({
            type: 'checkpoint_created',
            runId: options.runId,
            stageId: stage.id,
            phase: 'before',
            checkpoint: cp,
            ts: nowFn(),
          });
        }

        if (stage.kind === 'gate') {
          const category = stage.gate?.type ?? 'custom_gate';
          stageStatuses.set(stage.id, 'waiting_approval');
          emit({
            type: 'stage_waiting_approval',
            runId: options.runId,
            stageId: stage.id,
            label: stage.label,
            category,
            ts: nowFn(),
          });

          if (!options.onGate) {
            throw new Error(`No onGate handler registered for gate stage "${stage.id}"`);
          }
          const decision = await raceWithAbort<GateDecision>(
            options.onGate({
              runId: options.runId,
              stageId: stage.id,
              label: stage.label,
              category,
              notify: stage.gate?.notify ?? true,
              signal: this.abortController.signal,
            }),
            this.abortController.signal,
            () => ({ decision: 'cancel', note: this.cancelReason ?? 'cancelled' }),
          );
          output = { decision: decision.decision, note: decision.note ?? null };
          if (decision.decision === 'cancel' || this.abortController.signal.aborted) {
            status = 'cancelled';
            errorMsg = decision.note ?? 'Gate cancelled';
            await this.cancel(errorMsg);
          } else if (decision.decision === 'deny') {
            status = 'failed';
            errorMsg = decision.note ?? `Gate "${stage.label}" denied`;
          } else {
            status = 'completed';
          }
        } else if (stage.kind === 'command') {
          const argv = stage.commandArgv
            ? [...stage.commandArgv]
            : stage.commandKey && options.commandRegistry?.[stage.commandKey]
              ? [...options.commandRegistry[stage.commandKey]!]
              : undefined;

          if (!argv || argv.length === 0) {
            throw new Error(
              `Command stage "${stage.id}" has no resolved argv for key "${stage.commandKey ?? ''}"`,
            );
          }

          const executor = options.commandExecutor ?? defaultCommandExecutor;
          const cmdResult = await executor(argv, options.worktreePath, this.abortController.signal);
          output = {
            argv: cmdResult.argv,
            exitCode: cmdResult.exitCode,
            stdout: cmdResult.stdout,
            stderr: cmdResult.stderr,
            durationMs: cmdResult.durationMs,
          };
          emit({
            type: 'command_result',
            runId: options.runId,
            stageId: stage.id,
            result: cmdResult,
            ts: nowFn(),
          });
          if (this.abortController.signal.aborted) {
            status = 'cancelled';
            errorMsg = this.cancelReason ?? 'cancelled';
          } else if (cmdResult.exitCode !== 0) {
            status = 'failed';
            errorMsg =
              cmdResult.stderr.trim() || `Command exited with status ${cmdResult.exitCode}`;
          }
        } else if (stage.kind === 'guardrail') {
          const guardrailType = stage.guardrail?.type ?? 'drift_checker';
          const [changedFiles, artifacts, diff] = await Promise.all([
            getChangedFiles(),
            getArtifacts(),
            getDiff(),
          ]);

          let outcome: GuardrailOutcome;
          if (options.onGuardrail) {
            outcome = await raceWithAbort(
              options.onGuardrail({
                runId: options.runId,
                stage,
                worktreePath: options.worktreePath,
                planMarkdown,
                changedFiles,
                diffStat: diff.diffStat,
                diffText: diff.diffText,
                artifacts,
                stageOutputs,
                signal: this.abortController.signal,
              }),
              this.abortController.signal,
              () => ({
                ok: false,
                type: guardrailType,
                result: { cancelled: true },
                summary: this.cancelReason ?? 'cancelled',
              }),
            );
          } else if (guardrailType === 'drift_checker') {
            const driftResult = await checkDrift({
              planMarkdown,
              changedFiles,
              diffStat: diff.diffStat,
              diffText: diff.diffText,
              judge: options.driftJudge,
            });
            const failed = shouldFailDrift(driftResult, stage.guardrail?.failOn ?? 'major_drift');
            outcome = {
              ok: !failed,
              type: 'drift_checker',
              result: driftResult,
              summary: driftResult.summary,
            };
          } else if (guardrailType === 'todo_reconcile') {
            const todoResult = reconcileTodos({
              planMarkdown,
              diffText: diff.diffText,
              runtimeTodos: options.runtimeTodos,
              failOnUncheckedPlanItems: stage.guardrail?.failOnUncheckedPlanItems ?? true,
            });
            outcome = {
              ok: todoResult.ok,
              type: 'todo_reconcile',
              result: todoResult,
              summary: todoResult.summary,
            };
          } else if (guardrailType === 'screenshot_pii_audit') {
            const mediaPaths = artifacts
              .map(getArtifactFilePath)
              .filter((p): p is string => p !== null);
            const results: PiiAuditResult[] = [];
            for (const mediaPath of mediaPaths) {
              const audit = await auditMediaForPii({
                filePath: mediaPath,
                stripMetadata: stage.guardrail?.stripMetadata ?? true,
                ocr: stage.guardrail?.ocr ?? 'auto',
                ocrCallback: options.ocrCallback,
              });
              results.push(audit);
            }
            const flagged = results.filter((r) => !r.clean).length;
            const warnings = results
              .map((r) => (r as PiiAuditResult & { warning?: string }).warning)
              .filter((w): w is string => Boolean(w));
            outcome = {
              ok: flagged === 0,
              type: 'screenshot_pii_audit',
              result: results,
              summary:
                flagged === 0
                  ? `Audited ${results.length} media artifact(s); no PII detected.`
                  : warnings.length > 0
                    ? `Flagged ${flagged}/${results.length} media artifact(s): ${warnings.join(' ')}`
                    : `Flagged ${flagged}/${results.length} media artifact(s) for PII review.`,
            };
          } else {
            const deduped = deduplicateReviewFindings(stageOutputs, stage.needs);
            outcome = {
              ok: true,
              type: 'review_dedupe',
              result: deduped,
              summary: `Deduplicated review findings: ${deduped.findings.length} unique (${deduped.dedupedCount} duplicate(s) removed).`,
            };
          }

          guardrails.push(outcome);
          output = { guardrail: outcome };
          emit({
            type: 'guardrail_result',
            runId: options.runId,
            stageId: stage.id,
            outcome,
            ts: nowFn(),
          });

          if (!outcome.ok) {
            status = 'failed';
            errorMsg = outcome.summary;
          }
        } else if (stage.kind === 'pr_watch') {
          const artifacts = await getArtifacts();
          const outcome: PrWatchOutcome = options.onPrWatch
            ? await raceWithAbort(
                options.onPrWatch({
                  runId: options.runId,
                  stage,
                  worktreePath: options.worktreePath,
                  branch: options.branch,
                  artifacts,
                  signal: this.abortController.signal,
                }),
                this.abortController.signal,
                () => ({
                  ok: false,
                  summary: this.cancelReason ?? 'cancelled',
                }),
              )
            : {
                ok: true,
                summary: 'PR Watch skipped (no onPrWatch handler configured).',
              };
          output = { prWatch: outcome };
          emit({
            type: 'pr_watch_result',
            runId: options.runId,
            stageId: stage.id,
            outcome,
            ts: nowFn(),
          });
          if (!outcome.ok) {
            status = 'failed';
            errorMsg = outcome.summary;
          }
        } else {
          // Agent stage executed via RuntimeAdapter.
          const adapter = options.resolveAdapter(runtimeId);
          const isReadOnly = definition.defaults?.readOnly === true || stage.mode === 'read-only';
          const approvalMode: ApprovalMode = isReadOnly
            ? 'plan'
            : (stage.approvalMode ?? options.approvalModeDefault ?? 'ask');

          const runContext: PipelineRunContext = {
            runId: options.runId,
            worktreePath: options.worktreePath,
            prompt: options.prompt,
            branch: options.branch,
            planMarkdown,
            stageOutputs,
          };
          const stagePrompt =
            stage.promptTemplate && options.resolvePromptTemplate
              ? options.resolvePromptTemplate(stage.promptTemplate, stage, runContext)
              : stage.promptTemplate
                ? `[${stage.promptTemplate}] ${options.prompt}`
                : options.prompt;

          const stageBreaker = new CircuitBreaker(runBreakerConfig, {
            startedAtMs: runStartedAt,
            nowFn,
          });
          const preCheck = stageBreaker.checkWallClock();
          if (preCheck.open) {
            await recordCircuitOpen(stage.id, preCheck);
            status = 'cancelled';
            errorMsg = preCheck.detail;
          } else {
            const turnId = `turn-${stage.id}-${randomUUID().slice(0, 8)}`;
            const handle = await adapter.startTurn({
              taskId: options.runId,
              turnId,
              worktreePath: options.worktreePath,
              prompt: stagePrompt,
              model,
              approvalMode,
              ironmanMode: options.ironmanMode ?? false,
              maxBudgetUsd: runBreakerConfig.maxCostUsd,
            });
            this.activeTurns.set(stage.id, handle);

            const pendingToolInputs = new Map<
              string,
              { name: string; input: Record<string, unknown> }
            >();
            let finalText = '';
            let turnHadUsageUpdate = false;
            const turnToolDigests: string[] = [];
            let lastTurnSignature: string | null = null;

            try {
              for await (const event of handle.events) {
                emit({
                  type: 'agent_event',
                  runId: options.runId,
                  stageId: stage.id,
                  event,
                  ts: nowFn(),
                });

                if (event.type === 'session_init') {
                  sessionId = event.sessionId;
                } else if (event.type === 'text_delta') {
                  finalText += event.text;
                } else if (event.type === 'tool_start') {
                  pendingToolInputs.set(event.toolCallId, {
                    name: event.toolName,
                    input: event.input,
                  });
                } else if (event.type === 'tool_end') {
                  const started = pendingToolInputs.get(event.toolCallId);
                  pendingToolInputs.delete(event.toolCallId);
                  turnToolDigests.push(
                    `${event.toolName}:${JSON.stringify(started?.input ?? {})}:${event.outputPreview.slice(0, 200)}`,
                  );
                  const breakerStatus = stageBreaker.recordToolCall(
                    event.toolName,
                    started?.input ?? {},
                    event.outputPreview,
                  );
                  if (breakerStatus.open) {
                    await recordCircuitOpen(stage.id, breakerStatus);
                    status = 'cancelled';
                    errorMsg = breakerStatus.detail;
                    break;
                  }
                } else if (event.type === 'permission_request') {
                  if (options.onPermissionRequest) {
                    const abortSignal = this.abortController.signal;
                    const decision = await raceWithAbort<PermissionDecision>(
                      options.onPermissionRequest({
                        runId: options.runId,
                        stageId: stage.id,
                        requestId: event.requestId,
                        toolName: event.toolName,
                        summary: event.summary,
                        input: event.input,
                        riskLevel: event.riskLevel,
                        signal: abortSignal,
                      }),
                      abortSignal,
                      () => ({
                        requestId: event.requestId,
                        decision: 'deny',
                        reason: this.cancelReason ?? 'cancelled',
                      }),
                    );
                    await handle.respondToPermission(decision);
                  } else {
                    await handle.respondToPermission({
                      requestId: event.requestId,
                      decision: isReadOnly ? 'deny' : 'allow_once',
                    });
                  }
                } else if (event.type === 'usage_update') {
                  turnHadUsageUpdate = true;
                  stageInputTokens += event.usage.inputTokens;
                  stageOutputTokens += event.usage.outputTokens;
                  totalInputTokens += event.usage.inputTokens;
                  totalOutputTokens += event.usage.outputTokens;
                  const deltaCost = event.usage.costUsd ?? 0;
                  stageCostUsd += deltaCost;
                  totalCostUsd += deltaCost;

                  const costCheck = runCostBreaker.recordCost(deltaCost);
                  if (costCheck.open) {
                    await recordCircuitOpen(stage.id, costCheck);
                    status = 'cancelled';
                    errorMsg = costCheck.detail;
                    break;
                  }
                } else if (event.type === 'turn_complete') {
                  turnsUsed += 1;
                  if (event.sessionId) {
                    sessionId = event.sessionId;
                  }
                  if (event.finalText) {
                    finalText = event.finalText;
                  }
                  if (event.usage && !turnHadUsageUpdate) {
                    const deltaCost = event.usage.costUsd ?? 0;
                    if (deltaCost > 0) {
                      stageCostUsd += deltaCost;
                      totalCostUsd += deltaCost;
                      const costCheck = runCostBreaker.recordCost(deltaCost);
                      if (costCheck.open) {
                        await recordCircuitOpen(stage.id, costCheck);
                        status = 'cancelled';
                        errorMsg = costCheck.detail;
                        break;
                      }
                    }
                    if (event.usage.inputTokens > 0) {
                      stageInputTokens += event.usage.inputTokens;
                      totalInputTokens += event.usage.inputTokens;
                    }
                    if (event.usage.outputTokens > 0) {
                      stageOutputTokens += event.usage.outputTokens;
                      totalOutputTokens += event.usage.outputTokens;
                    }
                  }
                  turnHadUsageUpdate = false;

                  const turnSignature = createHash('sha256')
                    .update(`${finalText}\n${turnToolDigests.join('|')}`)
                    .digest('hex');
                  const hasProgress =
                    lastTurnSignature === null || turnSignature !== lastTurnSignature;
                  lastTurnSignature = turnSignature;
                  turnToolDigests.length = 0;

                  const turnCheck = stageBreaker.recordTurn({ hasProgress });
                  if (turnCheck.open) {
                    await recordCircuitOpen(stage.id, turnCheck);
                    status = 'cancelled';
                    errorMsg = turnCheck.detail;
                    break;
                  }

                  if (event.stopReason === 'cancelled') {
                    status = 'cancelled';
                    errorMsg = 'Turn cancelled';
                  } else if (event.stopReason === 'budget_exceeded') {
                    await recordCircuitOpen(stage.id, {
                      open: true,
                      reason: 'max_cost',
                      detail: 'Runtime reported budget_exceeded',
                      metrics: stageBreaker.check().metrics,
                    });
                    status = 'cancelled';
                    errorMsg = 'budget_exceeded';
                  } else if (event.stopReason === 'error' || event.stopReason === 'timeout') {
                    status = 'failed';
                    errorMsg = `Turn stopped with reason: ${event.stopReason}`;
                  }
                } else if (event.type === 'error' && !event.recoverable) {
                  status = 'failed';
                  errorMsg = event.message;
                  break;
                }
              }
            } finally {
              this.activeTurns.delete(stage.id);
            }

            if (finalText) {
              output = { finalText };
              if (stage.promptTemplate === 'plan' && !options.planMarkdown) {
                planMarkdown = finalText;
              }
            }
          }
        }

        if (status === 'completed' && stage.checkpointAfter && options.checkpointManager) {
          const cp = await options.checkpointManager.createCheckpoint({
            runId: options.runId,
            worktreePath: options.worktreePath,
            stageId: stage.id,
            label: `after-${stage.id}`,
            runtime: runtimeId,
            runtimeSessionId: sessionId ?? null,
          });
          checkpoints.push(cp);
          emit({
            type: 'checkpoint_created',
            runId: options.runId,
            stageId: stage.id,
            phase: 'after',
            checkpoint: cp,
            ts: nowFn(),
          });
        }
      } catch (err) {
        if (this.abortController.signal.aborted) {
          status = 'cancelled';
          errorMsg = this.cancelReason ?? 'cancelled';
        } else {
          status = 'failed';
          errorMsg = err instanceof Error ? err.message : String(err);
        }
      }

      const stageFinishedAt = nowFn();
      stageStatuses.set(stage.id, status);
      if (output) {
        stageOutputs.set(stage.id, output);
      }

      const result: StageExecutionResult = {
        stageId: stage.id,
        label: stage.label,
        lane,
        status,
        runtime: runtimeId,
        model,
        sessionId,
        turnsUsed,
        costUsd: stageCostUsd,
        inputTokens: stageInputTokens,
        outputTokens: stageOutputTokens,
        output,
        error: errorMsg,
        startedAt: stageStartedAt,
        finishedAt: stageFinishedAt,
      };
      stageResults.set(stage.id, result);

      if (status === 'completed') {
        emit({
          type: 'stage_completed',
          runId: options.runId,
          stageId: stage.id,
          lane,
          turnsUsed,
          costUsd: stageCostUsd,
          output,
          ts: stageFinishedAt,
        });
      } else if (status === 'cancelled') {
        failedAncestors.set(stage.id, 'cancelled');
        emit({
          type: 'stage_cancelled',
          runId: options.runId,
          stageId: stage.id,
          lane,
          error: errorMsg,
          ts: stageFinishedAt,
        });
      } else {
        failedAncestors.set(stage.id, 'failed');
        if (!lastError && errorMsg) {
          lastError = errorMsg;
        }
        emit({
          type: 'stage_failed',
          runId: options.runId,
          stageId: stage.id,
          lane,
          error: errorMsg,
          ts: stageFinishedAt,
        });
      }
    };

    emit({
      type: 'run_started',
      runId: options.runId,
      pipelineId: definition.id,
      ts: runStartedAt,
    });

    const wallClockTimer =
      runBreakerConfig.maxWallClockMs > 0
        ? setTimeout(
            () => {
              const elapsed = Math.max(0, nowFn() - runStartedAt);
              void recordCircuitOpen('run', {
                open: true,
                reason: 'max_wall_clock',
                detail: `Elapsed time ${elapsed}ms exceeded maxWallClockMs ${runBreakerConfig.maxWallClockMs}ms`,
                metrics: runCostBreaker.check().metrics,
              });
            },
            Math.min(runBreakerConfig.maxWallClockMs, 2_147_483_647),
          )
        : undefined;
    wallClockTimer?.unref();

    try {
      for (const level of levels) {
        const settled = await runWithConcurrency(level, maxConcurrency, (stage) =>
          executeStage(stage),
        );
        for (let i = 0; i < settled.length; i += 1) {
          const outcome = settled[i]!;
          if (outcome.status === 'rejected') {
            const stage = level[i]!;
            const msg =
              outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
            failedAncestors.set(stage.id, 'failed');
            stageStatuses.set(stage.id, 'failed');
            if (!lastError) {
              lastError = msg;
            }
          }
        }
      }
    } finally {
      if (wallClockTimer) {
        clearTimeout(wallClockTimer);
      }
      if (options.signal) {
        options.signal.removeEventListener('abort', onExternalAbort);
      }
    }

    const durationMs = Math.max(0, nowFn() - runStartedAt);
    let finalStatus: RunStatus;
    let errorSummary: string | undefined;

    if (circuitOpenReason) {
      finalStatus = 'circuit_open';
      errorSummary = circuitOpenReason;
    } else if (this.abortController.signal.aborted) {
      finalStatus = 'cancelled';
      errorSummary = this.cancelReason ?? 'cancelled';
    } else if ([...stageStatuses.values()].some((s) => s === 'failed')) {
      finalStatus = 'failed';
      errorSummary = lastError ?? 'One or more pipeline stages failed';
    } else {
      finalStatus = 'completed';
    }

    const terminalEventType =
      finalStatus === 'completed'
        ? 'run_completed'
        : finalStatus === 'circuit_open'
          ? 'run_circuit_open'
          : finalStatus === 'cancelled'
            ? 'run_cancelled'
            : 'run_failed';

    emit({
      type: terminalEventType,
      runId: options.runId,
      pipelineId: definition.id,
      status: finalStatus,
      errorSummary,
      durationMs,
      ts: nowFn(),
    });

    return {
      runId: options.runId,
      pipelineId: definition.id,
      status: finalStatus,
      stages: stageResults,
      checkpoints,
      guardrails,
      totalCostUsd,
      totalInputTokens,
      totalOutputTokens,
      errorSummary,
      durationMs,
    };
  }
}

export async function runPipeline(options: PipelineRunOptions): Promise<PipelineRunResult> {
  const runner = new PipelineRunner();
  return runner.run(options);
}

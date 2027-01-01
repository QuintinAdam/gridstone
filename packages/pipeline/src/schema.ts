import { createHash } from 'node:crypto';
import {
  type ApprovalMode,
  type CircuitBreakerConfig,
  type GuardrailType,
  type PermissionCategory,
  type PipelineDefinition,
  type PipelineStageDef,
  RUNTIME_IDS,
  type RuntimeId,
  type StageKind,
  type StageStatus,
  type WhenCondition,
} from '@gridstone/core';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';

const STAGE_STATUS_VALUES = [
  'pending',
  'skipped',
  'running',
  'waiting_approval',
  'completed',
  'failed',
  'cancelled',
] as const satisfies readonly StageStatus[];

const STAGE_KIND_VALUES = [
  'agent',
  'command',
  'gate',
  'guardrail',
  'pr_watch',
] as const satisfies readonly StageKind[];

const GUARDRAIL_TYPE_VALUES = [
  'drift_checker',
  'todo_reconcile',
  'screenshot_pii_audit',
  'review_dedupe',
] as const satisfies readonly GuardrailType[];

const PERMISSION_CATEGORY_VALUES = [
  'plan_approval',
  'tool_exec',
  'repo_config_trust',
  'pii_override',
  'pr_merge',
  'budget_override',
  'custom_gate',
] as const satisfies readonly PermissionCategory[];

const APPROVAL_MODE_VALUES = [
  'plan',
  'ask',
  'accept_edits',
  'yolo',
] as const satisfies readonly ApprovalMode[];

const SAFE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

const FORBIDDEN_SHELL_KEYS = new Set(['command', 'cmd', 'shell', 'script', 'exec']);

export const WhenConditionSchema: z.ZodType<WhenCondition> = z
  .object({
    changedGlobs: z.array(z.string().min(1)).optional(),
    notChangedGlobs: z.array(z.string().min(1)).optional(),
    branchPattern: z.string().min(1).optional(),
    hasFiles: z.array(z.string().min(1)).optional(),
    hasArtifacts: z.array(z.string().min(1)).optional(),
    previousStageStatus: z.array(z.enum(STAGE_STATUS_VALUES)).optional(),
  })
  .strict()
  .superRefine((when, ctx) => {
    if (when.branchPattern !== undefined) {
      const regexMatch = /^\/(.+)\/([dgimsuvy]*)$/.exec(when.branchPattern);
      if (regexMatch && regexMatch[1] !== undefined) {
        try {
          // Validate regex syntax eagerly during schema parsing.
          new RegExp(regexMatch[1], regexMatch[2] ?? '');
        } catch (err) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['branchPattern'],
            message: `Invalid branchPattern regex "${when.branchPattern}": ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    }
  });

export const CircuitBreakerConfigSchema: z.ZodType<Partial<CircuitBreakerConfig>> = z
  .object({
    maxTurnsPerStage: z.number().int().positive().optional(),
    maxCostUsd: z.number().positive().optional(),
    maxWallClockMs: z.number().int().positive().optional(),
    identicalToolCallLimit: z.number().int().min(2).optional(),
    noProgressTurnLimit: z.number().int().positive().optional(),
  })
  .strict();

const StageRuntimeSchema: z.ZodType<RuntimeId | '${run.runtime}'> = z.union([
  z.enum(RUNTIME_IDS),
  z.literal('${run.runtime}'),
]);

const StageGateSchema = z
  .object({
    type: z.enum(PERMISSION_CATEGORY_VALUES),
    notify: z.boolean().optional(),
  })
  .strict();

const StageGuardrailSchema = z
  .object({
    type: z.enum(GUARDRAIL_TYPE_VALUES),
    model: z.string().min(1).optional(),
    failOn: z.enum(['minor_drift', 'major_drift']).optional(),
    failOnUncheckedPlanItems: z.boolean().optional(),
    stripMetadata: z.boolean().optional(),
    ocr: z.enum(['auto', 'vision', 'tesseract', 'none']).optional(),
  })
  .strict();

const StagePrWatchSchema = z
  .object({
    draft: z.boolean().optional(),
    attachAuditedMedia: z.boolean().optional(),
    watchChecks: z.boolean().optional(),
    watchReviewThreads: z.boolean().optional(),
    maxAutoFixIterations: z.number().int().min(0).optional(),
  })
  .strict();

export const PipelineStageSchema: z.ZodType<PipelineStageDef> = z
  .object({
    id: z
      .string()
      .min(1)
      .regex(
        SAFE_ID_PATTERN,
        'Stage id must contain only letters, digits, dots, underscores, or hyphens',
      ),
    label: z.string().min(1),
    kind: z.enum(STAGE_KIND_VALUES),
    lane: z.string().min(1).optional(),
    needs: z.array(z.string().min(1)).optional(),
    when: WhenConditionSchema.optional(),
    mode: z.enum(['read-only', 'edit']).optional(),
    runtime: StageRuntimeSchema.optional(),
    model: z.string().min(1).optional(),
    approvalMode: z.enum(APPROVAL_MODE_VALUES).optional(),
    promptTemplate: z.string().min(1).optional(),
    commandKey: z.string().min(1).optional(),
    commandArgv: z
      .array(z.string().min(1, 'commandArgv entries must be non-empty strings'))
      .min(1, 'commandArgv must contain at least one executable entry')
      .optional(),
    checkpointBefore: z.boolean().optional(),
    checkpointAfter: z.boolean().optional(),
    gate: StageGateSchema.optional(),
    guardrail: StageGuardrailSchema.optional(),
    prWatch: StagePrWatchSchema.optional(),
  })
  .strict()
  .superRefine((stage, ctx) => {
    if (stage.kind === 'command' && !stage.commandKey && !stage.commandArgv) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['commandArgv'],
        message: `Command stage "${stage.id}" must specify commandKey or commandArgv (string[])`,
      });
    }
    if (stage.kind === 'gate' && !stage.gate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['gate'],
        message: `Gate stage "${stage.id}" must specify a gate configuration`,
      });
    }
    if (stage.kind === 'guardrail' && !stage.guardrail) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['guardrail'],
        message: `Guardrail stage "${stage.id}" must specify a guardrail configuration`,
      });
    }
  });

export const PipelineDefinitionSchema: z.ZodType<PipelineDefinition> = z
  .object({
    version: z.literal(1),
    id: z
      .string()
      .min(1)
      .regex(
        SAFE_ID_PATTERN,
        'Pipeline id must contain only letters, digits, dots, underscores, or hyphens',
      ),
    name: z.string().min(1),
    description: z.string().optional(),
    defaults: z
      .object({
        worktree: z.boolean().optional(),
        budgetUsd: z.number().positive().optional(),
        readOnly: z.boolean().optional(),
        circuitBreakers: CircuitBreakerConfigSchema.optional(),
      })
      .strict()
      .optional(),
    stages: z.array(PipelineStageSchema).min(1, 'Pipeline must define at least one stage'),
  })
  .strict();

export class PipelineValidationError extends Error {
  readonly code:
    | 'PARSE_ERROR'
    | 'SCHEMA_ERROR'
    | 'SHELL_STRING_REJECTED'
    | 'DUPLICATE_STAGE'
    | 'UNKNOWN_DEP'
    | 'CYCLE_DETECTED';
  readonly details?: string[];

  constructor(code: PipelineValidationError['code'], message: string, details?: string[]) {
    super(message);
    this.name = 'PipelineValidationError';
    this.code = code;
    this.details = details;
  }
}

export interface TopologicalSortResult {
  readonly levels: PipelineStageDef[][];
  readonly ordered: PipelineStageDef[];
  readonly stageMap: ReadonlyMap<string, PipelineStageDef>;
}

export interface ValidatedPipeline {
  readonly definition: PipelineDefinition;
  readonly levels: PipelineStageDef[][];
  readonly ordered: PipelineStageDef[];
  readonly stageMap: ReadonlyMap<string, PipelineStageDef>;
}

function rejectRawShellStrings(raw: unknown): void {
  if (!raw || typeof raw !== 'object') {
    return;
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.stages)) {
    return;
  }
  for (let i = 0; i < obj.stages.length; i += 1) {
    const stage = obj.stages[i];
    if (!stage || typeof stage !== 'object') {
      continue;
    }
    const stageRecord = stage as Record<string, unknown>;
    const stageId = typeof stageRecord.id === 'string' ? stageRecord.id : `index ${i}`;
    if (typeof stageRecord.commandArgv === 'string') {
      throw new PipelineValidationError(
        'SHELL_STRING_REJECTED',
        `Stage "${stageId}" must provide commandArgv as string[], not a raw shell string`,
      );
    }
    for (const key of FORBIDDEN_SHELL_KEYS) {
      if (key in stageRecord) {
        throw new PipelineValidationError(
          'SHELL_STRING_REJECTED',
          `Stage "${stageId}" contains forbidden shell property "${key}". Use commandKey or commandArgv: string[] instead.`,
        );
      }
    }
  }
}

/**
 * Validates unique stage IDs, checks all `needs` references exist,
 * and computes execution levels via Kahn's topological sort.
 */
export function topologicalSortStages(stages: readonly PipelineStageDef[]): TopologicalSortResult {
  const stageMap = new Map<string, PipelineStageDef>();
  for (const stage of stages) {
    if (stageMap.has(stage.id)) {
      throw new PipelineValidationError(
        'DUPLICATE_STAGE',
        `Duplicate stage id "${stage.id}" in pipeline definition`,
        [stage.id],
      );
    }
    stageMap.set(stage.id, stage);
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const stage of stages) {
    inDegree.set(stage.id, 0);
    dependents.set(stage.id, []);
  }

  for (const stage of stages) {
    const uniqueNeeds = new Set(stage.needs ?? []);
    for (const depId of uniqueNeeds) {
      if (!stageMap.has(depId)) {
        throw new PipelineValidationError(
          'UNKNOWN_DEP',
          `Stage "${stage.id}" depends on unknown stage "${depId}"`,
          [stage.id, depId],
        );
      }
      if (depId === stage.id) {
        throw new PipelineValidationError(
          'CYCLE_DETECTED',
          `Cycle detected in pipeline DAG: stage "${stage.id}" depends on itself`,
          [stage.id],
        );
      }
      inDegree.set(stage.id, (inDegree.get(stage.id) ?? 0) + 1);
      dependents.get(depId)!.push(stage.id);
    }
  }

  const levels: PipelineStageDef[][] = [];
  const ordered: PipelineStageDef[] = [];
  let currentLevel: string[] = [];

  for (const stage of stages) {
    if ((inDegree.get(stage.id) ?? 0) === 0) {
      currentLevel.push(stage.id);
    }
  }

  while (currentLevel.length > 0) {
    const levelStages = currentLevel.map((id) => stageMap.get(id)!);
    levels.push(levelStages);
    ordered.push(...levelStages);

    const nextLevel: string[] = [];
    for (const id of currentLevel) {
      for (const depId of dependents.get(id) ?? []) {
        const remaining = (inDegree.get(depId) ?? 0) - 1;
        inDegree.set(depId, remaining);
        if (remaining === 0) {
          nextLevel.push(depId);
        }
      }
    }
    currentLevel = nextLevel;
  }

  if (ordered.length !== stages.length) {
    const stuckIds = stages
      .filter((stage) => (inDegree.get(stage.id) ?? 0) > 0)
      .map((stage) => stage.id);
    throw new PipelineValidationError(
      'CYCLE_DETECTED',
      `Cycle detected in pipeline DAG involving stages: ${stuckIds.join(', ')}`,
      stuckIds,
    );
  }

  return { levels, ordered, stageMap };
}

export function validatePipeline(input: unknown): ValidatedPipeline {
  rejectRawShellStrings(input);

  const parsed = PipelineDefinitionSchema.safeParse(input);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => {
      const pathStr = issue.path.length > 0 ? issue.path.join('.') : '<root>';
      return `${pathStr}: ${issue.message}`;
    });
    throw new PipelineValidationError(
      'SCHEMA_ERROR',
      `Invalid pipeline definition: ${details.join('; ')}`,
      details,
    );
  }

  const sort = topologicalSortStages(parsed.data.stages);
  return {
    definition: parsed.data,
    levels: sort.levels,
    ordered: sort.ordered,
    stageMap: sort.stageMap,
  };
}

export function parsePipelineYaml(source: string): ValidatedPipeline {
  let raw: unknown;
  try {
    raw = parseYaml(source, { schema: 'core', merge: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PipelineValidationError('PARSE_ERROR', `Failed to parse pipeline YAML: ${message}`);
  }
  return validatePipeline(raw);
}

export function parsePipelineJson(source: string): ValidatedPipeline {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PipelineValidationError('PARSE_ERROR', `Failed to parse pipeline JSON: ${message}`);
  }
  return validatePipeline(raw);
}

export function parsePipeline(
  source: string,
  format: 'yaml' | 'json' | 'auto' = 'auto',
): ValidatedPipeline {
  if (format === 'json') {
    return parsePipelineJson(source);
  }
  if (format === 'yaml') {
    return parsePipelineYaml(source);
  }
  const trimmed = source.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parsePipelineJson(source);
  }
  return parsePipelineYaml(source);
}

export function serializePipelineYaml(definition: PipelineDefinition): string {
  return stringifyYaml(definition, { lineWidth: 100 });
}

export function serializePipelineJson(definition: PipelineDefinition): string {
  return JSON.stringify(definition, null, 2);
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = canonicalize(entry);
      }
    }
    return sorted;
  }
  return value;
}

export function computePipelineHash(definition: PipelineDefinition): string {
  const canonical = JSON.stringify(canonicalize(definition));
  return createHash('sha256').update(canonical).digest('hex');
}

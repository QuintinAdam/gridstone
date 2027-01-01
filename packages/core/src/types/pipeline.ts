import type { PermissionCategory, StageStatus } from './domain.js';
import type { ApprovalMode, RuntimeId } from './runtime.js';

export const BUILTIN_PRESET_IDS = [
  'full-quest',
  'quick-strike',
  'slayer-task',
  'clue-trail',
  'review-only',
] as const;

export type BuiltinPresetId = (typeof BUILTIN_PRESET_IDS)[number];

export type StageKind = 'agent' | 'command' | 'gate' | 'guardrail' | 'pr_watch';

export type GuardrailType =
  | 'drift_checker'
  | 'todo_reconcile'
  | 'screenshot_pii_audit'
  | 'review_dedupe';

export interface WhenCondition {
  changedGlobs?: string[];
  notChangedGlobs?: string[];
  branchPattern?: string;
  hasFiles?: string[];
  hasArtifacts?: string[];
  previousStageStatus?: StageStatus[];
}

export interface CircuitBreakerConfig {
  maxTurnsPerStage: number;
  maxCostUsd: number;
  maxWallClockMs: number;
  identicalToolCallLimit: number;
  noProgressTurnLimit?: number;
}

export interface PipelineStageDef {
  id: string;
  label: string;
  kind: StageKind;
  lane?: string;
  needs?: string[];
  when?: WhenCondition;
  mode?: 'read-only' | 'edit';
  runtime?: RuntimeId | '${run.runtime}';
  model?: string | '${run.model}' | 'fast-cheap';
  approvalMode?: ApprovalMode;
  promptTemplate?: string;
  commandKey?: string;
  commandArgv?: string[];
  checkpointBefore?: boolean;
  checkpointAfter?: boolean;
  gate?: {
    type: PermissionCategory;
    notify?: boolean;
  };
  guardrail?: {
    type: GuardrailType;
    model?: string;
    failOn?: 'minor_drift' | 'major_drift';
    failOnUncheckedPlanItems?: boolean;
    stripMetadata?: boolean;
    ocr?: 'auto' | 'vision' | 'tesseract' | 'none';
  };
  prWatch?: {
    draft?: boolean;
    attachAuditedMedia?: boolean;
    watchChecks?: boolean;
    watchReviewThreads?: boolean;
    maxAutoFixIterations?: number;
  };
}

export interface PipelineDefinition {
  version: number;
  id: string;
  name: string;
  description?: string;
  defaults?: {
    worktree?: boolean;
    budgetUsd?: number;
    readOnly?: boolean;
    circuitBreakers?: Partial<CircuitBreakerConfig>;
  };
  stages: PipelineStageDef[];
}

export interface DriftCheckResult {
  status: 'aligned' | 'minor_drift' | 'major_drift';
  unexpectedFiles: string[];
  missingPlanItems: string[];
  summary: string;
}

export interface TodoReconcileResult {
  ok: boolean;
  uncheckedPlanItems: string[];
  addedStubs: Array<{ file: string; line: number; text: string }>;
  summary: string;
}

export interface PiiFinding {
  kind: 'api_key' | 'token' | 'email' | 'phone' | 'credit_card' | 'private_ip' | 'local_path';
  matchPreview: string;
  source: 'ocr' | 'filename' | 'metadata';
}

export interface PiiAuditResult {
  filePath: string;
  clean: boolean;
  metadataStripped: boolean;
  ocrEngine: 'vision' | 'tesseract' | 'none';
  findings: PiiFinding[];
  sanitizedPath?: string;
}

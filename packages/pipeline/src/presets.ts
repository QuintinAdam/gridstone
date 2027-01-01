import type { BuiltinPresetId, PipelineDefinition } from '@gridstone/core';
import { serializePipelineYaml } from './schema.js';

const UI_GLOBS = ['**/*.{vue,tsx,jsx,css,scss,html}'];

const FULL_QUEST_PRESET: PipelineDefinition = {
  version: 1,
  id: 'full-quest',
  name: 'Full Quest',
  description:
    'Standard multi-stage delivery flow with plan approval, conditional UI design/QA, parallel verification, PII audit, wrap-up, and PR watch.',
  defaults: {
    worktree: true,
    budgetUsd: 5.0,
    circuitBreakers: {
      maxTurnsPerStage: 40,
      maxCostUsd: 5.0,
      maxWallClockMs: 1_800_000,
      identicalToolCallLimit: 3,
      noProgressTurnLimit: 5,
    },
  },
  stages: [
    {
      id: 'plan',
      label: 'Plan',
      kind: 'agent',
      mode: 'read-only',
      promptTemplate: 'plan',
    },
    {
      id: 'approve-plan',
      label: 'Plan Approval',
      kind: 'gate',
      needs: ['plan'],
      gate: { type: 'plan_approval', notify: true },
    },
    {
      id: 'design',
      label: 'Design Spec',
      kind: 'agent',
      needs: ['approve-plan'],
      when: { changedGlobs: UI_GLOBS },
      promptTemplate: 'design',
    },
    {
      id: 'build',
      label: 'Build',
      kind: 'agent',
      needs: ['approve-plan', 'design'],
      checkpointBefore: true,
      checkpointAfter: true,
      promptTemplate: 'build',
    },
    {
      id: 'simplify',
      label: 'Simplify',
      kind: 'agent',
      needs: ['build'],
      checkpointAfter: true,
      promptTemplate: 'simplify',
    },
    {
      id: 'verify-lint',
      label: 'Lint & Typecheck',
      kind: 'command',
      lane: 'verify',
      needs: ['simplify'],
      commandKey: 'lint',
    },
    {
      id: 'verify-tests',
      label: 'Tests',
      kind: 'command',
      lane: 'verify',
      needs: ['simplify'],
      commandKey: 'test',
    },
    {
      id: 'verify-browser-qa',
      label: 'Browser QA',
      kind: 'agent',
      lane: 'verify',
      needs: ['simplify'],
      when: { changedGlobs: UI_GLOBS },
      promptTemplate: 'browser_qa',
    },
    {
      id: 'verify-drift',
      label: 'Drift Check',
      kind: 'guardrail',
      lane: 'verify',
      needs: ['simplify'],
      guardrail: { type: 'drift_checker', model: 'fast-cheap', failOn: 'major_drift' },
    },
    {
      id: 'verify-todos',
      label: 'Todo Reconciliation',
      kind: 'guardrail',
      lane: 'verify',
      needs: ['simplify'],
      guardrail: { type: 'todo_reconcile', failOnUncheckedPlanItems: true },
    },
    {
      id: 'verify-review',
      label: 'Code Review',
      kind: 'agent',
      lane: 'verify',
      mode: 'read-only',
      needs: ['simplify'],
      promptTemplate: 'review',
    },
    {
      id: 'pii-audit',
      label: 'Screenshot PII Audit',
      kind: 'guardrail',
      needs: [
        'verify-lint',
        'verify-tests',
        'verify-browser-qa',
        'verify-drift',
        'verify-todos',
        'verify-review',
      ],
      when: { hasArtifacts: ['image/*', 'video/*'] },
      guardrail: { type: 'screenshot_pii_audit', stripMetadata: true, ocr: 'auto' },
    },
    {
      id: 'wrap-up',
      label: 'Wrap Up',
      kind: 'agent',
      needs: ['pii-audit'],
      promptTemplate: 'wrap_up',
    },
    {
      id: 'pr-watch',
      label: 'PR Watch',
      kind: 'pr_watch',
      needs: ['wrap-up'],
      prWatch: {
        attachAuditedMedia: true,
        watchChecks: true,
        watchReviewThreads: true,
        maxAutoFixIterations: 2,
      },
    },
  ],
};

const QUICK_STRIKE_PRESET: PipelineDefinition = {
  version: 1,
  id: 'quick-strike',
  name: 'Quick Strike',
  description: 'Focused task flow: Plan, Build, Verify, and open PR.',
  defaults: {
    worktree: true,
    budgetUsd: 2.5,
    circuitBreakers: {
      maxTurnsPerStage: 30,
      maxCostUsd: 2.5,
      maxWallClockMs: 900_000,
      identicalToolCallLimit: 3,
      noProgressTurnLimit: 5,
    },
  },
  stages: [
    {
      id: 'plan',
      label: 'Plan',
      kind: 'agent',
      mode: 'read-only',
      promptTemplate: 'plan',
    },
    {
      id: 'build',
      label: 'Build',
      kind: 'agent',
      needs: ['plan'],
      checkpointBefore: true,
      checkpointAfter: true,
      promptTemplate: 'build',
    },
    {
      id: 'verify',
      label: 'Verify',
      kind: 'command',
      needs: ['build'],
      commandKey: 'test',
    },
    {
      id: 'pr',
      label: 'PR',
      kind: 'pr_watch',
      needs: ['verify'],
      prWatch: {
        attachAuditedMedia: false,
        watchChecks: true,
        watchReviewThreads: false,
        maxAutoFixIterations: 1,
      },
    },
  ],
};

const SLAYER_TASK_PRESET: PipelineDefinition = {
  version: 1,
  id: 'slayer-task',
  name: 'Slayer Task',
  description:
    'Targeted issue fix flow: Load Issue/TODO, Red-Green Fix, Verify + Drift Check, PR Ready.',
  defaults: {
    worktree: true,
    budgetUsd: 3.0,
    circuitBreakers: {
      maxTurnsPerStage: 35,
      maxCostUsd: 3.0,
      maxWallClockMs: 1_200_000,
      identicalToolCallLimit: 3,
      noProgressTurnLimit: 5,
    },
  },
  stages: [
    {
      id: 'load-issue',
      label: 'Load Issue/TODO',
      kind: 'agent',
      mode: 'read-only',
      promptTemplate: 'load_issue',
    },
    {
      id: 'red-green-fix',
      label: 'Red-Green Fix',
      kind: 'agent',
      needs: ['load-issue'],
      checkpointBefore: true,
      checkpointAfter: true,
      promptTemplate: 'red_green_fix',
    },
    {
      id: 'verify-tests',
      label: 'Verify',
      kind: 'command',
      lane: 'verify',
      needs: ['red-green-fix'],
      commandKey: 'test',
    },
    {
      id: 'verify-drift',
      label: 'Drift Check',
      kind: 'guardrail',
      lane: 'verify',
      needs: ['red-green-fix'],
      guardrail: { type: 'drift_checker', model: 'fast-cheap', failOn: 'major_drift' },
    },
    {
      id: 'pr-ready',
      label: 'PR Ready',
      kind: 'pr_watch',
      needs: ['verify-tests', 'verify-drift'],
      prWatch: {
        draft: true,
        attachAuditedMedia: true,
        watchChecks: true,
        watchReviewThreads: true,
        maxAutoFixIterations: 2,
      },
    },
  ],
};

const CLUE_TRAIL_PRESET: PipelineDefinition = {
  version: 1,
  id: 'clue-trail',
  name: 'Clue Trail',
  description:
    'Root-cause investigation flow enforced strictly read-only through evidence verification before recommending a fix.',
  defaults: {
    worktree: false,
    readOnly: true,
    budgetUsd: 2.0,
    circuitBreakers: {
      maxTurnsPerStage: 25,
      maxCostUsd: 2.0,
      maxWallClockMs: 900_000,
      identicalToolCallLimit: 3,
      noProgressTurnLimit: 5,
    },
  },
  stages: [
    {
      id: 'observe',
      label: 'Observe',
      kind: 'agent',
      mode: 'read-only',
      promptTemplate: 'observe',
    },
    {
      id: 'hypothesize',
      label: 'Hypothesize',
      kind: 'agent',
      mode: 'read-only',
      needs: ['observe'],
      promptTemplate: 'hypothesize',
    },
    {
      id: 'gather-evidence',
      label: 'Gather Evidence',
      kind: 'agent',
      mode: 'read-only',
      needs: ['hypothesize'],
      promptTemplate: 'gather_evidence',
    },
    {
      id: 'verify-root-cause',
      label: 'Verify Root Cause',
      kind: 'agent',
      mode: 'read-only',
      needs: ['gather-evidence'],
      promptTemplate: 'verify_root_cause',
    },
    {
      id: 'recommend-fix',
      label: 'Recommend Fix',
      kind: 'agent',
      mode: 'read-only',
      needs: ['verify-root-cause'],
      promptTemplate: 'recommend_fix',
    },
  ],
};

const REVIEW_ONLY_PRESET: PipelineDefinition = {
  version: 1,
  id: 'review-only',
  name: 'Review Only',
  description:
    'Read-only code review running parallel Security, Correctness, Performance, and Conventions passes into a deduplicated findings gate.',
  defaults: {
    worktree: false,
    readOnly: true,
    budgetUsd: 2.0,
    circuitBreakers: {
      maxTurnsPerStage: 20,
      maxCostUsd: 2.0,
      maxWallClockMs: 600_000,
      identicalToolCallLimit: 3,
      noProgressTurnLimit: 5,
    },
  },
  stages: [
    {
      id: 'checkout-diff',
      label: 'Checkout Diff',
      kind: 'agent',
      mode: 'read-only',
      promptTemplate: 'checkout_diff',
    },
    {
      id: 'review-security',
      label: 'Security',
      kind: 'agent',
      lane: 'review',
      mode: 'read-only',
      needs: ['checkout-diff'],
      promptTemplate: 'review_security',
    },
    {
      id: 'review-correctness',
      label: 'Correctness',
      kind: 'agent',
      lane: 'review',
      mode: 'read-only',
      needs: ['checkout-diff'],
      promptTemplate: 'review_correctness',
    },
    {
      id: 'review-performance',
      label: 'Performance',
      kind: 'agent',
      lane: 'review',
      mode: 'read-only',
      needs: ['checkout-diff'],
      promptTemplate: 'review_performance',
    },
    {
      id: 'review-conventions',
      label: 'Conventions',
      kind: 'agent',
      lane: 'review',
      mode: 'read-only',
      needs: ['checkout-diff'],
      promptTemplate: 'review_conventions',
    },
    {
      id: 'dedupe-findings',
      label: 'Deduplicate Findings',
      kind: 'guardrail',
      needs: ['review-security', 'review-correctness', 'review-performance', 'review-conventions'],
      guardrail: { type: 'review_dedupe' },
    },
    {
      id: 'findings-gate',
      label: 'Deduplicated Findings Gate',
      kind: 'gate',
      needs: ['dedupe-findings'],
      gate: { type: 'custom_gate', notify: true },
    },
  ],
};

export const BUILTIN_PRESETS: Readonly<Record<BuiltinPresetId, PipelineDefinition>> = {
  'full-quest': FULL_QUEST_PRESET,
  'quick-strike': QUICK_STRIKE_PRESET,
  'slayer-task': SLAYER_TASK_PRESET,
  'clue-trail': CLUE_TRAIL_PRESET,
  'review-only': REVIEW_ONLY_PRESET,
};

export function listBuiltinPresets(): PipelineDefinition[] {
  return Object.values(BUILTIN_PRESETS).map((preset) => structuredClone(preset));
}

export function getBuiltinPreset(id: BuiltinPresetId | string): PipelineDefinition | undefined {
  const preset = (BUILTIN_PRESETS as Record<string, PipelineDefinition | undefined>)[id];
  return preset ? structuredClone(preset) : undefined;
}

export function exportPresetYaml(id: BuiltinPresetId): string {
  const preset = BUILTIN_PRESETS[id];
  if (!preset) {
    throw new Error(`Unknown built-in preset: "${String(id)}"`);
  }
  return serializePipelineYaml(preset);
}

export function exportAllPresetsYaml(): Record<BuiltinPresetId, string> {
  return {
    'full-quest': serializePipelineYaml(FULL_QUEST_PRESET),
    'quick-strike': serializePipelineYaml(QUICK_STRIKE_PRESET),
    'slayer-task': serializePipelineYaml(SLAYER_TASK_PRESET),
    'clue-trail': serializePipelineYaml(CLUE_TRAIL_PRESET),
    'review-only': serializePipelineYaml(REVIEW_ONLY_PRESET),
  };
}

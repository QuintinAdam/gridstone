import type { IronmanMode, SkillProgress, SlayerTask } from './progression.js';
import type { ApprovalMode, RuntimeId } from './runtime.js';

export type WorktreeMode = 'git-worktree' | 'custom' | 'branch-only';

export type RunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'paused'
  | 'circuit_open'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type StageStatus =
  | 'pending'
  | 'skipped'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type EventKind =
  | 'log'
  | 'tool_call'
  | 'tool_result'
  | 'stage_state'
  | 'permission'
  | 'guardrail'
  | 'cost'
  | 'xp'
  | 'system';

export type EventLevel = 'debug' | 'info' | 'warn' | 'error';

export type PermissionCategory =
  | 'plan_approval'
  | 'tool_exec'
  | 'repo_config_trust'
  | 'pii_override'
  | 'pr_merge'
  | 'budget_override'
  | 'custom_gate';

export type PermissionStatus = 'pending' | 'approved' | 'denied' | 'expired';

export interface DiscoveredSkill {
  name: string;
  description: string;
  path: string;
}

export interface StackProfile {
  languages: string[];
  frameworks: string[];
  packageManager?: string;
  defaultBranch: string;
  proposedCommands: Record<string, string[]>;
  uiGlobs: string[];
  agentDocs: string[];
  designDocs: string[];
  skills: DiscoveredSkill[];
  toolchains: Record<string, string>;
  hasMakefile: boolean;
  makefileTargets: string[];
  hasJustfile?: boolean;
  justfileTargets?: string[];
  monorepo?: string[];
  binHelpers: string[];
  safetyRules: string[];
  detectedAt: number;
}

export interface RepoLocalConfig {
  $schema?: string;
  version?: number;
  displayName?: string;
  defaultPreset?: string;
  defaultBranch?: string;
  agentDocs?: string[];
  skillDirs?: string[];
  globs?: {
    frontend?: string[];
    backend?: string[];
    docsOnly?: string[];
    ui?: string[];
  };
  commands?: Record<string, string[]>;
  worktreeCommand?: string[];
  presets?: {
    custom?: string;
  };
  guardrails?: {
    driftCheck?: { enabled?: boolean; ignoreGlobs?: string[] };
    piiAudit?: { enabled?: boolean; extraPatterns?: string[] };
  };
}

export interface GlobalRepoEntry {
  id: string;
  name: string;
  path: string;
  defaultBranch?: string;
  runtime?: RuntimeId;
  model?: string;
  budgetUsd?: number;
  worktreeMode?: WorktreeMode;
  worktreeCommand?: string[];
  commands?: Record<string, string[]>;
  envAllowlist?: string[];
}

export interface NotificationHookConfig {
  argv: string[];
  timeoutMs?: number;
}

export interface GlobalReposConfig {
  $schema?: string;
  version: number;
  defaults: {
    runtime: RuntimeId;
    model?: string;
    preset: string;
    budgetUsd: number;
    worktreeRoot: string;
    notifications?: {
      desktop?: boolean;
      webPush?: boolean;
      hook?: NotificationHookConfig;
    };
  };
  repos: GlobalRepoEntry[];
}

export interface GridstoneSettings {
  version: number;
  theme: 'obsidian-stone' | 'parchment-light' | 'iron-slate' | 'high-contrast' | string;
  stealthMode: boolean;
  stealthTheme: string;
  stealthRecordLedger: boolean;
  ironmanMode: IronmanMode;
  dailyBudgetUsd: number;
  logRetentionDays: number;
  localOpenAiUrl?: string;
  ollamaHost?: string;
  enabledPlugins: Record<string, boolean>;
  notifications: {
    desktop: boolean;
    webPush: boolean;
    audioChimes: boolean;
  };
}

export interface RepoRecord {
  id: string;
  name: string;
  path: string;
  defaultBranch: string;
  stack: StackProfile;
  configOverride: Partial<GlobalRepoEntry>;
  trustedLocalHash: string | null;
  trustedAt: number | null;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PresetRecord {
  id: string;
  name: string;
  description: string;
  source: 'builtin' | 'global' | 'repo';
  repoId: string | null;
  definitionYaml: string;
  definitionHash: string;
  createdAt: number;
  updatedAt: number;
}

export interface BankPreset {
  id: string;
  name: string;
  description: string;
  repoId: string | null;
  runtime: RuntimeId;
  model: string | null;
  pipelinePresetId: string;
  skills: string[];
  worktreeMode: WorktreeMode;
  ironmanMode: IronmanMode;
  approvalMode: ApprovalMode;
  budgetUsd: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface RunRecord {
  id: string;
  repoId: string;
  presetId: string;
  title: string;
  prompt: string;
  status: RunStatus;
  ironmanMode: IronmanMode;
  branch: string | null;
  worktreePath: string | null;
  baseCommit: string | null;
  prNumber: number | null;
  prUrl: string | null;
  parentRunId: string | null;
  forkedCheckpointId: string | null;
  planMarkdown: string | null;
  runtimeDefault: RuntimeId;
  modelDefault: string | null;
  budgetUsd: number | null;
  totalCostUsd: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  errorSummary: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface StageRecord {
  id: string;
  runId: string;
  stageKey: string;
  label: string;
  lane: string;
  attempt: number;
  status: StageStatus;
  runtime: RuntimeId;
  model: string | null;
  sessionId: string | null;
  turnsUsed: number;
  costUsd: number;
  output: Record<string, unknown> | null;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface EventRecord {
  seq: number;
  runId: string | null;
  stageId: string | null;
  kind: EventKind;
  level: EventLevel;
  payload: Record<string, unknown>;
  ts: number;
}

export interface CheckpointRecord {
  id: string;
  runId: string;
  stageId: string | null;
  label: string;
  gitRef: string;
  gitTreeSha: string;
  gitCommitSha: string;
  runtime: RuntimeId | null;
  runtimeSessionId: string | null;
  diffStat: Record<string, unknown>;
  createdAt: number;
}

export interface PermissionRecord {
  id: string;
  runId: string | null;
  stageId: string | null;
  repoId: string | null;
  category: PermissionCategory;
  title: string;
  detail: Record<string, unknown>;
  status: PermissionStatus;
  decisionNote: string | null;
  decidedBy: string | null;
  expiresAt: number | null;
  createdAt: number;
  decidedAt: number | null;
}

export interface CostEntry {
  id: number;
  runId: string;
  stageId: string | null;
  repoId: string;
  runtime: RuntimeId;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  source: 'reported' | 'estimated' | 'quota' | 'local_free';
  pricingVersion: string;
  ts: number;
}

export interface PairingTokenRecord {
  id: string;
  deviceName: string;
  tokenHash: string;
  scope: 'mobile' | 'cli' | 'readonly';
  lastIp: string | null;
  lastUsedAt: number | null;
  expiresAt: number | null;
  revokedAt: number | null;
  createdAt: number;
}

export type WsClientMessage =
  | {
      type: 'resume';
      lastSeq: number;
      subscriptions?: { runIds?: string[]; global?: boolean };
    }
  | { type: 'pong'; ts: number };

export type WsServerMessage =
  | {
      type: 'snapshot';
      seq: number;
      runs: RunRecord[];
      pendingPermissions: PermissionRecord[];
      skills: SkillProgress[];
      activeSlayerTasks: SlayerTask[];
    }
  | {
      type: 'replay_batch';
      events: EventRecord[];
      toSeq: number;
    }
  | {
      type: 'event';
      event: EventRecord;
    }
  | { type: 'ping'; ts: number };

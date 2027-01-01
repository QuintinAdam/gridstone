import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { type CostSummary, buildCostSummary } from '../pricing/table.js';
import type {
  BankPreset,
  CheckpointRecord,
  CostEntry,
  EventKind,
  EventLevel,
  EventRecord,
  GlobalRepoEntry,
  PairingTokenRecord,
  PermissionCategory,
  PermissionRecord,
  PermissionStatus,
  PresetRecord,
  RepoRecord,
  RunRecord,
  RunStatus,
  StackProfile,
  StageRecord,
  StageStatus,
  WorktreeMode,
} from '../types/domain.js';
import type {
  CollectionCategory,
  CollectionRarity,
  IronmanMode,
  SkillId,
  SlayerDifficulty,
  SlayerStatus,
  SlayerTask,
  XpEvent,
} from '../types/progression.js';
import type { ApprovalMode, RuntimeId } from '../types/runtime.js';
import { runMigrations } from './migrations.js';

const IMMEDIATE_EVENT_KINDS = new Set<EventKind>([
  'stage_state',
  'permission',
  'guardrail',
  'cost',
  'xp',
  'system',
]);

const EVENT_FLUSH_INTERVAL_MS = 50;
const EVENT_FLUSH_BATCH_SIZE = 100;

export interface SkillXpRow {
  skillId: SkillId;
  xp: number;
  level: number;
  updatedAt: number;
}

export interface CollectionLogRow {
  itemId: string;
  category: CollectionCategory;
  name: string;
  rarity: CollectionRarity;
  unlockCount: number;
  firstUnlockedAt: number | null;
  lastUnlockedAt: number | null;
  evidenceRunId: string | null;
}

export interface PluginSettingRow {
  pluginId: string;
  enabled: boolean;
  settings: Record<string, unknown>;
  updatedAt: number;
}

export interface AppendEventInput {
  runId?: string | null;
  stageId?: string | null;
  kind: EventKind;
  level?: EventLevel;
  payload: Record<string, unknown>;
  ts?: number;
}

export interface AppendEventOptions {
  immediate?: boolean;
}

export interface RecordXpResult {
  inserted: boolean;
  id?: number;
  skillId: SkillId;
  totalXp: number;
  level: number;
  leveledUp: boolean;
}

export interface ListRunsFilter {
  repoId?: string;
  status?: RunStatus | readonly RunStatus[];
  limit?: number;
  offset?: number;
}

export interface ListPermissionsFilter {
  runId?: string;
  repoId?: string;
  status?: PermissionStatus | readonly PermissionStatus[];
  category?: PermissionCategory;
  limit?: number;
}

export interface ListCostEntriesFilter {
  runId?: string;
  repoId?: string;
  runtime?: RuntimeId;
  sinceTs?: number;
  untilTs?: number;
  limit?: number;
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseJsonArray<T = string>(raw: string | null | undefined): T[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function defaultStackProfile(defaultBranch = 'main'): StackProfile {
  return {
    languages: [],
    frameworks: [],
    defaultBranch,
    proposedCommands: {},
    uiGlobs: [],
    agentDocs: [],
    designDocs: [],
    skills: [],
    toolchains: {},
    hasMakefile: false,
    makefileTargets: [],
    binHelpers: [],
    safetyRules: [],
    detectedAt: 0,
  };
}

export class StateDb {
  readonly dbPath: string;
  private readonly db: DatabaseSync;
  private closed = false;
  private txDepth = 0;

  private pendingEvents: Array<{
    runId: string | null;
    stageId: string | null;
    kind: EventKind;
    level: EventLevel;
    payload: Record<string, unknown>;
    payloadJson: string;
    ts: number;
  }> = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly flushListeners = new Set<(events: EventRecord[]) => void>();
  private readonly insertEventStmt: StatementSync;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
    }

    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      try {
        fs.chmodSync(dbPath, 0o600);
      } catch {
        // Best-effort permission hardening.
      }
    }
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA auto_vacuum = INCREMENTAL;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -16000;
    `);

    runMigrations(this.db);

    this.insertEventStmt = this.db.prepare(
      `INSERT INTO events (run_id, stage_id, kind, level, payload_json, ts)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
  }

  getSchemaVersion(): number {
    const row = this.db.prepare('PRAGMA user_version').get() as
      | { user_version: number }
      | undefined;
    return row?.user_version ?? 0;
  }

  getJournalMode(): string {
    const row = this.db.prepare('PRAGMA journal_mode').get() as
      | { journal_mode: string }
      | undefined;
    return (row?.journal_mode ?? '').toLowerCase();
  }

  listTables(): string[] {
    const rows = this.db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
      )
      .all() as Array<{ name: string }>;
    return rows.map((r) => r.name);
  }

  transaction<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      const savepoint = `sp_${this.txDepth}`;
      this.db.exec(`SAVEPOINT ${savepoint}`);
      this.txDepth += 1;
      try {
        const result = fn();
        this.txDepth -= 1;
        this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (err) {
        this.txDepth -= 1;
        try {
          this.db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
        } catch {
          // Never mask the original error.
        }
        throw err;
      }
    }

    this.db.exec('BEGIN IMMEDIATE');
    this.txDepth = 1;
    try {
      const result = fn();
      this.txDepth = 0;
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.txDepth = 0;
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Never mask the original error.
      }
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // repos
  // ---------------------------------------------------------------------------

  upsertRepo(
    input: Omit<
      RepoRecord,
      'createdAt' | 'updatedAt' | 'trustedLocalHash' | 'trustedAt' | 'archived'
    > & {
      trustedLocalHash?: string | null;
      trustedAt?: number | null;
      archived?: boolean;
      createdAt?: number;
      updatedAt?: number;
    },
  ): RepoRecord {
    const now = Date.now();
    const createdAt = input.createdAt ?? now;
    const updatedAt = input.updatedAt ?? now;
    const hasTrustedLocalHash = input.trustedLocalHash !== undefined ? 1 : 0;
    const hasTrustedAt = input.trustedAt !== undefined ? 1 : 0;
    this.db
      .prepare(
        `INSERT INTO repos (
          id, name, path, default_branch, stack_json, config_override_json,
          trusted_local_hash, trusted_at, archived, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          path = excluded.path,
          default_branch = excluded.default_branch,
          stack_json = excluded.stack_json,
          config_override_json = excluded.config_override_json,
          trusted_local_hash = CASE WHEN ? = 1 THEN excluded.trusted_local_hash ELSE repos.trusted_local_hash END,
          trusted_at = CASE WHEN ? = 1 THEN excluded.trusted_at ELSE repos.trusted_at END,
          archived = excluded.archived,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.name,
        input.path,
        input.defaultBranch,
        JSON.stringify(input.stack),
        JSON.stringify(input.configOverride),
        input.trustedLocalHash ?? null,
        input.trustedAt ?? null,
        input.archived ? 1 : 0,
        createdAt,
        updatedAt,
        hasTrustedLocalHash,
        hasTrustedAt,
      );
    return this.getRepo(input.id)!;
  }

  getRepo(id: string): RepoRecord | null {
    const row = this.db.prepare('SELECT * FROM repos WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapRepoRow(row) : null;
  }

  getRepoByPath(canonicalPath: string): RepoRecord | null {
    const row = this.db.prepare('SELECT * FROM repos WHERE path = ?').get(canonicalPath) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapRepoRow(row) : null;
  }

  listRepos(includeArchived = false): RepoRecord[] {
    const sql = includeArchived
      ? 'SELECT * FROM repos ORDER BY name ASC'
      : 'SELECT * FROM repos WHERE archived = 0 ORDER BY name ASC';
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapRepoRow(row));
  }

  updateRepoTrust(
    id: string,
    trustedLocalHash: string | null,
    trustedAt: number | null = Date.now(),
  ): RepoRecord | null {
    this.db
      .prepare(
        'UPDATE repos SET trusted_local_hash = ?, trusted_at = ?, updated_at = ? WHERE id = ?',
      )
      .run(trustedLocalHash, trustedLocalHash ? trustedAt : null, Date.now(), id);
    return this.getRepo(id);
  }

  updateRepoStack(id: string, stack: StackProfile): RepoRecord | null {
    this.db
      .prepare('UPDATE repos SET stack_json = ?, default_branch = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(stack), stack.defaultBranch, Date.now(), id);
    return this.getRepo(id);
  }

  archiveRepo(id: string, archived: boolean): RepoRecord | null {
    this.db
      .prepare('UPDATE repos SET archived = ?, updated_at = ? WHERE id = ?')
      .run(archived ? 1 : 0, Date.now(), id);
    return this.getRepo(id);
  }

  deleteRepo(id: string): boolean {
    const res = this.db.prepare('DELETE FROM repos WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  private mapRepoRow(row: Record<string, unknown>): RepoRecord {
    const defaultBranch = String(row.default_branch ?? 'main');
    const parsedStack = parseJsonObject(row.stack_json as string);
    const stack: StackProfile =
      Object.keys(parsedStack).length > 0
        ? (parsedStack as unknown as StackProfile)
        : defaultStackProfile(defaultBranch);

    return {
      id: String(row.id),
      name: String(row.name),
      path: String(row.path),
      defaultBranch,
      stack,
      configOverride: parseJsonObject(
        row.config_override_json as string,
      ) as Partial<GlobalRepoEntry>,
      trustedLocalHash: (row.trusted_local_hash as string | null) ?? null,
      trustedAt: (row.trusted_at as number | null) ?? null,
      archived: Number(row.archived) === 1,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  // ---------------------------------------------------------------------------
  // presets
  // ---------------------------------------------------------------------------

  upsertPreset(
    input: Omit<PresetRecord, 'createdAt' | 'updatedAt'> & {
      createdAt?: number;
      updatedAt?: number;
    },
  ): PresetRecord {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO presets (
          id, name, description, source, repo_id, definition_yaml,
          definition_hash, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          source = excluded.source,
          repo_id = excluded.repo_id,
          definition_yaml = excluded.definition_yaml,
          definition_hash = excluded.definition_hash,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.name,
        input.description,
        input.source,
        input.repoId,
        input.definitionYaml,
        input.definitionHash,
        input.createdAt ?? now,
        input.updatedAt ?? now,
      );
    return this.getPreset(input.id)!;
  }

  getPreset(id: string): PresetRecord | null {
    const row = this.db.prepare('SELECT * FROM presets WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapPresetRow(row) : null;
  }

  listPresets(repoId?: string): PresetRecord[] {
    const rows = repoId
      ? (this.db
          .prepare(
            'SELECT * FROM presets WHERE repo_id IS NULL OR repo_id = ? ORDER BY source, name',
          )
          .all(repoId) as Array<Record<string, unknown>>)
      : (this.db.prepare('SELECT * FROM presets ORDER BY source, name').all() as Array<
          Record<string, unknown>
        >);
    return rows.map((r) => this.mapPresetRow(r));
  }

  deletePreset(id: string): boolean {
    const res = this.db.prepare('DELETE FROM presets WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  private mapPresetRow(row: Record<string, unknown>): PresetRecord {
    return {
      id: String(row.id),
      name: String(row.name),
      description: String(row.description ?? ''),
      source: row.source as PresetRecord['source'],
      repoId: (row.repo_id as string | null) ?? null,
      definitionYaml: String(row.definition_yaml),
      definitionHash: String(row.definition_hash),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  // ---------------------------------------------------------------------------
  // bank_presets
  // ---------------------------------------------------------------------------

  upsertBankPreset(
    input: Omit<BankPreset, 'createdAt' | 'updatedAt'> & { createdAt?: number; updatedAt?: number },
  ): BankPreset {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO bank_presets (
          id, name, description, repo_id, runtime, model, pipeline_preset_id,
          skills_json, worktree_mode, ironman_mode, approval_mode, budget_usd,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          repo_id = excluded.repo_id,
          runtime = excluded.runtime,
          model = excluded.model,
          pipeline_preset_id = excluded.pipeline_preset_id,
          skills_json = excluded.skills_json,
          worktree_mode = excluded.worktree_mode,
          ironman_mode = excluded.ironman_mode,
          approval_mode = excluded.approval_mode,
          budget_usd = excluded.budget_usd,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.name,
        input.description,
        input.repoId,
        input.runtime,
        input.model,
        input.pipelinePresetId,
        JSON.stringify(input.skills),
        input.worktreeMode,
        input.ironmanMode,
        input.approvalMode,
        input.budgetUsd,
        input.createdAt ?? now,
        input.updatedAt ?? now,
      );
    return this.getBankPreset(input.id)!;
  }

  getBankPreset(id: string): BankPreset | null {
    const row = this.db.prepare('SELECT * FROM bank_presets WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapBankPresetRow(row) : null;
  }

  listBankPresets(repoId?: string): BankPreset[] {
    const rows = repoId
      ? (this.db
          .prepare('SELECT * FROM bank_presets WHERE repo_id IS NULL OR repo_id = ? ORDER BY name')
          .all(repoId) as Array<Record<string, unknown>>)
      : (this.db.prepare('SELECT * FROM bank_presets ORDER BY name').all() as Array<
          Record<string, unknown>
        >);
    return rows.map((r) => this.mapBankPresetRow(r));
  }

  deleteBankPreset(id: string): boolean {
    const res = this.db.prepare('DELETE FROM bank_presets WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  private mapBankPresetRow(row: Record<string, unknown>): BankPreset {
    return {
      id: String(row.id),
      name: String(row.name),
      description: String(row.description ?? ''),
      repoId: (row.repo_id as string | null) ?? null,
      runtime: row.runtime as RuntimeId,
      model: (row.model as string | null) ?? null,
      pipelinePresetId: String(row.pipeline_preset_id),
      skills: parseJsonArray<string>(row.skills_json as string),
      worktreeMode: row.worktree_mode as WorktreeMode,
      ironmanMode: row.ironman_mode as IronmanMode,
      approvalMode: row.approval_mode as ApprovalMode,
      budgetUsd:
        row.budget_usd === null || row.budget_usd === undefined ? null : Number(row.budget_usd),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  // ---------------------------------------------------------------------------
  // runs
  // ---------------------------------------------------------------------------

  createRun(input: {
    id: string;
    repoId: string;
    presetId: string;
    title: string;
    prompt: string;
    status?: RunStatus;
    ironmanMode?: IronmanMode;
    branch?: string | null;
    worktreePath?: string | null;
    baseCommit?: string | null;
    prNumber?: number | null;
    prUrl?: string | null;
    parentRunId?: string | null;
    forkedCheckpointId?: string | null;
    planMarkdown?: string | null;
    runtimeDefault: RuntimeId;
    modelDefault?: string | null;
    budgetUsd?: number | null;
    startedAt?: number | null;
    finishedAt?: number | null;
    createdAt?: number;
    updatedAt?: number;
  }): RunRecord {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO runs (
          id, repo_id, preset_id, title, prompt, status, ironman_mode,
          branch, worktree_path, base_commit, pr_number, pr_url,
          parent_run_id, forked_checkpoint_id, plan_markdown,
          runtime_default, model_default, budget_usd,
          started_at, finished_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.repoId,
        input.presetId,
        input.title,
        input.prompt,
        input.status ?? 'queued',
        input.ironmanMode ?? 'none',
        input.branch ?? null,
        input.worktreePath ?? null,
        input.baseCommit ?? null,
        input.prNumber ?? null,
        input.prUrl ?? null,
        input.parentRunId ?? null,
        input.forkedCheckpointId ?? null,
        input.planMarkdown ?? null,
        input.runtimeDefault,
        input.modelDefault ?? null,
        input.budgetUsd ?? null,
        input.startedAt ?? null,
        input.finishedAt ?? null,
        input.createdAt ?? now,
        input.updatedAt ?? now,
      );
    return this.getRun(input.id)!;
  }

  getRun(id: string): RunRecord | null {
    const row = this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapRunRow(row) : null;
  }

  listRuns(filter: ListRunsFilter = {}): RunRecord[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];

    if (filter.repoId) {
      clauses.push('repo_id = ?');
      params.push(filter.repoId);
    }
    if (filter.status) {
      if (typeof filter.status === 'string') {
        clauses.push('status = ?');
        params.push(filter.status);
      } else {
        if (filter.status.length === 0) {
          return [];
        }
        clauses.push(`status IN (${filter.status.map(() => '?').join(', ')})`);
        params.push(...filter.status);
      }
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = filter.limit ?? 100;
    const offset = filter.offset ?? 0;
    params.push(limit, offset);

    const rows = this.db
      .prepare(`SELECT * FROM runs ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRunRow(r));
  }

  updateRun(
    id: string,
    patch: Partial<{
      title: string;
      status: RunStatus;
      branch: string | null;
      worktreePath: string | null;
      baseCommit: string | null;
      prNumber: number | null;
      prUrl: string | null;
      planMarkdown: string | null;
      modelDefault: string | null;
      budgetUsd: number | null;
      totalCostUsd: number;
      totalInputTokens: number;
      totalOutputTokens: number;
      errorSummary: string | null;
      startedAt: number | null;
      finishedAt: number | null;
    }>,
  ): RunRecord | null {
    const map: Record<string, string> = {
      title: 'title',
      status: 'status',
      branch: 'branch',
      worktreePath: 'worktree_path',
      baseCommit: 'base_commit',
      prNumber: 'pr_number',
      prUrl: 'pr_url',
      planMarkdown: 'plan_markdown',
      modelDefault: 'model_default',
      budgetUsd: 'budget_usd',
      totalCostUsd: 'total_cost_usd',
      totalInputTokens: 'total_input_tokens',
      totalOutputTokens: 'total_output_tokens',
      errorSummary: 'error_summary',
      startedAt: 'started_at',
      finishedAt: 'finished_at',
    };

    const sets: string[] = [];
    const params: SQLInputValue[] = [];
    for (const [key, value] of Object.entries(patch)) {
      const col = map[key];
      if (col && value !== undefined) {
        sets.push(`${col} = ?`);
        params.push(value as SQLInputValue);
      }
    }
    if (sets.length === 0) {
      return this.getRun(id);
    }

    sets.push('updated_at = ?');
    params.push(Date.now(), id);
    this.db.prepare(`UPDATE runs SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getRun(id);
  }

  deleteRun(id: string): boolean {
    const res = this.db.prepare('DELETE FROM runs WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  private mapRunRow(row: Record<string, unknown>): RunRecord {
    return {
      id: String(row.id),
      repoId: String(row.repo_id),
      presetId: String(row.preset_id),
      title: String(row.title),
      prompt: String(row.prompt),
      status: row.status as RunStatus,
      ironmanMode: row.ironman_mode as IronmanMode,
      branch: (row.branch as string | null) ?? null,
      worktreePath: (row.worktree_path as string | null) ?? null,
      baseCommit: (row.base_commit as string | null) ?? null,
      prNumber:
        row.pr_number === null || row.pr_number === undefined ? null : Number(row.pr_number),
      prUrl: (row.pr_url as string | null) ?? null,
      parentRunId: (row.parent_run_id as string | null) ?? null,
      forkedCheckpointId: (row.forked_checkpoint_id as string | null) ?? null,
      planMarkdown: (row.plan_markdown as string | null) ?? null,
      runtimeDefault: row.runtime_default as RuntimeId,
      modelDefault: (row.model_default as string | null) ?? null,
      budgetUsd:
        row.budget_usd === null || row.budget_usd === undefined ? null : Number(row.budget_usd),
      totalCostUsd: Number(row.total_cost_usd ?? 0),
      totalInputTokens: Number(row.total_input_tokens ?? 0),
      totalOutputTokens: Number(row.total_output_tokens ?? 0),
      errorSummary: (row.error_summary as string | null) ?? null,
      startedAt:
        row.started_at === null || row.started_at === undefined ? null : Number(row.started_at),
      finishedAt:
        row.finished_at === null || row.finished_at === undefined ? null : Number(row.finished_at),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  // ---------------------------------------------------------------------------
  // stages
  // ---------------------------------------------------------------------------

  createStage(input: {
    id: string;
    runId: string;
    stageKey: string;
    label: string;
    lane?: string;
    attempt?: number;
    status?: StageStatus;
    runtime: RuntimeId;
    model?: string | null;
    sessionId?: string | null;
    turnsUsed?: number;
    costUsd?: number;
    output?: Record<string, unknown> | null;
    startedAt?: number | null;
    finishedAt?: number | null;
  }): StageRecord {
    this.db
      .prepare(
        `INSERT INTO stages (
          id, run_id, stage_key, label, lane, attempt, status, runtime,
          model, session_id, turns_used, cost_usd, output_json, started_at, finished_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.runId,
        input.stageKey,
        input.label,
        input.lane ?? 'main',
        input.attempt ?? 1,
        input.status ?? 'pending',
        input.runtime,
        input.model ?? null,
        input.sessionId ?? null,
        input.turnsUsed ?? 0,
        input.costUsd ?? 0,
        input.output ? JSON.stringify(input.output) : null,
        input.startedAt ?? null,
        input.finishedAt ?? null,
      );
    return this.getStage(input.id)!;
  }

  getStage(id: string): StageRecord | null {
    const row = this.db.prepare('SELECT * FROM stages WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapStageRow(row) : null;
  }

  listStagesForRun(runId: string): StageRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM stages WHERE run_id = ? ORDER BY rowid ASC')
      .all(runId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapStageRow(r));
  }

  updateStage(
    id: string,
    patch: Partial<{
      status: StageStatus;
      model: string | null;
      sessionId: string | null;
      turnsUsed: number;
      costUsd: number;
      output: Record<string, unknown> | null;
      startedAt: number | null;
      finishedAt: number | null;
    }>,
  ): StageRecord | null {
    const sets: string[] = [];
    const params: SQLInputValue[] = [];
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.model !== undefined) {
      sets.push('model = ?');
      params.push(patch.model);
    }
    if (patch.sessionId !== undefined) {
      sets.push('session_id = ?');
      params.push(patch.sessionId);
    }
    if (patch.turnsUsed !== undefined) {
      sets.push('turns_used = ?');
      params.push(patch.turnsUsed);
    }
    if (patch.costUsd !== undefined) {
      sets.push('cost_usd = ?');
      params.push(patch.costUsd);
    }
    if (patch.output !== undefined) {
      sets.push('output_json = ?');
      params.push(patch.output ? JSON.stringify(patch.output) : null);
    }
    if (patch.startedAt !== undefined) {
      sets.push('started_at = ?');
      params.push(patch.startedAt);
    }
    if (patch.finishedAt !== undefined) {
      sets.push('finished_at = ?');
      params.push(patch.finishedAt);
    }

    if (sets.length === 0) {
      return this.getStage(id);
    }

    params.push(id);
    this.db.prepare(`UPDATE stages SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getStage(id);
  }

  private mapStageRow(row: Record<string, unknown>): StageRecord {
    return {
      id: String(row.id),
      runId: String(row.run_id),
      stageKey: String(row.stage_key),
      label: String(row.label),
      lane: String(row.lane ?? 'main'),
      attempt: Number(row.attempt ?? 1),
      status: row.status as StageStatus,
      runtime: row.runtime as RuntimeId,
      model: (row.model as string | null) ?? null,
      sessionId: (row.session_id as string | null) ?? null,
      turnsUsed: Number(row.turns_used ?? 0),
      costUsd: Number(row.cost_usd ?? 0),
      output: row.output_json ? parseJsonObject(row.output_json as string) : null,
      startedAt:
        row.started_at === null || row.started_at === undefined ? null : Number(row.started_at),
      finishedAt:
        row.finished_at === null || row.finished_at === undefined ? null : Number(row.finished_at),
    };
  }

  // ---------------------------------------------------------------------------
  // events (50 ms micro-batched flusher)
  // ---------------------------------------------------------------------------

  onEventsFlushed(listener: (events: EventRecord[]) => void): () => void {
    this.flushListeners.add(listener);
    return () => {
      this.flushListeners.delete(listener);
    };
  }

  getPendingEventCount(): number {
    return this.pendingEvents.length;
  }

  /**
   * Buffers an event for micro-batched commit (50 ms or 100 events).
   * Flushes immediately when `options.immediate` is true or `kind` is a
   * state-transition event (`stage_state`, `permission`, `guardrail`, `cost`, `xp`, `system`).
   * Returns the assigned `seq` if flushed immediately, otherwise `null`.
   */
  appendEvent(input: AppendEventInput, options: AppendEventOptions = {}): number | null {
    if (this.closed) {
      return null;
    }
    const entry = {
      runId: input.runId ?? null,
      stageId: input.stageId ?? null,
      kind: input.kind,
      level: input.level ?? 'info',
      payload: input.payload,
      payloadJson: JSON.stringify(input.payload),
      ts: input.ts ?? Date.now(),
    };
    this.pendingEvents.push(entry);

    const shouldFlushNow =
      options.immediate === true ||
      IMMEDIATE_EVENT_KINDS.has(input.kind) ||
      this.pendingEvents.length >= EVENT_FLUSH_BATCH_SIZE;

    if (shouldFlushNow) {
      const flushed = this.flushEvents();
      const last = flushed[flushed.length - 1];
      return last ? last.seq : null;
    }

    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        try {
          this.flushEvents();
        } catch {
          // Never crash the host process from a background timer flush.
        }
      }, EVENT_FLUSH_INTERVAL_MS);
      this.flushTimer.unref();
    }

    return null;
  }

  flushEvents(): EventRecord[] {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.closed || this.pendingEvents.length === 0) {
      return [];
    }

    const batchCount = this.pendingEvents.length;
    const batch = this.pendingEvents.slice(0, batchCount);
    let flushed: EventRecord[];

    try {
      flushed = this.transaction(() => {
        const records: EventRecord[] = [];
        for (const item of batch) {
          const res = this.insertEventStmt.run(
            item.runId,
            item.stageId,
            item.kind,
            item.level,
            item.payloadJson,
            item.ts,
          );
          records.push({
            seq: Number(res.lastInsertRowid),
            runId: item.runId,
            stageId: item.stageId,
            kind: item.kind,
            level: item.level,
            payload: item.payload,
            ts: item.ts,
          });
        }
        return records;
      });
      this.pendingEvents.splice(0, batchCount);
    } catch (err) {
      if (!/FOREIGN KEY constraint failed/i.test(String((err as Error)?.message ?? err))) {
        throw err;
      }
      // Isolate bad foreign-key rows so valid events in the batch still commit.
      flushed = this.transaction(() => {
        const records: EventRecord[] = [];
        for (const item of batch) {
          try {
            const res = this.insertEventStmt.run(
              item.runId,
              item.stageId,
              item.kind,
              item.level,
              item.payloadJson,
              item.ts,
            );
            records.push({
              seq: Number(res.lastInsertRowid),
              runId: item.runId,
              stageId: item.stageId,
              kind: item.kind,
              level: item.level,
              payload: item.payload,
              ts: item.ts,
            });
          } catch (rowErr) {
            if (
              !/FOREIGN KEY constraint failed/i.test(String((rowErr as Error)?.message ?? rowErr))
            ) {
              throw rowErr;
            }
          }
        }
        return records;
      });
      this.pendingEvents.splice(0, batchCount);
    }

    if (flushed.length > 0 && this.flushListeners.size > 0) {
      for (const listener of this.flushListeners) {
        try {
          listener(flushed);
        } catch {
          // Listeners must not break DB flushing.
        }
      }
    }

    return flushed;
  }

  getEventsAfter(seq: number, limit = 500, runId?: string): EventRecord[] {
    const rows = runId
      ? (this.db
          .prepare('SELECT * FROM events WHERE seq > ? AND run_id = ? ORDER BY seq ASC LIMIT ?')
          .all(seq, runId, limit) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM events WHERE seq > ? ORDER BY seq ASC LIMIT ?')
          .all(seq, limit) as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapEventRow(r));
  }

  getLatestSeq(): number {
    const row = this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM events').get() as {
      max_seq: number;
    };
    return Number(row.max_seq ?? 0);
  }

  private mapEventRow(row: Record<string, unknown>): EventRecord {
    return {
      seq: Number(row.seq),
      runId: (row.run_id as string | null) ?? null,
      stageId: (row.stage_id as string | null) ?? null,
      kind: row.kind as EventKind,
      level: row.level as EventLevel,
      payload: parseJsonObject(row.payload_json as string),
      ts: Number(row.ts),
    };
  }

  // ---------------------------------------------------------------------------
  // checkpoints
  // ---------------------------------------------------------------------------

  createCheckpoint(input: {
    id: string;
    runId: string;
    stageId?: string | null;
    label: string;
    gitRef: string;
    gitTreeSha: string;
    gitCommitSha: string;
    runtime?: RuntimeId | null;
    runtimeSessionId?: string | null;
    diffStat?: Record<string, unknown>;
    createdAt?: number;
  }): CheckpointRecord {
    this.db
      .prepare(
        `INSERT INTO checkpoints (
          id, run_id, stage_id, label, git_ref, git_tree_sha, git_commit_sha,
          runtime, runtime_session_id, diff_stat_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.runId,
        input.stageId ?? null,
        input.label,
        input.gitRef,
        input.gitTreeSha,
        input.gitCommitSha,
        input.runtime ?? null,
        input.runtimeSessionId ?? null,
        JSON.stringify(input.diffStat ?? {}),
        input.createdAt ?? Date.now(),
      );
    return this.getCheckpoint(input.id)!;
  }

  getCheckpoint(id: string): CheckpointRecord | null {
    const row = this.db.prepare('SELECT * FROM checkpoints WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapCheckpointRow(row) : null;
  }

  listCheckpointsForRun(runId: string): CheckpointRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM checkpoints WHERE run_id = ? ORDER BY created_at DESC')
      .all(runId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCheckpointRow(r));
  }

  deleteCheckpoint(id: string): boolean {
    const res = this.db.prepare('DELETE FROM checkpoints WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  private mapCheckpointRow(row: Record<string, unknown>): CheckpointRecord {
    return {
      id: String(row.id),
      runId: String(row.run_id),
      stageId: (row.stage_id as string | null) ?? null,
      label: String(row.label),
      gitRef: String(row.git_ref),
      gitTreeSha: String(row.git_tree_sha),
      gitCommitSha: String(row.git_commit_sha),
      runtime: (row.runtime as RuntimeId | null) ?? null,
      runtimeSessionId: (row.runtime_session_id as string | null) ?? null,
      diffStat: parseJsonObject(row.diff_stat_json as string),
      createdAt: Number(row.created_at),
    };
  }

  // ---------------------------------------------------------------------------
  // permissions
  // ---------------------------------------------------------------------------

  createPermission(input: {
    id: string;
    runId?: string | null;
    stageId?: string | null;
    repoId?: string | null;
    category: PermissionCategory;
    title: string;
    detail: Record<string, unknown>;
    status?: PermissionStatus;
    expiresAt?: number | null;
    createdAt?: number;
  }): PermissionRecord {
    this.db
      .prepare(
        `INSERT INTO permissions (
          id, run_id, stage_id, repo_id, category, title, detail_json,
          status, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.runId ?? null,
        input.stageId ?? null,
        input.repoId ?? null,
        input.category,
        input.title,
        JSON.stringify(input.detail),
        input.status ?? 'pending',
        input.expiresAt ?? null,
        input.createdAt ?? Date.now(),
      );
    return this.getPermission(input.id)!;
  }

  getPermission(id: string): PermissionRecord | null {
    const row = this.db.prepare('SELECT * FROM permissions WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapPermissionRow(row) : null;
  }

  listPermissions(filter: ListPermissionsFilter = {}): PermissionRecord[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];

    if (filter.runId) {
      clauses.push('run_id = ?');
      params.push(filter.runId);
    }
    if (filter.repoId) {
      clauses.push('repo_id = ?');
      params.push(filter.repoId);
    }
    if (filter.category) {
      clauses.push('category = ?');
      params.push(filter.category);
    }
    if (filter.status) {
      if (typeof filter.status === 'string') {
        clauses.push('status = ?');
        params.push(filter.status);
      } else {
        if (filter.status.length === 0) {
          return [];
        }
        clauses.push(`status IN (${filter.status.map(() => '?').join(', ')})`);
        params.push(...filter.status);
      }
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(filter.limit ?? 200);
    const rows = this.db
      .prepare(`SELECT * FROM permissions ${where} ORDER BY created_at ASC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapPermissionRow(r));
  }

  decidePermission(
    id: string,
    status: Exclude<PermissionStatus, 'pending'>,
    decisionNote?: string | null,
    decidedBy?: string | null,
  ): PermissionRecord | null {
    this.db
      .prepare(
        `UPDATE permissions
         SET status = ?, decision_note = ?, decided_by = ?, decided_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(status, decisionNote ?? null, decidedBy ?? null, Date.now(), id);
    return this.getPermission(id);
  }

  expirePendingPermissions(now = Date.now()): number {
    const res = this.db
      .prepare(
        `UPDATE permissions
         SET status = 'expired', decided_at = ?
         WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= ?`,
      )
      .run(now, now);
    return Number(res.changes);
  }

  private mapPermissionRow(row: Record<string, unknown>): PermissionRecord {
    return {
      id: String(row.id),
      runId: (row.run_id as string | null) ?? null,
      stageId: (row.stage_id as string | null) ?? null,
      repoId: (row.repo_id as string | null) ?? null,
      category: row.category as PermissionCategory,
      title: String(row.title),
      detail: parseJsonObject(row.detail_json as string),
      status: row.status as PermissionStatus,
      decisionNote: (row.decision_note as string | null) ?? null,
      decidedBy: (row.decided_by as string | null) ?? null,
      expiresAt:
        row.expires_at === null || row.expires_at === undefined ? null : Number(row.expires_at),
      createdAt: Number(row.created_at),
      decidedAt:
        row.decided_at === null || row.decided_at === undefined ? null : Number(row.decided_at),
    };
  }

  // ---------------------------------------------------------------------------
  // cost_entries
  // ---------------------------------------------------------------------------

  recordCostEntry(input: Omit<CostEntry, 'id' | 'ts'> & { ts?: number }): CostEntry {
    const ts = input.ts ?? Date.now();
    return this.transaction(() => {
      const res = this.db
        .prepare(
          `INSERT INTO cost_entries (
            run_id, stage_id, repo_id, runtime, model, input_tokens, output_tokens,
            cache_read_tokens, cache_write_tokens, cost_usd, source, pricing_version, ts
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.runId,
          input.stageId,
          input.repoId,
          input.runtime,
          input.model,
          input.inputTokens,
          input.outputTokens,
          input.cacheReadTokens,
          input.cacheWriteTokens,
          input.costUsd,
          input.source,
          input.pricingVersion,
          ts,
        );

      this.db
        .prepare(
          `UPDATE runs
           SET total_cost_usd = ROUND(total_cost_usd + ?, 8),
               total_input_tokens = total_input_tokens + ?,
               total_output_tokens = total_output_tokens + ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(input.costUsd, input.inputTokens, input.outputTokens, Date.now(), input.runId);

      if (input.stageId) {
        this.db
          .prepare('UPDATE stages SET cost_usd = ROUND(cost_usd + ?, 8) WHERE id = ?')
          .run(input.costUsd, input.stageId);
      }

      return {
        ...input,
        id: Number(res.lastInsertRowid),
        ts,
      };
    });
  }

  listCostEntries(filter: ListCostEntriesFilter = {}): CostEntry[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];

    if (filter.runId) {
      clauses.push('run_id = ?');
      params.push(filter.runId);
    }
    if (filter.repoId) {
      clauses.push('repo_id = ?');
      params.push(filter.repoId);
    }
    if (filter.runtime) {
      clauses.push('runtime = ?');
      params.push(filter.runtime);
    }
    if (filter.sinceTs !== undefined) {
      clauses.push('ts >= ?');
      params.push(filter.sinceTs);
    }
    if (filter.untilTs !== undefined) {
      clauses.push('ts <= ?');
      params.push(filter.untilTs);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limitSql = filter.limit !== undefined ? 'LIMIT ?' : '';
    if (filter.limit !== undefined) {
      params.push(filter.limit);
    }

    const rows = this.db
      .prepare(`SELECT * FROM cost_entries ${where} ORDER BY ts DESC ${limitSql}`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCostEntryRow(r));
  }

  summarizeCosts(filter: Omit<ListCostEntriesFilter, 'limit'> = {}): CostSummary {
    const entries = this.listCostEntries(filter);
    return buildCostSummary(entries);
  }

  private mapCostEntryRow(row: Record<string, unknown>): CostEntry {
    return {
      id: Number(row.id),
      runId: String(row.run_id),
      stageId: (row.stage_id as string | null) ?? null,
      repoId: String(row.repo_id),
      runtime: row.runtime as RuntimeId,
      model: String(row.model),
      inputTokens: Number(row.input_tokens ?? 0),
      outputTokens: Number(row.output_tokens ?? 0),
      cacheReadTokens: Number(row.cache_read_tokens ?? 0),
      cacheWriteTokens: Number(row.cache_write_tokens ?? 0),
      costUsd: Number(row.cost_usd ?? 0),
      source: row.source as CostEntry['source'],
      pricingVersion: String(row.pricing_version ?? 'v1'),
      ts: Number(row.ts),
    };
  }

  // ---------------------------------------------------------------------------
  // skills_xp & xp_events
  // ---------------------------------------------------------------------------

  getSkillXp(skillId: SkillId): SkillXpRow | null {
    const row = this.db.prepare('SELECT * FROM skills_xp WHERE skill_id = ?').get(skillId) as
      | Record<string, unknown>
      | undefined;
    return row
      ? {
          skillId: row.skill_id as SkillId,
          xp: Number(row.xp),
          level: Number(row.level),
          updatedAt: Number(row.updated_at),
        }
      : null;
  }

  listSkillsXp(): SkillXpRow[] {
    const rows = this.db.prepare('SELECT * FROM skills_xp ORDER BY skill_id ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((row) => ({
      skillId: row.skill_id as SkillId,
      xp: Number(row.xp),
      level: Number(row.level),
      updatedAt: Number(row.updated_at),
    }));
  }

  setSkillXp(skillId: SkillId, xp: number, level: number, updatedAt = Date.now()): SkillXpRow {
    this.db
      .prepare('UPDATE skills_xp SET xp = ?, level = ?, updated_at = ? WHERE skill_id = ?')
      .run(xp, level, updatedAt, skillId);
    return this.getSkillXp(skillId)!;
  }

  /**
   * Idempotently inserts an XP event using `ON CONFLICT(dedupe_key) DO NOTHING`.
   * Only increments `skills_xp` when the event is genuinely new.
   */
  recordXpEvent(
    event: Omit<XpEvent, 'id' | 'leveledUp' | 'newLevel'>,
    levelForXp?: (totalXp: number) => number,
  ): RecordXpResult {
    return this.transaction(() => {
      const res = this.db
        .prepare(
          `INSERT INTO xp_events (
            skill_id, run_id, repo_id, delta_xp, reason, dedupe_key,
            evidence_type, evidence_ref, meta_json, ts
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(dedupe_key) DO NOTHING`,
        )
        .run(
          event.skillId,
          event.runId,
          event.repoId,
          event.deltaXp,
          event.reason,
          event.dedupeKey,
          event.evidenceType,
          event.evidenceRef,
          JSON.stringify(event.meta ?? {}),
          event.ts,
        );

      const current = this.getSkillXp(event.skillId);
      if (!current) {
        throw new Error(`Unknown skill_id: ${event.skillId}`);
      }

      if (Number(res.changes) === 0) {
        return {
          inserted: false,
          skillId: event.skillId,
          totalXp: current.xp,
          level: current.level,
          leveledUp: false,
        };
      }

      const newXp = current.xp + event.deltaXp;
      const newLevel = levelForXp ? Math.max(1, Math.min(99, levelForXp(newXp))) : current.level;
      this.db
        .prepare('UPDATE skills_xp SET xp = ?, level = ?, updated_at = ? WHERE skill_id = ?')
        .run(newXp, newLevel, event.ts, event.skillId);

      return {
        inserted: true,
        id: Number(res.lastInsertRowid),
        skillId: event.skillId,
        totalXp: newXp,
        level: newLevel,
        leveledUp: newLevel > current.level,
      };
    });
  }

  listXpEvents(filter: { limit?: number; skillId?: SkillId; runId?: string } = {}): XpEvent[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter.skillId) {
      clauses.push('skill_id = ?');
      params.push(filter.skillId);
    }
    if (filter.runId) {
      clauses.push('run_id = ?');
      params.push(filter.runId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(filter.limit ?? 100);
    const rows = this.db
      .prepare(`SELECT * FROM xp_events ${where} ORDER BY ts DESC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: Number(row.id),
      skillId: row.skill_id as SkillId,
      runId: (row.run_id as string | null) ?? null,
      repoId: (row.repo_id as string | null) ?? null,
      deltaXp: Number(row.delta_xp),
      reason: String(row.reason),
      dedupeKey: String(row.dedupe_key),
      evidenceType: row.evidence_type as XpEvent['evidenceType'],
      evidenceRef: String(row.evidence_ref),
      meta: parseJsonObject(row.meta_json as string),
      ts: Number(row.ts),
    }));
  }

  // ---------------------------------------------------------------------------
  // collection_log
  // ---------------------------------------------------------------------------

  upsertCollectionItem(input: {
    itemId: string;
    category: CollectionCategory;
    name: string;
    rarity: CollectionRarity;
    unlockCount?: number;
    firstUnlockedAt?: number | null;
    lastUnlockedAt?: number | null;
    evidenceRunId?: string | null;
  }): CollectionLogRow {
    this.db
      .prepare(
        `INSERT INTO collection_log (
          item_id, category, name, rarity, unlock_count,
          first_unlocked_at, last_unlocked_at, evidence_run_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(item_id) DO UPDATE SET
          category = excluded.category,
          name = excluded.name,
          rarity = excluded.rarity,
          unlock_count = excluded.unlock_count,
          first_unlocked_at = COALESCE(collection_log.first_unlocked_at, excluded.first_unlocked_at),
          last_unlocked_at = excluded.last_unlocked_at,
          evidence_run_id = excluded.evidence_run_id`,
      )
      .run(
        input.itemId,
        input.category,
        input.name,
        input.rarity,
        input.unlockCount ?? 0,
        input.firstUnlockedAt ?? null,
        input.lastUnlockedAt ?? null,
        input.evidenceRunId ?? null,
      );
    return this.getCollectionItem(input.itemId)!;
  }

  unlockCollectionItem(
    itemId: string,
    meta: { category: CollectionCategory; name: string; rarity: CollectionRarity },
    evidenceRunId: string | null = null,
    ts = Date.now(),
  ): CollectionLogRow {
    this.db
      .prepare(
        `INSERT INTO collection_log (
          item_id, category, name, rarity, unlock_count,
          first_unlocked_at, last_unlocked_at, evidence_run_id
        ) VALUES (?, ?, ?, ?, 1, ?, ?, ?)
        ON CONFLICT(item_id) DO UPDATE SET
          unlock_count = collection_log.unlock_count + 1,
          first_unlocked_at = COALESCE(collection_log.first_unlocked_at, excluded.first_unlocked_at),
          last_unlocked_at = excluded.last_unlocked_at,
          evidence_run_id = COALESCE(excluded.evidence_run_id, collection_log.evidence_run_id)`,
      )
      .run(itemId, meta.category, meta.name, meta.rarity, ts, ts, evidenceRunId);
    return this.getCollectionItem(itemId)!;
  }

  getCollectionItem(itemId: string): CollectionLogRow | null {
    const row = this.db.prepare('SELECT * FROM collection_log WHERE item_id = ?').get(itemId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapCollectionRow(row) : null;
  }

  listCollectionLog(): CollectionLogRow[] {
    const rows = this.db
      .prepare('SELECT * FROM collection_log ORDER BY category ASC, name ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCollectionRow(r));
  }

  private mapCollectionRow(row: Record<string, unknown>): CollectionLogRow {
    return {
      itemId: String(row.item_id),
      category: row.category as CollectionCategory,
      name: String(row.name),
      rarity: row.rarity as CollectionRarity,
      unlockCount: Number(row.unlock_count ?? 0),
      firstUnlockedAt:
        row.first_unlocked_at === null || row.first_unlocked_at === undefined
          ? null
          : Number(row.first_unlocked_at),
      lastUnlockedAt:
        row.last_unlocked_at === null || row.last_unlocked_at === undefined
          ? null
          : Number(row.last_unlocked_at),
      evidenceRunId: (row.evidence_run_id as string | null) ?? null,
    };
  }

  // ---------------------------------------------------------------------------
  // slayer_tasks
  // ---------------------------------------------------------------------------

  createSlayerTask(input: {
    id: string;
    repoId: string;
    title: string;
    sourceRef?: string | null;
    difficulty: SlayerDifficulty;
    targetCount?: number;
    progressCount?: number;
    rewardXp?: number;
    status?: SlayerStatus;
    runId?: string | null;
    createdAt?: number;
    completedAt?: number | null;
  }): SlayerTask {
    this.db
      .prepare(
        `INSERT INTO slayer_tasks (
          id, repo_id, title, source_ref, difficulty, target_count,
          progress_count, reward_xp, status, run_id, created_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.repoId,
        input.title,
        input.sourceRef ?? null,
        input.difficulty,
        input.targetCount ?? 1,
        input.progressCount ?? 0,
        input.rewardXp ?? 400,
        input.status ?? 'offered',
        input.runId ?? null,
        input.createdAt ?? Date.now(),
        input.completedAt ?? null,
      );
    return this.getSlayerTask(input.id)!;
  }

  getSlayerTask(id: string): SlayerTask | null {
    const row = this.db.prepare('SELECT * FROM slayer_tasks WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapSlayerRow(row) : null;
  }

  listSlayerTasks(status?: SlayerStatus | readonly SlayerStatus[]): SlayerTask[] {
    if (!status) {
      const rows = this.db
        .prepare('SELECT * FROM slayer_tasks ORDER BY created_at DESC')
        .all() as Array<Record<string, unknown>>;
      return rows.map((r) => this.mapSlayerRow(r));
    }
    if (typeof status === 'string') {
      const rows = this.db
        .prepare('SELECT * FROM slayer_tasks WHERE status = ? ORDER BY created_at DESC')
        .all(status) as Array<Record<string, unknown>>;
      return rows.map((r) => this.mapSlayerRow(r));
    }
    if (status.length === 0) {
      return [];
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM slayer_tasks WHERE status IN (${status.map(() => '?').join(', ')}) ORDER BY created_at DESC`,
      )
      .all(...status) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapSlayerRow(r));
  }

  updateSlayerTask(
    id: string,
    patch: Partial<{
      progressCount: number;
      status: SlayerStatus;
      runId: string | null;
      completedAt: number | null;
    }>,
  ): SlayerTask | null {
    const sets: string[] = [];
    const params: SQLInputValue[] = [];
    if (patch.progressCount !== undefined) {
      sets.push('progress_count = ?');
      params.push(patch.progressCount);
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.runId !== undefined) {
      sets.push('run_id = ?');
      params.push(patch.runId);
    }
    if (patch.completedAt !== undefined) {
      sets.push('completed_at = ?');
      params.push(patch.completedAt);
    }
    if (sets.length === 0) {
      return this.getSlayerTask(id);
    }
    params.push(id);
    this.db.prepare(`UPDATE slayer_tasks SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getSlayerTask(id);
  }

  deleteSlayerTask(id: string): boolean {
    const res = this.db.prepare('DELETE FROM slayer_tasks WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  private mapSlayerRow(row: Record<string, unknown>): SlayerTask {
    return {
      id: String(row.id),
      repoId: String(row.repo_id),
      title: String(row.title),
      sourceRef: (row.source_ref as string | null) ?? null,
      difficulty: row.difficulty as SlayerDifficulty,
      targetCount: Number(row.target_count ?? 1),
      progressCount: Number(row.progress_count ?? 0),
      rewardXp: Number(row.reward_xp ?? 400),
      status: row.status as SlayerStatus,
      runId: (row.run_id as string | null) ?? null,
      createdAt: Number(row.created_at),
      completedAt:
        row.completed_at === null || row.completed_at === undefined
          ? null
          : Number(row.completed_at),
    };
  }

  // ---------------------------------------------------------------------------
  // plugin_settings
  // ---------------------------------------------------------------------------

  getPluginSettings(pluginId: string): PluginSettingRow | null {
    const row = this.db
      .prepare('SELECT * FROM plugin_settings WHERE plugin_id = ?')
      .get(pluginId) as Record<string, unknown> | undefined;
    return row ? this.mapPluginSettingRow(row) : null;
  }

  setPluginSettings(
    pluginId: string,
    enabled: boolean,
    settings: Record<string, unknown> = {},
    updatedAt = Date.now(),
  ): PluginSettingRow {
    this.db
      .prepare(
        `INSERT INTO plugin_settings (plugin_id, enabled, settings_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(plugin_id) DO UPDATE SET
           enabled = excluded.enabled,
           settings_json = excluded.settings_json,
           updated_at = excluded.updated_at`,
      )
      .run(pluginId, enabled ? 1 : 0, JSON.stringify(settings), updatedAt);
    return this.getPluginSettings(pluginId)!;
  }

  listPluginSettings(): PluginSettingRow[] {
    const rows = this.db
      .prepare('SELECT * FROM plugin_settings ORDER BY plugin_id ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapPluginSettingRow(r));
  }

  private mapPluginSettingRow(row: Record<string, unknown>): PluginSettingRow {
    return {
      pluginId: String(row.plugin_id),
      enabled: Number(row.enabled) === 1,
      settings: parseJsonObject(row.settings_json as string),
      updatedAt: Number(row.updated_at),
    };
  }

  // ---------------------------------------------------------------------------
  // pairing_tokens
  // ---------------------------------------------------------------------------

  createPairingToken(input: {
    id: string;
    deviceName: string;
    tokenHash: string;
    scope?: PairingTokenRecord['scope'];
    lastIp?: string | null;
    expiresAt?: number | null;
    createdAt?: number;
  }): PairingTokenRecord {
    this.db
      .prepare(
        `INSERT INTO pairing_tokens (
          id, device_name, token_hash, scope, last_ip, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.deviceName,
        input.tokenHash,
        input.scope ?? 'mobile',
        input.lastIp ?? null,
        input.expiresAt ?? null,
        input.createdAt ?? Date.now(),
      );
    return this.getPairingTokenByHash(input.tokenHash)!;
  }

  getPairingTokenByHash(tokenHash: string): PairingTokenRecord | null {
    const row = this.db
      .prepare('SELECT * FROM pairing_tokens WHERE token_hash = ?')
      .get(tokenHash) as Record<string, unknown> | undefined;
    return row ? this.mapPairingTokenRow(row) : null;
  }

  listPairingTokens(includeRevoked = false): PairingTokenRecord[] {
    const sql = includeRevoked
      ? 'SELECT * FROM pairing_tokens ORDER BY created_at DESC'
      : 'SELECT * FROM pairing_tokens WHERE revoked_at IS NULL ORDER BY created_at DESC';
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapPairingTokenRow(r));
  }

  touchPairingToken(id: string, lastIp?: string | null, ts = Date.now()): void {
    this.db
      .prepare(
        'UPDATE pairing_tokens SET last_used_at = ?, last_ip = COALESCE(?, last_ip) WHERE id = ?',
      )
      .run(ts, lastIp ?? null, id);
  }

  revokePairingToken(id: string, ts = Date.now()): boolean {
    const res = this.db
      .prepare('UPDATE pairing_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(ts, id);
    return Number(res.changes) > 0;
  }

  deletePairingToken(id: string): boolean {
    const res = this.db.prepare('DELETE FROM pairing_tokens WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  private mapPairingTokenRow(row: Record<string, unknown>): PairingTokenRecord {
    return {
      id: String(row.id),
      deviceName: String(row.device_name),
      tokenHash: String(row.token_hash),
      scope: row.scope as PairingTokenRecord['scope'],
      lastIp: (row.last_ip as string | null) ?? null,
      lastUsedAt:
        row.last_used_at === null || row.last_used_at === undefined
          ? null
          : Number(row.last_used_at),
      expiresAt:
        row.expires_at === null || row.expires_at === undefined ? null : Number(row.expires_at),
      revokedAt:
        row.revoked_at === null || row.revoked_at === undefined ? null : Number(row.revoked_at),
      createdAt: Number(row.created_at),
    };
  }

  // ---------------------------------------------------------------------------
  // Maintenance & lifecycle
  // ---------------------------------------------------------------------------

  pruneOldLogs(retentionDays: number): number {
    const cutoff = Date.now() - Math.max(0, retentionDays) * 86_400_000;
    const res = this.db.prepare(`DELETE FROM events WHERE kind = 'log' AND ts < ?`).run(cutoff);
    if (Number(res.changes) > 0) {
      this.db.exec('PRAGMA incremental_vacuum');
    }
    return Number(res.changes);
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.flushEvents();
    this.closed = true;
    this.db.close();
  }
}

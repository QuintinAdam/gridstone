import type { DatabaseSync } from 'node:sqlite';
import { SKILL_IDS } from '../types/progression.js';

export const LATEST_SCHEMA_VERSION = 1;

const MIGRATION_V1 = `
CREATE TABLE repos (
  id                   TEXT PRIMARY KEY,
  name                 TEXT NOT NULL,
  path                 TEXT NOT NULL UNIQUE,
  default_branch       TEXT NOT NULL DEFAULT 'main',
  stack_json           TEXT NOT NULL DEFAULT '{}',
  config_override_json TEXT NOT NULL DEFAULT '{}',
  trusted_local_hash   TEXT,
  trusted_at           INTEGER,
  archived             INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
) STRICT;

CREATE TABLE presets (
  id                   TEXT PRIMARY KEY,
  name                 TEXT NOT NULL,
  description          TEXT NOT NULL DEFAULT '',
  source               TEXT NOT NULL CHECK (source IN ('builtin', 'global', 'repo')),
  repo_id              TEXT REFERENCES repos(id) ON DELETE CASCADE,
  definition_yaml      TEXT NOT NULL,
  definition_hash      TEXT NOT NULL,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
) STRICT;

CREATE TABLE bank_presets (
  id                   TEXT PRIMARY KEY,
  name                 TEXT NOT NULL,
  description          TEXT NOT NULL DEFAULT '',
  repo_id              TEXT REFERENCES repos(id) ON DELETE SET NULL,
  runtime              TEXT NOT NULL,
  model                TEXT,
  pipeline_preset_id   TEXT NOT NULL REFERENCES presets(id) ON DELETE RESTRICT,
  skills_json          TEXT NOT NULL DEFAULT '[]',
  worktree_mode        TEXT NOT NULL DEFAULT 'git-worktree' CHECK (worktree_mode IN ('git-worktree', 'custom', 'branch-only')),
  ironman_mode         TEXT NOT NULL DEFAULT 'none' CHECK (ironman_mode IN ('none', 'standard', 'hardcore')),
  approval_mode        TEXT NOT NULL DEFAULT 'ask' CHECK (approval_mode IN ('plan', 'ask', 'accept_edits', 'yolo')),
  budget_usd           REAL,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
) STRICT;

CREATE TABLE runs (
  id                   TEXT PRIMARY KEY,
  repo_id              TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  preset_id            TEXT NOT NULL,
  title                TEXT NOT NULL,
  prompt               TEXT NOT NULL,
  status               TEXT NOT NULL CHECK (status IN (
                         'queued', 'running', 'waiting_approval', 'paused',
                         'circuit_open', 'completed', 'failed', 'cancelled'
                       )),
  ironman_mode         TEXT NOT NULL DEFAULT 'none' CHECK (ironman_mode IN ('none', 'standard', 'hardcore')),
  branch               TEXT,
  worktree_path        TEXT,
  base_commit          TEXT,
  pr_number            INTEGER,
  pr_url               TEXT,
  parent_run_id        TEXT REFERENCES runs(id) ON DELETE SET NULL,
  forked_checkpoint_id TEXT,
  plan_markdown        TEXT,
  runtime_default      TEXT NOT NULL,
  model_default        TEXT,
  budget_usd           REAL,
  total_cost_usd       REAL NOT NULL DEFAULT 0.0,
  total_input_tokens   INTEGER NOT NULL DEFAULT 0,
  total_output_tokens  INTEGER NOT NULL DEFAULT 0,
  error_summary        TEXT,
  started_at           INTEGER,
  finished_at          INTEGER,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_runs_status_updated ON runs(status, updated_at DESC);
CREATE INDEX idx_runs_repo_created   ON runs(repo_id, created_at DESC);

CREATE TABLE stages (
  id                   TEXT PRIMARY KEY,
  run_id               TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  stage_key            TEXT NOT NULL,
  label                TEXT NOT NULL,
  lane                 TEXT NOT NULL DEFAULT 'main',
  attempt              INTEGER NOT NULL DEFAULT 1,
  status               TEXT NOT NULL CHECK (status IN (
                         'pending', 'skipped', 'running', 'waiting_approval',
                         'completed', 'failed', 'cancelled'
                       )),
  runtime              TEXT NOT NULL,
  model                TEXT,
  session_id           TEXT,
  turns_used           INTEGER NOT NULL DEFAULT 0,
  cost_usd             REAL NOT NULL DEFAULT 0.0,
  output_json          TEXT,
  started_at           INTEGER,
  finished_at          INTEGER,
  UNIQUE (run_id, stage_key, attempt)
) STRICT;
CREATE INDEX idx_stages_run_status ON stages(run_id, status);

CREATE TABLE events (
  seq                  INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id               TEXT REFERENCES runs(id) ON DELETE CASCADE,
  stage_id             TEXT REFERENCES stages(id) ON DELETE CASCADE,
  kind                 TEXT NOT NULL,
  level                TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('debug', 'info', 'warn', 'error')),
  payload_json         TEXT NOT NULL,
  ts                   INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_events_run_seq ON events(run_id, seq);
CREATE INDEX idx_events_kind_ts ON events(kind, ts DESC);

CREATE TABLE checkpoints (
  id                   TEXT PRIMARY KEY,
  run_id               TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  stage_id             TEXT REFERENCES stages(id) ON DELETE SET NULL,
  label                TEXT NOT NULL,
  git_ref              TEXT NOT NULL,
  git_tree_sha         TEXT NOT NULL,
  git_commit_sha       TEXT NOT NULL,
  runtime              TEXT,
  runtime_session_id   TEXT,
  diff_stat_json       TEXT NOT NULL DEFAULT '{}',
  created_at           INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_checkpoints_run_created ON checkpoints(run_id, created_at DESC);

CREATE TABLE permissions (
  id                   TEXT PRIMARY KEY,
  run_id               TEXT REFERENCES runs(id) ON DELETE CASCADE,
  stage_id             TEXT REFERENCES stages(id) ON DELETE SET NULL,
  repo_id              TEXT REFERENCES repos(id) ON DELETE CASCADE,
  category             TEXT NOT NULL CHECK (category IN (
                         'plan_approval', 'tool_exec', 'repo_config_trust',
                         'pii_override', 'pr_merge', 'budget_override', 'custom_gate'
                       )),
  title                TEXT NOT NULL,
  detail_json          TEXT NOT NULL,
  status               TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
  decision_note        TEXT,
  decided_by           TEXT,
  expires_at           INTEGER,
  created_at           INTEGER NOT NULL,
  decided_at           INTEGER
) STRICT;
CREATE INDEX idx_permissions_pending ON permissions(status, created_at ASC) WHERE status = 'pending';
CREATE INDEX idx_permissions_run     ON permissions(run_id, created_at DESC);

CREATE TABLE cost_entries (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id               TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  stage_id             TEXT REFERENCES stages(id) ON DELETE SET NULL,
  repo_id              TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  runtime              TEXT NOT NULL,
  model                TEXT NOT NULL,
  input_tokens         INTEGER NOT NULL DEFAULT 0,
  output_tokens        INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens    INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens   INTEGER NOT NULL DEFAULT 0,
  cost_usd             REAL NOT NULL DEFAULT 0.0,
  source               TEXT NOT NULL CHECK (source IN ('reported', 'estimated', 'quota', 'local_free')),
  pricing_version      TEXT NOT NULL DEFAULT 'v1',
  ts                   INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_cost_ts      ON cost_entries(ts DESC);
CREATE INDEX idx_cost_run     ON cost_entries(run_id);
CREATE INDEX idx_cost_repo_ts ON cost_entries(repo_id, ts DESC);

CREATE TABLE skills_xp (
  skill_id             TEXT PRIMARY KEY CHECK (skill_id IN (
                         'architecture', 'smithing', 'warding', 'slayer',
                         'alchemy', 'agility', 'diplomacy', 'runecrafting'
                       )),
  xp                   INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  level                INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1 AND level <= 99),
  updated_at           INTEGER NOT NULL
) STRICT;

CREATE TABLE xp_events (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  skill_id             TEXT NOT NULL REFERENCES skills_xp(skill_id) ON DELETE CASCADE,
  run_id               TEXT REFERENCES runs(id) ON DELETE SET NULL,
  repo_id              TEXT REFERENCES repos(id) ON DELETE SET NULL,
  delta_xp             INTEGER NOT NULL CHECK (delta_xp > 0),
  reason               TEXT NOT NULL,
  dedupe_key           TEXT NOT NULL UNIQUE,
  evidence_type        TEXT NOT NULL,
  evidence_ref         TEXT NOT NULL,
  meta_json            TEXT NOT NULL DEFAULT '{}',
  ts                   INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_xp_events_ts ON xp_events(ts DESC);

CREATE TABLE collection_log (
  item_id              TEXT PRIMARY KEY,
  category             TEXT NOT NULL CHECK (category IN ('craftsmanship', 'discipline', 'multirepo', 'sovereign')),
  name                 TEXT NOT NULL,
  rarity               TEXT NOT NULL CHECK (rarity IN ('common', 'uncommon', 'rare', 'epic', 'legendary')),
  unlock_count         INTEGER NOT NULL DEFAULT 0,
  first_unlocked_at    INTEGER,
  last_unlocked_at     INTEGER,
  evidence_run_id      TEXT REFERENCES runs(id) ON DELETE SET NULL
) STRICT;

CREATE TABLE slayer_tasks (
  id                   TEXT PRIMARY KEY,
  repo_id              TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  title                TEXT NOT NULL,
  source_ref           TEXT,
  difficulty           TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard', 'boss')),
  target_count         INTEGER NOT NULL DEFAULT 1,
  progress_count       INTEGER NOT NULL DEFAULT 0,
  reward_xp            INTEGER NOT NULL DEFAULT 400,
  status               TEXT NOT NULL CHECK (status IN ('offered', 'active', 'completed', 'skipped', 'abandoned')),
  run_id               TEXT REFERENCES runs(id) ON DELETE SET NULL,
  created_at           INTEGER NOT NULL,
  completed_at         INTEGER
) STRICT;
CREATE INDEX idx_slayer_status ON slayer_tasks(status, created_at DESC);

CREATE TABLE plugin_settings (
  plugin_id            TEXT PRIMARY KEY,
  enabled              INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  settings_json        TEXT NOT NULL DEFAULT '{}',
  updated_at           INTEGER NOT NULL
) STRICT;

CREATE TABLE pairing_tokens (
  id                   TEXT PRIMARY KEY,
  device_name          TEXT NOT NULL,
  token_hash           TEXT NOT NULL UNIQUE,
  scope                TEXT NOT NULL DEFAULT 'mobile' CHECK (scope IN ('mobile', 'cli', 'readonly')),
  last_ip              TEXT,
  last_used_at         INTEGER,
  expires_at           INTEGER,
  revoked_at           INTEGER,
  created_at           INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_pairing_active ON pairing_tokens(token_hash) WHERE revoked_at IS NULL;
`;

interface Migration {
  version: number;
  apply: (db: DatabaseSync) => void;
}

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    apply(db: DatabaseSync) {
      db.exec(MIGRATION_V1);
      const now = Date.now();
      const seedSkill = db.prepare(
        'INSERT OR IGNORE INTO skills_xp (skill_id, xp, level, updated_at) VALUES (?, 0, 1, ?)',
      );
      for (const skillId of SKILL_IDS) {
        seedSkill.run(skillId, now);
      }
    },
  },
];

const INDEX_STATEMENTS = `
CREATE INDEX IF NOT EXISTS idx_runs_parent_run_id ON runs(parent_run_id);
CREATE INDEX IF NOT EXISTS idx_events_stage_id ON events(stage_id);
CREATE INDEX IF NOT EXISTS idx_permissions_repo_id ON permissions(repo_id);
CREATE INDEX IF NOT EXISTS idx_permissions_stage_id ON permissions(stage_id);
CREATE INDEX IF NOT EXISTS idx_cost_stage_id ON cost_entries(stage_id);
CREATE INDEX IF NOT EXISTS idx_xp_events_run_id ON xp_events(run_id);
CREATE INDEX IF NOT EXISTS idx_xp_events_repo_id ON xp_events(repo_id);
CREATE INDEX IF NOT EXISTS idx_xp_events_skill_ts ON xp_events(skill_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_slayer_repo_id ON slayer_tasks(repo_id);
CREATE INDEX IF NOT EXISTS idx_slayer_run_id ON slayer_tasks(run_id);
CREATE INDEX IF NOT EXISTS idx_presets_repo_id ON presets(repo_id);
CREATE INDEX IF NOT EXISTS idx_bank_presets_repo_id ON bank_presets(repo_id);
CREATE INDEX IF NOT EXISTS idx_bank_presets_pipeline_preset_id ON bank_presets(pipeline_preset_id);
`;

export function runMigrations(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  let currentVersion = row?.user_version ?? 0;

  if (currentVersion > LATEST_SCHEMA_VERSION) {
    throw new Error(
      `Database schema version ${currentVersion} is newer than supported version ${LATEST_SCHEMA_VERSION}. Refusing to downgrade.`,
    );
  }

  for (const migration of MIGRATIONS) {
    if (migration.version <= currentVersion) {
      continue;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      migration.apply(db);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec('COMMIT');
      currentVersion = migration.version;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Never mask the original migration error.
      }
      throw err;
    }
  }

  // Idempotently ensure FK and query indexes exist for both new and upgraded v1 databases.
  db.exec(INDEX_STATEMENTS);

  return currentVersion;
}

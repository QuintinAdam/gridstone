# Gridstone Architecture Specification

> **Status:** Phase 0 RFC (Pending User Approval)
> **Scope:** System architecture, monorepo boundaries, SQLite schema, two-layer repo config & stack auto-detector, HTTP/WebSocket contract, frontend speed UX, desktop shell, and fail-closed security model.

---

## 1. Architectural Goals

Gridstone (`gridstone`) is a fast, local-first, open-source multi-repo AI agent command center designed around five engineering targets:

1. **Instant Cold Start (`< 80 ms`):** Node 22+ ESM, built-in `node:sqlite`, Hono HTTP router, and zero heavy native addon compilation (`node-gyp`).
2. **Universal Repo Compatibility:** Zero hardcoded projects. Any git repository across Ruby/Rails, JS/TS, Rust, Python, Go, or Terraform is onboarded in under 60 seconds via stack auto-detection and two-layer JSON config.
3. **Parallel Worktree-Safe Monorepo:** Strict acyclic TypeScript project references allow core packages, runtimes, pipeline, progression, web UI, server, CLI, and macOS desktop shell to build and evolve independently.
4. **60 FPS Streaming UX:** Non-reactive ring/chunk buffers + `requestAnimationFrame` batching + `@tanstack/vue-virtual` keep 50,000+ line live agent logs silky smooth.
5. **Fail-Closed Local Security:** Loopback-only by default (`127.0.0.1:4370`), Trust Hash quarantine on repo-local `.gridstone.json`, `shell: false` everywhere, strict `Host`/`Origin` WebSocket validation, and 3-layer Ironman local-only egress blocking.

---

## 2. Monorepo Layout & Dependency DAG

```text
gridstone/
├── pnpm-workspace.yaml
├── package.json                 # engines: { node: ">=22.13.0", pnpm: ">=10" }
├── tsconfig.base.json           # NodeNext ESM, strict, composite: true
├── biome.json                   # Fast lint + format
├── packages/
│   ├── core/                    # @gridstone/core — types, state.db, config, detector, security, pricing
│   ├── runtimes/                # @gridstone/runtimes — Unified RuntimeAdapter + 8 adapters (9 RuntimeIds)
│   ├── pipeline/                # @gridstone/pipeline — YAML/JSON DAG runner, presets, checkpoints, guardrails
│   ├── progression/             # @gridstone/progression — 8-skill XP math, plugins, Slayer, Clue, Collection, SVG card
│   ├── server/                  # @gridstone/server — Hono HTTP API + ws hub + notifications + pairing
│   ├── web/                     # @gridstone/web — Vue 3 + Vite 6 + Tailwind v4 SPA + /m/ mobile PWA
│   └── cli/                     # @gridstone/cli — `gridstone` CLI entrypoint
├── desktop/
│   └── macos/                   # Native Swift WKWebView + NSStatusItem menu-bar shell (~350 LOC)
├── scripts/
│   ├── build-macos-shell.sh     # swiftc compile (<3s)
│   └── bundle-macos-app.sh      # .icns + Info.plist + ad-hoc codesign -> dist/Gridstone.app
├── templates/                   # Starter .gridstone.json profiles, pipelines, custom themes
├── skills/gridstone/            # Agent SKILL.md for driving Gridstone
├── docs/                        # RFC specs, research briefs, wiki, landing site, screenshots, promo media
└── .github/                     # Workflows (CI, CodeQL, Scorecard, Links, Pages, Wiki, Release), templates
```

### Strict Acyclic Dependency DAG

```mermaid
flowchart TD
    core["@gridstone/core\n(types, state.db, config, detector, security)"]
    runtimes["@gridstone/runtimes\n(claude, agy, pi, omp, codex, gemini, ollama, local-openai, mock)"]
    progression["@gridstone/progression\n(XP curve, plugins, slayer, clue, collection, SVG card)"]
    pipeline["@gridstone/pipeline\n(DAG engine, presets, checkpoints, guardrails)"]
    web["@gridstone/web\n(Vue 3 + Vite 6 + Tailwind v4 + /m/ PWA)"]
    server["@gridstone/server\n(Hono HTTP + ws hub + notifications)"]
    cli["@gridstone/cli\n(binary entrypoint + daemon manager)"]
    desktop["desktop/macos\n(Swift WKWebView + NSStatusItem)"]

    runtimes --> core
    progression --> core
    pipeline --> core
    pipeline --> runtimes
    web --> core
    server --> core
    server --> runtimes
    server --> pipeline
    server --> progression
    cli --> core
    cli --> server
    cli --> pipeline
    desktop -.->|"HTTP/WS to 127.0.0.1"| server
```

---

## 3. Unified Local State & SQLite WAL Schema (`~/.gridstone/state.db`)

All state lives in a single WAL-enabled SQLite database powered by Node 22+'s built-in `node:sqlite` (`DatabaseSync`, `StatementSync`, `backup`) so runs, cost entries, checkpoints, and proof-carrying XP events commit atomically.

### Connection Pragmas & Batch Writer
```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -16000;
```
- Streaming `events` are buffered in memory and flushed every **50 ms** (or at 100 queued events, or immediately on state-transition events) in one `BEGIN IMMEDIATE ... COMMIT` transaction.
- Schema evolution uses forward-only SQL migrations tracked via `PRAGMA user_version`.
- Compatibility note: `packages/cli` suppresses only the SQLite `ExperimentalWarning` on Node `22.13–22.21`.

### Complete DDL (15 `STRICT` Tables)

```sql
-- PRAGMA user_version = 1;

CREATE TABLE repos (
  id                   TEXT PRIMARY KEY,
  name                 TEXT NOT NULL,
  path                 TEXT NOT NULL UNIQUE,           -- canonical realpath
  default_branch       TEXT NOT NULL DEFAULT 'main',
  stack_json           TEXT NOT NULL DEFAULT '{}',     -- auto-detected stack, skills, UI globs
  config_override_json TEXT NOT NULL DEFAULT '{}',     -- trusted overrides from ~/.gridstone/repos.json
  trusted_local_hash   TEXT,                           -- SHA-256 of approved executable fields in .gridstone.json
  trusted_at           INTEGER,
  archived             INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
) STRICT;

CREATE TABLE presets (
  id                   TEXT PRIMARY KEY,               -- 'full-quest', 'quick-strike', 'slayer-task', 'clue-trail', 'review-only', or custom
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
  id                   TEXT PRIMARY KEY,               -- 1-click reusable loadout ID
  name                 TEXT NOT NULL,
  description          TEXT NOT NULL DEFAULT '',
  repo_id              TEXT REFERENCES repos(id) ON DELETE SET NULL,
  runtime              TEXT NOT NULL,                  -- RuntimeId
  model                TEXT,
  pipeline_preset_id   TEXT NOT NULL REFERENCES presets(id) ON DELETE RESTRICT,
  skills_json          TEXT NOT NULL DEFAULT '[]',     -- selected skill/doc names
  worktree_mode        TEXT NOT NULL DEFAULT 'git-worktree' CHECK (worktree_mode IN ('git-worktree', 'custom', 'branch-only')),
  ironman_mode         TEXT NOT NULL DEFAULT 'none' CHECK (ironman_mode IN ('none', 'standard', 'hardcore')),
  approval_mode        TEXT NOT NULL DEFAULT 'ask' CHECK (approval_mode IN ('plan', 'ask', 'accept_edits', 'yolo')),
  budget_usd           REAL,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
) STRICT;

CREATE TABLE runs (
  id                   TEXT PRIMARY KEY,               -- UUIDv7 (time-sortable)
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
  runtime_default      TEXT NOT NULL,                  -- RuntimeId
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
  seq                  INTEGER PRIMARY KEY AUTOINCREMENT, -- monotonic WS replay cursor
  run_id               TEXT REFERENCES runs(id) ON DELETE CASCADE,
  stage_id             TEXT REFERENCES stages(id) ON DELETE CASCADE,
  kind                 TEXT NOT NULL,                  -- 'log', 'tool_call', 'tool_result', 'stage_state', 'permission', 'guardrail', 'cost', 'xp', 'system'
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
  git_ref              TEXT NOT NULL,                  -- refs/gridstone/checkpoints/<runId>/<id>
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
  dedupe_key           TEXT NOT NULL UNIQUE,           -- guarantees idempotent, anti-farm scoring
  evidence_type        TEXT NOT NULL,                  -- 'commit' | 'pr_merge' | 'ci_check' | 'red_green' | 'clue' | 'artifact' | 'secret_fix'
  evidence_ref         TEXT NOT NULL,                  -- SHA, PR URL, check ID, or content hash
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
  source_ref           TEXT,                           -- 'gh:issue#142', 'todo:path:line', 'manual'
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
  token_hash           TEXT NOT NULL UNIQUE,           -- SHA-256 hex digest of 32-byte random token
  scope                TEXT NOT NULL DEFAULT 'mobile' CHECK (scope IN ('mobile', 'cli', 'readonly')),
  last_ip              TEXT,
  last_used_at         INTEGER,
  expires_at           INTEGER,
  revoked_at           INTEGER,
  created_at           INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_pairing_active ON pairing_tokens(token_hash) WHERE revoked_at IS NULL;
```

**Retention:** Prune `events` with `kind = 'log'` older than 30 days (configurable in `~/.gridstone/settings.json`) via daily sweep + `PRAGMA incremental_vacuum`.

---

## 4. Two-Layer Repo Config & Smart Stack Auto-Detector

### Configuration Layout
| Path | Trust Level | Purpose |
| :--- | :--- | :--- |
| `~/.gridstone/repos.json` (`0600`) | **Trusted** | User's registered repos, approved `commands` (`argv: string[]`), default runtime/model, budget caps, worktree root. |
| `~/.gridstone/settings.json` (`0600`) | **Trusted** | Active theme, Stealth Mode default, enabled plugins, global budget limits, notification hooks (`argv: string[]`). |
| `~/.gridstone/plugins/` | **Explicit Grant** | Optional third-party plugins with declared permissions pinned by SHA-256. |
| `~/.gridstone/themes/` | **Validated JSON/CSS** | Custom user themes linted against WCAG contrast rules on load. |
| `<repo>/.gridstone.json` | **Untrusted by Default** | Shareable team config. Safe declarative fields load immediately; executable fields (`commands.*`, `presets.custom` exec entries, `setupHooks`) are quarantined behind SHA-256 `repos.trusted_local_hash`. |

**Precedence (high → low):** Per-run CLI/UI override → `~/.gridstone/repos.json` entry → trusted `<repo>/.gridstone.json` → auto-detected stack defaults → `~/.gridstone/repos.json` `defaults` → built-in defaults.

All commands across every config layer MUST be `string[]` (`argv`) arrays executed with `shell: false`. Any raw shell string fails Zod schema validation.

### Smart Stack Auto-Detector
Read-only filesystem inspection (`stat` + bounded reads `<= 64 KB`, **zero subprocess execution**, `< 15 ms` per repo) across:
- **JS/TS:** `package.json`, lockfiles (`pnpm`/`yarn`/`bun`/`npm`), `tsconfig.json`, `pnpm-workspace.yaml`
- **Ruby/Rails:** `Gemfile`, `bin/rails`, `bin/rspec`, `bin/rubocop`, `.ruby-version`
- **Rust:** `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml`
- **Python:** `pyproject.toml`, `uv.lock`, `poetry.lock`, `ruff.toml`, `pytest.ini`
- **Go:** `go.mod`, `go.work`, `.golangci.yml`
- **Terraform / IaC:** `*.tf`, `.terraform.lock.hcl`, `terragrunt.hcl` (`validate` / `fmt -check` only)
- **Toolchains & Helpers:** `mise.toml`, `.tool-versions`, `Makefile` / `Justfile` targets (regex-parsed), executable `bin/*`
- **Agent Docs & Skills:** `AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`, `.agents/skills/*/SKILL.md`, `.claude/skills/*/SKILL.md`

---

## 5. HTTP & WebSocket API Contract

### HTTP Server (Hono + `@hono/node-server`)
- Default bind: `127.0.0.1:4370` (opt-in `--tailscale` binds strictly to Tailscale IPv4 `100.64.0.0/10`, or `--host 0.0.0.0`).
- Core route groups:
  - `/auth/local`, `/api/pair/exchange`, `/api/ws-ticket`, `/api/devices`
  - `/api/repos`, `/api/repos/scan`, `/api/repos/:id/trust`
  - `/api/runtimes`, `/api/runtimes/:id/ping`, `/api/runtimes/:id/models`
  - `/api/presets`, `/api/bank-presets`
  - `/api/runs`, `/api/runs/:id/{steer,cancel,rewind,fork}`
  - `/api/permissions`, `/api/permissions/:id/decide`
  - `/api/costs/summary`
  - `/api/progression/{skills,events,collection,slayer,card.svg}`
  - `/api/plugins`, `/api/settings`, `/api/themes`
  - Static Vue 3 SPA assets + `/m/` mobile PWA fallback.

### WebSocket Protocol (`ws://<host>:<port>/ws`, `WebSocketServer({ noServer: true })`)
1. Client sends `{ type: 'resume', lastSeq, subscriptions: { runIds, global } }`.
2. Server responds with either `{ type: 'snapshot', seq, runs, pendingPermissions, skills, activeSlayerTasks }` (if `lastSeq === 0` or gap `> 5000`) or `{ type: 'replay_batch', events, toSeq }`.
3. Server streams live `{ type: 'event', seq, ... }` frames with 20s heartbeat ping/pong.

---

## 6. Frontend Speed UX & Desktop Shell

- **Web SPA (`packages/web`):** Vue 3.5 (`<script setup lang="ts">`), Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), Pinia setup stores, `@tanstack/vue-virtual`, `shiki/core` + `@shikijs/engine-javascript`.
- **Log Streaming:** Non-reactive flat buffer + `shallowRef<number>` counter + `requestAnimationFrame` (~16 ms) flush guarantees 60 FPS on 50,000+ line logs.
- **Keyboard First:** Global `Cmd+K` / `Ctrl+K` fuzzy command palette, `Cmd+Shift+S` / `Ctrl+Shift+S` Stealth Mode toggle, single-key run navigation (`j`/`k`, `a`, `f`, `g r`, `g q`).
- **Mobile `/m/` PWA:** Bottom-tab triage (`Inbox`, `Runs`, `Launch`, `Guild`), installable manifest + service worker, QR pairing via URL fragment `#code=` (never logged server-side).
- **Desktop Shell (`desktop/macos/`):** Zero-dependency native Swift `WKWebView` + `NSStatusItem` menu-bar badge (~350 LOC, `swiftc` build ~2–3s, ~2–4 MB app, ~40 MB idle RAM). Supervises `gridstone serve --desktop`, syncs live "Needs You" count over WebSocket, and fires native `UNUserNotificationCenter` alerts. Linux/cross-platform uses the installable PWA + `notify-send` / Web Push.

---

## 7. Security Model (Fail-Closed)

1. **Loopback Auth:** Ephemeral 256-bit `localToken` written to `~/.gridstone/daemon.lock` (`0600`) exchanged for an `HttpOnly; SameSite=Strict; Path=/` cookie.
2. **Device Tokens:** 32-byte random tokens stored strictly as SHA-256 digests in `pairing_tokens.token_hash`; verified with `crypto.timingSafeEqual`. Single-use 30s WS tickets prevent bearer tokens from entering URL query logs.
3. **DNS Rebinding & CSWSH Defense:** Validate `Host` header against bound address/port and validate `Origin` + cookie/ticket inside `httpServer.on('upgrade')` before invoking `ws.handleUpgrade()`.
4. **CSP & Headers:** Strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.
5. **Filesystem & Subprocess Isolation:** Canonical `fs.realpathSync` containment checks, `spawn(bin, argv, { shell: false })`, `--` arg separators, sanitized child env (stripping `GRIDSTONE_*` secrets).
6. **Notification Hooks:** Native OS notifications, Web Push (VAPID keys at `~/.gridstone/vapid.json` `0600`, no source code in payloads), and custom local hooks exclusively from trusted global config (`argv: string[]`, bounded 5s timeout, fixed `GRIDSTONE_*` metadata env vars).

---

## 8. Architecture Decision Records (ADR Summary)

| ADR | Decision | Rationale |
| :--- | :--- | :--- |
| ADR-01 | `pnpm` workspaces + 7 TS ESM packages + `desktop/macos` | Strict acyclic DAG unlocks parallel worktrees in Phases 1 & 2 |
| ADR-02 | Built-in `node:sqlite` (`DatabaseSync`, WAL, 50 ms micro-batch) | Zero `node-gyp` build failures on Node `>=22.13.0`, atomic state + progression |
| ADR-03 | Hono + `ws` (`noServer: true`) | `< 80 ms` cold start, socket-free testing, strict pre-upgrade WS auth |
| ADR-04 | Single `~/.gridstone/state.db` + JSON config (`repos.json`, `settings.json`, `.gridstone.json`) | Transactional XP consistency + team-shareable config with Trust Hash quarantine |
| ADR-05 | Separate `pi` and `omp` adapters sharing `BasePiFamilyAdapter` | Divergent auth/control flags while keeping parser logic DRY |
| ADR-06 | Native Swift `WKWebView` + `NSStatusItem` + Universal PWA | Fast 2–3s build, ~4 MB binary, zero Electron/GTK CI overhead |

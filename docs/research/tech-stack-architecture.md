# Gridstone Research Brief: Tech Stack & Speed Architecture

> **Status:** Verified engineering research brief (`docs/research/tech-stack-architecture.md`)
> **Feeds:** `docs/ARCHITECTURE.md`, `docs/PIPELINE_SPEC.md`
> **Verified Environment Baseline:** macOS arm64, Apple Swift 6.4.4 (`swiftc`), Node `v22.23.2` (built-in `node:sqlite` with `DatabaseSync`, `StatementSync`, `backup`), `pnpm 11.6.0`, `git 2.56.1`, `gh 2.106.1` (verified `gh pr comment --attach '<file>#<alt>'`), `ffmpeg 9.1`, `python3 3.12.12`.

---

## 1. Monorepo & Package Layout (`pnpm` Workspaces)

```text
gridstone/
├── pnpm-workspace.yaml
├── package.json                    # root scripts, engines: { node: ">=22.13.0", pnpm: ">=10" }
├── tsconfig.base.json              # NodeNext ESM, strict, composite: true
├── biome.json                      # sub-second lint + format across TS/JSON
├── packages/
│   ├── core/                       # @gridstone/core — types, node:sqlite, config, detector, security, pricing
│   ├── runtimes/                   # @gridstone/runtimes — claude, agy, pi, omp, codex, gemini, ollama, local-openai, mock
│   ├── pipeline/                   # @gridstone/pipeline — YAML/JSON DAG engine, presets, checkpoints, guardrails
│   ├── progression/                # @gridstone/progression — 8-skill XP math, plugins, slayer, clue, collection log, SVG card
│   ├── server/                     # @gridstone/server — Hono HTTP API + ws hub + daemon lifecycle + notifications
│   ├── web/                        # @gridstone/web — Vue 3 + Vite 6 + Tailwind v4 SPA + /m/ mobile PWA
│   └── cli/                        # @gridstone/cli — `gridstone` binary (start, dev, add, doctor, presets, export-card, pair)
├── desktop/
│   └── macos/                      # Native Swift WKWebView + NSStatusItem menu-bar shell (~350 LOC)
├── scripts/
│   ├── build-macos-shell.sh        # swiftc compile (<3s)
│   └── bundle-macos-app.sh         # .icns + Info.plist + ad-hoc codesign -> dist/Gridstone.app
├── docs/
└── .github/workflows/              # ci.yml, codeql.yml, scorecard.yml, links.yml, pages.yml, wiki-sync.yml, release.yml
```

### Strict Acyclic Dependency DAG (Parallel Worktree Safe)

```mermaid
flowchart TD
    core["@gridstone/core"]
    runtimes["@gridstone/runtimes"]
    progression["@gridstone/progression"]
    pipeline["@gridstone/pipeline"]
    web["@gridstone/web"]
    server["@gridstone/server"]
    cli["@gridstone/cli"]
    desktop["desktop/macos (Swift)"]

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

Freezing `@gridstone/core` barrel types first allows **Phases 1A–1D** and **2A–2C** to run in parallel git worktrees with zero file collisions. Tooling: TypeScript `composite: true` (`tsc -b`), Vitest workspace mode with in-memory `new DatabaseSync(':memory:')`, and Biome (~150 ms full repo check).

---

## 2. Backend Speed & Persistence Stack

### 2.1 SQLite Engine: `node:sqlite` (`DatabaseSync`) vs `better-sqlite3`

| Dimension | `node:sqlite` (`DatabaseSync`) *(Chosen)* | `better-sqlite3` |
| :--- | :--- | :--- |
| Install friction | **Zero** — built into Node 22.13+ | Requires prebuild or `node-gyp` + Python + C++ |
| Cold-start overhead | **~1–2 ms** | ~10–15 ms (native `.node` dlopen) |
| Synchronous WAL speed | ~100k+ reads/sec, sub-ms writes | Comparable (~10–15% faster on microbenchmarks) |
| Backup API | Built-in `backup()` | Built-in `.backup()` |

Tuning pragmas applied to `~/.gridstone/state.db`:
```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -16000;
```
High-frequency streaming `events` use a **50 ms micro-batch writer** (flush at 50 ms, 100 queued events, or immediately on critical state transitions like `permission_request` / `stage_completed`) inside a single `BEGIN IMMEDIATE ... COMMIT` transaction. Track schema versions with `PRAGMA user_version`. On Node `22.13–22.21`, install a narrow warning filter in `packages/cli` suppressing only the SQLite `ExperimentalWarning`.

### 2.2 HTTP + WebSocket Framework: Hono + `ws`

| Criteria | **Hono (`@hono/node-server`) + `ws`** *(Chosen)* | Fastify v5 + `@fastify/websocket` | Raw `node:http` + `ws` |
| :--- | :--- | :--- | :--- |
| Cold-start time | **~35–50 ms** | ~90–130 ms | ~20 ms |
| Testing ergonomics | **`app.request('/api/...')` zero sockets** | `fastify.inject()` | Manual boilerplate |
| Type safety | First-class Zod (`@hono/zod-validator`) | Plugin-based | DIY |
| WS upgrade auth | **Direct `server.on('upgrade')` before handshake** | Abstracted lifecycle | Direct |

Total daemon cold-start target: **`< 80 ms`**.

### 2.3 Unified SQLite Schema (`~/.gridstone/state.db`)

All 15 tables use `STRICT` mode and live inside a **single** WAL database (`~/.gridstone/state.db`) so pipeline runs, cost entries, and verified progression XP commit atomically:
`repos`, `presets` (pipeline DAG definitions), `bank_presets` (1-click loadouts), `runs` (including `ironman_mode`), `stages`, `events` (global monotonic `seq` cursor), `checkpoints`, `permissions`, `cost_entries`, `skills_xp` (8 skill IDs), `xp_events` (proof-carrying `dedupe_key`, `evidence_type`, `evidence_ref`), `collection_log`, `slayer_tasks`, `plugin_settings`, `pairing_tokens`.

*(Full DDL is normative in `docs/ARCHITECTURE.md`.)*

---

## 3. Two-Layer Repo Config & Stack Auto-Detector

### 3.1 Config Files & Trust Model

- **Global User Config (Trusted, `0600`):**
  - `~/.gridstone/repos.json` — registered repo paths, user-trusted `commands`, default runtime/model, budget caps, notification hooks (`argv: string[]`).
  - `~/.gridstone/settings.json` — active theme, Stealth Mode default, enabled plugins, global budget caps, notification preferences.
  - `~/.gridstone/plugins/` and `~/.gridstone/themes/` — optional user-installed plugins and custom CSS/JSON themes.
- **Repo-Local Shareable Config (`<repo>/.gridstone.json`, UNTRUSTED by default):**
  - **Safe fields** (auto-loaded): `displayName`, `defaultPreset`, `agentDocs`, `skillDirs`, `globs`, `guardrails.driftCheck.ignoreGlobs`.
  - **Executable fields** (quarantined behind SHA-256 Trust Hash stored in `repos.trusted_local_hash`): `commands.*`, `presets.custom` (when containing `exec` / custom commands), `setupHooks`.
  - All commands MUST be `string[]` (`argv` arrays executed with `shell: false`). Raw shell strings fail Zod validation.
  - If `.gridstone.json` changes any executable field after `git pull`, Gridstone halts execution of those fields and emits a `repo_config_trust` permission prompt displaying the exact `argv` diff.

### 3.2 Smart Stack Auto-Detector Heuristics

Strictly read-only (`stat` + bounded reads `<= 64 KB`, **zero subprocess execution**), `< 15 ms` per repo:

| Ecosystem | Marker Files | Proposed `argv` Commands & Metadata |
| :--- | :--- | :--- |
| JS / TS | `package.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock*`, `package-lock.json`, `tsconfig.json`, `pnpm-workspace.yaml` | Package manager, workspace packages, UI framework, scripts (`test`, `lint`, `typecheck`, `build`, `dev`) |
| Ruby / Rails | `Gemfile`, `Gemfile.lock`, `bin/rails`, `bin/rspec`, `bin/rubocop`, `.ruby-version` | RSpec / Minitest, RuboCop (`["bundle", "exec", "rspec"]`, `["bin/rails", "test"]`) |
| Rust | `Cargo.toml`, `Cargo.lock`, `rust-toolchain.toml` | Workspace members, `["cargo", "test"]`, `["cargo", "clippy", "--all-targets"]`, `["cargo", "fmt", "--check"]` |
| Python | `pyproject.toml`, `uv.lock`, `poetry.lock`, `requirements.txt`, `ruff.toml`, `pytest.ini` | `uv run` / `poetry run` / `pytest`, `ruff check`, `mypy` / `pyright` |
| Go | `go.mod`, `go.work`, `.golangci.yml` | `["go", "test", "./..."]`, `["go", "vet", "./..."]`, optional `golangci-lint` |
| Terraform / IaC | `*.tf`, `.terraform.lock.hcl`, `terragrunt.hcl` | `["terraform", "validate"]`, `["terraform", "fmt", "-check"]` (never auto-`apply`) |
| Task / Toolchain | `mise.toml`, `.tool-versions`, `Makefile`, `Justfile`, `bin/*` | Pinned tool versions, regex-parsed target names (never executed), executable `bin/*` helpers |
| Agent Docs & Skills | `AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`, `.agents/skills/*/SKILL.md`, `.claude/skills/*/SKILL.md` | Indexed paths + YAML frontmatter (`name`, `description`) |

---

## 4. Pipeline Engine & Safety Guardrails

- **Declarative YAML/JSON DAG IR:** Zod-validated with Kahn's topological cycle check. Supports stage kinds `agent`, `command`, `gate`, `guardrail`, `pr_watch`, parallel fan-out `lane`, `when` triggers (`changedGlobs`, `notChangedGlobs`, `branchPattern`, `hasFiles`, `hasArtifacts`, `previousStageStatus`), and per-stage runtime/model overrides.
- **5 Built-In Presets:** `full-quest`, `quick-strike`, `slayer-task`, `clue-trail`, `review-only`.
- **Git Ref Checkpoints (Rewind & Fork):** Uses a temporary `GIT_INDEX_FILE` + `git write-tree` + `git commit-tree` + `git update-ref refs/gridstone/checkpoints/<runId>/<checkpointId>` without disturbing user stash or branch history.
- **Guardrails:** Drift Checker (cheap/local model, capped 16 KB diff), Todo Reconciliation Gate, Screenshot & Video PII Audit (pure-JS PNG/JPEG metadata scrub, `ffmpeg -map_metadata -1 -c copy`, macOS Swift Vision OCR / Linux `tesseract`, secret/PII regexes, `gh pr comment --attach '<file>#<alt>'`), PR CI & Review-Thread Watch (conditional ETag polling, exponential backoff, bounded auto-fix), and Cost Ledger + Circuit Breakers (`maxTurnsPerStage`, `maxCostUsd`, `maxWallClockMs`, repeated identical tool-call ring buffer).

---

## 5. Frontend Speed UX & Desktop Shell

- **Web Stack:** Vue 3.5+ (`<script setup lang="ts">`), Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), Pinia setup stores, `@tanstack/vue-virtual`, `shiki/core` with `@shikijs/engine-javascript` (zero WASM startup delay).
- **60 FPS Streaming Logs:** Non-reactive flat log buffer + `shallowRef<number>` counter + `requestAnimationFrame` batching (~16 ms) keeps 50,000+ line streams locked at 60 FPS.
- **WebSocket Protocol:** `resume` with `lastSeq` -> server sends `snapshot` (fresh / gap > 5,000) or `replay_batch` -> live `event` frames. Heartbeat ping/pong every 20s + jittered exponential reconnect.
- **Mobile `/m/` PWA & QR Pairing:** Single-use 60s code delivered via URL fragment `#code=` (never logged in HTTP access logs), exchanged via `POST /api/pair/exchange` for a 256-bit bearer token stored as SHA-256 in `pairing_tokens`, plus single-use 30s WS tickets (`POST /api/ws-ticket`).
- **Desktop Shell Comparison:** Native macOS Swift `WKWebView` + `NSStatusItem` (~350 LOC, 2–3s `swiftc` build, ~2–4 MB app, ~40 MB idle RAM) + universal installable PWA for Linux/cross-platform beats Tauri v2 (60–180s cold build, GTK CI matrix) and Electron (200 MB+, 250–400 MB RAM).

---

## 6. Fail-Closed Security Architecture

- Loopback-only default (`127.0.0.1:4370`); explicit `--tailscale` binds strictly to Tailscale IPv4 (`100.64.0.0/10`) or opt-in `--host 0.0.0.0`.
- Ephemeral 256-bit `localToken` in `~/.gridstone/daemon.lock` (`0600`) exchanged for `HttpOnly; SameSite=Strict; Path=/` cookie.
- Device bearer tokens stored strictly as SHA-256 digests and compared via `crypto.timingSafeEqual`.
- Strict `Host` & `Origin` validation on HTTP and `server.on('upgrade')` BEFORE `ws.handleUpgrade()` (prevents DNS rebinding & CSWSH).
- Canonical `realpathSync` path traversal guard + `spawn(file, argv, { shell: false })` + `--` arg separators + env allowlist stripping `GRIDSTONE_*` secrets.
- Notification hooks configured exclusively in `~/.gridstone/repos.json` / `~/.gridstone/settings.json` as `argv: string[]` with fixed env vars.

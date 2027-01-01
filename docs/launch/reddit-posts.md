# Reddit Launch Drafts — Gridstone

> Three community-native drafts tailored to each subreddit's norms and skepticism level. Post one at a time, engage honestly, and respect each subreddit's self-promotion guidelines.

---

## 1. `r/ClaudeAI`

**Title:**
`I built an open-source multi-repo command center for Claude Code (with Plan Approval gates, Permission Inbox, Cost Ledger, Drift Checker, and Stealth Mode)`

**Body:**

If you run Claude Code across more than one repo at a time, you've probably dealt with the same friction points: losing track of which terminal is waiting for a permission prompt, accidentally editing the wrong checkout, waking up to a runaway diff that wandered outside the plan, or wondering how much a branch actually cost across three sessions.

I open-sourced **Gridstone** (MIT, local-first) to put a calm, structured layer over coding CLI agents — Claude Code included (`claude` is a first-class adapter using `stream-json` stdio and native `--permission-prompts host`, alongside `agy`, `pi`, `omp`, `codex`, `gemini`, `ollama`, and local OpenAI-compatible servers).

A few parts that have been most useful in my daily Claude Code workflow:

- **Isolated git worktrees per run:** Your main checkout stays clean so you can kick off parallel tasks across repos without stashing.
- **Plan Approval gates:** Runs start read-only in a `plan` stage, then pause at an explicit approval gate before any edits unlock.
- **Unified Permission Inbox (desktop + `/m/` mobile view):** Native interactive permission requests bubble up into one queue with risk levels (`low`/`medium`/`high`), plus a desktop tray badge (`@gridstone/desktop`) and optional local QR pairing (`#code=`) so you can approve or deny from your phone on the LAN without opening a port to the internet.
- **Drift Checker:** After edits, a fast/cheap (or local) model compares your approved `plan_markdown` against `git diff --stat` and compact hunk headers. If edits wander into unexpected modules (`major_drift`), the run pauses instead of silently piling on more changes.
- **Cost Ledger & Circuit Breakers:** Tracks token usage and USD per turn in local SQLite (`~/.gridstone/state.db`), with hard caps on turns per stage, cost per run, wall-clock time, and an identical tool-call loop detector (ring buffer of size 12).
- **1-Click Stealth Mode (`Cmd+Shift+S`):** Gridstone has an optional OSRS-inspired 8-skill grid tied strictly to verified outcomes (green CI, merged PRs, Red→Green proofs — never token spend). If you'd rather not see any RPG copy at work or during a screen share, `Cmd+Shift+S` switches the entire UI to neutral engineering terminology in `< 50 ms` (verified in CI by a Playwright zero-leakage test).

Repo (MIT): `https://github.com/QuintinAdam/gridstone`

Requires Node 22.13+ (uses built-in `node:sqlite`, zero `node-gyp`). There's a built-in `mock` runtime if you want to click through the full flow before connecting your real CLI tools.

Curious how others here handle parallel Claude Code sessions right now — especially whether you prefer letting Claude manage its own plans or enforcing an external approval + drift-check gate.

---

## 2. `r/LocalLLaMA`

**Title:**
`Gridstone (MIT): local-first agent orchestrator with an "Ironman Mode" that enforces 100% loopback inference on Ollama / MLX / llama-server`

**Body:**

Most agent dashboards say "supports Ollama" and then quietly fall back to a cloud provider, leak API keys into a child process, or follow an HTTP redirect off `localhost`.

I built **Gridstone** (MIT, local-first multi-repo coding agent command center) with a strict **Local-Only / Ironman Mode** designed so you can run local models — Ollama, MLX (`mlx_lm.server`), `llama-server`, `vllm`, LM Studio, or offline `pi`/`omp` — with hard runtime guarantees against accidental cloud egress.

How the 3-layer barrier works under the hood (all verifiable in `packages/runtimes/src/utils/ironman.ts` and `packages/core/src/security/loopback.ts`):

1. **Adapter dispatch gate:** Cloud runtimes (`claude`, `agy`, `codex`, `gemini`) are rejected with `IRONMAN_VIOLATION` before any process is spawned. For `pi` and `omp`, cloud model prefixes (`anthropic/`, `openai/`, `google/`, `bedrock/`, `vertex/`) are also blocked.
2. **Loopback + DNS-rebinding + redirect guards:**
   - Only `http:` / `https:` URLs targeting `127.0.0.1`, `::1`, or `localhost` (no embedded URL credentials) are allowed.
   - Non-literal hostnames are checked via `dns.lookup(host, { all: true, verbatim: true })`, failing closed if *any* returned record falls outside `127.0.0.0/8` or `::1`.
   - Every `fetch()` in both the `ollama` and `local-openai` adapters sets `redirect: 'error'` so a 301/302 can never bounce inference traffic off loopback.
3. **Environment sanitization:** Proxy vars (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` in upper/lower case) and cloud credentials (`ANTHROPIC_*`, `OPENAI_*`, `GEMINI_*`, `GOOGLE_*`, `OPENROUTER_*`, `GROQ_*`, `DEEPSEEK_*`, `AWS_*`, etc.) are stripped from child environments; `pi`/`omp` receive `--offline` and `PI_OFFLINE=1`.

The local adapters (`ollama` via `/api/chat` NDJSON and `local-openai` via `/v1/chat/completions` SSE) run a Gridstone-owned tool loop (`read_file`, `write_file`, `list_files`, `run_command` with `argv[]` and `shell: false`, blocking writes to `.git/hooks` and `.git/config`) with interactive permission prompts and full history stored in local SQLite (`~/.gridstone/state.db`).

You can also mix local and cloud when Ironman Mode is off — for instance, using a fast local model for the **Drift Checker** stage to compare a PR diff against an approved plan without spending cloud tokens on boundary audits.

Other practical details:
- Single local WAL SQLite DB via Node 22 `node:sqlite` (zero `node-gyp`).
- Screenshots produced during QA go through local OCR (macOS Vision or Linux `tesseract`) + metadata stripping + regex PII scans before anything touches a PR.
- `Cmd+Shift+S` toggles Stealth Mode if you don't want the optional RPG skill grid/terminology visible.

Repo: `https://github.com/QuintinAdam/gridstone`

I'd appreciate feedback (and PRs/issues) from people running `mlx_lm.server`, `llama-server`, or `vllm` daily: what tool-calling quirks or context-window limits are biting you most in local coding loops?

---

## 3. `r/programming`

**Title:**
`Gridstone (MIT): notes on building a local-first AI agent orchestrator with Node 22 node:sqlite, Electron desktop shell, Trust Hash quarantine, and anti-gaming progression`

**Body:**

I'm sharing **Gridstone**, an MIT-licensed, local-first command center for running coding agents across multiple repositories, along with a few architecture choices that kept the stack small and predictable.

Repo: `https://github.com/QuintinAdam/gridstone`

### 1. Zero-`node-gyp` local persistence with Node 22 `node:sqlite`
Electron + `better-sqlite3` adds heavy install friction and native ABI churn. Instead, Gridstone requires Node `>= 22.13.0` and stores everything in one WAL-mode SQLite file (`~/.gridstone/state.db`) with 15 `STRICT` tables using the built-in `node:sqlite` module. Hot event streams go through a 50 ms micro-batch writer, and the local Hono + `ws` (`noServer: true`) server fails closed onto `127.0.0.1` with snapshot + sequence replay for reconnecting clients.

### 2. Cross-platform Electron desktop app (with legacy Swift shell)
The canonical desktop app is an Electron shell (`@gridstone/desktop`) packaging the local daemon and Vue/Vite UI for macOS Apple Silicon (`arm64`), Windows, and Linux with tray support and `electron-updater`. Everything also runs identically in any browser via the CLI, and an earlier lightweight Swift `WKWebView` + `NSStatusItem` shell remains in `desktop/macos/` as legacy/experimental.

### 3. Trust Hash quarantine on `<repo>/.gridstone.json`
Multi-repo tools have an obvious supply-chain footgun: cloning an untrusted repo that carries custom test/build/worktree commands in its config file. Gridstone splits `<repo>/.gridstone.json` into declarative fields and executable fields (`commands`, `worktreeCommand`, `presets`). Before running anything, it computes a SHA-256 hash over the deterministic, key-sorted canonical JSON of the executable fields (`packages/core/src/config/trust.ts`). If the hash doesn't match the user-approved `trustedLocalHash` stored in `~/.gridstone/state.db` (`repos.trusted_local_hash`), executable fields are quarantined and stripped automatically.

Paired with that:
- Zero `shell: true` anywhere (`argv: string[]` + `--` separators only).
- Canonical `fs.realpathSync` containment checks on file operations.
- Secret redaction across stderr, tool output previews, and stored events.
- Checkpoints created via temporary `GIT_INDEX_FILE` + `git write-tree` + private refs (`refs/gridstone/checkpoints/<runId>/<id>`), so rewinding or forking an agent run never pollutes your stash or branch history.

### 4. Anti-gaming design for an optional 1–99 skill grid
Gridstone includes an optional OSRS-style 8-skill grid (`architecture`, `smithing`, `warding`, `slayer`, `alchemy`, `agility`, `diplomacy`, `runecrafting`). Most developer gamification fails because it rewards vanity metrics (tokens burned, lines written, commits spammed). The progression engine (`packages/progression`) explicitly awards **0 XP** for tokens, LOC, prompt count, failed runs, whitespace-only diffs, or re-running green tests on an unchanged git tree hash. Every `xp_events` row carries a `UNIQUE dedupe_key`, `evidence_type`, and `evidence_ref` tied to verifiable outcomes (Red→Green test proof, green CI on merged PR, resolved review threads, zero-drift runs). And hitting `Cmd+Shift+S` switches the entire app to neutral terminology via a typed `t(key, { stealth })` dictionary enforced by a Playwright zero-leakage test.

### Tradeoffs
- Node 22.13+ is a strict floor because of `node:sqlite`.
- `v0.1.0` desktop installers are unsigned; macOS builds currently target Apple Silicon (`arm64`), while Linux/Windows/Intel macOS can also run via the CLI + browser (the `desktop/macos/` Swift shell is legacy/experimental).
- Single-user local state by design — no server-side sync or hosted accounts.

Happy to answer questions about `node:sqlite` ergonomics in practice, handling streaming NDJSON/ACP across 6 external CLI agents, or the checkpoint/quarantine internals.

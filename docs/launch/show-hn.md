# Show HN Draft — Gridstone

> **Target venue:** Hacker News (`Show HN`)
> **Posting tip:** Post Tuesday–Thursday between 08:00–11:00 PT. Stay in the thread for the first 3 hours to answer technical questions directly.

---

## Title

```text
Show HN: Gridstone – Local-first multi-repo AI agent command center (Node 22 sqlite, MIT)
```

*(Alt if you want to lead with the local-only angle:)*

```text
Show HN: Gridstone – Local-first orchestrator for Claude, Codex, Gemini, Pi, and Ollama
```

---

## Body

Hi HN,

I built **Gridstone** (`https://github.com/QuintinAdam/gridstone`), an MIT-licensed, local-first command center for running coding agents across multiple repositories in isolated git worktrees.

### Why I built this

Running one CLI agent in one repo is straightforward. Running four across three repos without dirtying your working tree, losing track of which agent is waiting for approval, letting a runaway loop burn $15 on an unchanged diff, or forgetting to scrub a stray token from a PR screenshot is where things break down. I wanted a single local daemon and UI that treats agent work like disciplined software engineering rather than an unmonitored terminal tab.

The name is a quiet triple pun: **Skill Grid** (an optional 8-skill mastery layout), **Grindstone** (showing up daily and sharpening craft), and **Runestone / Lodestone** (fast-travel between repos, branches, and isolated worktrees).

### Technical highlights

- **Zero native addons (`node:sqlite`):** The entire state store lives in a single WAL-mode SQLite database (`~/.gridstone/state.db`) with 15 `STRICT` tables via Node 22.13+ built-in `node:sqlite` — no `node-gyp`, no C++ toolchain, no external DB server. Config lives in plain JSON (`~/.gridstone/repos.json`, `~/.gridstone/settings.json`, and optional `<repo>/.gridstone.json`).
- **Thin local server (`Hono` + `ws`):** Binds strictly to `127.0.0.1` (fail-closed) with local cookie auth, WebSocket sequence replay (`noServer: true`), and QR-code pairing (`#code=`) for a responsive `/m/` mobile approval inbox. Packaged as a cross-platform Electron desktop app (`@gridstone/desktop` for macOS Apple Silicon `arm64`, Windows, and Linux; legacy/experimental Swift `WKWebView` shell kept in `desktop/macos/`).
- **9 `RuntimeId`s behind one `RuntimeAdapter` contract:** `claude`, `agy`, `pi`, `omp` (sharing `BasePiFamilyAdapter`), `codex`, `gemini`, `ollama`, `local-openai` (works with `mlx_lm.server`, `llama-server`, `vllm`, LM Studio), and an in-process `mock` runtime for deterministic testing and CI. `gridstone doctor` runs strictly read-only auth/health probes in `<= 3s` and never invokes credential-dump commands.
- **Ironman Mode (Local-Only Barrier):** Toggling Local-Only Mode enforces zero cloud egress in three layers: (1) rejects cloud runtimes (`claude`, `agy`, `codex`, `gemini`) before spawn, (2) validates `ollama`/`local-openai` URLs to loopback only (`127.0.0.1`, `::1`, `localhost`) with `dns.lookup` verification against DNS rebinding and `fetch(..., { redirect: 'error' })`, and (3) strips proxy variables and cloud API keys from child envs while forcing `--offline` on `pi`/`omp`.
- **Declarative DAG pipelines & guardrails:** Pipelines are YAML/JSON DAGs validated with Zod and cycle-checked with Kahn's topological sort. Five built-in presets cover common flows: `full-quest`, `quick-strike`, `slayer-task`, `clue-trail` (read-only through root-cause verification), and `review-only`. Stages support parallel fan-out lanes, `when` glob conditions (e.g. skipping UI/Browser QA when no frontend files changed), and three built-in checks:
  - **Git-ref checkpoints** via a temporary `GIT_INDEX_FILE` + `git write-tree` + `refs/gridstone/checkpoints/<runId>/<id>` so you can rewind or fork a stage onto a different model/runtime without touching your stash.
  - **Drift Checker & Todo Reconciliation** comparing approved plans against actual diff hunks and unchecked plan items.
  - **Screenshot PII Audit** stripping PNG/JPEG metadata in pure JS (video via `ffmpeg -map_metadata -1`), running local OCR (macOS Vision / Linux `tesseract`), and scanning for keys, emails, phone numbers, Luhn card numbers, and `/Users/<name>` paths before attaching to a PR.
- **Security defaults:** Every subprocess call uses `shell: false` with `argv: string[]` and `--` separators, canonical `fs.realpathSync` containment checks, secret redaction on logs/events, and a SHA-256 **Trust Hash quarantine** on `<repo>/.gridstone.json` that strips executable fields (`commands`, `worktreeCommand`, `presets`) until you explicitly approve the hash.
- **Optional 1–99 8-skill progression (and 1-click Stealth Mode):** If you like classic RPG pacing, Gridstone includes an optional 8-skill grid (`architecture`, `smithing`, `warding`, `slayer`, `alchemy`, `agility`, `diplomacy`, `runecrafting`) using the OSRS 1–99 exponential curve ("92 is half of 99"). Every award is proof-carrying with a `UNIQUE dedupe_key` and requires a verified engineering outcome (green CI, merged PR, Red→Green test proof, zero-drift run, local run under budget) — zero XP for token volume, LOC, or failed runs. Every RPG surface is a toggleable RuneLite-style plugin, and **`Cmd+Shift+S` / `Ctrl+Shift+S` (Stealth Mode)** swaps everything to plain neutral engineering terminology in `< 50 ms` (verified by an automated Playwright zero-leakage test).

### Quick start

```bash
git clone https://github.com/QuintinAdam/gridstone.git
cd gridstone
pnpm install && pnpm build
node packages/cli/dist/bin.js doctor
node packages/cli/dist/bin.js start
```

Requires Node `>= 22.13.0` and `pnpm >= 11`. You can try the full workflow immediately with the built-in `mock` runtime without any API keys.

### Honest tradeoffs right now

- **Node 22.13+ requirement:** Built-in `node:sqlite` keeps installation zero-native-build, at the cost of requiring a recent Node 22 release (still marked experimental in some 22.x minor lines).
- **Desktop packaging & signing:** Prebuilt Electron installers (`@gridstone/desktop`) target macOS Apple Silicon (`arm64`), Windows (`.exe`), and Linux (`.AppImage`/`.deb`), and `v0.1.0` builds are unsigned until code-signing/notarization certificates are enabled (Intel macOS users can run via CLI/browser or build from source). The earlier Swift `WKWebView` shell remains in `desktop/macos/` as legacy/experimental.
- **No cloud sync or team server:** By design, `state.db` is single-user and local-only. Shared team dashboards and RBAC are out of scope for now.
- **Upstream CLI drift:** Wrapping external coding CLIs (`claude`, `codex`, `gemini`, `agy`, `pi`, `omp`) means flag changes upstream can occasionally break an adapter; we mitigate with capability contracts and read-only `doctor` probes, but it's ongoing maintenance.
- **Codex interactive approvals:** Unlike runtimes with native JSON/ACP approval transports, `codex` still falls back to PTY handling for interactive prompts.

### Questions I'd love feedback on

1. For those running multiple agents in parallel worktrees, what's the #1 failure mode you hit that a DAG guardrail or circuit breaker didn't catch?
2. Is `node:sqlite` the right tradeoff vs. bundling `better-sqlite3`, or does the Node 22.13+ floor create friction for your setup?
3. Does the optional RPG layer feel genuinely motivating when tied strictly to verified outcomes, or do you immediately hit `Cmd+Shift+S` for Stealth Mode?
4. If you're running local models (Ollama / MLX / `llama-server`), what's missing from the loopback tool loop to make it truly dependable for small refactors and drift checks?

Happy to dig into any part of the architecture, adapter contracts, or security model in the comments.

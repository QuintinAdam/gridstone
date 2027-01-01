# X / Twitter Launch Thread — Gridstone

> **Format:** 7 tight posts, zero-hype builder voice. Keep links in Tweet 1 (or the reply) and attach the exact media listed in each slot.

---

### Tweet 1 / 7 — Hook & Overview

I built **Gridstone** — an MIT-licensed, local-first command center for running AI coding agents across multiple repos in isolated git worktrees.

- 9 runtimes (Claude, Codex, Gemini, Agy, Pi, OMP, Ollama, MLX, Mock)
- Node 22 `node:sqlite` (zero `node-gyp`)
- Optional 1–99 skill grid — 1-click Stealth Mode

`https://github.com/QuintinAdam/gridstone`

**Media slots:**
- Video: `docs/promo/gridstone-launch.mp4`
- Alt / README preview fallback: `docs/promo/gridstone-preview.gif`

---

### Tweet 2 / 7 — Why the Name + Core Workflow

Why *Gridstone*? Quiet triple pun:
- **Skill Grid** (8 engineering habits, 1–99)
- **Grindstone** (daily craft, verified outcomes only)
- **Runestone / Lodestone** (instant jumps between repos, branches, and worktrees)

Every run gets its own git worktree, Plan Approval gate, and live Permission Inbox — desktop + mobile `/m/` via local QR pairing.

**Media slots:**
- Image 1: `docs/screenshots/home-dark.png`
- Image 2: `docs/screenshots/mobile-inbox.png`

---

### Tweet 3 / 7 — 9 Runtimes & Local-Only "Ironman Mode"

One `RuntimeAdapter` contract across 9 `RuntimeId`s: `claude`, `agy`, `pi`, `omp`, `codex`, `gemini`, `ollama`, `local-openai`, and `mock`.

Toggle **Ironman Mode** for zero cloud egress:
- Cloud runtimes blocked before spawn
- Loopback-only URLs (`dns.lookup` rebinding guard + `redirect: 'error'`)
- Proxy & API keys stripped from child env

**Media slots:**
- Video: `docs/promo/gridstone-social-runtimes.mp4`
- Image (if posting static pair): `docs/screenshots/runtimes-hub.png`

---

### Tweet 4 / 7 — DAG Pipelines & Safety Guardrails

5 built-in YAML/JSON DAG presets (`full-quest`, `quick-strike`, `slayer-task`, `clue-trail`, `review-only`) with parallel fan-out lanes and conditional `when` globs:

- Git-ref checkpoints (`refs/gridstone/checkpoints/...`) to rewind or fork onto another model
- Drift Checker & Todo Reconciliation
- Local OCR Screenshot PII Audit before PR upload

**Media slots:**
- Video/GIF: `docs/promo/gridstone-preview.gif`

---

### Tweet 5 / 7 — Anti-Gaming 1–99 Skill Grid + Pure SVG Card

Most dev gamification rewards spam. Gridstone awards **0 XP** for token spend, LOC, failed runs, or unchanged git tree hashes.

Every `xp_events` row requires a `UNIQUE dedupe_key` and real proof (green CI, Red→Green test, resolved review, zero-drift PR). Export a self-contained `520×220` SVG card for your GitHub README with `gridstone export-card`.

**Media slots:**
- Image 1: `docs/screenshots/skill-grid.png`
- Image 2: `docs/sample-skill-card-dark.svg` *(export/rasterize to PNG if X rejects SVG uploads)*

---

### Tweet 6 / 7 — 1-Click Stealth Mode (`Cmd+Shift+S`)

Hate RPG labels at work or on a screen share? Hit `Cmd+Shift+S`.

In `< 50 ms`, every RPG plugin unmounts and the UI switches to plain neutral engineering terminology — enforced in CI by a Playwright zero-leakage test against `stealth=true`. Verified progress still logs quietly in `state.db`.

**Media slots:**
- Video: `docs/promo/gridstone-social-stealth.mp4`
- Image (if posting static pair): `docs/screenshots/stealth-mode.png`

---

### Tweet 7 / 7 — Security, Honest Tradeoffs & CTA

Under the hood:
- Single WAL `state.db` via Node 22 `node:sqlite`
- `shell: false`, `realpathSync` checks, secret redaction
- SHA-256 Trust Hash quarantine on `<repo>/.gridstone.json`
- Electron desktop app (`@gridstone/desktop` — macOS arm64, Win, Linux; legacy Swift shell in `desktop/macos`)

MIT licensed. Node 22.13+ required. Try it with zero API keys using the `mock` runtime:
`https://github.com/QuintinAdam/gridstone`

Feedback, bug reports, and `good-first-issue` PRs welcome.

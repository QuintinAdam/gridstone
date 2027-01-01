# Gridstone Master Execution Plan

> **Status:** Phase 0 Complete — Awaiting User Approval before Phase 1
> **Repository:** `<repo-root>` (`gridstone` — 100% greenfield, clean-room MIT open-source project)

---

## Phase Overview

| Phase | Goal | Execution Mode | Gate to Proceed |
| :--- | :--- | :--- | :--- |
| **Phase 0** | Research briefs + RFC specs + brand & progression design | 3 parallel research sessions → synthesized specs | **User approval on specs, runtime matrix & brand** |
| **Phase 1** | Core backend, runtime adapters, pipeline engine, progression engine | 4 parallel isolated git worktrees (`1A`–`1D`) | Unit + integration tests green on every package |
| **Phase 2** | Web SPA, gamified HUD / Stealth / Mobile `/m/`, Desktop shell & CLI | 3 parallel isolated git worktrees (`2A`–`2C`) | Typecheck, Vite build, Swift `.app` build green |
| **Phase 3** | Enhance UX/perf + independent E2E + clean-room & security audit | 3 dedicated sessions (`3A`–`3C`, independent reviewer) | Playwright E2E + security + clean-room 0 hits |
| **Phase 4** | Brand art, launch trailer/GIF, production-grade OSS scaffolding, launch kit | 4 dedicated sessions (`4A`–`4D`) | Visual inspection + Final Ship Criteria green |

---

## Phase 1 — Parallel Core Engineering (Isolated Worktrees)

First commit on Phase 1 freezes `packages/core/src/types/*` barrel exports so all 4 tracks compile cleanly with zero shared-file merge conflicts.

| Track | Package / Ownership | Key Deliverables |
| :--- | :--- | :--- |
| **1A** | `packages/core/` | `node:sqlite` WAL store (`state.db`, 15 `STRICT` tables, 50 ms micro-batch event writer), `~/.gridstone/repos.json` + `.gridstone.json` Trust Hash loader, Smart Stack Auto-Detector, security utils (`realpathSync`, `shell: false`, token crypto, secret redactor), pricing table. |
| **1B** | `packages/runtimes/` | `RuntimeAdapter` contract + `claude`, `agy`, `BasePiFamilyAdapter` (`pi`, `omp`), `codex`, `gemini`, `ollama`, `local-openai`, `mock` adapters; `doctor` read-only probes; 2-tier Health Ping; 3-layer Ironman Mode enforcement; POSIX process-group cancellation. |
| **1C** | `packages/pipeline/` | Zod DAG validator + Kahn cycle check, 5 built-in presets (`full-quest`, `quick-strike`, `slayer-task`, `clue-trail`, `review-only`), parallel lanes, `when` globs, git ref checkpoints (Rewind & Fork), Drift Checker, Todo Reconciliation Gate, Screenshot PII Audit (`ffmpeg` + Vision/tesseract + `gh pr comment --attach`), PR Watch loop, Cost/Loop Circuit Breakers. |
| **1D** | `packages/progression/` | OSRS 1–99 curve math, 8-skill proof-carrying XP calculator (`dedupe_key`), Mastery Bracket multipliers, RuneLite-style `GridstonePlugin` registry (12 built-in plugins), Slayer Queue sync, 5-step Clue Trail templates, Ironman/HCIM tracker, 24-slot Collection Log, `520×220` pure-SVG Skill Card generator. |

---

## Phase 2 — Frontend, Stealth Mode, Mobile & Desktop Shell

| Track | Package / Ownership | Key Deliverables |
| :--- | :--- | :--- |
| **2A** | `packages/server/` & `packages/web/` (core views) | Hono HTTP + `ws` (`noServer: true`, snapshot + seq replay), local cookie auth + QR `#code=` pairing, Fleet sidebar, 60s Add-Repo Wizard, Settings → Runtimes & Sign-In Hub, Bank Presets, Pipeline Track & Visual Editor, Plan Review & Diff viewer, "Needs You" Inbox, Cost Ledger, Evidence Gallery, `Cmd+K` palette. |
| **2B** | `packages/web/` (HUD, Stealth, Themes, `/m/`) | Floating XP Drops, 8-Skill Grid drawer, Collection Log, 1-click Stealth Mode (`Cmd+Shift+S`) + typed `t(key, { stealth })` dictionary, 4 built-in WCAG themes + custom CSS/JSON loader, instructive coaching pills, responsive `/m/` Mobile PWA + QR scanner pairing. |
| **2C** | `packages/cli/` & `desktop/macos/` | `gridstone` CLI (`start`, `dev`, `add`, `doctor`, `presets`, `pair`, `export-card`), native Swift `WKWebView` + `NSStatusItem` live "Needs You" badge + `UNUserNotificationCenter` alerts, `scripts/bundle-macos-app.sh`. |

---

## Phase 3 — Enhance & Adversarial Verify (Independent Sessions)

- **3A — UX & Performance Enhancement:** Startup latency profiling (`< 80 ms`), virtualized log FPS audit (50k lines at 60 FPS), keyboard-only navigation pass, empty states, error recovery, first-run onboarding copy.
- **3B — Independent Verification & Playwright E2E:** Run full Vitest suites + Playwright E2E on a clean `GRIDSTONE_HOME` across Obsidian Stone, Parchment Light, Stealth Mode (automated zero-leakage assertion), and Mobile `/m/` (`Add Repo → Doctor → Pipeline Run → Plan Approval → Permission Approval → XP Drop → Rewind/Fork → Ironman Mode → SVG Card Export` via `mock` runtime).
- **3C — Clean-Room & Security Audit:** Automated grep + manual review confirming zero leakage from forbidden repos/themes/private data, plus adversarial review of auth cookies, pairing tokens, CSWSH Origin checks, `shell: false`, path traversal, secret redaction, and PII screenshot scrubbing.

---

## Phase 4 — Brand Art, Launch Media, OSS Polish & Marketing

- **4A — Brand Art & Visual Asset Studio:** Geometric Gridstone SVG/PNG/ICNS/favicon/maskable icons, `docs/hero-banner.png`, `docs/og-card.png`, 8 cohesive skill SVGs + Ironman/HCIM/Slayer/Clue badges + pipeline glyphs, and `docs/screenshots/` gallery seeded via `mock` runtime.
- **4B — Promo Video & Preview GIF:** 45–60s 1080p launch trailer (`docs/promo/gridstone-launch.mp4`), 15s looping README preview GIF (`docs/promo/gridstone-preview.gif`), and 2 short social cutdowns using Playwright + `isocast` / `ffmpeg`.
- **4C — Wiki, Landing Site & Community Scaffolding (open-source-ready):** Standout `README.md`, `docs/wiki/` + `wiki-sync.yml`, `docs/site/` + `pages.yml`, MIT `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `CHANGELOG.md`, `CITATION.cff`, `.github/CODEOWNERS`, `dependabot.yml`, `release.yml`, `ci.yml` (macOS + Ubuntu + Playwright), `codeql.yml`, `scorecard.yml`, `links.yml`, `ISSUE_TEMPLATE/`, `PULL_REQUEST_TEMPLATE.md`, `templates/`, `skills/gridstone/SKILL.md`.
- **4D — Open-Source Launch Kit (`docs/launch/`):** `show-hn.md`, `reddit-posts.md`, `x-launch-thread.md`, `good-first-issues.md`, and `CHECKLIST.md`.

---

## Final Ship Criteria

1. All unit, integration, lint (`biome`), typecheck (`tsc -b`), and Playwright E2E suites pass on a clean state directory.
2. Fresh-machine dogfooding succeeds: add a real local repo, run `gridstone doctor` (detects installed `claude`, `agy`, `pi`/`omp`, `ollama`), run a live end-to-end pipeline, confirm Stealth Mode & SVG Skill Card export, verify responsive UI.
3. Clean-room & security audit confirms **0** references to forbidden repos, themes, or private data across all files and git history.
4. Hero art, 8 custom skill icons, screenshot gallery, 1080p launch video, README GIF, wiki, landing site, CI/Scorecard workflows, and launch kit are generated, visually inspected, and verified.

# Changelog

All notable changes to **Gridstone** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2027-01-01

### Added
- **Monorepo Foundation (`packages/*`):** Strict acyclic ESM TypeScript workspace on Node.js `>=22.13.0` with built-in `node:sqlite` (zero `node-gyp`).
- **Unified Local State (`@gridstone/core`):** Single WAL SQLite database at `~/.gridstone/state.db` (15 `STRICT` tables), two-layer JSON config (`~/.gridstone/repos.json`, `~/.gridstone/settings.json`, `<repo>/.gridstone.json`), read-only stack auto-detector, Trust Hash quarantine, canonical realpath checks, secret redaction, and `shell: false` subprocess runner.
- **9 AI Runtime Adapters (`@gridstone/runtimes`):** Unified `RuntimeAdapter` contract covering `claude`, `agy`, `pi`, `omp`, `codex`, `gemini`, `ollama`, `local-openai`, and `mock`, plus read-only `gridstone doctor --redact` diagnostics and 3-layer Ironman local-only egress blocking.
- **Pipeline DAG Engine & Guardrails (`@gridstone/pipeline`):** Zod-validated YAML/JSON DAG runner with Kahn topological sorting, 5 built-in presets (`full-quest`, `quick-strike`, `slayer-task`, `clue-trail`, `review-only`), git-tree checkpoints (rewind/fork), drift checker, todo reconciliation, screenshot/video PII audit, PR watch, and runaway-loop circuit breakers.
- **8-Skill Progression & Plugin System (`@gridstone/progression`):** Proof-carrying 1–99 exponential XP curve across `architecture`, `smithing`, `warding`, `slayer`, `alchemy`, `agility`, `diplomacy`, and `runecrafting`, 12 built-in toggleable plugins, 24-slot Collection Log, Slayer Tasks, Clue Trails, Ironman/Hardcore Ironman modes, WCAG theme linter, 1-click Stealth Mode dictionary, and self-contained `520×220` SVG skill card exporter.
- **HTTP API, WebSocket Hub & Mobile Pairing (`@gridstone/server`):** Hono server binding `127.0.0.1:4370` by default (opt-in `--tailscale`), `HttpOnly; SameSite=Strict` session exchange, SHA-256 device tokens, pre-upgrade `Host`/`Origin` validation, and replayable `seq`-cursor WebSocket streaming.
- **Web SPA & Mobile PWA (`@gridstone/web`):** Vue 3.5 + Vite 6 + Tailwind v4 UI with Obsidian Stone, Parchment Light, Iron Slate, and High Contrast themes, virtualized 60 FPS log streaming, `Cmd+K` palette, `Cmd+Shift+S` Stealth Mode, Bank Presets, Runtimes Hub, Visual Pipeline Builder, and `/m/` mobile triage PWA.
- **CLI & Desktop Apps (`@gridstone/cli`, `@gridstone/desktop`, `desktop/macos`):** `gridstone` CLI (`start`/`up`, `dev`, `add`, `doctor`, `presets`, `run`, `pair`, `export-card`), canonical cross-platform Electron desktop app (`@gridstone/desktop` with `electron-updater` and macOS `arm64`/Windows/Linux installers), and legacy/experimental Swift `WKWebView` + `NSStatusItem` shell (`desktop/macos`, `scripts/build-macos-shell.sh`, `scripts/bundle-macos-app.sh`).
- **Open-Source Scaffolding:** Complete wiki (`docs/wiki/`), interactive landing site (`docs/site/index.html`), starter repo/pipeline/theme templates (`templates/`), agent skill (`skills/gridstone/SKILL.md`), CI/security/release workflows, and governance docs.

### Security
- Enforced `shell: false` with `argv: string[]` across config, pipeline, and runtime layers.
- Enforced fail-closed `127.0.0.1` binding, single-use WS tickets, DNS-rebinding protection, and `TRUST` SHA-256 quarantine on repo-local `.gridstone.json`.
- Blocked credential-printing runtime commands during `gridstone doctor`.

[Unreleased]: https://github.com/QuintinAdam/gridstone/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/QuintinAdam/gridstone/releases/tag/v0.1.0

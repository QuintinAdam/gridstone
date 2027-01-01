# Gridstone Wiki

Welcome to the official documentation for **Gridstone** (`gridstone`) — a fast, local-first, open-source multi-repo AI agent command center built on Node.js 22+ (`node:sqlite`), Vue 3, Hono, and an Electron desktop app (`@gridstone/desktop`, with a legacy/experimental Swift shell in `desktop/macos`).

## Core Design Principles

- **Zero Native Compilation:** Uses Node.js `>=22.13.0` built-in `node:sqlite` (`~/.gridstone/state.db`, WAL mode, 15 `STRICT` tables).
- **Universal Repo Support:** Onboard any git repository (JS/TS, Rails, Rust, Python, Go, Terraform) in under 60 seconds with read-only stack auto-detection and two-layer JSON config.
- **Fail-Closed Local Security:** Loopback-only default (`127.0.0.1:4370`), `shell: false` with `argv: string[]` everywhere, SHA-256 Trust Hash quarantine on `<repo>/.gridstone.json`, secret redaction, and 3-layer Ironman local-only egress blocking.
- **9 Runtime Adapters:** Unified contract across `claude`, `agy`, `pi`, `omp`, `codex`, `gemini`, `ollama`, `local-openai`, and `mock`.
- **5 Built-In Pipeline Presets:** `full-quest`, `quick-strike`, `slayer-task`, `clue-trail`, and `review-only`.
- **8-Skill Engineering Grid & 1-Click Stealth Mode:** Proof-carrying progression across `architecture`, `smithing`, `warding`, `slayer`, `alchemy`, `agility`, `diplomacy`, and `runecrafting` — toggleable into clean neutral engineering terminology via `Cmd+Shift+S` / `Ctrl+Shift+S`.

## Guide Index

| Guide | What You Will Learn |
| :--- | :--- |
| [[Quick Start & Adding Repos|Quick-Start-and-Adding-Repos]] | Build from source, register repos with `gridstone add`, understand `~/.gridstone/` and Trust Hash quarantine. |
| [[Connecting Claude, Antigravity & Pi|Connecting-Claude-Antigravity-and-Pi]] | Set up all 9 `RuntimeId`s, run safe `gridstone doctor --redact` probes, and review auth methods. |
| [[Custom Pipelines & Bank Presets|Custom-Pipelines-and-Bank-Presets]] | Author YAML/JSON DAG pipelines, parallel fan-out lanes, guardrails, checkpoints, and 1-click Bank Presets. |
| [[The 8-Skill System & Stealth Mode|The-8-Skill-System-and-Stealth-Mode]] | How the 1–99 XP curve works, anti-gaming rules, Collection Log, Slayer, Clue Trails, SVG cards, and Stealth Mode. |
| [[Ironman Local Model Guide|Ironman-Local-Model-Guide]] | Run air-gapped with `ollama`, MLX / `local-openai`, and offline `pi`/`omp` under the 3-layer egress barrier. |
| [[Mobile & Tailscale Setup|Mobile-Tailscale-Setup]] | Pair phones to the `/m/` mobile triage PWA over Tailscale (`100.64.0.0/10`) using QR fragment codes. |
| [[Writing Plugins & Custom Themes|Writing-Plugins-and-Custom-Themes]] | Build manifest-validated plugins and WCAG AA-verified custom themes under `~/.gridstone/`. |

## State & Config Map

| Path | Trust Level | Purpose |
| :--- | :--- | :--- |
| `~/.gridstone/state.db` | Trusted (local) | Single WAL SQLite DB (repos, presets, bank presets, runs, stages, events, checkpoints, permissions, cost ledger, XP, collection log, slayer tasks, plugin settings, pairing tokens). |
| `~/.gridstone/repos.json` | Trusted (`0600`) | Global defaults, registered repo overrides, approved `argv: string[]` commands, and notification hooks. |
| `~/.gridstone/settings.json` | Trusted (`0600`) | Active theme, Stealth Mode default, Ironman mode, daily budget cap, log retention, local endpoints, enabled plugins. |
| `~/.gridstone/daemon.lock` | Trusted (`0600`) | Ephemeral PID, bound host/port, URL, and 256-bit `localToken` for loopback auth exchange. |
| `<repo>/.gridstone.json` | Untrusted until hashed | Team-shareable repo profile; executable fields quarantined behind SHA-256 `repos.trusted_local_hash`. |

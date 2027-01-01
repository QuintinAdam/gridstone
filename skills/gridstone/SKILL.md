---
name: gridstone
description: Operate Gridstone CLI safely to register repositories, diagnose AI runtimes with secret redaction, manage pipeline presets, launch or dry-run pipelines, and export SVG skill cards.
---

# Gridstone Agent Skill

Use this skill when interacting with **Gridstone** (`gridstone`), a local-first multi-repo AI agent command center storing state in `~/.gridstone/state.db` and JSON configuration in `~/.gridstone/repos.json` and `~/.gridstone/settings.json`.

## Safety Rules (Always Follow)

1. **Always pass `--redact`** when running diagnostics (`gridstone doctor --json --redact`). Never inspect or print raw credentials from `~/.claude/.credentials.json`, `~/.codex/auth.json`, `~/.gemini/oauth_creds.json`, or token-exporting CLI subcommands.
2. **Dry-run before launching real pipelines** (`gridstone run <repo> --preset <id> --dry-run`) to validate DAG topology, runtime compatibility, and Ironman local-only constraints.
3. **Never auto-pass `--trust`** on an unfamiliar repository's `.gridstone.json`. Inspect `<repo>/.gridstone.json` first and confirm every command entry uses a safe `string[]` argv array.
4. **Never pass `--host 0.0.0.0`** unless the user explicitly asks; keep the daemon on loopback (`127.0.0.1:4370`) or opt-in `--tailscale`.
5. **Respect Ironman Mode (`--ironman` / `standard` / `hardcore`).** Only `ollama`, `local-openai`, `mock`, and offline-configured `pi`/`omp` are eligible when local-only enforcement is active.

## Core Commands

### 1. Register or Scan Repositories
```bash
gridstone add .                       # Detect stack and register current git repo
gridstone add ~/Code --scan           # Batch-scan workspace directories for git repos
gridstone add . --name my-app --trust # Register and approve current .gridstone.json Trust Hash
```
Returns detected languages, frameworks, proposed `argv: string[]` commands, UI globs, agent docs, skills, and Trust Hash status.

### 2. Diagnose All 9 Runtimes Safely
```bash
gridstone doctor --redact             # Human-readable table (<= 3s per probe)
gridstone doctor --json --redact      # Structured JSON for automation
gridstone doctor --redact --ping      # Include health ping latency
```
Covers exact 9 `RuntimeId`s: `claude`, `agy`, `pi`, `omp`, `codex`, `gemini`, `ollama`, `local-openai`, `mock`.

### 3. Manage Pipeline Presets
```bash
gridstone presets list
gridstone presets export full-quest --out ./full-quest.yml
gridstone presets import ./templates/pipelines/docs-only.yml
```
Built-in presets (5): `full-quest`, `quick-strike`, `slayer-task`, `clue-trail`, `review-only`.

### 4. Validate or Queue a Pipeline Run
```bash
# Dry-run DAG + Ironman check (zero cost, no edits)
gridstone run my-app --preset full-quest --dry-run

# Queue a real run against the local daemon
gridstone run my-app --preset quick-strike --prompt "Fix failing unit test in auth middleware" --runtime claude

# Enforce strict local-only Ironman execution
gridstone run my-app --preset slayer-task --prompt "Resolve issue #42" --runtime ollama --ironman
```

### 5. Export Self-Contained Skill Card SVG
```bash
gridstone export-card --out card.svg --theme dark --handle engineer
gridstone export-card --out card-light.svg --theme light --handle engineer
gridstone export-card --out card-stealth.svg --stealth --handle engineer
```

### 6. Start the Daemon
```bash
gridstone start --demo --no-open      # Deterministic mock data, headless
gridstone start --stealth             # Neutral engineering terminology
gridstone start --tailscale           # Bind strictly to 100.64.0.0/10 Tailscale IPv4
```

## Troubleshooting Hints

- **"quarantined — pass --trust to approve"**: Inspect `<repo>/.gridstone.json` `commands` and `worktreeCommand` entries, verify all are safe `string[]` arrays, then ask the user before re-running `gridstone add <path> --trust`.
- **"Ironman validation failed"**: Switch `--runtime` to `ollama`, `local-openai`, or `mock` (or verify local loopback endpoint in `~/.gridstone/settings.json`).
- **Daemon unreachable**: Check `~/.gridstone/daemon.lock` or start `gridstone start --no-open`.

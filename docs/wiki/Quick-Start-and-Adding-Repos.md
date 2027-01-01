# Quick Start & Adding Repos

Get **Gridstone** running locally with zero API keys or native addon builds in under 60 seconds.

## Prerequisites

- **Node.js** `>= 22.13.0` (built-in `node:sqlite`, zero `node-gyp`)
- **pnpm** `>= 10.0.0`
- **Git** `>= 2.38`
- *(Optional on macOS)* Xcode Command Line Tools (`swiftc`) for `Gridstone.app`

## 1. Install & Build

```bash
git clone https://github.com/gridstone-dev/gridstone.git
cd gridstone
pnpm install && pnpm build
```

You can also invoke the CLI directly via `pnpm exec gridstone` or `node packages/cli/dist/bin.js` (or `pnpm dev` for demo mode).

## 2. Launch in Demo Mode

Start the daemon with deterministic `mock` runtime runs and sample progression data:

```bash
gridstone start --demo
# or headless without opening a browser:
gridstone start --demo --no-open
# or directly in neutral Stealth Mode:
gridstone start --demo --stealth
```

The server binds fail-closed to `http://127.0.0.1:4370` by default. Override the state directory anytime with `--home <dir>` or change port with `--port <num>`.

### Native macOS Menu-Bar Shell

```bash
bash scripts/build-macos-shell.sh      # Compiles Swift WKWebView + NSStatusItem (~2-3s)
bash scripts/bundle-macos-app.sh       # Produces dist/Gridstone.app
```

## 3. Add Your Repositories

`gridstone add` performs **read-only** filesystem stack auto-detection (`stat` + bounded reads `<= 64 KB`, zero subprocess execution) across JS/TS, Ruby/Rails, Rust, Python, Go, Terraform, `mise.toml`/`.tool-versions`, `Makefile`/`Justfile`, and agent docs (`AGENTS.md`, `CLAUDE.md`, `.agents/skills/*/SKILL.md`).

```bash
# Register the current git repository
gridstone add .

# Register with a custom display name
gridstone add ~/Code/my-service --name my-service

# Batch-scan a workspace folder for git repositories
gridstone add ~/Code --scan

# Clone an https:// or ssh:// git URL into ~/.gridstone/repos/<name>
gridstone add https://github.com/example/my-app.git
```

Insecure `http://` git URLs are rejected automatically.

## 4. Two-Layer Config & Trust Hash Quarantine

Gridstone separates **team-shareable repo config** from **trusted local overrides**:

| Layer | Path | Behavior |
| :--- | :--- | :--- |
| Global trusted config | `~/.gridstone/repos.json` (`0600`) | Approved `commands`, default runtime/model, budget cap, worktree root, notification hook (`argv: string[]`). |
| Repo-local config | `<repo>/.gridstone.json` | Declarative metadata (`displayName`, `globs`, `agentDocs`, `skillDirs`) loads immediately. Executable fields (`commands`, `worktreeCommand`) are **quarantined** until approved. |

### Approving a `.gridstone.json` Trust Hash

First inspect `<repo>/.gridstone.json` to ensure all commands are safe `string[]` argv arrays (raw shell strings fail Zod validation). Then approve the SHA-256 Trust Hash:

```bash
gridstone add ~/Code/my-app --trust
```

Or via HTTP API after authenticating:

```text
POST /api/repos/:id/trust
```

Whenever any executable field in `<repo>/.gridstone.json` changes, its SHA-256 hash no longer matches `repos.trusted_local_hash` in `~/.gridstone/state.db` and Gridstone automatically re-quarantines it until re-approved.

## 5. Starter Templates

Copy a ready-made `.gridstone.json` from `templates/repos/`:
- `typescript-monorepo.gridstone.json`
- `rails-app.gridstone.json`
- `rust-crate.gridstone.json`
- `python-uv.gridstone.json`
- `go-service.gridstone.json`

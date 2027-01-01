<div align="center">
  <img src="docs/hero-banner.png" alt="Gridstone — Local-first multi-repo AI agent command center" width="100%" />

  <h1>Gridstone</h1>
  <p><strong>Local-first, gamified multi-repo AI agent command center.</strong><br />
  Built on Node.js 22+ <code>node:sqlite</code>, Vue 3, Hono, and an Electron desktop app (<code>@gridstone/desktop</code>) — zero <code>node-gyp</code>, zero cloud telemetry.</p>

  <p>
    <a href="https://github.com/QuintinAdam/gridstone/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/QuintinAdam/gridstone/ci.yml?branch=main&amp;label=CI&amp;style=flat-square&amp;color=3E9B6E" alt="CI Status" /></a>
    <a href="https://github.com/QuintinAdam/gridstone/actions/workflows/pages.yml"><img src="https://img.shields.io/github/actions/workflow/status/QuintinAdam/gridstone/pages.yml?branch=main&amp;label=Pages&amp;style=flat-square&amp;color=6A96C4" alt="Pages Status" /></a>
    <a href="https://github.com/QuintinAdam/gridstone/actions/workflows/codeql.yml"><img src="https://img.shields.io/github/actions/workflow/status/QuintinAdam/gridstone/codeql.yml?branch=main&amp;label=CodeQL&amp;style=flat-square&amp;color=C89B3C" alt="CodeQL Status" /></a>
    <a href="https://securityscorecards.dev/viewer/?uri=github.com/QuintinAdam/gridstone"><img src="https://api.securityscorecards.dev/projects/github.com/QuintinAdam/gridstone/badge" alt="OpenSSF Scorecard" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-C89B3C?style=flat-square" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/Node-%E2%89%A522.13-3E9B6E?style=flat-square" alt="Node 22+" />
    <img src="https://img.shields.io/badge/node--gyp-zero-8BA4C8?style=flat-square" alt="Zero node-gyp" />
  </p>

  <p>
    <a href="#download-desktop-app">Download</a> ·
    <a href="#60-second-quick-start">Quick Start</a> ·
    <a href="#interface-gallery">Gallery</a> ·
    <a href="#runtime-compatibility-matrix">Runtimes</a> ·
    <a href="#customizable-pipelines--guardrails">Pipelines</a> ·
    <a href="#the-8-skill-engineering-grid">8-Skill Grid</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="https://quintinadam.github.io/gridstone/">Landing Site</a> ·
    <a href="https://github.com/QuintinAdam/gridstone/wiki">Wiki</a>
  </p>
</div>

---

## Download Desktop App

Prebuilt installers for **macOS Apple Silicon (`arm64`: `.dmg` / `.zip`)**, **Windows (`.exe`)**, and **Linux (`.AppImage` / `.deb`)** are published on GitHub Releases along with `SHA256SUMS.txt`:

- **[Download latest release → `github.com/QuintinAdam/gridstone/releases/latest`](https://github.com/QuintinAdam/gridstone/releases/latest)**

> **Note for unsigned `v0.1.0` builds:** macOS Gatekeeper may show an unverified developer prompt on first launch. Either **Right-Click → Open** on `Gridstone.app` in `/Applications`, or run:
>
> ```bash
> xattr -cr /Applications/Gridstone.app
> ```
>
> On Windows SmartScreen, choose **More info → Run anyway**. See [`docs/RELEASE_SIGNING.md`](docs/RELEASE_SIGNING.md) for checksum verification, Apple notarization, and Windows signing details.

---

## Promo Walkthrough

<div align="center">
  <a href="docs/promo/gridstone-launch.mp4">
    <img src="docs/promo/gridstone-preview.gif" alt="Gridstone walkthrough preview" width="100%" />
  </a>
  <p><em>Click the preview to open the full launch walkthrough video (<a href="docs/promo/gridstone-launch.mp4"><code>docs/promo/gridstone-launch.mp4</code></a>).</em></p>
</div>

---

## Interface Gallery

<table>
  <tr>
    <td width="25%" align="center">
      <img src="docs/screenshots/home-dark.png" alt="Obsidian Stone Dark Home" width="100%" /><br />
      <sub><strong>Obsidian Stone</strong> (Default Dark)</sub>
    </td>
    <td width="25%" align="center">
      <img src="docs/screenshots/home-light.png" alt="Parchment Light Home" width="100%" /><br />
      <sub><strong>Parchment Light</strong></sub>
    </td>
    <td width="25%" align="center">
      <img src="docs/screenshots/stealth-mode.png" alt="Stealth Mode" width="100%" /><br />
      <sub><strong>Stealth Mode</strong> (<code>Cmd+Shift+S</code>)</sub>
    </td>
    <td width="25%" align="center">
      <img src="docs/screenshots/skill-grid.png" alt="8-Skill Engineering Grid" width="100%" /><br />
      <sub><strong>8-Skill Grid &amp; XP</strong></sub>
    </td>
  </tr>
  <tr>
    <td width="25%" align="center">
      <img src="docs/screenshots/pipeline-builder.png" alt="Visual Pipeline Builder" width="100%" /><br />
      <sub><strong>Pipeline DAG Builder</strong></sub>
    </td>
    <td width="25%" align="center">
      <img src="docs/screenshots/add-repo-wizard.png" alt="Add Repo Wizard" width="100%" /><br />
      <sub><strong>Add Repo &amp; Trust Hash</strong></sub>
    </td>
    <td width="25%" align="center">
      <img src="docs/screenshots/runtimes-hub.png" alt="Runtimes and Sign-In Hub" width="100%" /><br />
      <sub><strong>Runtimes &amp; Doctor Hub</strong></sub>
    </td>
    <td width="25%" align="center">
      <img src="docs/screenshots/mobile-inbox.png" alt="Mobile PWA Inbox" width="100%" /><br />
      <sub><strong>Mobile <code>/m/</code> PWA Inbox</strong></sub>
    </td>
  </tr>
</table>

---

## Why the Name *Gridstone*?

The name is a quiet triple pun that still reads like a crisp, serious tool on a resume or GitHub profile:

1. **Skill Grid** — nods to the classic RPG skill grid, adapted into Gridstone's 8-skill engineering grid.
2. **Grindstone** — showing up daily and sharpening real, verified engineering craft.
3. **Runestone / Lodestone** — instant fast-travel between repositories, branches, and isolated git worktrees.

---

## 60-Second Quick Start

**Requirements:** Node.js `>= 22.13.0`, pnpm `>= 11.0.0`, Git `>= 2.38` *(optional: Xcode Command Line Tools only for the legacy/experimental `desktop/macos` Swift shell)*.

```bash
# 1. Clone, install & build (zero node-gyp compilation)
git clone https://github.com/QuintinAdam/gridstone.git
cd gridstone
pnpm install && pnpm build

# 2. Safely probe all 9 AI runtimes (read-only, redacted by default)
node packages/cli/dist/bin.js doctor --redact

# 3. Launch in demo mode (deterministic mock runs, no API keys required)
node packages/cli/dist/bin.js start --demo

# 4. Register a repository (or batch-scan a workspace folder)
node packages/cli/dist/bin.js add ~/Code/my-app
node packages/cli/dist/bin.js add ~/Code --scan

# 5. Export your self-contained 520x220 GitHub profile SVG skill card
node packages/cli/dist/bin.js export-card --out card.svg --theme dark --handle your-handle
```

> **Optional global `gridstone` command:** Run `(cd packages/cli && npm link)` if you prefer invoking `gridstone` directly without the `node packages/cli/dist/bin.js` prefix.

### Optional: Build Desktop App from Source (`@gridstone/desktop`)

Canonical cross-platform Electron desktop shell (macOS `arm64`, Windows, and Linux) with tray badge and `electron-updater` support:

```bash
pnpm --filter @gridstone/desktop dev         # Build & launch Electron app locally
pnpm --filter @gridstone/desktop dist:mac    # Build macOS arm64 .dmg / .zip
pnpm --filter @gridstone/desktop dist:win    # Build Windows .exe
pnpm --filter @gridstone/desktop dist:linux  # Build Linux .AppImage / .deb
```

*Legacy / experimental:* The zero-dependency Swift `WKWebView` + `NSStatusItem` shell remains in `desktop/macos/` (`bash scripts/build-macos-shell.sh && bash scripts/bundle-macos-app.sh`).

> **Tip:** Pass `--stealth` to `node packages/cli/dist/bin.js start` (or press `Cmd+Shift+S` / `Ctrl+Shift+S` anytime) for clean, neutral corporate engineering terminology. Use `--tailscale` + `node packages/cli/dist/bin.js pair --tailscale` to approve runs from the `/m/` mobile PWA.

---

## Runtime Compatibility Matrix

Gridstone normalizes **9 exact `RuntimeId`s** across 8 adapters (`pi` and `omp` share `BasePiFamilyAdapter` while staying independently registered and diagnosed).

| `RuntimeId` | Display Name | Binary / Endpoint | Transport | Interactive Approvals | Cost Tracking | Ironman Eligible |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: |
| `claude` | Claude Code | `claude` | stdio NDJSON (`stream-json`) | Yes (`--permission-prompts host`) | Reported USD | No |
| `agy` | Antigravity CLI | `agy` | stdio NDJSON / ACP JSON-RPC | Yes (`agy acp --stdio`) | Quota | No |
| `pi` | Pi | `pi` | stdio JSON / RPC NDJSON | Yes (`--mode rpc`) | Partial | Conditional (`--offline` + local) |
| `omp` | Oh My Pi | `omp` | stdio JSON / RPC / ACP | Yes (`--mode=rpc-ui` / `acp`) | Reported USD | Conditional (`--offline` + local) |
| `codex` | OpenAI Codex CLI | `codex` | stdio JSONL (`codex exec --json`) | PTY fallback | Estimated | No |
| `gemini` | Gemini CLI | `gemini` | stdio JSONL / ACP JSON-RPC | Yes (`--acp`) | Estimated | No |
| `ollama` | Ollama (Local) | `http://127.0.0.1:11434` | HTTP NDJSON (`/api/chat`) | Yes (in-process loop) | `$0.00` | **Yes** |
| `local-openai` | MLX / Local OpenAI | `http://127.0.0.1:<port>` | HTTP SSE (`/v1/chat/completions`) | Yes (in-process loop) | `$0.00` | **Yes** |
| `mock` | Mock Runtime | In-process | AsyncIterable fixtures | Yes (in-process) | `$0.00` | **Yes** |

---

## Customizable Pipelines & Guardrails

Every pipeline is Zod-validated YAML/JSON, cycle-checked via Kahn's topological sort, and round-trips cleanly with the visual DAG editor. Save reusable 1-click run loadouts as **Bank Presets** (`~/.gridstone/state.db`).

### 5 Built-In Presets

| Preset ID | Display Name | Stealth Name | Stage Flow |
| :--- | :--- | :--- | :--- |
| `full-quest` | **Full Quest** | Standard Pipeline | `Plan → Approval → Design [UI] → Build → Simplify → Parallel [Lint, Tests, Browser QA [UI], Drift Check, Todo Reconcile, Review] → Screenshot PII Audit → Wrap Up → PR Watch` |
| `quick-strike` | **Quick Strike** | Focused Task | `Plan → Build → Verify → PR` |
| `slayer-task` | **Slayer Task** | Issue Fix | `Load Issue/TODO → Red→Green Fix → Verify + Drift Check → PR Ready` |
| `clue-trail` | **Clue Trail** | Root-Cause Investigation | `Observe → Hypothesize → Gather Evidence → Verify Root Cause → Recommend Fix` *(read-only through Step 4)* |
| `review-only` | **Review Only** | Code Review | `Checkout Diff → Parallel [Security, Correctness, Performance, Conventions] → Deduplicated Findings Gate` |

Starter templates live under [`templates/`](templates/) — including 5 repo profiles (`typescript-monorepo`, `rails-app`, `rust-crate`, `python-uv`, `go-service`), 2 pipeline presets (`docs-only`, `security-sweep`), and the WCAG AA [`slate-amber`](templates/themes/slate-amber.json) theme.

### Fail-Closed Security & Safety Guardrails

- **Trust Hash Quarantine:** Executable fields (`commands`, `worktreeCommand`, `presets`) inside repo-local `<repo>/.gridstone.json` stay quarantined until approved by SHA-256 (`repos.trusted_local_hash`). Every command must be a `string[]` argv array executed with `shell: false`.
- **Drift Checker (`drift_checker`):** Compares approved plans against diffs using a fast/cheap or local model; pauses runs on `major_drift`.
- **Todo Reconciliation (`todo_reconcile`):** Blocks completion if required `- [ ]` plan items remain unchecked.
- **Screenshot & Video PII Audit (`screenshot_pii_audit`):** Scrubs PNG/JPEG/video metadata, runs local OCR (macOS Vision or Linux `tesseract`), scans for keys/emails/phones/cards/private IPs, and quarantines flagged media behind a human `pii_override` gate.
- **Runaway-Loop Circuit Breakers:** Trips to `circuit_open` on `maxTurnsPerStage`, `maxCostUsd`, `maxWallClockMs`, identical tool-call loops, or consecutive zero-progress turns.
- **3-Layer Ironman Local-Only Barrier:** Rejects cloud adapters before spawn, validates loopback DNS resolution (`127.0.0.0/8` / `::1`), and strips proxy and cloud API key env vars.

---

## The 8-Skill Engineering Grid

XP is strictly **proof-carrying and outcome-verified** inside `~/.gridstone/state.db` (`UNIQUE dedupe_key` + real evidence references) — zero XP for raw tokens, LOC volume, or failed runs. Levels follow the classic exponential 1–99 curve where **Level 92 is half of 99** (`6,517,253` / `13,034,431` XP, max Total Level **`792`**).

| Skill | Craft Focus | Example Verified Trigger |
| :--- | :--- | :--- |
| **Architecture** | Plan & diagnose before editing | Approved plan → merged PR; verified Clue Trail root cause |
| **Smithing** | Forge clean, focused PRs | Isolated worktree PR merged w/ green CI; zero-drift bonus |
| **Warding** | Verify, scrub & guard | Red→Green proof; secret/PII catch & fix; green CI coverage delta |
| **Slayer** | Eliminate issues & debt | Close assigned Slayer Task PR; clear aged `TODO`/`FIXME` |
| **Alchemy** | Cost, routing & context | Right-sized model routing under budget; Ironman local run |
| **Agility** | Parallel worktree cadence | >=2 concurrent green worktrees; zero-conflict rebase |
| **Diplomacy** | Clear reviews & PR craft | Resolve review threads + merge; first-pass approval |
| **Runecrafting** | Reusable automation *(slowest 99)* | Valid custom skill/pipeline reused across green runs; plugin |

<div align="center">
  <img src="docs/sample-skill-card-dark.svg" alt="Gridstone dark SVG skill card preview" width="49%" />
  <img src="docs/sample-skill-card-light.svg" alt="Gridstone light SVG skill card preview" width="49%" />
  <p><em>Self-contained <code>520×220</code> inline SVGs — zero external fonts or images, safe for GitHub READMEs.</em></p>
</div>

> **1-Click Stealth Mode (`Cmd+Shift+S` / `Ctrl+Shift+S`):** Instantaneously (`< 50 ms`) hides XP Drops, Skill Grid, Collection Log, and Audio Chimes, swaps serif accents to clean sans, and rewrites every label (`Full Quest` → `Standard Pipeline`, `Slayer Queue` → `Issue Queue`, `Clue Trail` → `Root-Cause Investigation`, `Ironman Mode` → `Local-Only Mode`).

---

## Architecture

Single WAL SQLite DB (`~/.gridstone/state.db`, 15 `STRICT` tables via `node:sqlite`), two-layer JSON config (`~/.gridstone/repos.json`, `~/.gridstone/settings.json`, `<repo>/.gridstone.json`), and a strict acyclic TypeScript workspace:

```mermaid
flowchart TD
    core["@gridstone/core\n(types, state.db, config, detector, security)"]
    runtimes["@gridstone/runtimes\n(claude, agy, pi, omp, codex, gemini, ollama, local-openai, mock)"]
    progression["@gridstone/progression\n(XP curve, plugins, slayer, clue, collection, SVG card)"]
    pipeline["@gridstone/pipeline\n(DAG engine, presets, checkpoints, guardrails)"]
    web["@gridstone/web\n(Vue 3 + Vite 6 + Tailwind v4 + /m/ PWA)"]
    server["@gridstone/server\n(Hono HTTP + ws hub + notifications)"]
    cli["@gridstone/cli\n(binary entrypoint + daemon manager)"]
    desktop["@gridstone/desktop\n(Electron — macOS arm64, Win, Linux)"]
    legacyDesktop["desktop/macos\n(legacy/experimental Swift shell)"]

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
    desktop --> core
    desktop --> server
    legacyDesktop -.->|"HTTP/WS to 127.0.0.1"| server
```

Deep dives: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/PIPELINE_SPEC.md`](docs/PIPELINE_SPEC.md) · [`docs/RUNTIME_ADAPTERS.md`](docs/RUNTIME_ADAPTERS.md) · [`docs/PROGRESSION_SPEC.md`](docs/PROGRESSION_SPEC.md) · [`docs/BRAND_GUIDE.md`](docs/BRAND_GUIDE.md)

---

## Documentation & Community

- **Wiki Guides:** [`docs/wiki/`](docs/wiki/Home.md) — [Quick Start](docs/wiki/Quick-Start-and-Adding-Repos.md) · [9 Runtimes](docs/wiki/Connecting-Claude-Antigravity-and-Pi.md) · [Pipelines & Bank Presets](docs/wiki/Custom-Pipelines-and-Bank-Presets.md) · [8-Skill System & Stealth Mode](docs/wiki/The-8-Skill-System-and-Stealth-Mode.md) · [Ironman Local Guide](docs/wiki/Ironman-Local-Model-Guide.md) · [Mobile & Tailscale](docs/wiki/Mobile-Tailscale-Setup.md) · [Plugins & Themes](docs/wiki/Writing-Plugins-and-Custom-Themes.md)
- **Interactive Landing Site:** [`docs/site/index.html`](docs/site/index.html) ([GitHub Pages](https://quintinadam.github.io/gridstone/))
- **Agent Skill:** [`skills/gridstone/SKILL.md`](skills/gridstone/SKILL.md)
- **Contributing:** [CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- **Security:** [SECURITY.md](SECURITY.md)
- **Changelog:** [CHANGELOG.md](CHANGELOG.md)
- **Citation:** [CITATION.cff](CITATION.cff)

## License

Released under the [MIT License](LICENSE) © 2027 Gridstone Contributors.

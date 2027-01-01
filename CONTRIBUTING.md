# Contributing to Gridstone

Thank you for helping improve **Gridstone**! Every bug report, runtime adapter fix, pipeline template, theme, doc improvement, and security audit makes local-first multi-repo AI engineering better for everyone.

## Ways to Contribute

- **Bug Reports & Runtime Issues:** Use the structured GitHub Issue templates (please always run `gridstone doctor --redact` before pasting diagnostics).
- **Documentation & Templates:** Add starter `.gridstone.json` repo profiles, pipeline YAML presets, or WCAG-verified themes under `templates/`.
- **Runtime Adapters & Core Fixes:** Work inside the relevant package in `packages/` following our strict acyclic dependency DAG.
- **Security Hardening:** See [SECURITY.md](SECURITY.md) for private vulnerability reporting.

## Development Setup

### Prerequisites
- **Node.js** `>= 22.13.0` (built-in `node:sqlite`, zero `node-gyp`)
- **pnpm** `>= 11.0.0` (matches CI and `pnpm-workspace.yaml`)
- **Git** `>= 2.38`
- *(Optional, legacy/experimental macOS Swift shell only)* Xcode Command Line Tools (`swiftc`)

### Local Commands

```bash
git clone https://github.com/QuintinAdam/gridstone.git
cd gridstone
pnpm install
pnpm build
pnpm lint
pnpm typecheck
pnpm test
```

To run the UI with deterministic mock data (zero API keys required):

```bash
pnpm dev -- --no-open
```

To run Playwright end-to-end tests:

```bash
pnpm exec playwright install chromium
pnpm e2e
```

## Monorepo Architecture Boundaries

```text
@gridstone/core         <- types, state.db, config, stack detector, security, pricing
@gridstone/runtimes     <- depends on core (claude, agy, pi, omp, codex, gemini, ollama, local-openai, mock)
@gridstone/progression  <- depends on core (XP curve, plugins, slayer, clue, collection, SVG card)
@gridstone/pipeline     <- depends on core, runtimes (DAG engine, presets, checkpoints, guardrails)
@gridstone/web          <- depends on core (Vue 3 + Vite 6 + Tailwind v4 SPA + /m/ PWA)
@gridstone/server       <- depends on core, runtimes, pipeline, progression (Hono + ws)
@gridstone/cli          <- depends on core, server, pipeline (`gridstone` binary)
@gridstone/desktop      <- depends on core, server (canonical Electron desktop app: macOS arm64, Win, Linux)
desktop/macos           <- legacy/experimental native Swift WKWebView + NSStatusItem wrapper
```

Please keep package dependencies strictly acyclic and avoid modifying unrelated packages in the same pull request.

## Non-Negotiable Engineering & Security Rules

1. **No `shell: true`:** Every subprocess MUST use `spawn(bin, argv, { shell: false })` with `argv: string[]` and `--` argument separators where applicable.
2. **Trust Hash Quarantine:** Repo-local `<repo>/.gridstone.json` executable fields must remain quarantined behind `repos.trusted_local_hash`.
3. **Fail-Closed Networking:** Default bind is `127.0.0.1:4370`. Any `--tailscale` or WebSocket upgrade check must preserve strict `Host`/`Origin`/token validation.
4. **Secret Redaction:** Always pass stderr, logs, tool previews, and doctor exports through `redactSecrets()`. Never invoke credential-printing subcommands on user CLIs.
5. **Ironman Local-Only Integrity:** Changes touching adapters or proxies must preserve the 3-layer loopback egress barrier.
6. **Stealth Mode Parity:** Every user-facing UI string must route through the typed Stealth Mode dictionary so toggling `Cmd+Shift+S` / `Ctrl+Shift+S` leaves zero RPG terminology visible.
7. **WCAG Contrast:** Custom or modified themes must pass `>= 4.5:1` contrast (AA) on all readable foreground tokens against `--gs-bg-canvas` (`>= 7.0:1` for High Contrast).

## Commit & Pull Request Conventions

- Use **Conventional Commits** (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`, `security:`).
- Keep pull requests focused and include verification output (`pnpm lint`, `pnpm typecheck`, `pnpm test`, and E2E where UI/routing changed).
- If adding a preset or template, verify YAML/JSON parses cleanly and uses `string[]` argv arrays only.
- Update `docs/wiki/` or `CHANGELOG.md` when behavior, CLI flags, or configuration schemas change.

## Code of Conduct

All contributors agree to uphold our [Code of Conduct](CODE_OF_CONDUCT.md).

# Security Policy

Gridstone orchestrates local AI coding agents, git worktrees, and subprocess commands on developer machines. We take security invariants seriously and enforce a fail-closed local trust model.

## Supported Versions

| Version | Supported |
| :--- | :---: |
| `0.1.x` | Yes |
| `< 0.1.0` | No |

## Reporting a Vulnerability

**Please do NOT open a public GitHub issue for suspected security vulnerabilities.**

Instead, report vulnerabilities privately using **GitHub Security Advisories** ("Report a vulnerability" under the repository's **Security** tab):
- https://github.com/gridstone-dev/gridstone/security/advisories/new

Include:
1. Affected version, OS, and Node.js version.
2. Steps to reproduce (using a minimal synthetic repo or `mock` runtime where possible).
3. Impact assessment (e.g., command injection, Trust Hash bypass, CSWSH, Ironman egress leak, secret exposure, path traversal).
4. Optional redacted diagnostics (`gridstone doctor --json --redact`).

### Response Targets
- **Initial acknowledgement:** within 72 hours.
- **Triage & severity assessment:** within 7 days.
- **Fix / coordinated disclosure:** targeted within 30 days for high/critical issues.

## Security Architecture Summary

- **Loopback-Only by Default:** Daemon binds to `127.0.0.1:4370`. Opt-in `--tailscale` restricts binding to Tailscale IPv4 (`100.64.0.0/10`).
- **Session & WebSocket Auth:** Ephemeral 256-bit `localToken` in `~/.gridstone/daemon.lock` (`0600`) exchanged for `HttpOnly; SameSite=Strict` cookies; device tokens stored solely as SHA-256 hashes; pre-upgrade `Host` and `Origin` validation on `/ws`.
- **No Shell Execution:** All commands execute via `spawn(bin, argv, { shell: false })` with `string[]` arrays and `--` separators.
- **Trust Hash Quarantine:** Executable fields in repo-local `<repo>/.gridstone.json` are quarantined until approved by SHA-256 hash (`repos.trusted_local_hash`).
- **Canonical Path Containment:** Worktree and repository filesystem checks use `fs.realpathSync` containment validation.
- **Secret Redaction & Zero Credential Scraping:** Logs, stderr, tool output previews, and `doctor --redact` scrub API keys, tokens, emails, and sensitive environment values. Gridstone never reads raw credential fields from third-party CLI auth files.
- **3-Layer Ironman Local-Only Barrier:** Rejects cloud adapters before spawn, validates loopback DNS resolution (`127.0.0.0/8` or `::1`), strips proxy and cloud API key env vars, and enforces offline flags.
- **Screenshot & Video PII Audit:** Strips image/video metadata and scans media with local OCR + regexes before any PR attachment.

## Out of Scope

- Vulnerabilities inside upstream AI coding CLIs (`claude`, `agy`, `pi`, `omp`, `codex`, `gemini`) or local inference engines (`ollama`, MLX) — please report those directly to their maintainers.
- Findings that require an attacker who already holds arbitrary local code execution as your OS user.

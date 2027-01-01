# Connecting Claude, Antigravity & Pi (All 9 Runtimes)

Gridstone implements a single normalized `RuntimeAdapter` contract covering **9 exact `RuntimeId`s** across 8 adapter implementations (`pi` and `omp` share `BasePiFamilyAdapter` while remaining independently registered and diagnosed).

## Runtime Matrix

| `RuntimeId` | Display Name | Binary / Endpoint | Transport | Interactive Approvals | Cost Tracking | Ironman Eligible |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: |
| `claude` | Claude Code | `claude` | stdio NDJSON (`stream-json`) | Yes (`--permission-prompts host`) | Reported USD | No |
| `agy` | Antigravity CLI | `agy` | stdio NDJSON / `agy acp --stdio` | Yes (ACP JSON-RPC) | Quota | No |
| `pi` | Pi | `pi` | `-p --mode json` / `--mode rpc` | Yes (RPC NDJSON) | Partial | Conditional (`--offline` + local provider) |
| `omp` | Oh My Pi | `omp` | `-p --mode=json` / `--mode=rpc-ui` / `acp` | Yes (RPC / ACP) | Reported USD | Conditional (`--offline` + local provider) |
| `codex` | OpenAI Codex CLI | `codex` | `codex exec --json` | PTY fallback | Estimated | No |
| `gemini` | Gemini CLI | `gemini` | `--output-format stream-json` / `--acp` | Yes (ACP JSON-RPC) | Estimated | No |
| `ollama` | Ollama (Local) | `http://127.0.0.1:11434` | HTTP NDJSON (`/api/chat`) | Yes (in-process loop) | `$0.00` | **Yes** |
| `local-openai` | MLX / Local OpenAI | `http://127.0.0.1:<port>` | HTTP SSE (`/v1/chat/completions`) | Yes (in-process loop) | `$0.00` | **Yes** |
| `mock` | Mock Runtime | In-process | AsyncIterable fixtures | Yes (in-process) | `$0.00` | **Yes** |

## Safe Diagnostics (`gridstone doctor`)

Always probe runtimes through Gridstone's read-only doctor command:

```bash
# Human-readable table (<= 3s timeout per probe, redacted by default)
gridstone doctor --redact

# Structured JSON output suitable for issue reports or automation
gridstone doctor --json --redact

# Include health ping latency and available models
gridstone doctor --redact --ping --timeout 5000
```

In the web UI, open **Settings → Runtimes & Sign-In Hub** (backed by `GET /api/runtimes`, `GET /api/runtimes/doctor`, `POST /api/runtimes/:id/ping`, and `GET /api/runtimes/:id/models`).

### Hard Safety Guarantees
Gridstone **never** invokes credential-dumping commands and **never** reads raw token fields from `~/.claude/.credentials.json`, `~/.codex/auth.json`, or `~/.gemini/oauth_creds.json`. All stderr, tool output previews, and doctor outputs run through `redactSecrets()`.

## Per-Runtime Setup Notes

### `claude` (Claude Code)
- Install `claude` and authenticate via its native CLI login flow.
- Gridstone invokes `-p --output-format stream-json --input-format stream-json --verbose --include-partial-messages --permission-prompts host --permission-mode <mode>`.
- Supports `--resume`, `--fork-session`, `--model`, `--effort`, and `--max-budget-usd`.

### `agy` (Antigravity CLI)
- Ensure `agy` is on `PATH` (Gridstone also searches `~/.local/bin`, `/opt/homebrew/bin`, and `/usr/local/bin` on macOS).
- Headless turns use `--print --output-format stream-json --input-format stream-json --mode <plan|accept-edits|auto> --no-server`; interactive sessions use `agy acp --stdio`.
- Supports conversation resume via `--conversation <id>`.

### `pi` (Pi) & `omp` (Oh My Pi)
- **`pi`:** Single-turn `-p --mode json -- <prompt>` or persistent `--mode rpc`. Supports `--fork <id>`, `--tools`, `--exclude-tools`, and `--offline`.
- **`omp`:** Single-turn `-p --mode=json --no-pty --approval-mode=<mode> -- <prompt>` or interactive `--mode=rpc-ui --no-ui --no-pty` / `acp`. Exit code `3` maps cleanly to `budget_exceeded`. Crash recovery uses `--restore=<id>`.

### `codex` (OpenAI Codex CLI)
- Uses `codex exec --json -- <prompt>` and `codex exec resume <threadId> --json -- <prompt>`.
- Parses `thread.started`, `item.*`, and `turn.completed` JSONL events; interactive prompts fall back to PTY mediation.

### `gemini` (Gemini CLI)
- Uses `-p <prompt> --output-format stream-json --approval-mode <default|auto_edit|yolo|plan>` or `gemini --acp`.
- Isolates stderr so schema warnings in `~/.gemini/settings.json` never corrupt stdout NDJSON parsing.

### `ollama` & `local-openai`
- Configure local URLs in `~/.gridstone/settings.json` (`ollamaHost` and `localOpenAiUrl`). See [[Ironman Local Model Guide|Ironman-Local-Model-Guide]] for details.

### `mock`
- Zero-cost deterministic fixture runtime for CI, Playwright E2E, onboarding demos, and dry-run testing.

## Cancelling Stuck Runs

All subprocess runtimes spawn in detached process groups (`detached: true`). Cancellation escalates deterministically:
1. Protocol-level cancel/abort (`500 ms` grace)
2. `SIGINT` to process group (`3,000 ms` grace)
3. `SIGTERM` to process group (`2,000 ms` grace)
4. `SIGKILL` to process group → records `turn_complete` (`stopReason: 'cancelled'`).

# Gridstone Research Brief: Runtime Protocols & Adapter Contracts

> **Status:** Verified engineering research brief (`docs/research/runtime-protocols.md`)
> **Feeds:** `docs/RUNTIME_ADAPTERS.md`
> **Scope:** Protocol matrix, CLI/HTTP invocation specs, `gridstone doctor` Auth Hub & Health Ping contracts, unified TypeScript `RuntimeAdapter` interfaces, and security/Ironman enforcement across all 9 Gridstone `RuntimeId` entries (8 adapters).

---

## 1. Runtime Compatibility & Protocol Matrix

| `RuntimeId` | Runtime / Binary | Transport & Wire Protocol | Streaming Format | Session Resume / Fork | Approval / "Needs You" Interception | Cost / Usage Reporting | Ironman Mode (Offline) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `claude` | **Claude Code** (`claude`) | Subprocess stdio (`-p --output-format stream-json --input-format stream-json`) | NDJSON (`system/init`, `stream_event`, `assistant`, `user`, `control_request`, `result`) | `--resume <id>`, `--continue`, `--session-id <uuid>`, `--fork-session` | **Native bidirectional JSON** via `--permission-prompts host` + `--permission-mode <mode>` | Native `usage` tokens + `total_cost_usd` in `result` | No (cloud only) |
| `agy` | **Antigravity CLI** (`agy`) | Subprocess stdio (`-p --output-format stream-json --input-format stream-json`) OR **ACP stdio JSON-RPC** (`agy acp --stdio`) | NDJSON (print stream-json) or JSON-RPC 2.0 (ACP) | `--conversation`/`-r`/`--resume <id>`, `--continue`, `--project <id>` | **Native ACP JSON-RPC** permission prompts (`agy acp`); print mode uses `--mode <accept-edits\|auto\|plan>` or `--dangerously-skip-permissions` | Usage/quota via stream result + `agy usage --json`; fallback estimator | No (cloud only) |
| `pi` | **Pi** (`pi`) | Subprocess stdio (`--mode rpc` for interactive/long-lived, or `-p --mode json` for single-turn) | NDJSON (`--mode json`) or JSON-RPC/NDJSON lines (`--mode rpc`) | `--session <path\|id>`, `--session-id <id>`, `--continue`, `--fork <path\|id>` | **Native RPC** UI/approval callbacks in `--mode rpc`; tool allow/denylists (`--tools`, `--exclude-tools`, `--no-tools`) | Provider-reported token usage in JSON/RPC events; fallback estimator | Conditional (only if `--offline` + local provider configured) |
| `omp` | **Oh My Pi** (`omp`) | Subprocess stdio (`--mode rpc`, `--mode rpc-ui`, `--mode acp`, or `-p --mode json`) | NDJSON (`--mode json`), JSON-RPC (`--mode rpc`/`rpc-ui`), ACP (`omp acp`) | `-r`/`--resume <id>`, `--restore <id>` (resumes interrupted turn + subagents), `--session-id <uuid>`, `--continue` | **Native RPC/ACP** (`--mode rpc-ui` / `--mode acp`) + `--approval-mode <always-ask\|always-ask-cached\|write\|yolo>` + `--auto-approve` | Native USD spend tracking (`--warn-cost`, `--max-cost`) + token catalog (`omp models --json`) | Conditional (only if `--offline` + local provider configured) |
| `codex` | **OpenAI Codex CLI** (`codex`, `@openai/codex`) | Subprocess stdio (`codex exec --json`) | NDJSON (`thread.started`, `turn.started`, `item.*`, `turn.completed`, `error`) | `codex exec resume <session_id\|--last>` | Approval-mode / sandbox flags in `exec` mode; **PTY fallback** required for interactive mid-turn approval prompts | Token counts (`input_tokens`, `cached_input_tokens`, `output_tokens`); USD via estimator | No (cloud only) |
| `gemini` | **Gemini CLI** (`gemini`) | Subprocess stdio (`-p "<prompt>" -o stream-json`) OR **ACP stdio** (`gemini --acp`) | NDJSON (`init`, `message`, `tool_use`, `tool_result`, `error`, `result`) or ACP JSON-RPC | `-r`/`--resume <id\|latest>`, `--session-id <uuid>`, `--session-file <path>`, `-w`/`--worktree` | **Native ACP** (`--acp`) for interactive approvals; headless print uses `--approval-mode <default\|auto_edit\|yolo\|plan>` + `--policy` | Token stats in `result` event; USD via estimator | No (cloud only; local Gemma routing requires explicit local verification) |
| `ollama` | **Ollama** (`ollama` + HTTP `:11434`) | Local HTTP loopback (`127.0.0.1` / `::1`) REST + streaming NDJSON (`/api/chat`) | Ollama NDJSON chunks | Managed by Gridstone (persisted SQLite message history in `~/.gridstone/state.db` replayed per turn; fork = branch history array) | **Gridstone-native tool loop** — Gridstone executes/gates tool calls locally before returning tool results to the model | Exact `prompt_eval_count` / `eval_count`; `$0.00` local cost | **Yes (Primary Ironman Runtime)** |
| `local-openai` | **MLX / OpenAI-Compatible Local Server** | Local HTTP loopback (`127.0.0.1` / `::1`) SSE (`/v1/chat/completions`) | OpenAI SSE (`data: {...}\n\n`) | Managed by Gridstone (persisted SQLite message history in `~/.gridstone/state.db` replayed per turn; fork = branch history array) | **Gridstone-native tool loop** — Gridstone executes/gates tool calls locally before returning tool results to the model | Exact `usage` tokens; `$0.00` local cost | **Yes (Primary Ironman Runtime)** |
| `mock` | **Mock Adapter** (in-process) | In-process TypeScript event generator (no network, no subprocess) | Direct `AsyncIterable<NormalizedAgentEvent>` | In-memory / deterministic fixture IDs + fork cloning | Configurable deterministic `permission_request` pause & resume | Deterministic synthetic tokens & `$0.00` cost | **Yes** |

### Architectural Decision: `pi` vs `omp` — Two Adapters Sharing a Base Class

**Decision: Register two distinct adapters (`id: 'pi'` and `id: 'omp'`) that extend a shared abstract `BasePiFamilyAdapter` class** (rather than a single adapter with `flavor: 'pi' | 'omp'`).

1. **Independent installation & Doctor rows:** Users frequently have both `pi` (`~/.pi/agent`) and `omp` (`~/.omp/agent`) installed side-by-side. Separate adapter IDs allow `gridstone doctor`, the Auth Hub, and task routing to report distinct binary versions, auth states, and health pings without overloaded UI state.
2. **Divergent Auth & Control Flags:** Their auth CLIs are incompatible:
   - `pi` has `pi auth check --provider <p> --json --no-refresh` and `pi auth login <provider>`.
   - `omp` has `omp login [provider]` and `omp usage accounts --json` (`omp auth` is strictly `export|import|key` — a credential dump/import tool, **not** a status check).
   - `omp` adds `--approval-mode`, `--auto-approve`, `--max-cost`, `--warn-cost`, `--restore`, `--mode acp`, `--mode rpc-ui`, `--profile`, and migration flags, none of which exist in `pi`.
   - `pi` has `--fork <path|id>`, `--exclude-tools`, `--approve`/`--no-approve`, and `--agent-dir`, which differ from `omp`.
3. **Shared Core Without Duplication:** `BasePiFamilyAdapter` owns the common `--mode json` / `--mode rpc` NDJSON line parser, tool event normalizer, abort/SIGTERM lifecycle, and `--` positional prompt escaping, while `PiAdapter` and `OmpAdapter` each override ~60–100 lines for flag construction, auth probing, and capability flags.

---

## 2. Exact CLI Invocation Patterns

### 2.1 Binary Detection & Version Parsing

Resolve binaries using `execFile` / `spawn(..., { shell: false })` across an augmented `PATH` (always appending `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin` on macOS so GUI/daemon launches find user-installed CLIs).

| `RuntimeId` | Binary | Version Command | Observed Output Format | Version Regex | Gotchas |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `claude` | `claude` | `claude --version` | `2.1.358 (Claude Code)` | `/^(\d+\.\d+\.\d+)/` | Clean stdout. |
| `agy` | `agy` | `agy --version` | `1.6.4` | `/^(\d+\.\d+\.\d+)/` | Clean stdout. |
| `pi` | `pi` | `pi --version` | `1.8.0` | `/^(\d+\.\d+\.\d+)/` | Clean stdout. |
| `omp` | `omp` | `omp --version` | `omp/19.4.4` | `/^(?:omp\/)?(\d+\.\d+\.\d+)/` | Prefix `omp/` must be stripped. |
| `codex` | `codex` | `codex --version` | `codex-cli 0.x.y` or `0.x.y` | `/(\d+\.\d+\.\d+)/` | Parse first semver token on stdout. |
| `gemini` | `gemini` | `gemini --version` | stdout: `0.72.0` | `/^(\d+\.\d+\.\d+)/` | Invalid `~/.gemini/settings.json` prints multi-line validation errors to **stderr** while still printing version to **stdout**. Parse stdout only; capture stderr as a `doctor` warning. |
| `ollama` | `ollama` (optional) + HTTP | `GET http://127.0.0.1:11434/api/version` (fallback: `ollama --version`) | HTTP: `{"version":"0.40.26"}` / CLI: `ollama version is 0.40.26` | JSON `.version` or `/(\d+\.\d+\.\d+)/` | Daemon may be running without CLI on PATH, or CLI installed while daemon is stopped. Check HTTP first, then CLI. |
| `local-openai` | None (HTTP) | `GET http://127.0.0.1:<port>/v1/models` | OpenAI `{ "object": "list", "data": [...] }` | N/A (`server` header or `"local-openai"`) | Works with `mlx_lm.server`, `llama-server`, `vllm`, LM Studio. |

---

### 2.2 Non-Interactive Streaming Turn Commands

> **Rule:** Every subprocess is spawned with `cwd: req.worktreePath` and `shell: false`. Prompts are passed via stdin (preferred when supported) or after `--` to prevent flag injection.

#### `claude` (Claude Code)
```ts
[
  '-p',
  '--output-format', 'stream-json',
  '--input-format', 'stream-json',
  '--verbose',
  '--include-partial-messages',
  '--permission-prompts', 'host',
  '--permission-mode', mapMode(req.approvalMode), // 'manual' | 'acceptEdits' | 'auto' | 'plan' | 'dontAsk' | 'bypassPermissions'
  ...(req.model ? ['--model', req.model] : []),
  ...(req.thinkingLevel ? ['--effort', req.thinkingLevel] : []),
  ...(req.maxBudgetUsd ? ['--max-budget-usd', String(req.maxBudgetUsd)] : []),
  ...(req.sessionId && req.resume ? ['--resume', req.sessionId] : []),
  ...(req.forkFromSessionId ? ['--resume', req.forkFromSessionId, '--fork-session'] : []),
  ...(req.appendSystemPrompt ? ['--append-system-prompt', req.appendSystemPrompt] : []),
  ...(req.allowedTools?.length ? ['--allowed-tools', req.allowedTools.join(',')] : []),
  ...(req.disallowedTools?.length ? ['--disallowed-tools', req.disallowedTools.join(',')] : []),
]
```
Stdin NDJSON line: `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"..."}]}}\n`.
`--verbose` is required alongside `--output-format stream-json`; `--include-partial-messages` unlocks token-by-token `stream_event` deltas (`text_delta` / `thinking_delta`).

#### `agy` (Antigravity CLI)
- **Headless NDJSON stream:**
  ```ts
  [
    '--print',
    '--output-format', 'stream-json',
    '--input-format', 'stream-json',
    '--mode', mapAgyMode(req.approvalMode), // 'plan' | 'accept-edits' | 'auto'
    ...(req.approvalMode === 'yolo' ? ['--dangerously-skip-permissions'] : []),
    ...(req.model ? ['--model', req.model] : []),
    ...(req.thinkingLevel ? ['--effort', req.thinkingLevel] : []),
    ...(req.sessionId && req.resume ? ['--conversation', req.sessionId] : []),
    ...(req.addDirs?.flatMap(d => ['--add-dir', d]) ?? []),
    '--no-server',
  ]
  ```
- **Interactive Approval / Long-Lived Session (ACP stdio JSON-RPC):**
  `['acp', '--stdio', ...(req.addDirs?.flatMap(d => ['--add-dir', d]) ?? [])]`

#### `pi` (Pi)
- **Single-turn JSON stream:**
  ```ts
  [
    '-p', '--mode', 'json',
    ...(req.model ? ['--model', req.model] : []),
    ...(req.thinkingLevel ? ['--thinking', req.thinkingLevel] : []),
    ...(req.sessionId ? ['--session-id', req.sessionId] : []),
    ...(req.forkFromSessionId ? ['--fork', req.forkFromSessionId] : []),
    ...(req.allowedTools?.length ? ['--tools', req.allowedTools.join(',')] : []),
    ...(req.disallowedTools?.length ? ['--exclude-tools', req.disallowedTools.join(',')] : []),
    ...(req.ironmanMode ? ['--offline'] : []),
    '--', req.prompt,
  ]
  ```
- **Persistent RPC mode:** `['--mode', 'rpc', ...]` — stdin NDJSON (`prompt`, `steer`, `follow_up`, `abort`, `extension_ui_response`), stdout NDJSON (`agent_start`, `message_update`, `tool_execution_start`, `tool_execution_end`, `extension_ui_request`, `agent_end`).

#### `omp` (Oh My Pi)
- **Single-turn JSON stream:**
  ```ts
  [
    '-p', '--mode=json', '--no-pty',
    `--approval-mode=${mapOmpMode(req.approvalMode)}`, // always-ask | always-ask-cached | write | yolo
    ...(req.approvalMode === 'yolo' ? ['--auto-approve'] : []),
    ...(req.model ? [`--model=${req.model}`] : []),
    ...(req.thinkingLevel ? [`--thinking=${req.thinkingLevel}`] : []),
    ...(req.maxBudgetUsd ? [`--max-cost=${req.maxBudgetUsd}`] : []),
    ...(req.sessionId && req.resume ? [`--resume=${req.sessionId}`] : []),
    ...(req.sessionId && !req.resume ? [`--session-id=${req.sessionId}`] : []),
    ...(req.ironmanMode ? ['--offline'] : []),
    '--', req.prompt,
  ]
  ```
  Handle exit code **`3`** as `stopReason: 'budget_exceeded'`.
- **Interactive RPC / ACP:** `['--mode=rpc-ui', '--no-ui', '--no-pty', ...]` or `['acp']`.
- **Crash recovery:** `omp --restore=<sessionId>`.

#### `codex` (OpenAI Codex CLI)
- **Streaming turn:** `['exec', '--json', ...(req.model ? ['--model', req.model] : []), '--', req.prompt]`
- **Session resume:** `['exec', 'resume', req.sessionId, '--json', '--', req.prompt]`
- **JSONL events:** `thread.started` (`thread_id`), `turn.started`, `item.started` / `item.updated` / `item.completed`, `turn.completed` (`usage`), `turn.failed` / `error`.

#### `gemini` (Gemini CLI)
- **Headless NDJSON stream:**
  ```ts
  [
    '-p', req.prompt,
    '--output-format', 'stream-json',
    '--approval-mode', mapGeminiMode(req.approvalMode), // default | auto_edit | yolo | plan
    ...(req.model ? ['--model', req.model] : []),
    ...(req.sessionId && req.resume ? ['--resume', req.sessionId] : []),
    ...(req.sessionId && !req.resume ? ['--session-id', req.sessionId] : []),
    ...(req.addDirs?.flatMap(d => ['--include-directories', d]) ?? []),
  ]
  ```
  JSONL events: `init`, `message`, `tool_use`, `tool_result`, `error`, `result`. Watch stderr for `FatalAuthenticationError` and `settings.json` schema warnings.
- **Interactive ACP:** `['--acp', ...]`.

#### `ollama` & `local-openai` (Ironman Local HTTP)
- **Ollama:** `POST http://127.0.0.1:11434/api/chat` (`stream: true`, NDJSON chunks with `message.content`, `message.thinking`, `message.tool_calls`, final `done: true` with `prompt_eval_count`, `eval_count`).
- **OpenAI-compatible:** `POST http://127.0.0.1:<port>/v1/chat/completions` (`stream: true`, `stream_options: { include_usage: true }`, SSE until `data: [DONE]`).
- Gridstone owns the local bounded tool-execution loop (Read, Edit, Write, Bash scoped to worktree).

#### `mock` (In-Process Deterministic Runtime)
- Drives unit tests, CI, Playwright E2E, demo workspaces, and launch trailer recording with zero tokens and configurable `chunkDelayMs`.

---

### 2.3 Session Resume & Checkpoint Fork Mechanics

| `RuntimeId` | Resume Existing Session | Fork from Checkpoint / Session | Gridstone Fallback Strategy |
| :--- | :--- | :--- | :--- |
| `claude` | `--resume <sessionId>` | `--resume <sessionId> --fork-session` | Native |
| `agy` | `--conversation <id>` (`-r <id>`) | New conversation seeded with transcript summary + git worktree at checkpoint commit | Git checkpoint + transcript seed |
| `pi` | `--session <id>` / `--session-id <id>` | `--fork <path\|id>` | Native |
| `omp` | `--resume=<id>` / `--restore=<id>` | Copy session JSONL to new UUID + `--session-id=<newUuid>` | JSONL clone or transcript seed |
| `codex` | `codex exec resume <threadId>` | Fresh `codex exec` in forked git worktree with compressed summary | Git checkpoint + transcript seed |
| `gemini` | `--resume <id\|latest>` / `--session-file <path>` | Clone session JSON + `--session-file <clonedPath>` | Session JSON clone |
| `ollama` / `local-openai` | Load persisted messages from `state.db` | Branch message history at `checkpointId` | Native |
| `mock` | Replay fixture state by `sessionId` | Clone fixture state to new `sessionId` | Native |

---

### 2.4 Permission Interception ("Needs You" Inbox)

1. **Tier 1 — Bidirectional Structured Interception (Zero-PTY):**
   - `claude` (`--permission-prompts host` over `stream-json` stdio)
   - `agy` (`agy acp --stdio`), `omp` (`omp acp` or `--mode=rpc-ui --no-ui`), `gemini` (`gemini --acp`), `pi` (`pi --mode rpc`)
   - `ollama`, `local-openai`, `mock` (Gridstone-native tool loop awaits `Promise<PermissionDecision>`)
2. **Tier 2 — Policy / Approval-Mode Flags:**
   - `plan`, `accept_edits`, `yolo` (sandboxed worktree only, explicit user opt-in)
3. **Tier 3 — PTY Fallback (Last Resort):**
   - Used for `codex` interactive mid-turn approval prompts when not running with policy auto-approve; attaches `node-pty` with idle-debounce prompt detection and forwards confirmation keystrokes.

---

### 2.5 Mid-Turn Steering & Cancellation Escalation

- **Cooperative Steering:** `claude` stdin NDJSON `user` / `control_request` interrupt; `pi`/`omp` RPC `steer` / `abort`; ACP `session/cancel`; `ollama`/`local-openai` `AbortController.abort()`.
- **Process Group Escalation Ladder (`detached: true`):**
  1. Protocol-level cancel/abort, wait **500 ms**.
  2. `SIGINT` to process group (`-pid`), wait **3,000 ms**.
  3. `SIGTERM` to process group, wait **2,000 ms**.
  4. `SIGKILL` to process group and emit `turn_complete` (`stopReason: 'cancelled'`).

---

### 2.6 Token Usage & Cost Extraction

| `RuntimeId` | Native Token Fields | Native USD Cost? | Fallback Cost Strategy |
| :--- | :--- | :--- | :--- |
| `claude` | `input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens` | **Yes** (`total_cost_usd`) | Pricing table fallback |
| `omp` | RPC/JSON usage + `omp models --json` rates | **Yes** (`--max-cost` enforced) | `omp models --json` rates |
| `pi` | Provider usage in JSON/RPC events | Partial | Gridstone pricing table |
| `agy` | Stream result + `agy usage --json` | Quota-based | `costSource: 'quota'` + estimated equivalent |
| `codex` | `input_tokens`, `cached_input_tokens`, `output_tokens` | No | Gridstone pricing table |
| `gemini` | `result.stats.{input_tokens, output_tokens, cached}` | No | Gridstone pricing table |
| `ollama` / `local-openai` | `prompt_eval_count`/`eval_count` or SSE `usage` | **Yes (`0.00`)** | `costSource: 'local_free'` |
| `mock` | Deterministic synthetic counts | **Yes (`0.00`)** | `costSource: 'local_free'` |

---

## 3. Sign-In & Auth Status Hub (`gridstone doctor`) Contract

### 3.1 Read-Only Probes (`timeout <= 3000ms`, zero secret leakage)

| `RuntimeId` | Read-Only Probe | Output / Exit Codes | Env Var Fallbacks (Presence Only) | FORBIDDEN Commands (Secret Leak Risk) |
| :--- | :--- | :--- | :--- | :--- |
| `claude` | `claude auth status --json` | Exit `0`; `{ loggedIn, authMethod, apiProvider, email, orgName, subscriptionType, loginExpiresAt }` | `ANTHROPIC_API_KEY`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `CLAUDE_CODE_USE_FOUNDRY` | Never dump `~/.claude/.credentials.json` or keychain tokens. |
| `agy` | `agy login --status` | Exit `0` = authenticated (`Signed in as user@example.com`); Exit `1` = unauthenticated | None | Never read raw OAuth token files. |
| `pi` | `pi auth check --provider <p> --json --no-refresh` | Exit `0` = ready, `1` = not_ready, `2` = invalid | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` | **NEVER** run `pi auth print-api-key`, `pi auth print-bearer-token`, or `--credentials`. |
| `omp` | `omp usage accounts --json --no-extensions` | Exit `0` with sanitized account list | `ANTHROPIC_API_KEY`, `ANTHROPIC_OAUTH_TOKEN`, `OPENAI_API_KEY`, `GEMINI_API_KEY` | **NEVER** run `omp auth export`, `omp auth key`, or `omp token`. |
| `codex` | `codex login status` | Exit `0` = authenticated | `OPENAI_API_KEY`, `CODEX_API_KEY` | Never read `~/.codex/auth.json` token fields. |
| `gemini` | Env presence + `~/.gemini/oauth_creds.json` existence (no content read) + stderr schema check on `--version` | `authenticated`, `misconfigured`, or `unauthenticated` | `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GOOGLE_GENAI_USE_VERTEXAI` | Never log token contents of `oauth_creds.json` or env values. |
| `ollama` | `GET http://127.0.0.1:11434/api/version` + `/api/tags` | `authenticated` (`local_none`), `needs_model`, or `daemon_stopped` | `OLLAMA_HOST` (Ironman loopback checked) | N/A |
| `local-openai` | `GET http://127.0.0.1:<port>/v1/models` | `authenticated` (`local_none`) if `data.length > 0` | `GRIDSTONE_LOCAL_OPENAI_URL` | Never log `Authorization` header. |
| `mock` | In-process check | Always `authenticated` (`mock`) | None | N/A |

Diagnostic exports (`gridstone doctor --redact`) mask emails (`u***@example.com`) and strip org IDs/UUIDs.

### 3.2 Interactive Login Handoffs

Gridstone never collects or stores third-party credentials. It hands off to each CLI's official flow inside an embedded PTY modal (Web UI) or inherited stdio (CLI):

| `RuntimeId` | Interactive Login | Headless / API-Key Alternative | Logout |
| :--- | :--- | :--- | :--- |
| `claude` | `claude auth login` | `ANTHROPIC_API_KEY` | `claude auth logout` |
| `agy` | `agy login` | `agy login --no-browser` | `agy logout` |
| `pi` | `pi auth login <provider>` | `pi auth login <provider> --no-browser` | `pi auth logout <provider>` |
| `omp` | `omp login [provider]` | Provider env vars | Managed via `omp` |
| `codex` | `codex login` | `printenv OPENAI_API_KEY \| codex login --with-api-key` | `codex logout` |
| `gemini` | `gemini` (first-run OAuth) | `GEMINI_API_KEY` / Vertex ADC | Remove cached creds / unset env |
| `ollama` | `ollama serve` + `ollama pull <model>` | Local only | N/A |

### 3.3 Two-Tier Health Ping

1. **`control_plane` (default, `$0.00`, `< 3s`):** Runs the read-only auth/models probe above to verify reachability and credential validity without generating tokens.
2. **`minimal_inference` (opt-in, `<= 10s`, cheapest model, `maxBudgetUsd: 0.01`):** Sends `"Reply with exactly: OK"` with tools disabled and ephemeral session flags to verify end-to-end streaming NDJSON/SSE parsing.

---

## 4. Security & Ironman Enforcement Summary

- **Process safety:** Always `spawn(resolvedBin, argv, { shell: false })`, insert `'--'` before positional prompts (`pi`, `omp`, `codex`), never pass secrets in `argv`, validate canonical `worktreePath`, and kill entire process groups (`-pid`) via `detached: true`.
- **Secret redaction:** Scrub API keys (`sk-ant-*`, `sk-*`, `AIza*`, `gh[pousr]_*`, `AKIA*`, `Bearer *`, PEM blocks), sensitive object keys, and exact secret env values (length >= 12) before logging or persisting to `state.db`.
- **3-Layer Ironman Mode:**
  1. Adapter dispatch gate rejects `claude`, `agy`, `codex`, `gemini` with `IRONMAN_VIOLATION`.
  2. Strict loopback URL + DNS-rebinding validator allows only `127.0.0.1`, `::1`, or `localhost` resolving exclusively to `127.0.0.0/8` or `::1`.
  3. Subprocess env sanitization strips `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` and cloud API keys, sets `PI_OFFLINE=1` & `NO_PROXY=*`, and passes `--offline` to `pi`/`omp`.
- **NDJSON framing & stderr isolation:** Accumulate stdout with UTF-8 `StringDecoder` line buffering and isolate stderr so schema warnings never corrupt JSON parsing.

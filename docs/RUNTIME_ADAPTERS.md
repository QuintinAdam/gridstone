# Gridstone Runtime Adapters Specification

> **Status:** Phase 0 Normative Spec (`packages/runtimes`)
> **Feeds:** Phase 1B (`@gridstone/runtimes`) and Phase 2A (`Settings → Runtimes & Sign-In Hub`, `gridstone doctor`)

---

## 1. Supported Runtime Matrix (9 `RuntimeId`s, 8 Adapters)

| `RuntimeId` | Display Name | Binary / Endpoint | Transport | Native Interactive Approvals | Native USD Cost | Ironman Eligible |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: |
| `claude` | Claude Code | `claude` | stdio NDJSON (`stream-json`) | Yes (`--permission-prompts host`) | Yes | No |
| `agy` | Antigravity CLI | `agy` | stdio NDJSON / ACP JSON-RPC | Yes (`agy acp --stdio`) | Quota | No |
| `pi` | Pi | `pi` | stdio JSON / RPC NDJSON | Yes (`--mode rpc`) | Partial | Conditional (`--offline` + local provider) |
| `omp` | Oh My Pi | `omp` | stdio JSON / RPC / ACP | Yes (`--mode=rpc-ui` / `acp`) | Yes | Conditional (`--offline` + local provider) |
| `codex` | OpenAI Codex CLI | `codex` | stdio JSONL (`codex exec --json`) | PTY fallback | Estimated | No |
| `gemini` | Gemini CLI | `gemini` | stdio JSONL / ACP JSON-RPC | Yes (`--acp`) | Estimated | No |
| `ollama` | Ollama (Local) | `http://127.0.0.1:11434` | HTTP NDJSON (`/api/chat`) | Yes (in-process loop) | `$0.00` | **Yes** |
| `local-openai` | MLX / Local OpenAI | `http://127.0.0.1:<port>` | HTTP SSE (`/v1/chat/completions`) | Yes (in-process loop) | `$0.00` | **Yes** |
| `mock` | Mock Runtime | In-process | AsyncIterable fixture | Yes (in-process) | `$0.00` | **Yes** |

**Shared Base Class Rule:** `pi` and `omp` are registered as **separate** adapters (`PiAdapter` and `OmpAdapter`) extending a shared `BasePiFamilyAdapter` so `gridstone doctor` tracks both independently while sharing NDJSON/RPC parsing and process lifecycle code.

---

## 2. Normative TypeScript Contract (`packages/core` / `packages/runtimes`)

```ts
export type RuntimeId =
  | 'claude'
  | 'agy'
  | 'pi'
  | 'omp'
  | 'codex'
  | 'gemini'
  | 'ollama'
  | 'local-openai'
  | 'mock';

export type ApprovalMode = 'plan' | 'ask' | 'accept_edits' | 'yolo';

export interface RuntimeCapabilities {
  readonly id: RuntimeId;
  readonly displayName: string;
  readonly isLocalOnly: boolean;
  readonly supportsIronmanMode: boolean;
  readonly supportsStreamingDeltas: boolean;
  readonly supportsThinkingStream: boolean;
  readonly supportsSessionResume: boolean;
  readonly supportsNativeFork: boolean;
  readonly supportsInteractivePermissions: boolean;
  readonly permissionTransport:
    | 'stdio_json'
    | 'acp_jsonrpc'
    | 'rpc_ndjson'
    | 'in_process'
    | 'pty_fallback'
    | 'flags_only';
  readonly supportsMidTurnSteering: boolean;
  readonly supportsNativeCostUsd: boolean;
  readonly supportsNativeWorktree: boolean;
}

export type AuthState =
  | 'not_installed'
  | 'daemon_stopped'
  | 'needs_model'
  | 'unauthenticated'
  | 'expired'
  | 'misconfigured'
  | 'authenticated';

export interface AuthStatus {
  readonly runtimeId: RuntimeId;
  readonly state: AuthState;
  readonly binaryPath?: string;
  readonly version?: string;
  readonly authMethod?: 'oauth' | 'api_key' | 'vertex' | 'bedrock' | 'foundry' | 'local_none' | 'mock';
  readonly accountLabel?: string; // Sanitized display label (never raw tokens/orgIds)
  readonly planTier?: string;
  readonly expiresAt?: string;    // ISO-8601
  readonly loginCommand?: readonly string[];
  readonly warnings: readonly string[];
  readonly error?: string;
  readonly checkedAt: string;
}

export interface HealthPingResult {
  readonly runtimeId: RuntimeId;
  readonly mode: 'control_plane' | 'minimal_inference';
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly version?: string;
  readonly availableModels?: readonly string[];
  readonly warnings: readonly string[];
  readonly errorCode?:
    | 'NOT_INSTALLED'
    | 'AUTH_REQUIRED'
    | 'TIMEOUT'
    | 'NETWORK_BLOCKED'
    | 'CONFIG_INVALID'
    | 'RUNTIME_ERROR';
  readonly errorMessage?: string;
  readonly checkedAt: string;
}

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  readonly costUsd?: number;
  readonly costSource: 'reported' | 'estimated' | 'quota' | 'local_free';
  readonly model?: string;
}

export interface PermissionDecision {
  readonly requestId: string;
  readonly decision: 'allow_once' | 'allow_session' | 'deny';
  readonly reason?: string;
  readonly modifiedInput?: Record<string, unknown>;
}

export interface TurnRequest {
  readonly taskId: string;
  readonly turnId: string;
  readonly worktreePath: string;
  readonly prompt: string;
  readonly model?: string;
  readonly thinkingLevel?: 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  readonly approvalMode: ApprovalMode;
  readonly sessionId?: string;
  readonly resume?: boolean;
  readonly forkFromSessionId?: string;
  readonly appendSystemPrompt?: string;
  readonly allowedTools?: readonly string[];
  readonly disallowedTools?: readonly string[];
  readonly addDirs?: readonly string[];
  readonly maxBudgetUsd?: number;
  readonly timeoutMs?: number;
  readonly ironmanMode: boolean;
  readonly envOverrides?: Readonly<Record<string, string>>;
}

export type NormalizedAgentEvent =
  | {
      readonly type: 'session_init';
      readonly timestamp: string;
      readonly runtimeId: RuntimeId;
      readonly sessionId: string;
      readonly model: string;
      readonly resumed: boolean;
      readonly availableTools?: readonly string[];
    }
  | {
      readonly type: 'text_delta';
      readonly timestamp: string;
      readonly text: string;
      readonly parentToolUseId?: string;
    }
  | {
      readonly type: 'thinking_delta';
      readonly timestamp: string;
      readonly text: string;
      readonly parentToolUseId?: string;
    }
  | {
      readonly type: 'tool_start';
      readonly timestamp: string;
      readonly toolCallId: string;
      readonly toolName: string;
      readonly input: Record<string, unknown>;
      readonly parentToolUseId?: string;
    }
  | {
      readonly type: 'tool_end';
      readonly timestamp: string;
      readonly toolCallId: string;
      readonly toolName: string;
      readonly isError: boolean;
      readonly outputPreview: string;
      readonly durationMs?: number;
    }
  | {
      readonly type: 'permission_request';
      readonly timestamp: string;
      readonly requestId: string;
      readonly toolName: string;
      readonly summary: string;
      readonly input: Record<string, unknown>;
      readonly riskLevel: 'low' | 'medium' | 'high';
    }
  | {
      readonly type: 'usage_update';
      readonly timestamp: string;
      readonly usage: TokenUsage;
    }
  | {
      readonly type: 'turn_complete';
      readonly timestamp: string;
      readonly sessionId?: string;
      readonly stopReason: 'completed' | 'cancelled' | 'budget_exceeded' | 'timeout' | 'error';
      readonly finalText?: string;
      readonly usage?: TokenUsage;
      readonly durationMs: number;
    }
  | {
      readonly type: 'error';
      readonly timestamp: string;
      readonly code:
        | 'AUTH_REQUIRED'
        | 'RATE_LIMITED'
        | 'BUDGET_EXCEEDED'
        | 'IRONMAN_VIOLATION'
        | 'PROCESS_CRASH'
        | 'PARSE_ERROR'
        | 'UNKNOWN';
      readonly message: string;
      readonly recoverable: boolean;
      readonly rawExitCode?: number;
    };

export interface TurnHandle {
  readonly turnId: string;
  readonly events: AsyncIterable<NormalizedAgentEvent>;
  respondToPermission(decision: PermissionDecision): Promise<void>;
  steer?(message: string): Promise<void>;
  cancel(reason?: string): Promise<void>;
}

export interface RuntimeAdapter {
  readonly id: RuntimeId;
  readonly capabilities: RuntimeCapabilities;
  checkAuth(options?: { timeoutMs?: number; redact?: boolean }): Promise<AuthStatus>;
  healthPing(options?: { mode?: 'control_plane' | 'minimal_inference'; timeoutMs?: number }): Promise<HealthPingResult>;
  listModels(options?: { timeoutMs?: number }): Promise<readonly string[]>;
  startTurn(req: TurnRequest): Promise<TurnHandle>;
}
```

---

## 3. Per-Adapter Invocation & Control Rules

- **Binary Resolution:** Always search an augmented `PATH` appending `~/.local/bin`, `/opt/homebrew/bin`, and `/usr/local/bin` on macOS.
- **`claude`:** `-p --output-format stream-json --input-format stream-json --verbose --include-partial-messages --permission-prompts host --permission-mode <mode>`. Supports `--resume`, `--fork-session`, `--model`, `--effort`, `--max-budget-usd`, and stdin JSON permission decisions.
- **`agy`:** Headless `--print --output-format stream-json --input-format stream-json --mode <plan|accept-edits|auto> --no-server`, or interactive `agy acp --stdio`. Resume via `--conversation <id>`.
- **`pi`:** Single-turn `-p --mode json -- <prompt>` or persistent `--mode rpc`. Supports `--fork <id>`, `--tools`, `--exclude-tools`, `--offline`.
- **`omp`:** Single-turn `-p --mode=json --no-pty --approval-mode=<mode> -- <prompt>` or interactive `--mode=rpc-ui --no-ui --no-pty` / `acp`. Treat exit code **`3`** as `budget_exceeded`. Crash recovery via `--restore=<id>`.
- **`codex`:** `codex exec --json -- <prompt>` and `codex exec resume <threadId> --json -- <prompt>`. Parse `thread.started`, `item.*`, `turn.completed`. PTY fallback for interactive approval prompts.
- **`gemini`:** `-p <prompt> --output-format stream-json --approval-mode <default|auto_edit|yolo|plan>` or `gemini --acp`. Isolate stderr so `~/.gemini/settings.json` schema warnings never break stdout NDJSON parsing; classify `FatalAuthenticationError` as `AUTH_REQUIRED`.
- **`ollama`:** HTTP loopback `POST http://127.0.0.1:11434/api/chat` (`stream: true`), Gridstone-owned tool loop, message history stored in `state.db`.
- **`local-openai`:** HTTP loopback `POST http://127.0.0.1:<port>/v1/chat/completions` (`stream: true`, `stream_options: { include_usage: true }`), works with `mlx_lm.server`, `llama-server`, `vllm`, LM Studio.
- **`mock`:** Deterministic in-process fixture runner (`quick-fix`, `approval-gate`, `multi-tool-refactor`, `budget-warning`, `error-recovery`) with configurable `chunkDelayMs` (`0` in CI, `40` in demo/promo).

### Universal Cancellation Escalation (`detached: true`)
1. Protocol-level cancel/abort → wait `500 ms`.
2. `SIGINT` to process group (`-pid`) → wait `3,000 ms`.
3. `SIGTERM` to process group → wait `2,000 ms`.
4. `SIGKILL` to process group → emit `turn_complete` (`stopReason: 'cancelled'`).

---

## 4. `gridstone doctor` & Sign-In Hub Safety Rules

- Every auth probe MUST complete in `<= 3,000 ms`, be strictly read-only, and never print secrets.
- **Forbidden Commands (NEVER invoke):**
  - `pi auth print-api-key`, `pi auth print-bearer-token`, `pi auth check --credentials`
  - `omp auth export`, `omp auth key`, `omp token`
  - Reading token fields from `~/.claude/.credentials.json`, `~/.codex/auth.json`, or `~/.gemini/oauth_creds.json`.
- **Two-Tier Health Ping:**
  1. `control_plane` (default, `$0.00`, `< 3s`): Calls read-only auth/models probe.
  2. `minimal_inference` (opt-in, `<= 10s`, cheapest model, `maxBudgetUsd: 0.01`): Sends `"Reply with exactly: OK"` with tools disabled and ephemeral session flags.
- **Redaction Flag (`--redact`):** Masks emails (`u***@example.com`) and strips org IDs/UUIDs from exported diagnostics.

---

## 5. Secret Redaction & 3-Layer Ironman Enforcement

### Redaction Pipeline
Every stderr line, `tool_end.outputPreview`, stored event payload, and diagnostic bundle runs through `redactSecrets()` scrubbing:
- API key / token regexes (`sk-ant-*`, `sk-*`, `AIza*`, `gh[pousr]_*`, `AKIA*`, `Bearer *`, `Basic *`, PEM private key blocks)
- Structured sensitive keys (`/token|secret|password|api_?key|authorization|cookie|private_?key/i`)
- Exact values of known secret environment variables (length `>= 12`).

### 3-Layer Ironman Mode (Local-Only Barrier)
1. **Adapter Dispatch Gate:** Immediately reject `claude`, `agy`, `codex`, and `gemini` with `IRONMAN_VIOLATION` before spawning.
2. **Loopback + DNS-Rebinding Validator:** For `ollama` and `local-openai`, allow only `http:` (or loopback `https:`) on `127.0.0.1`, `::1`, or `localhost` resolving exclusively via `dns.lookup` to `127.0.0.0/8` or `::1`.
3. **Environment Sanitization:** Strip `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, and cloud API keys from child env; set `PI_OFFLINE=1` and `NO_PROXY=*`; pass `--offline` to `pi`/`omp`.

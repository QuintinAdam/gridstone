export const RUNTIME_IDS = [
  'claude',
  'agy',
  'pi',
  'omp',
  'codex',
  'gemini',
  'ollama',
  'local-openai',
  'mock',
] as const;

export type RuntimeId = (typeof RUNTIME_IDS)[number];

export type ApprovalMode = 'plan' | 'ask' | 'accept_edits' | 'yolo';

export type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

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
    | 'flags_only'
    | 'none';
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
  readonly authMethod?:
    | 'oauth'
    | 'api_key'
    | 'vertex'
    | 'bedrock'
    | 'foundry'
    | 'local_none'
    | 'mock';
  readonly accountLabel?: string;
  readonly planTier?: string;
  readonly expiresAt?: string;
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
    | 'UNSUPPORTED'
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
  readonly thinkingLevel?: ThinkingLevel;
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
  healthPing(options?: {
    mode?: 'control_plane' | 'minimal_inference';
    timeoutMs?: number;
    redact?: boolean;
    authStatus?: AuthStatus;
  }): Promise<HealthPingResult>;
  listModels(options?: { timeoutMs?: number }): Promise<readonly string[]>;
  startTurn(req: TurnRequest): Promise<TurnHandle>;
}

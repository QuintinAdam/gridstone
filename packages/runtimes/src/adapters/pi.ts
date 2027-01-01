import type { AuthStatus, RuntimeCapabilities, TurnRequest } from '@gridstone/core';
import { DEFAULT_PROBE_TIMEOUT_MS } from '../utils/binary.js';
import { parseJsonLine } from '../utils/ndjson.js';
import { redactDiagnosticText } from '../utils/redact.js';
import { execCommand, nowIso } from '../utils/spawn.js';
import {
  BasePiFamilyAdapter,
  type PiFamilyAdapterOptions,
  assertSafeFlagValue,
  escapePositionalPrompt,
} from './pi-base.js';

const PI_CAPABILITIES: RuntimeCapabilities = {
  id: 'pi',
  displayName: 'Pi',
  isLocalOnly: false,
  supportsIronmanMode: true,
  supportsStreamingDeltas: true,
  supportsThinkingStream: true,
  supportsSessionResume: true,
  supportsNativeFork: true,
  supportsInteractivePermissions: true,
  permissionTransport: 'rpc_ndjson',
  supportsMidTurnSteering: true,
  supportsNativeCostUsd: true,
  supportsNativeWorktree: false,
};

export interface PiBuildArgsOptions {
  readonly useRpc?: boolean;
}

export function buildPiArgs(req: TurnRequest, options?: PiBuildArgsOptions): string[] {
  const args: string[] = options?.useRpc ? ['--mode', 'rpc'] : ['-p', '--mode', 'json'];

  if (req.forkFromSessionId) {
    args.push('--fork', assertSafeFlagValue('--fork', req.forkFromSessionId));
  } else if (req.resume && req.sessionId) {
    args.push('--session', assertSafeFlagValue('--session', req.sessionId));
  }

  if (req.model) {
    args.push('--model', assertSafeFlagValue('--model', req.model));
  }

  if (req.thinkingLevel && req.thinkingLevel !== 'off') {
    args.push('--thinking', assertSafeFlagValue('--thinking', req.thinkingLevel));
  }

  if (req.allowedTools && req.allowedTools.length > 0) {
    args.push('--tools', assertSafeFlagValue('--tools', req.allowedTools.join(',')));
  }

  if (req.disallowedTools && req.disallowedTools.length > 0) {
    args.push(
      '--exclude-tools',
      assertSafeFlagValue('--exclude-tools', req.disallowedTools.join(',')),
    );
  }

  if (req.ironmanMode) {
    args.push('--offline');
  }

  args.push(...escapePositionalPrompt(req.prompt));
  return args;
}

export class PiAdapter extends BasePiFamilyAdapter {
  public readonly id = 'pi' as const;
  public readonly capabilities = PI_CAPABILITIES;

  constructor(options: PiFamilyAdapterOptions = {}) {
    super('pi', options);
  }

  protected override buildTurnArgs(req: TurnRequest): string[] {
    const useRpc = req.approvalMode === 'ask';
    return buildPiArgs(req, { useRpc });
  }

  protected override getLoginCommand(): readonly string[] {
    return ['pi', 'auth', 'login'];
  }

  override async listModels(options?: { timeoutMs?: number }): Promise<readonly string[]> {
    const binaryPath = this.resolve();
    if (!binaryPath) return [];
    const timeoutMs = options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    const res = await execCommand(binaryPath, ['--list-models'], { timeoutMs, env: this.env });
    if (res.exitCode !== 0 || res.timedOut) return [];
    const models: string[] = [];
    for (const rawLine of res.stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || /^provider\s+model\b/i.test(line)) {
        continue;
      }
      if (/^no models\b/i.test(line) || /^available models\b/i.test(line)) {
        continue;
      }
      const cols = line.split(/\s+/);
      if (cols.length >= 2 && cols[0] && cols[1] && !cols[0].includes('/')) {
        models.push(`${cols[0]}/${cols[1]}`);
      } else if (cols[0]) {
        models.push(cols[0]);
      }
    }
    return models;
  }

  protected override async probeAuth(
    binaryPath: string,
    version: string | undefined,
    versionWarnings: readonly string[],
    options: { timeoutMs: number; redact: boolean },
  ): Promise<AuthStatus> {
    const checkedAt = nowIso();
    const configured = this.env?.PI_PROVIDER?.trim();
    const providers = configured ? [configured] : ['anthropic', 'openai', 'google', 'openai-codex'];
    const warnings = [...versionWarnings];
    let sawExpired = false;
    let sawTimeout = false;
    let lastError: string | undefined;

    for (const provider of providers) {
      // Safe read-only check only; never invoke token-printing auth commands.
      const res = await execCommand(
        binaryPath,
        [
          'auth',
          'check',
          '--provider',
          assertSafeFlagValue('--provider', provider),
          '--json',
          '--no-refresh',
        ],
        { timeoutMs: options.timeoutMs, env: this.env },
      );

      if (res.stderr.trim()) {
        warnings.push(redactDiagnosticText(res.stderr.trim(), options.redact, this.env));
      }

      if (res.timedOut) {
        sawTimeout = true;
        continue;
      }

      const parsed = parseJsonLine<Record<string, unknown>>(res.stdout);
      if (parsed.ok) {
        const data = parsed.value;
        const ok = data.ok === true || data.authenticated === true || data.status === 'ok';
        if (ok) {
          const expiresAt = typeof data.expiresAt === 'string' ? data.expiresAt : undefined;
          const accountLabel =
            typeof data.account === 'string'
              ? redactDiagnosticText(data.account, options.redact, this.env)
              : undefined;
          return {
            runtimeId: this.id,
            state: 'authenticated',
            binaryPath,
            version,
            authMethod: data.authMethod === 'api_key' ? 'api_key' : 'oauth',
            accountLabel,
            expiresAt,
            loginCommand: this.getLoginCommand(),
            warnings,
            checkedAt,
          };
        }
        if (data.expired === true || data.status === 'invalid') {
          sawExpired = true;
        }
        continue;
      }

      if (res.exitCode === 0) {
        return {
          runtimeId: this.id,
          state: 'authenticated',
          binaryPath,
          version,
          authMethod: 'oauth',
          loginCommand: this.getLoginCommand(),
          warnings,
          checkedAt,
        };
      }
      lastError = redactDiagnosticText(
        res.stderr || res.stdout || `Pi auth check failed for provider "${provider}".`,
        options.redact,
        this.env,
      );
    }

    if (sawTimeout && !sawExpired) {
      return {
        runtimeId: this.id,
        state: 'misconfigured',
        binaryPath,
        version,
        loginCommand: this.getLoginCommand(),
        warnings,
        error: 'pi auth check timed out.',
        checkedAt,
      };
    }

    warnings.push('Run: pi auth login <provider> (e.g. pi auth login anthropic)');
    return {
      runtimeId: this.id,
      state: sawExpired ? 'expired' : 'unauthenticated',
      binaryPath,
      version,
      loginCommand: this.getLoginCommand(),
      warnings,
      error: lastError ?? 'Pi is not authenticated for any configured provider.',
      checkedAt,
    };
  }
}

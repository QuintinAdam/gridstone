import type { AuthStatus, RuntimeCapabilities, TurnRequest } from '@gridstone/core';
import { parseJsonLine } from '../utils/ndjson.js';
import { redactDiagnosticText } from '../utils/redact.js';
import { execCommand, nowIso } from '../utils/spawn.js';
import {
  BasePiFamilyAdapter,
  type PiFamilyAdapterOptions,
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
    args.push('--fork', req.forkFromSessionId);
  } else if (req.resume && req.sessionId) {
    args.push('--session', req.sessionId);
  }

  if (req.model) {
    args.push('--model', req.model);
  }

  if (req.thinkingLevel && req.thinkingLevel !== 'off') {
    args.push('--thinking', req.thinkingLevel);
  }

  if (req.allowedTools && req.allowedTools.length > 0) {
    args.push('--tools', req.allowedTools.join(','));
  }

  if (req.disallowedTools && req.disallowedTools.length > 0) {
    args.push('--exclude-tools', req.disallowedTools.join(','));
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

  protected override async probeAuth(
    binaryPath: string,
    version: string | undefined,
    versionWarnings: readonly string[],
    options: { timeoutMs: number; redact: boolean },
  ): Promise<AuthStatus> {
    const checkedAt = nowIso();
    // Safe read-only check only; never invoke token-printing auth commands.
    const res = await execCommand(
      binaryPath,
      ['auth', 'check', '--provider', 'anthropic', '--json', '--no-refresh'],
      { timeoutMs: options.timeoutMs, env: this.env },
    );

    const warnings = [...versionWarnings];
    if (res.stderr.trim()) {
      warnings.push(redactDiagnosticText(res.stderr.trim(), options.redact, this.env));
    }

    if (res.timedOut) {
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

    const parsed = parseJsonLine<Record<string, unknown>>(res.stdout);
    if (parsed.ok) {
      const data = parsed.value;
      const ok = data.ok === true || data.authenticated === true || data.status === 'ok';
      const expiresAt = typeof data.expiresAt === 'string' ? data.expiresAt : undefined;
      const accountLabel =
        typeof data.account === 'string'
          ? redactDiagnosticText(data.account, options.redact, this.env)
          : undefined;
      return {
        runtimeId: this.id,
        state: ok ? 'authenticated' : data.expired === true ? 'expired' : 'unauthenticated',
        binaryPath,
        version,
        authMethod: ok ? (data.authMethod === 'api_key' ? 'api_key' : 'oauth') : undefined,
        accountLabel,
        expiresAt,
        loginCommand: this.getLoginCommand(),
        warnings,
        error: ok ? undefined : 'Pi is not authenticated.',
        checkedAt,
      };
    }

    const authenticated = res.exitCode === 0;
    return {
      runtimeId: this.id,
      state: authenticated ? 'authenticated' : 'unauthenticated',
      binaryPath,
      version,
      authMethod: authenticated ? 'oauth' : undefined,
      loginCommand: this.getLoginCommand(),
      warnings,
      error: authenticated
        ? undefined
        : redactDiagnosticText(
            res.stderr || res.stdout || 'Pi auth check failed.',
            options.redact,
            this.env,
          ),
      checkedAt,
    };
  }
}

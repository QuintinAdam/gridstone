import type { ApprovalMode, AuthStatus, RuntimeCapabilities, TurnRequest } from '@gridstone/core';
import { parseJsonLine } from '../utils/ndjson.js';
import { redactDiagnosticText } from '../utils/redact.js';
import { execCommand, nowIso } from '../utils/spawn.js';
import {
  BasePiFamilyAdapter,
  type PiFamilyAdapterOptions,
  type PiTurnExitContext,
  escapePositionalPrompt,
} from './pi-base.js';

export const OMP_BUDGET_EXCEEDED_EXIT_CODE = 3;

const OMP_CAPABILITIES: RuntimeCapabilities = {
  id: 'omp',
  displayName: 'Oh My Pi',
  isLocalOnly: false,
  supportsIronmanMode: true,
  supportsStreamingDeltas: true,
  supportsThinkingStream: true,
  supportsSessionResume: true,
  supportsNativeFork: false,
  supportsInteractivePermissions: true,
  permissionTransport: 'rpc_ndjson',
  supportsMidTurnSteering: true,
  supportsNativeCostUsd: true,
  supportsNativeWorktree: false,
};

function mapOmpApprovalMode(mode: ApprovalMode): string {
  switch (mode) {
    case 'plan':
    case 'ask':
      return 'always-ask';
    case 'accept_edits':
      return 'write';
    case 'yolo':
      return 'yolo';
    default:
      return 'always-ask';
  }
}

export interface OmpBuildArgsOptions {
  readonly useRpcUi?: boolean;
}

export function buildOmpArgs(req: TurnRequest, options?: OmpBuildArgsOptions): string[] {
  const args: string[] = options?.useRpcUi
    ? [
        '--mode=rpc-ui',
        '--no-ui',
        '--no-pty',
        `--approval-mode=${mapOmpApprovalMode(req.approvalMode)}`,
      ]
    : ['-p', '--mode=json', '--no-pty', `--approval-mode=${mapOmpApprovalMode(req.approvalMode)}`];

  if (req.approvalMode === 'plan') {
    args.push(
      '--append-system-prompt=Read-only planning mode: inspect files and propose a plan without editing files or running destructive commands.',
    );
  }

  if (req.resume && req.sessionId) {
    args.push(`--restore=${req.sessionId}`);
  } else if (req.forkFromSessionId) {
    // omp v19.4.4 does not support --fork; restore the source session instead.
    args.push(`--restore=${req.forkFromSessionId}`);
  }

  if (req.model) {
    args.push(`--model=${req.model}`);
  }

  if (req.thinkingLevel && req.thinkingLevel !== 'off') {
    args.push(`--thinking=${req.thinkingLevel}`);
  }

  if (req.maxBudgetUsd !== undefined && Number.isFinite(req.maxBudgetUsd)) {
    args.push(`--max-cost=${req.maxBudgetUsd}`);
  }

  if (req.ironmanMode) {
    args.push('--offline');
  }

  args.push(...escapePositionalPrompt(req.prompt));
  return args;
}

export class OmpAdapter extends BasePiFamilyAdapter {
  public readonly id = 'omp' as const;
  public readonly capabilities = OMP_CAPABILITIES;

  constructor(options: PiFamilyAdapterOptions = {}) {
    super('omp', options);
  }

  protected override buildTurnArgs(req: TurnRequest): string[] {
    const useRpcUi = req.approvalMode === 'ask';
    return buildOmpArgs(req, { useRpcUi });
  }

  protected override getLoginCommand(): readonly string[] {
    return ['omp', 'login'];
  }

  protected override shouldEmitExitErrorAfterComplete(exitCode: number | null): boolean {
    return exitCode === OMP_BUDGET_EXCEEDED_EXIT_CODE;
  }

  protected override handleNonZeroExit(ctx: PiTurnExitContext): boolean {
    if (ctx.exitCode === OMP_BUDGET_EXCEEDED_EXIT_CODE) {
      ctx.emit({
        type: 'error',
        timestamp: nowIso(),
        code: 'BUDGET_EXCEEDED',
        message: ctx.stderr || 'Oh My Pi halted: budget cap exceeded (exit code 3).',
        recoverable: false,
        rawExitCode: OMP_BUDGET_EXCEEDED_EXIT_CODE,
      });
      ctx.emit({
        type: 'turn_complete',
        timestamp: nowIso(),
        sessionId: ctx.sessionId,
        stopReason: 'budget_exceeded',
        finalText: ctx.finalText || undefined,
        usage: ctx.lastUsage,
        durationMs: ctx.durationMs,
      });
      return true;
    }
    return super.handleNonZeroExit(ctx);
  }

  protected override async probeAuth(
    binaryPath: string,
    version: string | undefined,
    versionWarnings: readonly string[],
    options: { timeoutMs: number; redact: boolean },
  ): Promise<AuthStatus> {
    const checkedAt = nowIso();
    // Safe read-only usage probe; never invoke credential-export commands.
    const res = await execCommand(binaryPath, ['usage', 'accounts', '--json', '--no-extensions'], {
      timeoutMs: options.timeoutMs,
      env: this.env,
    });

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
        error: 'omp usage accounts timed out.',
        checkedAt,
      };
    }

    const parsed = parseJsonLine<unknown>(res.stdout);
    if (parsed.ok) {
      const accounts = Array.isArray(parsed.value)
        ? parsed.value
        : Array.isArray((parsed.value as Record<string, unknown>)?.accounts)
          ? ((parsed.value as Record<string, unknown>).accounts as unknown[])
          : [];
      const first = accounts[0] as Record<string, unknown> | undefined;
      const hasAccount = accounts.length > 0;
      const rawLabel =
        typeof first?.email === 'string'
          ? first.email
          : typeof first?.label === 'string'
            ? first.label
            : undefined;
      return {
        runtimeId: this.id,
        state: hasAccount ? 'authenticated' : 'unauthenticated',
        binaryPath,
        version,
        authMethod: hasAccount ? 'oauth' : undefined,
        accountLabel: rawLabel
          ? redactDiagnosticText(rawLabel, options.redact, this.env)
          : undefined,
        loginCommand: this.getLoginCommand(),
        warnings,
        error: hasAccount ? undefined : 'No active Oh My Pi accounts found.',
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
            res.stderr || res.stdout || 'Oh My Pi auth check failed.',
            options.redact,
            this.env,
          ),
      checkedAt,
    };
  }
}

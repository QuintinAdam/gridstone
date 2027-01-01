import type { AuthState } from '@gridstone/core';
import { createDefaultRegistry, redactDiagnosticText, runDoctor } from '@gridstone/runtimes';
import { getBooleanFlag, getNumberFlag } from '../utils/args.js';
import type { CliIo } from '../utils/format.js';
import { createStyler, formatTable } from '../utils/format.js';

function statusBadge(state: AuthState, s: ReturnType<typeof createStyler>): string {
  switch (state) {
    case 'authenticated':
      return `${s.green('●')} authenticated`;
    case 'not_installed':
      return `${s.gray('○')} not_installed`;
    case 'daemon_stopped':
      return `${s.yellow('◐')} daemon_stopped`;
    case 'needs_model':
      return `${s.yellow('◐')} needs_model`;
    case 'unauthenticated':
    case 'expired':
      return `${s.yellow('▲')} ${state}`;
    case 'misconfigured':
      return `${s.red('✖')} misconfigured`;
  }
}

export async function runDoctorCommand(
  flags: Map<string, string | boolean>,
  io: CliIo,
): Promise<number> {
  const asJson = getBooleanFlag(flags, 'json', false);
  const redact = getBooleanFlag(flags, 'redact', true);
  const ping = getBooleanFlag(flags, 'ping', false);
  const timeoutMs = getNumberFlag(flags, 'timeout');
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
    io.stderr(
      `error: invalid --timeout value (${String(timeoutMs)}). Expected a positive number in ms.\n`,
    );
    return 1;
  }

  const registry = createDefaultRegistry();
  const report = await runDoctor(registry, {
    redact,
    ping,
    timeoutMs,
  });

  if (asJson) {
    io.stdout(`${JSON.stringify(report, null, 2)}\n`);
    return 0;
  }

  const s = createStyler(io.isTty);
  io.stdout(
    `\n${s.bold(s.gold('Gridstone Runtime Doctor'))} ${s.dim(`(${report.summary.total} runtimes, timeout ${report.timeoutMs}ms${report.redacted ? ', redacted' : ''})`)}\n\n`,
  );

  const rows = report.runtimes.map((entry) => {
    const auth = entry.auth;
    const version = auth.version ?? '-';
    const authMethod = auth.authMethod ?? '-';
    const account = auth.accountLabel ? redactDiagnosticText(auth.accountLabel, redact) : '-';
    const loginCmd =
      auth.state !== 'authenticated' && auth.loginCommand && auth.loginCommand.length > 0
        ? auth.loginCommand.join(' ')
        : '';
    const pingCol = entry.ping
      ? entry.ping.ok
        ? `ok (${entry.ping.latencyMs}ms)`
        : 'fail'
      : undefined;
    const base = [
      statusBadge(auth.state, s),
      s.bold(entry.runtimeId),
      version,
      authMethod,
      account,
    ];
    if (ping) {
      base.push(pingCol ?? '-');
    }
    base.push(loginCmd);
    return base;
  });

  const headers = ['STATUS', 'RUNTIME', 'VERSION', 'AUTH', 'ACCOUNT'];
  if (ping) {
    headers.push('PING');
  }
  headers.push('LOGIN / ACTION');

  io.stdout(`${formatTable(headers, rows)}\n\n`);

  const warnings: string[] = [];
  for (const entry of report.runtimes) {
    for (const warning of entry.auth.warnings) {
      warnings.push(`[${entry.runtimeId}] ${redactDiagnosticText(warning, redact)}`);
    }
    if (entry.auth.error && entry.auth.state !== 'not_installed') {
      warnings.push(`[${entry.runtimeId}] ${redactDiagnosticText(entry.auth.error, redact)}`);
    }
    if (entry.ping && !entry.ping.ok) {
      const reason = entry.ping.errorMessage || entry.ping.warnings.join('; ') || 'ping failed';
      warnings.push(`[${entry.runtimeId}] ping failed: ${redactDiagnosticText(reason, redact)}`);
    }
  }

  if (warnings.length > 0) {
    io.stdout(`${s.bold('Warnings:')}\n`);
    for (const w of warnings) {
      io.stdout(`  ${s.yellow('!')} ${w}\n`);
    }
    io.stdout('\n');
  }

  const { authenticated, notInstalled, daemonStopped, needsAction } = report.summary;
  io.stdout(
    `${s.dim(`Summary: ${authenticated} ready · ${needsAction} need action · ${daemonStopped} stopped · ${notInstalled} not installed`)}\n`,
  );
  return 0;
}

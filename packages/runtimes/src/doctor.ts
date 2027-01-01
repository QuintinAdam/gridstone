import {
  type AuthStatus,
  type HealthPingResult,
  type RuntimeId,
  redactPaths,
} from '@gridstone/core';
import type { RuntimeRegistry } from './registry.js';
import { DEFAULT_PROBE_TIMEOUT_MS } from './utils/binary.js';
import { redactDiagnosticText } from './utils/redact.js';
import { nowIso } from './utils/spawn.js';

export const FORBIDDEN_AUTH_COMMANDS: readonly string[] = [
  'pi auth print-api-key',
  'pi auth print-bearer-token',
  'pi auth check --credentials',
  'omp auth export',
  'omp auth key',
  'omp token',
];

export interface DoctorOptions {
  readonly timeoutMs?: number;
  readonly redact?: boolean;
  readonly ping?: boolean;
  readonly pingMode?: 'control_plane' | 'minimal_inference';
  readonly runtimeIds?: readonly RuntimeId[];
}

export interface DoctorRuntimeEntry {
  readonly runtimeId: RuntimeId;
  readonly displayName: string;
  readonly auth: AuthStatus;
  readonly ping?: HealthPingResult;
}

export interface DoctorReport {
  readonly checkedAt: string;
  readonly redacted: boolean;
  readonly timeoutMs: number;
  readonly runtimes: readonly DoctorRuntimeEntry[];
  readonly summary: {
    readonly total: number;
    readonly authenticated: number;
    readonly notInstalled: number;
    readonly daemonStopped: number;
    readonly needsAction: number;
  };
}

type TimeoutOutcome<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'timeout' }
  | { readonly status: 'error'; readonly error: unknown };

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<TimeoutOutcome<T>> {
  return new Promise<TimeoutOutcome<T>>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ status: 'timeout' });
    }, timeoutMs);
    timer.unref?.();

    promise
      .then((value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ status: 'ok', value });
      })
      .catch((error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ status: 'error', error });
      });
  });
}

function sanitizeAuthStatus(auth: AuthStatus, redact: boolean): AuthStatus {
  return {
    ...auth,
    binaryPath: auth.binaryPath
      ? redact
        ? redactPaths(auth.binaryPath)
        : auth.binaryPath
      : undefined,
    accountLabel: auth.accountLabel ? redactDiagnosticText(auth.accountLabel, redact) : undefined,
    warnings: auth.warnings.map((w) => redactDiagnosticText(w, redact)),
    error: auth.error ? redactDiagnosticText(auth.error, redact) : undefined,
  };
}

function sanitizePingResult(ping: HealthPingResult, redact: boolean): HealthPingResult {
  return {
    ...ping,
    warnings: ping.warnings.map((w) => redactDiagnosticText(w, redact)),
    errorMessage: ping.errorMessage ? redactDiagnosticText(ping.errorMessage, redact) : undefined,
  };
}

export async function runDoctor(
  registry: RuntimeRegistry,
  options: DoctorOptions = {},
): Promise<DoctorReport> {
  const timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS);
  const redact = options.redact ?? true;
  const pingMode = options.pingMode ?? 'control_plane';
  const checkedAt = nowIso();

  const adapters = options.runtimeIds
    ? options.runtimeIds.map((id) => registry.get(id))
    : registry.list();

  const entries = await Promise.all(
    adapters.map(async (adapter): Promise<DoctorRuntimeEntry> => {
      const authOutcome = await withTimeout(
        adapter.checkAuth({ timeoutMs, redact }),
        timeoutMs + 250,
      );
      const authRaw: AuthStatus =
        authOutcome.status === 'ok'
          ? authOutcome.value
          : authOutcome.status === 'timeout'
            ? {
                runtimeId: adapter.id,
                state: 'misconfigured',
                warnings: [],
                error: `Auth probe timed out after ${timeoutMs}ms.`,
                checkedAt: nowIso(),
              }
            : {
                runtimeId: adapter.id,
                state: 'misconfigured',
                warnings: [],
                error: `Auth probe failed: ${
                  authOutcome.error instanceof Error
                    ? authOutcome.error.message
                    : String(authOutcome.error)
                }`,
                checkedAt: nowIso(),
              };
      const auth = sanitizeAuthStatus(authRaw, redact);

      let ping: HealthPingResult | undefined;
      if (options.ping) {
        const pingTimeoutMs =
          pingMode === 'minimal_inference' ? Math.max(timeoutMs, 10_000) : timeoutMs;
        const pingOutcome = await withTimeout(
          adapter.healthPing({
            mode: pingMode,
            timeoutMs: pingTimeoutMs,
            redact,
            authStatus: authOutcome.status === 'ok' ? authOutcome.value : undefined,
          }),
          pingTimeoutMs + 250,
        );
        const pingRaw: HealthPingResult =
          pingOutcome.status === 'ok'
            ? pingOutcome.value
            : pingOutcome.status === 'timeout'
              ? {
                  runtimeId: adapter.id,
                  mode: pingMode,
                  ok: false,
                  latencyMs: pingTimeoutMs,
                  warnings: [],
                  errorCode: 'TIMEOUT',
                  errorMessage: `Health ping timed out after ${pingTimeoutMs}ms.`,
                  checkedAt: nowIso(),
                }
              : {
                  runtimeId: adapter.id,
                  mode: pingMode,
                  ok: false,
                  latencyMs: pingTimeoutMs,
                  warnings: [],
                  errorCode: 'RUNTIME_ERROR',
                  errorMessage: `Health ping failed: ${
                    pingOutcome.error instanceof Error
                      ? pingOutcome.error.message
                      : String(pingOutcome.error)
                  }`,
                  checkedAt: nowIso(),
                };
        ping = sanitizePingResult(pingRaw, redact);
      }

      return {
        runtimeId: adapter.id,
        displayName: adapter.capabilities.displayName,
        auth,
        ping,
      };
    }),
  );

  let authenticated = 0;
  let notInstalled = 0;
  let daemonStopped = 0;
  let needsAction = 0;

  for (const entry of entries) {
    if (entry.auth.state === 'authenticated') {
      authenticated++;
    } else if (entry.auth.state === 'not_installed') {
      notInstalled++;
    } else if (entry.auth.state === 'daemon_stopped') {
      daemonStopped++;
    } else {
      needsAction++;
    }
  }

  return {
    checkedAt,
    redacted: redact,
    timeoutMs,
    runtimes: entries,
    summary: {
      total: entries.length,
      authenticated,
      notInstalled,
      daemonStopped,
      needsAction,
    },
  };
}

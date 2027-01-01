import type { AuthStatus, HealthPingResult, RuntimeId } from '@gridstone/core';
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

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: () => T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(fallback());
    }, timeoutMs);
    timer.unref?.();

    promise
      .then((value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(fallback());
      });
  });
}

function sanitizeAuthStatus(auth: AuthStatus, redact: boolean): AuthStatus {
  return {
    ...auth,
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
  const timeoutMs = Math.min(
    options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
    DEFAULT_PROBE_TIMEOUT_MS,
  );
  const redact = options.redact ?? true;
  const pingMode = options.pingMode ?? 'control_plane';
  const checkedAt = nowIso();

  const adapters = options.runtimeIds
    ? options.runtimeIds.map((id) => registry.get(id))
    : registry.list();

  const entries = await Promise.all(
    adapters.map(async (adapter): Promise<DoctorRuntimeEntry> => {
      const authRaw = await withTimeout(
        adapter.checkAuth({ timeoutMs, redact }),
        timeoutMs + 250,
        () => ({
          runtimeId: adapter.id,
          state: 'misconfigured' as const,
          warnings: [],
          error: `Auth probe timed out after ${timeoutMs}ms.`,
          checkedAt: nowIso(),
        }),
      );
      const auth = sanitizeAuthStatus(authRaw, redact);

      let ping: HealthPingResult | undefined;
      if (options.ping) {
        const pingRaw = await withTimeout(
          adapter.healthPing({
            mode: pingMode,
            timeoutMs: pingMode === 'minimal_inference' ? 10_000 : timeoutMs,
          }),
          (pingMode === 'minimal_inference' ? 10_000 : timeoutMs) + 250,
          () => ({
            runtimeId: adapter.id,
            mode: pingMode,
            ok: false,
            latencyMs: timeoutMs,
            warnings: [],
            errorCode: 'TIMEOUT' as const,
            errorMessage: `Health ping timed out after ${timeoutMs}ms.`,
            checkedAt: nowIso(),
          }),
        );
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

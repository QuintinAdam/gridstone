import { redactSecrets } from '../security/redact.js';
import { safeSpawn } from '../security/spawn.js';
import type { NotificationHookConfig } from '../types/domain.js';

const DEFAULT_HOOK_TIMEOUT_MS = 5000;
const MAX_HOOK_TIMEOUT_MS = 60_000;

export interface NotificationPayload {
  event: string;
  runId?: string;
  repo?: string;
  status?: string;
  title: string;
  body: string;
  urgency?: 'low' | 'normal' | 'critical';
  ts?: number;
}

export interface NotificationDispatcherOptions {
  desktop?: boolean;
  hook?: NotificationHookConfig;
  platform?: NodeJS.Platform;
}

export interface DispatchResult {
  desktopSent: boolean;
  hookSent: boolean;
  callbacksNotified: number;
  errors: string[];
}

export type NotificationListener = (payload: NotificationPayload) => void | Promise<void>;

/**
 * Safe notification dispatcher supporting:
 * 1. Native desktop notifications (macOS `osascript` using `on run argv` with zero
 *    string interpolation, or Linux `notify-send` with `--` separator).
 * 2. Trusted global custom hook (`argv: string[]`, bounded 5s timeout, fixed
 *    `GRIDSTONE_*` metadata env vars).
 * 3. In-process listeners for Web Push / macOS tray WebSocket fanout.
 */
export class NotificationDispatcher {
  private desktopEnabled: boolean;
  private hookConfig: NotificationHookConfig | undefined;
  private readonly platform: NodeJS.Platform;
  private readonly listeners = new Set<NotificationListener>();

  constructor(options: NotificationDispatcherOptions = {}) {
    this.desktopEnabled = options.desktop ?? false;
    this.hookConfig = options.hook;
    this.platform = options.platform ?? process.platform;
  }

  configure(options: { desktop?: boolean; hook?: NotificationHookConfig | undefined }): void {
    if (options.desktop !== undefined) {
      this.desktopEnabled = options.desktop;
    }
    if ('hook' in options) {
      this.hookConfig = options.hook;
    }
  }

  onNotify(listener: NotificationListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async dispatch(payload: NotificationPayload): Promise<DispatchResult> {
    const safePayload: NotificationPayload = {
      ...payload,
      event: redactSecrets(payload.event),
      runId: payload.runId !== undefined ? redactSecrets(payload.runId) : undefined,
      repo: payload.repo !== undefined ? redactSecrets(payload.repo) : undefined,
      status: payload.status !== undefined ? redactSecrets(payload.status) : undefined,
      title: redactSecrets(payload.title),
      body: redactSecrets(payload.body),
      ts: payload.ts ?? Date.now(),
    };

    const result: DispatchResult = {
      desktopSent: false,
      hookSent: false,
      callbacksNotified: 0,
      errors: [],
    };

    // 1. Callback listeners (Web Push / tray WS)
    for (const listener of this.listeners) {
      try {
        await listener(safePayload);
        result.callbacksNotified += 1;
      } catch (err) {
        result.errors.push(`listener: ${(err as Error).message}`);
      }
    }

    // 2. Native desktop notification
    if (this.desktopEnabled) {
      try {
        const desktopRes = await this.sendDesktopNotification(safePayload);
        result.desktopSent = desktopRes.sent;
        if (!desktopRes.sent && desktopRes.error) {
          result.errors.push(`desktop: ${desktopRes.error}`);
        }
      } catch (err) {
        result.errors.push(`desktop: ${redactSecrets((err as Error).message)}`);
      }
    }

    // 3. Trusted custom hook
    if (this.hookConfig && this.hookConfig.argv.length > 0 && this.hookConfig.argv[0]) {
      try {
        const timeoutMs = Math.min(
          MAX_HOOK_TIMEOUT_MS,
          Math.max(100, this.hookConfig.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS),
        );
        const res = await safeSpawn(this.hookConfig.argv[0], this.hookConfig.argv.slice(1), {
          timeoutMs,
          extraEnv: {
            GRIDSTONE_EVENT: safePayload.event,
            GRIDSTONE_RUN_ID: safePayload.runId ?? '',
            GRIDSTONE_REPO: safePayload.repo ?? '',
            GRIDSTONE_STATUS: safePayload.status ?? '',
            GRIDSTONE_NOTIFICATION_TITLE: safePayload.title,
            GRIDSTONE_NOTIFICATION_BODY: safePayload.body,
            GRIDSTONE_NOTIFICATION_URGENCY: safePayload.urgency ?? 'normal',
          },
        });
        if (res.timedOut) {
          result.errors.push(`hook: timed out after ${timeoutMs}ms`);
        } else if (res.exitCode !== 0) {
          result.errors.push(
            `hook: exited with code ${res.exitCode}: ${redactSecrets(res.stderr.trim())}`,
          );
        } else {
          result.hookSent = true;
        }
      } catch (err) {
        result.errors.push(`hook: ${redactSecrets((err as Error).message)}`);
      }
    }

    return result;
  }

  private async sendDesktopNotification(
    payload: NotificationPayload,
  ): Promise<{ sent: boolean; error?: string }> {
    if (this.platform === 'darwin') {
      // Static AppleScript with zero interpolation of untrusted text.
      // Title & body are passed safely via argv.
      const script = [
        'on run argv',
        '  display notification (item 1 of argv) with title (item 2 of argv)',
        'end run',
      ].join('\n');
      const res = await safeSpawn('osascript', ['-e', script, '--', payload.body, payload.title], {
        timeoutMs: 5000,
      });
      if (res.exitCode === 0) {
        return { sent: true };
      }
      const stderr = redactSecrets(res.stderr.trim());
      return {
        sent: false,
        error: res.timedOut
          ? 'osascript timed out'
          : `osascript exited with code ${res.exitCode}${stderr ? `: ${stderr}` : ''}`,
      };
    }

    if (this.platform === 'linux') {
      const urgency = payload.urgency ?? 'normal';
      const res = await safeSpawn(
        'notify-send',
        ['-u', urgency, '--', payload.title, payload.body],
        { timeoutMs: 5000 },
      );
      if (res.exitCode === 0) {
        return { sent: true };
      }
      const stderr = redactSecrets(res.stderr.trim());
      return {
        sent: false,
        error: res.timedOut
          ? 'notify-send timed out'
          : `notify-send exited with code ${res.exitCode}${stderr ? `: ${stderr}` : ''}`,
      };
    }

    return { sent: false };
  }
}

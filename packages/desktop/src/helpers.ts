import path from 'node:path';
import type { RuntimeId } from '@gridstone/core';

export const RUNTIME_LOGIN_COMMANDS: Partial<Record<RuntimeId, readonly string[]>> = {
  claude: ['claude', 'auth', 'login'],
  agy: ['agy', 'login'],
  pi: ['pi', 'auth', 'login'],
  omp: ['omp', 'login'],
  codex: ['codex', 'login'],
  gemini: ['gemini'],
  ollama: ['ollama', 'serve'],
};

/**
 * Strict whitelist lookup for official runtime login/start commands.
 * Rejects unknown IDs, prototype keys, and arbitrary strings.
 */
export function getRuntimeLoginCommand(runtimeId: string): readonly string[] | null {
  if (typeof runtimeId !== 'string') return null;
  if (!Object.prototype.hasOwnProperty.call(RUNTIME_LOGIN_COMMANDS, runtimeId)) {
    return null;
  }
  const command = RUNTIME_LOGIN_COMMANDS[runtimeId as RuntimeId];
  return command ? [...command] : null;
}

/**
 * Allows only http: and https: URLs for external shell opening.
 */
export function isAllowedExternalUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Checks whether a URL points to a local loopback address (optionally matching a specific port).
 */
export function isLoopbackUrl(rawUrl: string, expectedPort?: number): boolean {
  if (!isAllowedExternalUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
    if (!isLoopback) return false;
    if (expectedPort === undefined) return true;
    const effectivePort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    return effectivePort === String(expectedPort);
  } catch {
    return false;
  }
}

/**
 * Deduplicates and merges PATH segments using the provided delimiter.
 */
export function mergePaths(
  existingPath: string,
  extras: readonly string[],
  delimiter: string = path.delimiter,
): string {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of existingPath.split(delimiter)) {
    const trimmed = part.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }

  for (const extra of extras) {
    const trimmed = extra.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }

  return result.join(delimiter);
}

export const SHELL_PATH_START_MARKER = '__GS_PATH_START__';
export const SHELL_PATH_END_MARKER = '__GS_PATH_END__';

/**
 * Strips ANSI escape sequences and extracts the PATH value wrapped between
 * sentinel markers so noisy shell startup banners cannot corrupt PATH.
 */
export function extractShellPathFromOutput(
  rawStdout: string,
  startMarker: string = SHELL_PATH_START_MARKER,
  endMarker: string = SHELL_PATH_END_MARKER,
): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally stripping ANSI CSI/OSC escape sequences
  const stripped = rawStdout.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g, '');
  const startIdx = stripped.lastIndexOf(startMarker);
  if (startIdx < 0) return null;
  const valueStart = startIdx + startMarker.length;
  const endIdx = stripped.indexOf(endMarker, valueStart);
  if (endIdx < 0) return null;
  const extracted = stripped.slice(valueStart, endIdx).trim();
  return extracted.length > 0 ? extracted : null;
}

/**
 * Returns common developer CLI bin directories for a user's home directory.
 */
export function buildDefaultDevPaths(homeDir: string): string[] {
  return [
    path.join(homeDir, '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(homeDir, '.local', 'share', 'mise', 'shims'),
    path.join(homeDir, '.cargo', 'bin'),
    path.join(homeDir, '.volta', 'bin'),
    '/usr/bin',
    '/bin',
  ];
}

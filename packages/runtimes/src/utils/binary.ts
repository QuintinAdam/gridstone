import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redactSecrets } from './redact.js';
import { execCommand } from './spawn.js';

export const DEFAULT_PROBE_TIMEOUT_MS = 3000;

export function getAugmentedPathDirs(homeDir = os.homedir()): readonly string[] {
  return [path.join(homeDir, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
}

export function getAugmentedPath(
  basePath = process.env.PATH ?? '',
  homeDir = os.homedir(),
): string {
  const seen = new Set<string>();
  const parts: string[] = [];

  for (const segment of [...basePath.split(path.delimiter), ...getAugmentedPathDirs(homeDir)]) {
    const trimmed = segment.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    parts.push(trimmed);
  }

  return parts.join(path.delimiter);
}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveBinary(
  name: string,
  options?: { customPath?: string; envPath?: string; homeDir?: string },
): string | undefined {
  if (options?.customPath) {
    return isExecutableFile(options.customPath) ? options.customPath : undefined;
  }

  if (path.isAbsolute(name)) {
    return isExecutableFile(name) ? name : undefined;
  }

  const augmented = getAugmentedPath(options?.envPath, options?.homeDir);
  for (const dir of augmented.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

const SEMVER_PATTERN = /v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/;

export function parseSemver(text: string): string | undefined {
  const match = SEMVER_PATTERN.exec(text);
  return match?.[1];
}

export interface BinaryVersionResult {
  readonly version?: string;
  readonly rawOutput: string;
  readonly warnings: readonly string[];
  readonly timedOut: boolean;
  readonly exitCode: number | null;
}

export async function probeBinaryVersion(
  binaryPath: string,
  options?: {
    timeoutMs?: number;
    args?: readonly string[];
    env?: NodeJS.ProcessEnv;
  },
): Promise<BinaryVersionResult> {
  const timeoutMs = Math.min(
    options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
    DEFAULT_PROBE_TIMEOUT_MS,
  );
  const args = options?.args ?? ['--version'];

  const res = await execCommand(binaryPath, args, {
    timeoutMs,
    env: options?.env,
  });

  const combined = `${res.stdout}\n${res.stderr}`.trim();
  const scrubbed = redactSecrets(combined, options?.env);
  const warnings: string[] = [];

  if (res.stderr.trim()) {
    warnings.push(redactSecrets(res.stderr.trim(), options?.env));
  }

  return {
    version: parseSemver(res.stdout) ?? parseSemver(res.stderr),
    rawOutput: scrubbed,
    warnings,
    timedOut: res.timedOut,
    exitCode: res.exitCode,
  };
}

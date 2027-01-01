import crypto from 'node:crypto';
import fs from 'node:fs';
import { SecurityError } from '../security/errors.js';
import { assertSafePath, expandTilde } from '../security/paths.js';
import type { RepoLocalConfig } from '../types/domain.js';

const MAX_CUSTOM_PRESET_BYTES = 256 * 1024;

export type ExecutableFieldName = 'commands' | 'worktreeCommand' | 'presets';

export interface TrustPartitionResult {
  trusted: boolean;
  quarantined: boolean;
  localHash: string;
  trustedLocalHash: string | null;
  quarantinedFields: ExecutableFieldName[];
  safeConfig: RepoLocalConfig;
}

/**
 * Deterministic recursive key-sorted JSON serialization, omitting `undefined`
 * object properties while preserving array ordering.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export function extractExecutableFields(
  localConfig: RepoLocalConfig,
): Pick<RepoLocalConfig, 'commands' | 'worktreeCommand' | 'presets'> {
  const execFields: Pick<RepoLocalConfig, 'commands' | 'worktreeCommand' | 'presets'> = {};
  if (localConfig.commands !== undefined && Object.keys(localConfig.commands).length > 0) {
    execFields.commands = localConfig.commands;
  }
  if (localConfig.worktreeCommand !== undefined && localConfig.worktreeCommand.length > 0) {
    execFields.worktreeCommand = localConfig.worktreeCommand;
  }
  if (localConfig.presets !== undefined) {
    const presetEntries = Object.entries(localConfig.presets).filter(([, v]) => v !== undefined);
    if (presetEntries.length > 0) {
      execFields.presets = Object.fromEntries(presetEntries) as RepoLocalConfig['presets'];
    }
  }
  return execFields;
}

export function listExecutableFields(localConfig: RepoLocalConfig): ExecutableFieldName[] {
  const fields: ExecutableFieldName[] = [];
  if (localConfig.commands && Object.keys(localConfig.commands).length > 0) {
    fields.push('commands');
  }
  if (localConfig.worktreeCommand && localConfig.worktreeCommand.length > 0) {
    fields.push('worktreeCommand');
  }
  if (
    localConfig.presets &&
    Object.values(localConfig.presets).some((value) => value !== undefined)
  ) {
    fields.push('presets');
  }
  return fields;
}

function hashCustomPresetFile(repoPath: string, customPresetPath: string): string {
  const safePresetPath = assertSafePath(expandTilde(repoPath), customPresetPath);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(safePresetPath);
  } catch (err) {
    throw new SecurityError(
      'PATH_TRAVERSAL',
      `Custom preset file cannot be read (${customPresetPath}): ${(err as Error).message}`,
    );
  }
  if (!stat.isFile()) {
    throw new SecurityError(
      'PATH_TRAVERSAL',
      `Custom preset path is not a regular file: ${customPresetPath}`,
    );
  }
  if (stat.size > MAX_CUSTOM_PRESET_BYTES) {
    throw new SecurityError(
      'FILE_TOO_LARGE',
      `Custom preset file exceeds ${MAX_CUSTOM_PRESET_BYTES} bytes: ${customPresetPath}`,
    );
  }
  const content = fs.readFileSync(safePresetPath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

/**
 * Computes the SHA-256 hex trust hash over the canonical JSON representation
 * of executable fields (`commands`, `worktreeCommand`, `presets`) in `<repo>/.gridstone.json`.
 * When `repoPath` is provided and `presets.custom` is set, the file contents
 * (resolved safely inside `repoPath`) are also hashed into the digest.
 */
export function computeTrustHash(localConfig: RepoLocalConfig, repoPath?: string): string {
  const execFields = extractExecutableFields(localConfig);
  const payloadObj: Record<string, unknown> = { ...execFields };
  if (repoPath && execFields.presets?.custom) {
    payloadObj.presetsCustomSha256 = hashCustomPresetFile(repoPath, execFields.presets.custom);
  }
  const payload = canonicalJson(payloadObj);
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

/**
 * Evaluates `<repo>/.gridstone.json` against the user-approved `trustedLocalHash`.
 * Safe declarative fields always pass through. Executable fields are stripped
 * (quarantined) whenever their SHA-256 hash does not match `trustedLocalHash`
 * or when a referenced `presets.custom` file cannot be safely read.
 */
export function partitionLocalConfig(
  localConfig: RepoLocalConfig,
  trustedLocalHash: string | null,
  repoPath?: string,
): TrustPartitionResult {
  const execFields = listExecutableFields(localConfig);

  let localHash: string;
  try {
    localHash = computeTrustHash(localConfig, repoPath);
  } catch {
    // Fail closed if a referenced custom preset escapes the repo or is unreadable.
    const { commands: _c, worktreeCommand: _w, presets: _p, ...safeConfig } = localConfig;
    return {
      trusted: false,
      quarantined: true,
      localHash: '',
      trustedLocalHash,
      quarantinedFields: execFields.length > 0 ? execFields : ['presets'],
      safeConfig,
    };
  }

  if (execFields.length === 0) {
    return {
      trusted: true,
      quarantined: false,
      localHash,
      trustedLocalHash,
      quarantinedFields: [],
      safeConfig: { ...localConfig },
    };
  }

  const isTrusted =
    typeof trustedLocalHash === 'string' &&
    trustedLocalHash.length === 64 &&
    trustedLocalHash.toLowerCase() === localHash.toLowerCase();

  if (isTrusted) {
    return {
      trusted: true,
      quarantined: false,
      localHash,
      trustedLocalHash,
      quarantinedFields: [],
      safeConfig: { ...localConfig },
    };
  }

  const { commands: _c, worktreeCommand: _w, presets: _p, ...safeConfig } = localConfig;

  return {
    trusted: false,
    quarantined: true,
    localHash,
    trustedLocalHash,
    quarantinedFields: execFields,
    safeConfig,
  };
}

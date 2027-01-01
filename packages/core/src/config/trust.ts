import crypto from 'node:crypto';
import type { RepoLocalConfig } from '../types/domain.js';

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
  if (localConfig.commands !== undefined) {
    execFields.commands = localConfig.commands;
  }
  if (localConfig.worktreeCommand !== undefined) {
    execFields.worktreeCommand = localConfig.worktreeCommand;
  }
  if (localConfig.presets !== undefined) {
    execFields.presets = localConfig.presets;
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
  if (localConfig.presets && Object.keys(localConfig.presets).length > 0) {
    fields.push('presets');
  }
  return fields;
}

/**
 * Computes the SHA-256 hex trust hash over the canonical JSON representation
 * of executable fields (`commands`, `worktreeCommand`, `presets`) in `<repo>/.gridstone.json`.
 */
export function computeTrustHash(localConfig: RepoLocalConfig): string {
  const payload = canonicalJson(extractExecutableFields(localConfig));
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

/**
 * Evaluates `<repo>/.gridstone.json` against the user-approved `trustedLocalHash`.
 * Safe declarative fields always pass through. Executable fields are stripped
 * (quarantined) whenever their SHA-256 hash does not match `trustedLocalHash`.
 */
export function partitionLocalConfig(
  localConfig: RepoLocalConfig,
  trustedLocalHash: string | null,
): TrustPartitionResult {
  const localHash = computeTrustHash(localConfig);
  const execFields = listExecutableFields(localConfig);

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

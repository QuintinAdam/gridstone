import type {
  PipelineDefinition,
  PipelineStageDef,
  StageStatus,
  WhenCondition,
} from '@gridstone/core';
import picomatch from 'picomatch';

export interface ArtifactDescriptor {
  readonly mimeType?: string;
  readonly path?: string;
}

export interface WhenEvalContext {
  readonly changedFiles?: readonly string[];
  readonly branch?: string;
  readonly repoFiles?: readonly string[];
  readonly artifacts?: readonly (ArtifactDescriptor | string)[];
  readonly stageStatuses?: ReadonlyMap<string, StageStatus> | Readonly<Record<string, StageStatus>>;
  readonly previousStageIds?: readonly string[];
}

export interface WhenEvalResult {
  readonly matched: boolean;
  readonly reasons: string[];
}

function normalizePath(value: string): string {
  return value.replaceAll('\\', '/').replace(/^\.\//, '');
}

function compileMatchers(
  globs: readonly string[],
  nocase = false,
): Array<(input: string) => boolean> {
  return globs.map((glob) => picomatch(normalizePath(glob), { dot: true, nocase }));
}

function matchesAny(value: string, matchers: ReadonlyArray<(input: string) => boolean>): boolean {
  const normalized = normalizePath(value);
  return matchers.some((fn) => fn(normalized));
}

function getStageStatus(
  statuses: WhenEvalContext['stageStatuses'],
  stageId: string,
): StageStatus | undefined {
  if (!statuses) {
    return undefined;
  }
  if (statuses instanceof Map) {
    return statuses.get(stageId);
  }
  return (statuses as Readonly<Record<string, StageStatus>>)[stageId];
}

const EXTENSION_MIME_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.m4v': 'video/x-m4v',
  '.avi': 'video/x-msvideo',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.pdf': 'application/pdf',
};

function inferMimeFromPath(filePath: string): string | undefined {
  const clean = filePath.split(/[?#]/)[0] ?? filePath;
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx < 0) return undefined;
  return EXTENSION_MIME_TYPES[clean.slice(dotIdx).toLowerCase()];
}

function matchBranchPattern(branch: string, pattern: string): boolean {
  const regexMatch = /^\/(.+)\/([dgimsuvy]*)$/.exec(pattern);
  if (regexMatch) {
    const [, body, flags] = regexMatch;
    if (body !== undefined) {
      try {
        const regex = new RegExp(body, flags ?? '');
        return regex.test(branch);
      } catch {
        return false;
      }
    }
  }
  const matcher = picomatch(pattern, { dot: true });
  return matcher(branch);
}

function matchArtifact(
  artifact: ArtifactDescriptor | string,
  matchers: ReadonlyArray<(input: string) => boolean>,
): boolean {
  if (typeof artifact === 'string') {
    if (matchesAny(artifact, matchers)) {
      return true;
    }
    const inferred = inferMimeFromPath(artifact);
    return inferred !== undefined && matchesAny(inferred, matchers);
  }
  if (artifact.mimeType && matchesAny(artifact.mimeType, matchers)) {
    return true;
  }
  if (artifact.path) {
    if (matchesAny(artifact.path, matchers)) {
      return true;
    }
    const inferred = inferMimeFromPath(artifact.path);
    if (inferred !== undefined && matchesAny(inferred, matchers)) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates a stage `when` condition against git/run metadata using picomatch.
 * Returns both the boolean outcome and human-readable reasons for skipping.
 */
export function evaluateWhenDetailed(
  when: WhenCondition | undefined,
  context: WhenEvalContext,
): WhenEvalResult {
  if (!when) {
    return { matched: true, reasons: [] };
  }

  const reasons: string[] = [];
  const changedFiles = (context.changedFiles ?? []).map(normalizePath);

  if (when.changedGlobs && when.changedGlobs.length > 0) {
    const matchers = compileMatchers(when.changedGlobs);
    const hasMatch = changedFiles.some((file) => matchesAny(file, matchers));
    if (!hasMatch) {
      reasons.push(`No changed files matched changedGlobs: ${when.changedGlobs.join(', ')}`);
    }
  }

  if (when.notChangedGlobs && when.notChangedGlobs.length > 0) {
    const matchers = compileMatchers(when.notChangedGlobs);
    if (changedFiles.length > 0 && changedFiles.every((file) => matchesAny(file, matchers))) {
      reasons.push(`All changed files matched notChangedGlobs: ${when.notChangedGlobs.join(', ')}`);
    }
  }

  if (when.branchPattern !== undefined) {
    if (!context.branch || !matchBranchPattern(context.branch, when.branchPattern)) {
      reasons.push(
        `Branch "${context.branch ?? ''}" did not match branchPattern "${when.branchPattern}"`,
      );
    }
  }

  if (when.hasFiles && when.hasFiles.length > 0) {
    const repoFiles = (context.repoFiles ?? []).map(normalizePath);
    for (const pattern of when.hasFiles) {
      const matcher = picomatch(normalizePath(pattern), { dot: true });
      if (!repoFiles.some((file) => matcher(file))) {
        reasons.push(`Repository does not contain files matching hasFiles pattern "${pattern}"`);
      }
    }
  }

  if (when.hasArtifacts && when.hasArtifacts.length > 0) {
    const artifacts = context.artifacts ?? [];
    const matchers = compileMatchers(when.hasArtifacts, true);
    const hasMatch = artifacts.some((artifact) => matchArtifact(artifact, matchers));
    if (!hasMatch) {
      reasons.push(`No run artifacts matched hasArtifacts: ${when.hasArtifacts.join(', ')}`);
    }
  }

  if (when.previousStageStatus && when.previousStageStatus.length > 0) {
    const allowed = new Set<StageStatus>(when.previousStageStatus);
    const prevIds = context.previousStageIds ?? [];
    const statuses = prevIds
      .map((id) => getStageStatus(context.stageStatuses, id))
      .filter((s): s is StageStatus => s !== undefined);
    const matchedPrev = statuses.some((status) => allowed.has(status));
    if (!matchedPrev) {
      reasons.push(
        `Previous stage statuses [${statuses.join(', ') || 'none'}] did not match [${when.previousStageStatus.join(', ')}]`,
      );
    }
  }

  return {
    matched: reasons.length === 0,
    reasons,
  };
}

export function evaluateWhen(when: WhenCondition | undefined, context: WhenEvalContext): boolean {
  return evaluateWhenDetailed(when, context).matched;
}

export function shouldRunStage(
  stage: PipelineStageDef,
  context: Omit<WhenEvalContext, 'previousStageIds'>,
): WhenEvalResult {
  return evaluateWhenDetailed(stage.when, {
    ...context,
    previousStageIds: stage.needs ?? [],
  });
}

export function isPresetReadOnly(definition: PipelineDefinition): boolean {
  return definition.defaults?.readOnly === true;
}

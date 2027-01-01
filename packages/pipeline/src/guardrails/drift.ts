import type { DriftCheckResult } from '@gridstone/core';
import picomatch from 'picomatch';

export const MAX_DIFF_SUMMARY_BYTES = 16 * 1024;

export interface DriftJudgeInput {
  readonly planMarkdown: string;
  readonly changedFiles: readonly string[];
  readonly diffStat: string;
  readonly compactDiff: string;
}

export type DriftJudgeCallback = (input: DriftJudgeInput) => Promise<DriftCheckResult>;

export interface DriftCheckInput {
  readonly planMarkdown: string;
  readonly changedFiles: readonly string[];
  readonly diffStat?: string;
  readonly diffText?: string;
  readonly ignoreGlobs?: readonly string[];
  readonly maxDiffBytes?: number;
  readonly judge?: DriftJudgeCallback;
}

function truncateUtf8(input: string, maxBytes: number): string {
  if (Buffer.byteLength(input, 'utf8') <= maxBytes) {
    return input;
  }
  const buf = Buffer.from(input, 'utf8');
  let end = maxBytes;
  // Walk back from continuation bytes (0b10xxxxxx) to preserve valid UTF-8.
  while (end > 0 && ((buf[end] ?? 0) & 0xc0) === 0x80) {
    end -= 1;
  }
  return buf.subarray(0, end).toString('utf8');
}

function normalizePath(value: string): string {
  return value.replaceAll('\\', '/').replace(/^\.\//, '');
}

/**
 * Extracts compact diff headers (file headers + @@ hunk lines) and enforces a strict byte cap.
 */
export function compactDiffForJudge(
  changedFiles: readonly string[],
  diffStat: string,
  diffText: string,
  maxBytes: number = MAX_DIFF_SUMMARY_BYTES,
): string {
  const sections: string[] = [];
  if (changedFiles.length > 0) {
    sections.push(`Changed files (${changedFiles.length}):\n${changedFiles.join('\n')}`);
  }
  if (diffStat.trim()) {
    sections.push(`Diff stat:\n${diffStat.trim()}`);
  }
  if (diffText.trim()) {
    const hunkLines = diffText
      .split('\n')
      .filter(
        (line) =>
          line.startsWith('diff --git ') ||
          line.startsWith('--- ') ||
          line.startsWith('+++ ') ||
          line.startsWith('@@ '),
      );
    if (hunkLines.length > 0) {
      sections.push(`Hunk headers:\n${hunkLines.join('\n')}`);
    }
  }
  return truncateUtf8(sections.join('\n\n'), maxBytes);
}

function extractPlannedPaths(planMarkdown: string): { files: string[]; prefixes: string[] } {
  const files = new Set<string>();
  const prefixes = new Set<string>();

  const backtickPattern = /`([^`\n]+)`/g;
  for (const match of planMarkdown.matchAll(backtickPattern)) {
    const token = match[1]?.trim();
    if (!token || token.includes(' ') || token.startsWith('http')) {
      continue;
    }
    const normalized = normalizePath(token);
    if (normalized.endsWith('/')) {
      prefixes.add(normalized);
    } else if (
      normalized.includes('/') ||
      /\.(ts|tsx|js|jsx|vue|css|scss|html|json|yml|yaml|md|py|rb|go|rs|sql)$/i.test(normalized)
    ) {
      files.add(normalized);
    }
  }

  return { files: [...files], prefixes: [...prefixes] };
}

function extractUncheckedPlanItems(planMarkdown: string): string[] {
  const items: string[] = [];
  let inFence = false;
  for (const line of planMarkdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const match = /^\s*(?:[-*]|\d+\.)\s+\[ \]\s+(.+)$/.exec(line);
    if (match?.[1]) {
      items.push(match[1].trim());
    }
  }
  return items;
}

function matchesPlannedScope(
  filePath: string,
  plannedFiles: readonly string[],
  plannedPrefixes: readonly string[],
): boolean {
  const normalized = normalizePath(filePath);
  const base = normalized.split('/').pop() ?? normalized;

  for (const planned of plannedFiles) {
    if (normalized === planned || normalized.endsWith(`/${planned}`)) {
      return true;
    }
    if (planned.includes('*') && picomatch(planned, { dot: true })(normalized)) {
      return true;
    }
    // Only fall back to basename matching when the plan named a bare filename (e.g. `index.ts`).
    if (!planned.includes('/') && base === planned) {
      return true;
    }
  }

  for (const prefix of plannedPrefixes) {
    if (normalized.startsWith(prefix) || normalized.includes(`/${prefix}`)) {
      return true;
    }
  }

  return false;
}

function runHeuristicDriftCheck(
  planMarkdown: string,
  changedFiles: readonly string[],
): DriftCheckResult {
  const { files: plannedFiles, prefixes: plannedPrefixes } = extractPlannedPaths(planMarkdown);
  const hasExplicitScope = plannedFiles.length > 0 || plannedPrefixes.length > 0;

  const unexpectedFiles = hasExplicitScope
    ? changedFiles.filter((file) => !matchesPlannedScope(file, plannedFiles, plannedPrefixes))
    : [];

  const missingPlanItems: string[] = [];
  for (const unchecked of extractUncheckedPlanItems(planMarkdown)) {
    missingPlanItems.push(unchecked);
  }

  const unexpectedRatio =
    changedFiles.length > 0 ? unexpectedFiles.length / changedFiles.length : 0;

  let status: DriftCheckResult['status'] = 'aligned';
  if (
    unexpectedFiles.length >= 3 ||
    (unexpectedFiles.length > 0 && unexpectedRatio > 0.5) ||
    (unexpectedFiles.length > 0 && missingPlanItems.length > 0)
  ) {
    status = 'major_drift';
  } else if (unexpectedFiles.length > 0 || missingPlanItems.length > 0) {
    status = 'minor_drift';
  }

  const summaryParts: string[] = [];
  if (status === 'aligned') {
    summaryParts.push('Changes appear aligned with the approved plan.');
  } else {
    if (unexpectedFiles.length > 0) {
      summaryParts.push(`${unexpectedFiles.length} unexpected file(s) outside plan scope`);
    }
    if (missingPlanItems.length > 0) {
      summaryParts.push(`${missingPlanItems.length} unchecked plan item(s) remaining`);
    }
  }

  return {
    status,
    unexpectedFiles,
    missingPlanItems,
    summary: summaryParts.join('; '),
  };
}

/**
 * Checks whether the current diff drifts from the approved plan.
 * Invokes the pluggable cheap/local model judge when supplied, or falls back to
 * a deterministic file-boundary heuristic.
 */
export async function checkDrift(input: DriftCheckInput): Promise<DriftCheckResult> {
  const maxBytes = Math.min(input.maxDiffBytes ?? MAX_DIFF_SUMMARY_BYTES, MAX_DIFF_SUMMARY_BYTES);
  const ignoreMatchers = (input.ignoreGlobs ?? []).map((glob) =>
    picomatch(normalizePath(glob), { dot: true }),
  );
  const filteredFiles = input.changedFiles
    .map(normalizePath)
    .filter((file) => !ignoreMatchers.some((match) => match(file)));

  if (input.judge) {
    const compactDiff = compactDiffForJudge(
      filteredFiles,
      input.diffStat ?? '',
      input.diffText ?? '',
      maxBytes,
    );
    const result = await input.judge({
      planMarkdown: input.planMarkdown,
      changedFiles: filteredFiles,
      diffStat: input.diffStat ?? '',
      compactDiff,
    });
    return {
      status: result.status,
      unexpectedFiles: [...result.unexpectedFiles],
      missingPlanItems: [...result.missingPlanItems],
      summary: result.summary,
    };
  }

  return runHeuristicDriftCheck(input.planMarkdown, filteredFiles);
}

export function shouldFailDrift(
  result: DriftCheckResult,
  failOn: 'minor_drift' | 'major_drift' = 'major_drift',
): boolean {
  if (result.status === 'aligned') {
    return false;
  }
  if (failOn === 'minor_drift') {
    return true;
  }
  return result.status === 'major_drift';
}

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type CheckpointRecord, type RuntimeId, sanitizeChildEnv } from '@gridstone/core';

const SAFE_SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SAFE_BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
const SHA_PATTERN = /^[0-9a-f]{40,64}$/i;
const REF_PREFIX = 'refs/gridstone/checkpoints';
const SAFETY_REF_PREFIX = 'refs/gridstone/safety';

export interface GitCommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export interface CreateCheckpointOptions {
  readonly runId: string;
  readonly worktreePath: string;
  readonly label?: string;
  readonly checkpointId?: string;
  readonly stageId?: string | null;
  readonly runtime?: RuntimeId | null;
  readonly runtimeSessionId?: string | null;
}

export interface RewindCheckpointOptions {
  readonly runId: string;
  readonly checkpointId: string;
  readonly worktreePath: string;
}

export interface RewindCheckpointResult {
  readonly checkpoint: CheckpointRecord;
  readonly gitTreeSha: string;
  readonly gitCommitSha: string;
  readonly runtimeSessionId: string | null;
}

export interface ForkCheckpointOptions {
  readonly runId: string;
  readonly checkpointId: string;
  readonly repoRoot: string;
  readonly targetWorktreePath: string;
  readonly branchName?: string;
  readonly allowedWorktreeParent?: string;
}

export interface ForkCheckpointResult {
  readonly checkpoint: CheckpointRecord;
  readonly worktreePath: string;
  readonly branchName: string;
  readonly gitCommitSha: string;
}

interface CheckpointCommitMeta {
  readonly id: string;
  readonly runId: string;
  readonly stageId: string | null;
  readonly label: string;
  readonly runtime: RuntimeId | null;
  readonly runtimeSessionId: string | null;
  readonly diffStat: Record<string, unknown>;
  readonly createdAt: number;
}

function assertSafeSlug(value: string, fieldName: string): string {
  if (!SAFE_SLUG_PATTERN.test(value) || value.includes('..') || value.endsWith('.lock')) {
    throw new Error(`Invalid ${fieldName}: "${value}". Must match ${SAFE_SLUG_PATTERN.source}`);
  }
  return value;
}

function assertSafeBranch(value: string): string {
  if (
    !SAFE_BRANCH_PATTERN.test(value) ||
    value.includes('..') ||
    value.includes('//') ||
    value.endsWith('/') ||
    value.endsWith('.lock')
  ) {
    throw new Error(`Invalid branch name: "${value}"`);
  }
  return value;
}

function assertRealDirectory(targetPath: string, label: string): string {
  const real = fs.realpathSync(targetPath);
  const stat = fs.statSync(real);
  if (!stat.isDirectory()) {
    throw new Error(`${label} is not a directory: ${real}`);
  }
  return real;
}

function isContainedWithin(childPath: string, parentPath: string): boolean {
  const rel = path.relative(parentPath, childPath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function buildSanitizedEnv(overrides?: Record<string, string>): Record<string, string> {
  return {
    ...sanitizeChildEnv(),
    ...(overrides ?? {}),
  };
}

function pathExistsOrSymlink(targetPath: string): boolean {
  try {
    fs.lstatSync(targetPath);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw err;
  }
}

async function resolveGitIdentityEnv(worktreePath: string): Promise<Record<string, string>> {
  const overrides: Record<string, string> = {};
  const configuredName = await runGit(['config', '--get', 'user.name'], worktreePath);
  const configuredEmail = await runGit(['config', '--get', 'user.email'], worktreePath);
  const authorName =
    process.env.GIT_AUTHOR_NAME?.trim() || configuredName.stdout.trim() || 'Gridstone';
  const authorEmail =
    process.env.GIT_AUTHOR_EMAIL?.trim() || configuredEmail.stdout.trim() || 'gridstone@local';
  const committerName =
    process.env.GIT_COMMITTER_NAME?.trim() || configuredName.stdout.trim() || 'Gridstone';
  const committerEmail =
    process.env.GIT_COMMITTER_EMAIL?.trim() || configuredEmail.stdout.trim() || 'gridstone@local';

  if (!process.env.GIT_AUTHOR_NAME?.trim() && !configuredName.stdout.trim()) {
    overrides.GIT_AUTHOR_NAME = authorName;
  }
  if (!process.env.GIT_AUTHOR_EMAIL?.trim() && !configuredEmail.stdout.trim()) {
    overrides.GIT_AUTHOR_EMAIL = authorEmail;
  }
  if (!process.env.GIT_COMMITTER_NAME?.trim() && !configuredName.stdout.trim()) {
    overrides.GIT_COMMITTER_NAME = committerName;
  }
  if (!process.env.GIT_COMMITTER_EMAIL?.trim() && !configuredEmail.stdout.trim()) {
    overrides.GIT_COMMITTER_EMAIL = committerEmail;
  }
  return overrides;
}

function runGit(
  argv: string[],
  cwd: string,
  envOverrides?: Record<string, string>,
): Promise<GitCommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', argv, {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: buildSanitizedEnv(envOverrides),
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        exitCode: code ?? 1,
      });
    });
  });
}

async function execGit(
  argv: string[],
  cwd: string,
  envOverrides?: Record<string, string>,
): Promise<string> {
  const result = await runGit(argv, cwd, envOverrides);
  if (result.exitCode !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim() || `exit code ${result.exitCode}`;
    throw new Error(`git ${argv[0] ?? ''} failed: ${detail}`);
  }
  return result.stdout.trim();
}

function parseShortStat(statLine: string, numStat: string): Record<string, unknown> {
  const filesChangedMatch = /(\d+)\s+files?\s+changed/.exec(statLine);
  const insertionsMatch = /(\d+)\s+insertions?\(\+\)/.exec(statLine);
  const deletionsMatch = /(\d+)\s+deletions?\(-\)/.exec(statLine);
  const files = numStat
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split('\t');
      return parts[2] ?? '';
    })
    .filter(Boolean);

  return {
    summary: statLine.trim(),
    filesChanged: filesChangedMatch ? Number(filesChangedMatch[1]) : files.length,
    insertions: insertionsMatch ? Number(insertionsMatch[1]) : 0,
    deletions: deletionsMatch ? Number(deletionsMatch[1]) : 0,
    files,
  };
}

function parseCommitMessageMeta(
  message: string,
  runId: string,
  checkpointId: string,
  fallbackTimestamp: number,
): CheckpointCommitMeta {
  const lines = message.split('\n');
  const metaLine = lines.find((line) => line.startsWith('Gridstone-Meta: '));
  if (metaLine) {
    try {
      const parsed = JSON.parse(
        metaLine.slice('Gridstone-Meta: '.length),
      ) as Partial<CheckpointCommitMeta>;
      return {
        id: typeof parsed.id === 'string' ? parsed.id : checkpointId,
        runId: typeof parsed.runId === 'string' ? parsed.runId : runId,
        stageId:
          typeof parsed.stageId === 'string' || parsed.stageId === null ? parsed.stageId : null,
        label: typeof parsed.label === 'string' ? parsed.label : checkpointId,
        runtime: typeof parsed.runtime === 'string' ? (parsed.runtime as RuntimeId) : null,
        runtimeSessionId:
          typeof parsed.runtimeSessionId === 'string' || parsed.runtimeSessionId === null
            ? parsed.runtimeSessionId
            : null,
        diffStat: parsed.diffStat && typeof parsed.diffStat === 'object' ? parsed.diffStat : {},
        createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : fallbackTimestamp,
      };
    } catch {
      // Fall through to default metadata.
    }
  }
  return {
    id: checkpointId,
    runId,
    stageId: null,
    label: lines[0]?.trim() || checkpointId,
    runtime: null,
    runtimeSessionId: null,
    diffStat: {},
    createdAt: fallbackTimestamp,
  };
}

/**
 * Non-destructive Git checkpoint manager.
 * Captures working-tree snapshots via a temporary GIT_INDEX_FILE + write-tree + commit-tree
 * stored under refs/gridstone/checkpoints/<runId>/<id> without touching HEAD, branches, or stash.
 */
export class CheckpointManager {
  private readonly defaultWorktreePath?: string;

  constructor(options?: { worktreePath?: string }) {
    this.defaultWorktreePath = options?.worktreePath;
  }

  private resolveWorktreePath(provided?: string): string {
    const raw = provided ?? this.defaultWorktreePath;
    if (!raw) {
      throw new Error('worktreePath is required for CheckpointManager operations');
    }
    return assertRealDirectory(raw, 'worktreePath');
  }

  async createCheckpoint(options: CreateCheckpointOptions): Promise<CheckpointRecord> {
    const runId = assertSafeSlug(options.runId, 'runId');
    const checkpointId = assertSafeSlug(
      options.checkpointId ?? `cp-${Date.now()}-${randomUUID().slice(0, 8)}`,
      'checkpointId',
    );
    const worktreePath = this.resolveWorktreePath(options.worktreePath);
    const headSha = await execGit(['rev-parse', '--verify', 'HEAD'], worktreePath);
    if (!SHA_PATTERN.test(headSha)) {
      throw new Error(`Unexpected HEAD commit SHA: "${headSha}"`);
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridstone-idx-'));
    const tempIndexPath = path.join(tmpDir, 'index');
    const envOverrides = { GIT_INDEX_FILE: tempIndexPath };

    try {
      await execGit(['read-tree', 'HEAD'], worktreePath, envOverrides);
      await execGit(['add', '-A', '--', '.'], worktreePath, envOverrides);
      const gitTreeSha = await execGit(['write-tree'], worktreePath, envOverrides);

      const shortStat = await execGit(['diff', '--shortstat', headSha, gitTreeSha], worktreePath);
      const numStat = await execGit(['diff', '--numstat', headSha, gitTreeSha], worktreePath);
      const diffStat = parseShortStat(shortStat, numStat);

      const createdAt = Date.now();
      const label = options.label ?? checkpointId;
      const meta: CheckpointCommitMeta = {
        id: checkpointId,
        runId,
        stageId: options.stageId ?? null,
        label,
        runtime: options.runtime ?? null,
        runtimeSessionId: options.runtimeSessionId ?? null,
        diffStat,
        createdAt,
      };

      const message = `gridstone checkpoint ${runId}/${checkpointId}\n\nGridstone-Meta: ${JSON.stringify(meta)}`;
      const identityEnv = await resolveGitIdentityEnv(worktreePath);
      const gitCommitSha = await execGit(
        ['commit-tree', gitTreeSha, '-p', headSha, '-m', message],
        worktreePath,
        identityEnv,
      );

      const gitRef = `${REF_PREFIX}/${runId}/${checkpointId}`;
      await execGit(['update-ref', '--', gitRef, gitCommitSha], worktreePath);

      return {
        id: checkpointId,
        runId,
        stageId: meta.stageId,
        label: meta.label,
        gitRef,
        gitTreeSha,
        gitCommitSha,
        runtime: meta.runtime,
        runtimeSessionId: meta.runtimeSessionId,
        diffStat: meta.diffStat,
        createdAt: meta.createdAt,
      };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  async listCheckpoints(runId: string, worktreePathOverride?: string): Promise<CheckpointRecord[]> {
    const safeRunId = assertSafeSlug(runId, 'runId');
    const worktreePath = this.resolveWorktreePath(worktreePathOverride);
    const refPrefix = `${REF_PREFIX}/${safeRunId}/`;

    const raw = await execGit(
      ['for-each-ref', '--format=%(refname)\t%(objectname)\t%(creatordate:unix)', '--', refPrefix],
      worktreePath,
    );

    if (!raw) {
      return [];
    }

    const records: CheckpointRecord[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) {
        continue;
      }
      const [gitRef, gitCommitSha, unixSec] = line.split('\t');
      if (!gitRef || !gitCommitSha || !SHA_PATTERN.test(gitCommitSha)) {
        continue;
      }
      const checkpointId = gitRef.slice(refPrefix.length);
      const gitTreeSha = await execGit(
        ['rev-parse', '--verify', `${gitCommitSha}^{tree}`],
        worktreePath,
      );
      const commitMessage = await execGit(['log', '-1', '--format=%B', gitCommitSha], worktreePath);
      const fallbackTs = unixSec ? Number(unixSec) * 1000 : Date.now();
      const meta = parseCommitMessageMeta(commitMessage, safeRunId, checkpointId, fallbackTs);

      records.push({
        id: meta.id,
        runId: meta.runId,
        stageId: meta.stageId,
        label: meta.label,
        gitRef,
        gitTreeSha,
        gitCommitSha,
        runtime: meta.runtime,
        runtimeSessionId: meta.runtimeSessionId,
        diffStat: meta.diffStat,
        createdAt: meta.createdAt,
      });
    }

    return records.sort((a, b) => a.createdAt - b.createdAt);
  }

  async getCheckpoint(
    runId: string,
    checkpointId: string,
    worktreePathOverride?: string,
  ): Promise<CheckpointRecord | null> {
    const safeRunId = assertSafeSlug(runId, 'runId');
    const safeId = assertSafeSlug(checkpointId, 'checkpointId');
    const worktreePath = this.resolveWorktreePath(worktreePathOverride);
    const gitRef = `${REF_PREFIX}/${safeRunId}/${safeId}`;

    const refCheck = await runGit(['rev-parse', '--verify', gitRef], worktreePath);
    if (refCheck.exitCode !== 0) {
      return null;
    }
    const gitCommitSha = refCheck.stdout.trim();
    const gitTreeSha = await execGit(
      ['rev-parse', '--verify', `${gitCommitSha}^{tree}`],
      worktreePath,
    );
    const commitMessage = await execGit(['log', '-1', '--format=%B', gitCommitSha], worktreePath);
    const meta = parseCommitMessageMeta(commitMessage, safeRunId, safeId, Date.now());

    return {
      id: meta.id,
      runId: meta.runId,
      stageId: meta.stageId,
      label: meta.label,
      gitRef,
      gitTreeSha,
      gitCommitSha,
      runtime: meta.runtime,
      runtimeSessionId: meta.runtimeSessionId,
      diffStat: meta.diffStat,
      createdAt: meta.createdAt,
    };
  }

  async rewindToCheckpoint(options: RewindCheckpointOptions): Promise<RewindCheckpointResult> {
    const safeRunId = assertSafeSlug(options.runId, 'runId');
    const worktreePath = this.resolveWorktreePath(options.worktreePath);
    const checkpoint = await this.getCheckpoint(safeRunId, options.checkpointId, worktreePath);
    if (!checkpoint) {
      throw new Error(`Checkpoint not found: ${safeRunId}/${options.checkpointId}`);
    }

    const headSha = await execGit(['rev-parse', '--verify', 'HEAD'], worktreePath);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridstone-rewind-'));
    const safetyIndexPath = path.join(tmpDir, 'safety-index');
    const safetyEnv = { GIT_INDEX_FILE: safetyIndexPath };

    try {
      // Snapshot current working tree (including post-checkpoint untracked files) to a safety ref
      // before mutating anything on disk.
      await execGit(['read-tree', 'HEAD'], worktreePath, safetyEnv);
      await execGit(['add', '-A', '--', '.'], worktreePath, safetyEnv);
      const safetyTreeSha = await execGit(['write-tree'], worktreePath, safetyEnv);
      const safetyId = `pre-rewind-${Date.now()}-${randomUUID().slice(0, 8)}`;
      const identityEnv = await resolveGitIdentityEnv(worktreePath);
      const safetyCommitSha = await execGit(
        [
          'commit-tree',
          safetyTreeSha,
          '-p',
          headSha,
          '-m',
          `gridstone safety snapshot before rewind to ${safeRunId}/${checkpoint.id}`,
        ],
        worktreePath,
        identityEnv,
      );
      await execGit(
        ['update-ref', '--', `${SAFETY_REF_PREFIX}/${safeRunId}/${safetyId}`, safetyCommitSha],
        worktreePath,
      );

      // Transition working tree from safetyTree -> checkpoint.gitTreeSha using the temp index so
      // post-checkpoint untracked files are removed and the real .git/index is left untouched.
      await execGit(
        ['read-tree', '-u', '-m', safetyTreeSha, checkpoint.gitTreeSha],
        worktreePath,
        safetyEnv,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    return {
      checkpoint,
      gitTreeSha: checkpoint.gitTreeSha,
      gitCommitSha: checkpoint.gitCommitSha,
      runtimeSessionId: checkpoint.runtimeSessionId,
    };
  }

  async forkFromCheckpoint(options: ForkCheckpointOptions): Promise<ForkCheckpointResult> {
    const safeRunId = assertSafeSlug(options.runId, 'runId');
    const safeId = assertSafeSlug(options.checkpointId, 'checkpointId');
    const repoRoot = assertRealDirectory(options.repoRoot, 'repoRoot');
    const checkpoint = await this.getCheckpoint(safeRunId, safeId, repoRoot);
    if (!checkpoint) {
      throw new Error(`Checkpoint not found: ${safeRunId}/${safeId}`);
    }

    const rawTarget = path.resolve(options.targetWorktreePath);
    const targetParent = path.dirname(rawTarget);
    fs.mkdirSync(targetParent, { recursive: true });
    const realParent = assertRealDirectory(targetParent, 'targetWorktreeParent');

    if (options.allowedWorktreeParent) {
      const realAllowed = assertRealDirectory(
        options.allowedWorktreeParent,
        'allowedWorktreeParent',
      );
      if (!isContainedWithin(realParent, realAllowed)) {
        throw new Error(
          `Fork worktree path "${rawTarget}" escapes allowed parent "${realAllowed}"`,
        );
      }
    }

    const resolvedTarget = path.join(realParent, path.basename(rawTarget));
    const gitDir = path.join(repoRoot, '.git');
    if (isContainedWithin(resolvedTarget, gitDir)) {
      throw new Error(`Fork worktree path must not reside inside .git: ${resolvedTarget}`);
    }
    if (pathExistsOrSymlink(resolvedTarget)) {
      throw new Error(`Fork target worktree path already exists: ${resolvedTarget}`);
    }

    const branchName = assertSafeBranch(
      options.branchName ?? `gridstone/fork/${safeRunId}/${safeId}-${randomUUID().slice(0, 6)}`,
    );

    await execGit(
      ['worktree', 'add', '-b', branchName, '--', resolvedTarget, checkpoint.gitCommitSha],
      repoRoot,
    );

    return {
      checkpoint,
      worktreePath: fs.realpathSync(resolvedTarget),
      branchName,
      gitCommitSha: checkpoint.gitCommitSha,
    };
  }

  async deleteCheckpoint(
    runId: string,
    checkpointId: string,
    worktreePathOverride?: string,
  ): Promise<void> {
    const safeRunId = assertSafeSlug(runId, 'runId');
    const safeId = assertSafeSlug(checkpointId, 'checkpointId');
    const worktreePath = this.resolveWorktreePath(worktreePathOverride);
    const gitRef = `${REF_PREFIX}/${safeRunId}/${safeId}`;
    await execGit(['update-ref', '-d', '--', gitRef], worktreePath);
  }
}

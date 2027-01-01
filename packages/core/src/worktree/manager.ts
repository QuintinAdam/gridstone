import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SecurityError } from '../security/errors.js';
import { assertSafePath, expandTilde } from '../security/paths.js';
import { safeSpawn } from '../security/spawn.js';
import type { WorktreeMode } from '../types/domain.js';

const INVALID_BRANCH_CHARS = /[\s~^:?*[\\]/;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export interface CreateWorktreeOptions {
  repoPath: string;
  mode: WorktreeMode;
  branch: string;
  baseRef?: string;
  worktreeRoot?: string;
  worktreePath?: string;
  existingBranch?: boolean;
  customCommand?: readonly string[];
  timeoutMs?: number;
}

export interface WorktreeInfo {
  path: string;
  commit: string | null;
  branch: string | null;
  detached: boolean;
  bare: boolean;
}

export interface DiffStatFile {
  path: string;
  insertions: number;
  deletions: number;
}

export interface DiffStat {
  filesChanged: number;
  insertions: number;
  deletions: number;
  files: DiffStatFile[];
}

function assertValidBranchName(branch: string): void {
  if (!branch || typeof branch !== 'string') {
    throw new SecurityError('INVALID_SPAWN', 'Branch name must be non-empty');
  }
  if (branch.startsWith('-')) {
    throw new SecurityError('INVALID_SPAWN', `Branch name must not start with '-': ${branch}`);
  }
  if (
    INVALID_BRANCH_CHARS.test(branch) ||
    hasControlChars(branch) ||
    branch.includes('..') ||
    branch.includes('@{') ||
    branch.endsWith('.') ||
    branch.endsWith('.lock') ||
    branch.endsWith('/') ||
    branch.startsWith('/') ||
    branch.includes('//')
  ) {
    throw new SecurityError('INVALID_SPAWN', `Invalid git branch name: ${branch}`);
  }
}

function assertValidRef(ref: string): void {
  if (!ref || typeof ref !== 'string' || ref.includes('\0') || ref.startsWith('-')) {
    throw new SecurityError('INVALID_SPAWN', `Invalid git ref: ${ref}`);
  }
}

function sanitizeBranchForDir(branch: string): string {
  const base = branch.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'worktree';
  const suffix = crypto.createHash('sha256').update(branch).digest('hex').slice(0, 8);
  return `${base}-${suffix}`;
}

export class WorktreeManager {
  async create(options: CreateWorktreeOptions): Promise<WorktreeInfo> {
    assertValidBranchName(options.branch);
    const baseRef = options.baseRef ?? 'HEAD';
    assertValidRef(baseRef);
    const repoPath = fs.realpathSync(expandTilde(options.repoPath));

    if (options.mode === 'branch-only') {
      const args = options.existingBranch
        ? ['checkout', options.branch]
        : ['checkout', '-b', options.branch, baseRef];
      const res = await safeSpawn('git', args, {
        cwd: repoPath,
        timeoutMs: options.timeoutMs ?? 30_000,
      });
      if (res.exitCode !== 0) {
        throw new Error(`git ${args.join(' ')} failed: ${res.stderr.trim() || res.stdout.trim()}`);
      }
      const commit = await this.getCurrentCommit(repoPath);
      return {
        path: repoPath,
        commit,
        branch: options.branch,
        detached: false,
        bare: false,
      };
    }

    const worktreeRoot = options.worktreeRoot
      ? expandTilde(options.worktreeRoot)
      : path.join(repoPath, '.gridstone-worktrees');
    fs.mkdirSync(worktreeRoot, { recursive: true, mode: 0o700 });
    const targetPath = options.worktreePath
      ? assertSafePath(worktreeRoot, expandTilde(options.worktreePath))
      : assertSafePath(worktreeRoot, sanitizeBranchForDir(options.branch));

    if (options.mode === 'custom') {
      const cmd = options.customCommand;
      if (!cmd || cmd.length === 0 || !cmd[0]) {
        throw new Error('custom worktree mode requires a non-empty trusted command argv array');
      }
      const res = await safeSpawn(cmd[0], cmd.slice(1), {
        cwd: repoPath,
        timeoutMs: options.timeoutMs ?? 60_000,
        extraEnv: {
          GRIDSTONE_REPO_PATH: repoPath,
          GRIDSTONE_WORKTREE_PATH: targetPath,
          GRIDSTONE_BRANCH: options.branch,
          GRIDSTONE_BASE_REF: baseRef,
        },
      });
      if (res.exitCode !== 0) {
        throw new Error(
          `custom worktree command failed: ${res.stderr.trim() || res.stdout.trim()}`,
        );
      }
      const resolvedPath = fs.existsSync(targetPath) ? fs.realpathSync(targetPath) : targetPath;
      const commit = fs.existsSync(resolvedPath) ? await this.getCurrentCommit(resolvedPath) : null;
      return {
        path: resolvedPath,
        commit,
        branch: options.branch,
        detached: false,
        bare: false,
      };
    }

    // Default: git-worktree
    const args = options.existingBranch
      ? ['worktree', 'add', '--', targetPath, options.branch]
      : ['worktree', 'add', '-b', options.branch, '--', targetPath, baseRef];

    const res = await safeSpawn('git', args, {
      cwd: repoPath,
      timeoutMs: options.timeoutMs ?? 30_000,
    });
    if (res.exitCode !== 0) {
      throw new Error(`git worktree add failed: ${res.stderr.trim() || res.stdout.trim()}`);
    }

    const realTarget = fs.realpathSync(targetPath);
    const commit = await this.getCurrentCommit(realTarget);
    return {
      path: realTarget,
      commit,
      branch: options.branch,
      detached: false,
      bare: false,
    };
  }

  async list(repoPath: string): Promise<WorktreeInfo[]> {
    const resolvedRepoPath = expandTilde(repoPath);
    const res = await safeSpawn('git', ['worktree', 'list', '--porcelain'], {
      cwd: resolvedRepoPath,
      timeoutMs: 15_000,
    });
    if (res.exitCode !== 0) {
      throw new Error(`git worktree list failed: ${res.stderr.trim()}`);
    }

    const items: WorktreeInfo[] = [];
    let current: Partial<WorktreeInfo> | null = null;

    const flush = () => {
      if (current?.path) {
        items.push({
          path: current.path,
          commit: current.commit ?? null,
          branch: current.branch ?? null,
          detached: current.detached ?? false,
          bare: current.bare ?? false,
        });
      }
      current = null;
    };

    for (const line of res.stdout.split(/\r?\n/)) {
      if (!line.trim()) {
        flush();
        continue;
      }
      if (line.startsWith('worktree ')) {
        current = { path: line.slice('worktree '.length).trim() };
      } else if (current && line.startsWith('HEAD ')) {
        current.commit = line.slice('HEAD '.length).trim();
      } else if (current && line.startsWith('branch ')) {
        const ref = line.slice('branch '.length).trim();
        current.branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
      } else if (current && line === 'detached') {
        current.detached = true;
      } else if (current && line === 'bare') {
        current.bare = true;
      }
    }
    flush();

    return items;
  }

  async remove(
    repoPath: string,
    worktreePath: string,
    options: { force?: boolean; deleteBranch?: string; worktreeRoot?: string } = {},
  ): Promise<void> {
    if (!worktreePath || worktreePath.includes('\0')) {
      throw new SecurityError('INVALID_SPAWN', 'Invalid worktreePath');
    }
    const resolvedRepoPath = fs.realpathSync(expandTilde(repoPath));
    const expandedTarget = expandTilde(worktreePath);
    const resolvedTarget = fs.existsSync(expandedTarget)
      ? fs.realpathSync(expandedTarget)
      : path.resolve(resolvedRepoPath, expandedTarget);

    if (resolvedTarget === resolvedRepoPath) {
      throw new SecurityError(
        'PATH_TRAVERSAL',
        `Refusing to remove the main repository path: ${worktreePath}`,
      );
    }

    if (options.worktreeRoot) {
      const realRoot = fs.realpathSync(expandTilde(options.worktreeRoot));
      const safeTarget = assertSafePath(realRoot, resolvedTarget);
      if (safeTarget === realRoot) {
        throw new SecurityError(
          'PATH_TRAVERSAL',
          `Refusing to remove the worktree root directory itself: ${worktreePath}`,
        );
      }
    }

    const args = options.force
      ? ['worktree', 'remove', '--force', '--', resolvedTarget]
      : ['worktree', 'remove', '--', resolvedTarget];
    const res = await safeSpawn('git', args, { cwd: resolvedRepoPath, timeoutMs: 30_000 });
    if (res.exitCode !== 0) {
      throw new Error(`git worktree remove failed: ${res.stderr.trim() || res.stdout.trim()}`);
    }

    if (options.deleteBranch) {
      assertValidBranchName(options.deleteBranch);
      const delArgs = ['branch', options.force ? '-D' : '-d', '--', options.deleteBranch];
      const delRes = await safeSpawn('git', delArgs, { cwd: resolvedRepoPath, timeoutMs: 15_000 });
      if (delRes.exitCode !== 0) {
        throw new Error(
          `git branch delete failed: ${delRes.stderr.trim() || delRes.stdout.trim()}`,
        );
      }
    }
  }

  async prune(repoPath: string): Promise<void> {
    const res = await safeSpawn('git', ['worktree', 'prune'], {
      cwd: expandTilde(repoPath),
      timeoutMs: 15_000,
    });
    if (res.exitCode !== 0) {
      throw new Error(`git worktree prune failed: ${res.stderr.trim()}`);
    }
  }

  async getCurrentCommit(cwd: string): Promise<string> {
    const res = await safeSpawn('git', ['rev-parse', 'HEAD'], {
      cwd: expandTilde(cwd),
      timeoutMs: 10_000,
    });
    if (res.exitCode !== 0) {
      throw new Error(`git rev-parse HEAD failed: ${res.stderr.trim()}`);
    }
    return res.stdout.trim();
  }

  async getChangedFiles(cwd: string, baseRef?: string): Promise<string[]> {
    const resolvedCwd = expandTilde(cwd);
    const files = new Set<string>();

    if (baseRef) {
      assertValidRef(baseRef);
      const diffRes = await safeSpawn(
        'git',
        ['diff', '--name-only', '-z', `${baseRef}...HEAD`, '--'],
        {
          cwd: resolvedCwd,
          timeoutMs: 15_000,
        },
      );
      if (diffRes.exitCode !== 0) {
        throw new Error(
          `git diff --name-only failed: ${diffRes.stderr.trim() || diffRes.stdout.trim()}`,
        );
      }
      for (const entry of diffRes.stdout.split('\0')) {
        if (entry) {
          files.add(entry);
        }
      }
    }

    const statusRes = await safeSpawn('git', ['status', '--porcelain', '-z'], {
      cwd: resolvedCwd,
      timeoutMs: 15_000,
    });
    if (statusRes.exitCode !== 0) {
      throw new Error(
        `git status --porcelain failed: ${statusRes.stderr.trim() || statusRes.stdout.trim()}`,
      );
    }

    const tokens = statusRes.stdout.split('\0');
    for (let i = 0; i < tokens.length; i += 1) {
      const entry = tokens[i];
      if (!entry || entry.length < 4) {
        continue;
      }
      const status = entry.slice(0, 2);
      const filePath = entry.slice(3);
      if (filePath) {
        files.add(filePath);
      }
      // In `-z` porcelain format, rename/copy entries are followed by the source path token.
      if (status[0] === 'R' || status[0] === 'C' || status[1] === 'R' || status[1] === 'C') {
        i += 1;
      }
    }

    return [...files].sort();
  }

  async getDiffStat(cwd: string, baseRef?: string): Promise<DiffStat> {
    const args = baseRef
      ? (() => {
          assertValidRef(baseRef);
          return ['diff', '--numstat', `${baseRef}...HEAD`, '--'];
        })()
      : ['diff', '--numstat', '--'];

    const res = await safeSpawn('git', args, { cwd: expandTilde(cwd), timeoutMs: 15_000 });
    if (res.exitCode !== 0) {
      throw new Error(`git diff --numstat failed: ${res.stderr.trim()}`);
    }

    const files: DiffStatFile[] = [];
    let totalInsertions = 0;
    let totalDeletions = 0;

    for (const line of res.stdout.split(/\r?\n/)) {
      if (!line.trim()) {
        continue;
      }
      const parts = line.split('\t');
      if (parts.length < 3) {
        continue;
      }
      const insertions = parts[0] === '-' ? 0 : Number.parseInt(parts[0] ?? '0', 10) || 0;
      const deletions = parts[1] === '-' ? 0 : Number.parseInt(parts[1] ?? '0', 10) || 0;
      const filePath = parts.slice(2).join('\t');
      totalInsertions += insertions;
      totalDeletions += deletions;
      files.push({ path: filePath, insertions, deletions });
    }

    return {
      filesChanged: files.length,
      insertions: totalInsertions,
      deletions: totalDeletions,
      files,
    };
  }
}

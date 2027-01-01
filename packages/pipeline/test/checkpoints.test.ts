import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CheckpointManager } from '../src/checkpoints.js';

function git(cwd: string, argv: string[]): string {
  const res = spawnSync('git', argv, { cwd, shell: false, encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`git ${argv.join(' ')} failed: ${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

function createTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridstone-cp-test-'));
  git(dir, ['init', '-b', 'main']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'Test User']);
  fs.writeFileSync(path.join(dir, 'app.txt'), 'v1\n', 'utf8');
  git(dir, ['add', 'app.txt']);
  git(dir, ['commit', '-m', 'initial commit']);
  return dir;
}

describe('CheckpointManager', () => {
  const cleanupDirs: string[] = [];

  afterEach(() => {
    while (cleanupDirs.length > 0) {
      const dir = cleanupDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('creates, lists, rewinds, and forks checkpoints without mutating HEAD, branch, index, or stash', async () => {
    const repo = createTempRepo();
    cleanupDirs.push(repo);

    const headBefore = git(repo, ['rev-parse', 'HEAD']);
    const branchBefore = git(repo, ['branch', '--show-current']);
    const stashBefore = git(repo, ['stash', 'list']);

    // Stage one file in the real index to confirm our temp GIT_INDEX_FILE never touches it.
    fs.writeFileSync(path.join(repo, 'app.txt'), 'v2-staged\n', 'utf8');
    git(repo, ['add', 'app.txt']);
    // Also add an unstaged modification and untracked file.
    fs.writeFileSync(path.join(repo, 'app.txt'), 'v2-working\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'new-file.txt'), 'untracked content\n', 'utf8');
    const stagedBlobBefore = git(repo, ['ls-files', '--stage', 'app.txt']);

    const manager = new CheckpointManager({ worktreePath: repo });
    const cp = await manager.createCheckpoint({
      runId: 'run-123',
      checkpointId: 'after-build',
      worktreePath: repo,
      stageId: 'build',
      label: 'After Build',
      runtime: 'mock',
      runtimeSessionId: 'sess-abc',
    });

    expect(cp.gitRef).toBe('refs/gridstone/checkpoints/run-123/after-build');
    expect(cp.runtimeSessionId).toBe('sess-abc');
    expect(git(repo, ['rev-parse', 'HEAD'])).toBe(headBefore);
    expect(git(repo, ['branch', '--show-current'])).toBe(branchBefore);
    expect(git(repo, ['stash', 'list'])).toBe(stashBefore);
    expect(git(repo, ['ls-files', '--stage', 'app.txt'])).toBe(stagedBlobBefore);

    const list = await manager.listCheckpoints('run-123');
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe('after-build');
    expect(list[0]?.label).toBe('After Build');

    // Mutate working tree after checkpoint, then rewind.
    fs.writeFileSync(path.join(repo, 'app.txt'), 'v3-broken\n', 'utf8');
    fs.unlinkSync(path.join(repo, 'new-file.txt'));
    const rewind = await manager.rewindToCheckpoint({
      runId: 'run-123',
      checkpointId: 'after-build',
      worktreePath: repo,
    });
    expect(rewind.runtimeSessionId).toBe('sess-abc');
    expect(fs.readFileSync(path.join(repo, 'app.txt'), 'utf8')).toBe('v2-working\n');
    expect(fs.readFileSync(path.join(repo, 'new-file.txt'), 'utf8')).toBe('untracked content\n');

    // Fork into a new worktree & branch from the checkpoint commit SHA.
    const forkParent = fs.mkdtempSync(path.join(os.tmpdir(), 'gridstone-fork-parent-'));
    cleanupDirs.push(forkParent);
    const forkPath = path.join(forkParent, 'fork-wt');
    const fork = await manager.forkFromCheckpoint({
      runId: 'run-123',
      checkpointId: 'after-build',
      repoRoot: repo,
      targetWorktreePath: forkPath,
      branchName: 'gridstone/fork/run-123-retry',
      allowedWorktreeParent: forkParent,
    });
    expect(fork.branchName).toBe('gridstone/fork/run-123-retry');
    expect(fork.gitCommitSha).toBe(cp.gitCommitSha);
    expect(fs.readFileSync(path.join(fork.worktreePath, 'app.txt'), 'utf8')).toBe('v2-working\n');
    expect(fs.readFileSync(path.join(fork.worktreePath, 'new-file.txt'), 'utf8')).toBe(
      'untracked content\n',
    );
    expect(git(repo, ['branch', '--show-current'])).toBe('main');
    expect(git(repo, ['rev-parse', 'HEAD'])).toBe(headBefore);
  });

  it('rejects unsafe runId/checkpointId slugs and escaping fork paths', async () => {
    const repo = createTempRepo();
    cleanupDirs.push(repo);
    const manager = new CheckpointManager({ worktreePath: repo });

    await expect(
      manager.createCheckpoint({ runId: '../escape', worktreePath: repo }),
    ).rejects.toThrow(/Invalid runId/);

    await manager.createCheckpoint({
      runId: 'safe-run',
      checkpointId: 'cp1',
      worktreePath: repo,
    });

    const allowedParent = fs.mkdtempSync(path.join(os.tmpdir(), 'gridstone-allowed-'));
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridstone-outside-'));
    cleanupDirs.push(allowedParent, outsideDir);

    await expect(
      manager.forkFromCheckpoint({
        runId: 'safe-run',
        checkpointId: 'cp1',
        repoRoot: repo,
        targetWorktreePath: path.join(outsideDir, 'escaped'),
        allowedWorktreeParent: allowedParent,
      }),
    ).rejects.toThrow(/escapes allowed parent/);

    await expect(
      manager.createCheckpoint({ runId: 'bad.lock', worktreePath: repo }),
    ).rejects.toThrow(/Invalid runId/);

    // Dangling symlink at fork target path should be rejected via lstatSync.
    const danglingPath = path.join(allowedParent, 'dangling-wt');
    fs.symlinkSync(path.join(outsideDir, 'does-not-exist'), danglingPath);
    await expect(
      manager.forkFromCheckpoint({
        runId: 'safe-run',
        checkpointId: 'cp1',
        repoRoot: repo,
        targetWorktreePath: danglingPath,
        allowedWorktreeParent: allowedParent,
      }),
    ).rejects.toThrow(/already exists/);
  });

  it('creates checkpoint without local git identity and rewinds cleanly without polluting index or leaving post-checkpoint untracked files', async () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'gridstone-cp-noid-'));
    cleanupDirs.push(repo);
    git(repo, ['init', '-b', 'main']);
    fs.writeFileSync(path.join(repo, 'base.txt'), 'base\n', 'utf8');
    git(repo, ['add', 'base.txt']);
    spawnSync('git', ['commit', '-m', 'init'], {
      cwd: repo,
      shell: false,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Init',
        GIT_AUTHOR_EMAIL: 'init@example.com',
        GIT_COMMITTER_NAME: 'Init',
        GIT_COMMITTER_EMAIL: 'init@example.com',
      },
    });
    // Ensure git has no local user.name/user.email configured.
    spawnSync('git', ['config', '--unset', 'user.name'], { cwd: repo, shell: false });
    spawnSync('git', ['config', '--unset', 'user.email'], { cwd: repo, shell: false });

    fs.writeFileSync(path.join(repo, 'base.txt'), 'staged\n', 'utf8');
    git(repo, ['add', 'base.txt']);
    fs.writeFileSync(path.join(repo, 'base.txt'), 'working\n', 'utf8');
    const stagedBefore = git(repo, ['ls-files', '--stage']);

    const manager = new CheckpointManager({ worktreePath: repo });
    await manager.createCheckpoint({
      runId: 'run-rewind',
      checkpointId: 'cp-clean',
      worktreePath: repo,
    });

    // Add an untracked file and modify base.txt after the checkpoint.
    fs.writeFileSync(path.join(repo, 'base.txt'), 'post-cp\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'post-cp-untracked.txt'), 'stray\n', 'utf8');

    await manager.rewindToCheckpoint({
      runId: 'run-rewind',
      checkpointId: 'cp-clean',
      worktreePath: repo,
    });

    expect(fs.readFileSync(path.join(repo, 'base.txt'), 'utf8')).toBe('working\n');
    expect(fs.existsSync(path.join(repo, 'post-cp-untracked.txt'))).toBe(false);
    expect(git(repo, ['ls-files', '--stage'])).toBe(stagedBefore);
    const safetyRefs = git(repo, ['for-each-ref', 'refs/gridstone/safety/run-rewind/']);
    expect(safetyRefs).toContain('refs/gridstone/safety/run-rewind/pre-rewind-');
  });
});

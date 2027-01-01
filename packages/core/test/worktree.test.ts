import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { safeSpawn } from '../src/security/spawn.js';
import { WorktreeManager } from '../src/worktree/index.js';

async function initTempRepo(dir: string): Promise<void> {
  await safeSpawn('git', ['init', '-b', 'main'], { cwd: dir });
  await safeSpawn('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  await safeSpawn('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'README.md'), 'hello\n');
  await safeSpawn('git', ['add', '--', 'README.md'], { cwd: dir });
  await safeSpawn('git', ['commit', '-m', 'init'], { cwd: dir });
}

describe('WorktreeManager', () => {
  let repoDir: string;
  let wtRoot: string;
  let manager: WorktreeManager;

  beforeEach(async () => {
    repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-wt-repo-'));
    wtRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-wt-root-'));
    await initTempRepo(repoDir);
    manager = new WorktreeManager();
  });

  afterEach(() => {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(wtRoot, { recursive: true, force: true });
  });

  it('creates, lists, inspects diffs, removes, and prunes a git worktree', async () => {
    const baseCommit = await manager.getCurrentCommit(repoDir);
    const created = await manager.create({
      repoPath: repoDir,
      mode: 'git-worktree',
      branch: 'feat/test-wt',
      worktreeRoot: wtRoot,
    });
    expect(created.branch).toBe('feat/test-wt');
    expect(created.commit).toBe(baseCommit);
    expect(fs.existsSync(created.path)).toBe(true);

    const list = await manager.list(repoDir);
    expect(list.length).toBe(2);
    expect(list.some((w) => w.branch === 'feat/test-wt')).toBe(true);

    fs.writeFileSync(path.join(created.path, 'README.md'), 'hello\nworld\n');
    const changed = await manager.getChangedFiles(created.path);
    expect(changed).toEqual(['README.md']);

    const diffStat = await manager.getDiffStat(created.path);
    expect(diffStat.filesChanged).toBe(1);
    expect(diffStat.insertions).toBe(1);

    await manager.remove(repoDir, created.path, { force: true, deleteBranch: 'feat/test-wt' });
    await manager.prune(repoDir);

    const listAfter = await manager.list(repoDir);
    expect(listAfter.length).toBe(1);
  });

  it('rejects option-injection branch names', async () => {
    await expect(
      manager.create({
        repoPath: repoDir,
        mode: 'git-worktree',
        branch: '--upload-pack=evil',
        worktreeRoot: wtRoot,
      }),
    ).rejects.toThrow();
  });

  it('avoids branch dir collisions, guards remove(), checks branch delete exit code, and handles spaced/quoted paths', async () => {
    const wtA = await manager.create({
      repoPath: repoDir,
      mode: 'git-worktree',
      branch: 'feat/a-b',
      worktreeRoot: wtRoot,
    });
    const wtB = await manager.create({
      repoPath: repoDir,
      mode: 'git-worktree',
      branch: 'feat-a/b',
      worktreeRoot: wtRoot,
    });
    expect(wtA.path).not.toBe(wtB.path);

    fs.writeFileSync(path.join(wtA.path, 'file with spaces.txt'), 'hi\n');
    expect(await manager.getChangedFiles(wtA.path)).toContain('file with spaces.txt');

    await expect(manager.remove(repoDir, repoDir, { force: true })).rejects.toThrow();
    await expect(
      manager.remove(repoDir, wtA.path, { worktreeRoot: path.join(wtRoot, 'other-root') }),
    ).rejects.toThrow();
    await expect(
      manager.remove(repoDir, wtB.path, { force: true, deleteBranch: 'does-not-exist' }),
    ).rejects.toThrow(/git branch delete failed/);

    await manager.remove(repoDir, wtA.path, {
      force: true,
      worktreeRoot: wtRoot,
      deleteBranch: 'feat/a-b',
    });
  });
});

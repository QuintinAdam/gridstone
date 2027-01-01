import fs from 'node:fs';
import path from 'node:path';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'target',
  'vendor',
  '.venv',
  'venv',
  '__pycache__',
  '.worktrees',
  'coverage',
  'build',
  '.next',
  '.nuxt',
  '.cache',
]);

export interface ScannedRepo {
  name: string;
  path: string;
  defaultBranch: string;
  isWorktree: boolean;
}

export interface ScanWorkspaceOptions {
  maxDepth?: number;
  maxRepos?: number;
}

function readBranchQuick(gitPath: string, isWorktree: boolean): string {
  try {
    let gitDir = gitPath;
    if (isWorktree) {
      const content = fs.readFileSync(gitPath, 'utf8');
      const m = /^gitdir:\s*(.+)$/m.exec(content);
      if (m?.[1]) {
        gitDir = path.resolve(path.dirname(gitPath), m[1].trim());
      }
    }
    const originHeadPath = path.join(gitDir, 'refs', 'remotes', 'origin', 'HEAD');
    if (fs.existsSync(originHeadPath)) {
      const ref = fs.readFileSync(originHeadPath, 'utf8');
      const m = /ref:\s*refs\/remotes\/origin\/(\S+)/.exec(ref);
      if (m?.[1]) {
        return m[1];
      }
    }
    const headPath = path.join(gitDir, 'HEAD');
    if (fs.existsSync(headPath)) {
      const ref = fs.readFileSync(headPath, 'utf8');
      const m = /ref:\s*refs\/heads\/(\S+)/.exec(ref);
      if (m?.[1]) {
        return m[1];
      }
    }
  } catch {
    // Fall back to main.
  }
  return 'main';
}

/**
 * Scans `parentDir` up to `maxDepth` (default 2) for git repositories without
 * descending into heavy/generated directories (`node_modules`, `.git`, `dist`, etc.).
 */
export function scanWorkspace(
  parentDir: string,
  options: ScanWorkspaceOptions = {},
): ScannedRepo[] {
  const maxDepth = options.maxDepth ?? 2;
  const maxRepos = options.maxRepos ?? 200;
  const repos: ScannedRepo[] = [];
  const visitedRealPaths = new Set<string>();

  let rootReal: string;
  try {
    rootReal = fs.realpathSync(parentDir);
  } catch {
    return [];
  }

  const walk = (dir: string, depth: number) => {
    if (repos.length >= maxRepos || depth > maxDepth) {
      return;
    }

    let realDir: string;
    try {
      realDir = fs.realpathSync(dir);
    } catch {
      return;
    }
    if (visitedRealPaths.has(realDir)) {
      return;
    }
    visitedRealPaths.add(realDir);

    const gitEntry = path.join(realDir, '.git');
    let gitStat: fs.Stats | null = null;
    try {
      gitStat = fs.statSync(gitEntry);
    } catch {
      gitStat = null;
    }

    if (gitStat && (gitStat.isDirectory() || gitStat.isFile())) {
      const isWorktree = gitStat.isFile();
      repos.push({
        name: path.basename(realDir),
        path: realDir,
        defaultBranch: readBranchQuick(gitEntry, isWorktree),
        isWorktree,
      });
      // Do not descend into nested subdirectories of a detected repo.
      return;
    }

    if (depth === maxDepth) {
      return;
    }

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(realDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (repos.length >= maxRepos) {
        return;
      }
      if (!entry.isDirectory()) {
        continue;
      }
      if (IGNORED_DIRS.has(entry.name)) {
        continue;
      }
      walk(path.join(realDir, entry.name), depth + 1);
    }
  };

  walk(rootReal, 0);
  repos.sort((a, b) => a.name.localeCompare(b.name));
  return repos;
}

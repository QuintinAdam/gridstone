import fs from 'node:fs';
import path from 'node:path';
import { expandTilde } from '../security/paths.js';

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

function resolveCommonGitDir(gitDir: string): string {
  try {
    const commonDirFile = path.join(gitDir, 'commondir');
    if (fs.existsSync(commonDirFile)) {
      const rel = fs.readFileSync(commonDirFile, 'utf8').trim();
      if (rel) {
        return path.resolve(gitDir, rel);
      }
    }
  } catch {
    // Fall back to gitDir.
  }
  return gitDir;
}

function readBranchFromPackedRefs(commonDir: string): string | null {
  try {
    const packedPath = path.join(commonDir, 'packed-refs');
    if (!fs.existsSync(packedPath)) {
      return null;
    }
    const content = fs.readFileSync(packedPath, 'utf8');
    if (/^[0-9a-f]+\s+refs\/remotes\/origin\/main$/m.test(content)) {
      return 'main';
    }
    if (/^[0-9a-f]+\s+refs\/remotes\/origin\/master$/m.test(content)) {
      return 'master';
    }
    if (/^[0-9a-f]+\s+refs\/heads\/main$/m.test(content)) {
      return 'main';
    }
    if (/^[0-9a-f]+\s+refs\/heads\/master$/m.test(content)) {
      return 'master';
    }
  } catch {
    // Ignore unreadable packed-refs.
  }
  return null;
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
    const commonDir = resolveCommonGitDir(gitDir);
    for (const baseDir of commonDir === gitDir ? [gitDir] : [gitDir, commonDir]) {
      const originHeadPath = path.join(baseDir, 'refs', 'remotes', 'origin', 'HEAD');
      if (fs.existsSync(originHeadPath)) {
        const ref = fs.readFileSync(originHeadPath, 'utf8');
        const m = /ref:\s*refs\/remotes\/origin\/(\S+)/.exec(ref);
        if (m?.[1]) {
          return m[1];
        }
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
    const packedBranch = readBranchFromPackedRefs(commonDir);
    if (packedBranch) {
      return packedBranch;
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
    rootReal = fs.realpathSync(expandTilde(parentDir));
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
      if (IGNORED_DIRS.has(entry.name)) {
        continue;
      }
      const fullPath = path.join(realDir, entry.name);
      if (!entry.isDirectory()) {
        if (!entry.isSymbolicLink()) {
          continue;
        }
        try {
          if (!fs.statSync(fullPath).isDirectory()) {
            continue;
          }
        } catch {
          continue;
        }
      }
      walk(fullPath, depth + 1);
    }
  };

  walk(rootReal, 0);
  repos.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
  return repos;
}

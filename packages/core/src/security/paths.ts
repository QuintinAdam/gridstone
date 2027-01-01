import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SecurityError } from './errors.js';

/**
 * Expands a leading `~`, `~/...`, or `~\...` to the current user's home directory.
 */
export function expandTilde(rawPath: string): string {
  if (rawPath === '~') {
    return os.homedir();
  }
  if (rawPath.startsWith('~/') || rawPath.startsWith('~\\')) {
    return path.join(os.homedir(), rawPath.slice(2));
  }
  return rawPath;
}

/**
 * Returns the Gridstone home directory, honoring `GRIDSTONE_HOME` for
 * isolated test/E2E runs and defaulting to `~/.gridstone`.
 */
export function getGridstoneHome(): string {
  const override = process.env.GRIDSTONE_HOME?.trim();
  if (override) {
    if (override.includes('\0')) {
      throw new SecurityError('NULL_BYTE', 'GRIDSTONE_HOME contains null byte');
    }
    return path.resolve(expandTilde(override));
  }
  return path.join(os.homedir(), '.gridstone');
}

function isWithinRoot(canonicalRoot: string, candidate: string): boolean {
  if (candidate === canonicalRoot) {
    return true;
  }
  const prefix = canonicalRoot.endsWith(path.sep) ? canonicalRoot : canonicalRoot + path.sep;
  return candidate.startsWith(prefix);
}

export function isForbiddenGitSubpath(relativePath: string, canonicalRoot?: string): boolean {
  if (!relativePath) {
    return false;
  }
  const parts = relativePath.split(path.sep).map((p) => p.toLowerCase());
  if (parts[0] !== '.git') {
    return false;
  }
  const second = parts[1];
  if (!second) {
    // Reject access to `.git` when it is a pointer file (e.g., worktrees/submodules).
    if (canonicalRoot) {
      try {
        return fs.lstatSync(path.join(canonicalRoot, relativePath)).isFile();
      } catch {
        return false;
      }
    }
    return false;
  }
  if (second === 'hooks' || second === 'config' || second === 'config.lock') {
    return true;
  }
  if (second === 'info' && parts[2] === 'attributes') {
    return true;
  }
  if (second === 'modules' && parts.length >= 4) {
    // Protect `.git/modules/<name>/config`, `.git/modules/<name>/config.lock`,
    // `.git/modules/<name>/hooks`, and `.git/modules/<name>/info/attributes` (including nested).
    for (let i = 3; i < parts.length; i += 1) {
      const seg = parts[i];
      if (seg === 'config' || seg === 'config.lock' || seg === 'hooks') {
        return true;
      }
      if (seg === 'info' && parts[i + 1] === 'attributes') {
        return true;
      }
    }
  }
  return false;
}

function lstatOrNull(target: string): fs.Stats | null {
  try {
    return fs.lstatSync(target);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return null;
    }
    throw new SecurityError('PATH_TRAVERSAL', `Cannot inspect path: ${(err as Error).message}`);
  }
}

/**
 * Resolves `targetPath` relative to `repoRoot` using canonical `fs.realpathSync`
 * containment. Supports non-existent leaf paths by canonicalizing the nearest
 * existing ancestor inspected via `fs.lstatSync`. Rejects null bytes, dangling
 * symlinks, symlink escapes, and writes into protected `.git` subpaths.
 */
export function assertSafePath(repoRoot: string, targetPath: string): string {
  if (typeof repoRoot !== 'string' || typeof targetPath !== 'string') {
    throw new SecurityError('PATH_TRAVERSAL', 'Path arguments must be strings');
  }
  if (repoRoot.includes('\0') || targetPath.includes('\0')) {
    throw new SecurityError('NULL_BYTE', 'Path contains null byte');
  }
  if (repoRoot.length === 0 || targetPath.length === 0) {
    throw new SecurityError('PATH_TRAVERSAL', 'Path must not be empty');
  }

  let canonicalRoot: string;
  try {
    canonicalRoot = fs.realpathSync(expandTilde(repoRoot));
  } catch (err) {
    throw new SecurityError(
      'PATH_TRAVERSAL',
      `Root directory does not exist or cannot be resolved: ${(err as Error).message}`,
    );
  }

  const resolved = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(canonicalRoot, targetPath);

  const tail: string[] = [];
  let current = resolved;
  let stat = lstatOrNull(current);

  while (!stat) {
    const parent = path.dirname(current);
    if (parent === current) {
      throw new SecurityError('PATH_TRAVERSAL', `Cannot resolve ancestor for path: ${targetPath}`);
    }
    const segment = path.basename(current);
    if (segment === '..' || segment === '.') {
      throw new SecurityError('PATH_TRAVERSAL', `Invalid path segment: ${segment}`);
    }
    tail.unshift(segment);
    current = parent;
    stat = lstatOrNull(current);
  }

  let canonicalAncestor: string;
  try {
    // Follows symlink chains recursively; throws ENOENT for dangling symlinks and ELOOP for cycles.
    canonicalAncestor = fs.realpathSync(current);
  } catch (err) {
    const msg = stat.isSymbolicLink()
      ? `Dangling or unresolvable symlink rejected: ${targetPath}`
      : `Cannot resolve path: ${(err as Error).message}`;
    throw new SecurityError('PATH_TRAVERSAL', msg);
  }

  if (!isWithinRoot(canonicalRoot, canonicalAncestor)) {
    throw new SecurityError('PATH_TRAVERSAL', `Path escapes allowed root directory: ${targetPath}`);
  }

  const canonicalTarget =
    tail.length > 0 ? path.join(canonicalAncestor, ...tail) : canonicalAncestor;

  if (!isWithinRoot(canonicalRoot, canonicalTarget)) {
    throw new SecurityError('PATH_TRAVERSAL', `Path escapes allowed root directory: ${targetPath}`);
  }

  const relative = path.relative(canonicalRoot, canonicalTarget);
  if (isForbiddenGitSubpath(relative, canonicalRoot)) {
    throw new SecurityError(
      'FORBIDDEN_GIT_PATH',
      `Access to protected git path is forbidden: ${relative}`,
    );
  }

  return canonicalTarget;
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SecurityError } from './errors.js';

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
    return path.resolve(override);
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

function isForbiddenGitSubpath(relativePath: string): boolean {
  if (!relativePath) {
    return false;
  }
  const parts = relativePath.split(path.sep).map((p) => p.toLowerCase());
  if (parts[0] !== '.git') {
    return false;
  }
  const second = parts[1];
  if (!second) {
    return false;
  }
  return second === 'hooks' || second === 'config' || second === 'config.lock';
}

/**
 * Resolves `targetPath` relative to `repoRoot` using canonical `fs.realpathSync`
 * containment. Supports non-existent leaf paths by canonicalizing the nearest
 * existing ancestor. Rejects null bytes, symlink escapes, and writes into
 * `.git/hooks` or `.git/config`.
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
    canonicalRoot = fs.realpathSync(repoRoot);
  } catch (err) {
    throw new SecurityError(
      'PATH_TRAVERSAL',
      `Root directory does not exist or cannot be resolved: ${(err as Error).message}`,
    );
  }

  const resolved = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(canonicalRoot, targetPath);

  let canonicalTarget: string;
  if (fs.existsSync(resolved)) {
    canonicalTarget = fs.realpathSync(resolved);
  } else {
    // Walk upward until an existing ancestor is found, collecting tail segments.
    const tail: string[] = [];
    let current = resolved;
    while (!fs.existsSync(current)) {
      const parent = path.dirname(current);
      if (parent === current) {
        throw new SecurityError(
          'PATH_TRAVERSAL',
          `Cannot resolve ancestor for path: ${targetPath}`,
        );
      }
      const segment = path.basename(current);
      if (segment === '..' || segment === '.') {
        throw new SecurityError('PATH_TRAVERSAL', `Invalid path segment: ${segment}`);
      }
      tail.unshift(segment);
      current = parent;
    }
    const canonicalAncestor = fs.realpathSync(current);
    if (!isWithinRoot(canonicalRoot, canonicalAncestor)) {
      throw new SecurityError(
        'PATH_TRAVERSAL',
        `Path escapes allowed root directory: ${targetPath}`,
      );
    }
    canonicalTarget = path.join(canonicalAncestor, ...tail);
  }

  if (!isWithinRoot(canonicalRoot, canonicalTarget)) {
    throw new SecurityError('PATH_TRAVERSAL', `Path escapes allowed root directory: ${targetPath}`);
  }

  const relative = path.relative(canonicalRoot, canonicalTarget);
  if (isForbiddenGitSubpath(relative)) {
    throw new SecurityError(
      'FORBIDDEN_GIT_PATH',
      `Access to protected git path is forbidden: ${relative}`,
    );
  }

  return canonicalTarget;
}

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import {
  SHELL_PATH_END_MARKER,
  SHELL_PATH_START_MARKER,
  buildDefaultDevPaths,
  extractShellPathFromOutput,
  mergePaths,
} from './helpers.js';

function resolveLoginShell(): string {
  const envShell = process.env.SHELL?.trim();
  if (envShell?.startsWith('/') && fs.existsSync(envShell)) {
    return envShell;
  }
  if (process.platform === 'darwin' && fs.existsSync('/bin/zsh')) {
    return '/bin/zsh';
  }
  return '/bin/sh';
}

function readLoginShellPath(timeoutMs: number): Promise<string | null> {
  if (process.platform === 'win32') {
    return Promise.resolve(null);
  }

  const shellBin = resolveLoginShell();

  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';

    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(
        shellBin,
        ['-ilc', `printf '${SHELL_PATH_START_MARKER}%s${SHELL_PATH_END_MARKER}' "$PATH"`],
        {
          shell: false,
          stdio: ['ignore', 'pipe', 'ignore'],
        },
      );
    } catch {
      finish(null);
      return;
    }

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Process may have already exited.
      }
      finish(null);
    }, timeoutMs);

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
    });

    child.on('error', () => {
      finish(null);
    });

    child.on('close', (code) => {
      if (code !== 0) {
        finish(null);
        return;
      }
      finish(extractShellPathFromOutput(stdout));
    });
  });
}

/**
 * Hydrates process.env.PATH from the user's interactive login shell plus standard
 * developer tool directories so packaged GUI launches can find agent CLIs.
 */
export async function hydrateLoginShellPath(timeoutMs = 2000): Promise<string> {
  const existingPath = process.env.PATH ?? '';
  if (process.platform === 'win32') {
    return existingPath;
  }

  const loginPath = await readLoginShellPath(timeoutMs);
  const devPaths = buildDefaultDevPaths(os.homedir());
  const basePath = loginPath ? mergePaths(loginPath, existingPath.split(':')) : existingPath;
  const merged = mergePaths(basePath, devPaths);
  process.env.PATH = merged;
  return merged;
}

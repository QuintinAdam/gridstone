import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  ConfigManager,
  StateDb,
  computeTrustHash,
  detectRepoStack,
  generateId,
  redactSecrets,
  scanWorkspace,
} from '@gridstone/core';
import { getBooleanFlag, getStringFlag } from '../utils/args.js';
import { resolveHomeDir } from '../utils/daemon.js';
import type { CliIo } from '../utils/format.js';
import { createStyler } from '../utils/format.js';

function isGitUrl(target: string): boolean {
  return (
    target.startsWith('https://') ||
    target.startsWith('http://') ||
    target.startsWith('ssh://') ||
    /^git@[A-Za-z0-9._-]+:[A-Za-z0-9._/-]+$/.test(target)
  );
}

function repoNameFromUrl(url: string): string {
  const cleaned = url.replace(/\/+$/, '').replace(/\.git$/i, '');
  const parts = cleaned.split(/[/:]/);
  const raw = parts[parts.length - 1] || 'repo';
  const sanitized = raw.replace(/[^A-Za-z0-9._-]/g, '-');
  return sanitized || 'repo';
}

function cloneGitUrl(url: string, homeDir: string, explicitName?: string): string {
  if (url.startsWith('http://')) {
    throw new Error(
      'Insecure http:// git URLs are rejected. Use https://, ssh://, or git@host:repo.',
    );
  }
  const repoName = explicitName
    ? explicitName.replace(/[^A-Za-z0-9._-]/g, '-')
    : repoNameFromUrl(url);
  if (!repoName || repoName === '.' || repoName === '..' || repoName.startsWith('-')) {
    throw new Error(`Invalid clone folder name: "${explicitName ?? repoName}"`);
  }
  const clonesRoot = path.join(homeDir, 'repos');
  fs.mkdirSync(clonesRoot, { recursive: true, mode: 0o700 });
  const destination = path.join(clonesRoot, repoName);

  if (fs.existsSync(destination)) {
    throw new Error(`Clone destination already exists: ${destination}`);
  }

  const result = spawnSync('git', ['clone', '--', url, destination], {
    shell: false,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
  });
  if (result.error) {
    throw new Error(`git clone failed: ${redactSecrets(result.error.message)}`);
  }
  if (result.status !== 0) {
    const stderr = redactSecrets((result.stderr || '').trim());
    throw new Error(
      `git clone failed (exit ${result.status ?? 'unknown'}): ${stderr || 'unknown error'}`,
    );
  }
  return fs.realpathSync(destination);
}

interface AddRepoSummary {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly defaultBranch: string;
  readonly languages: string[];
  readonly frameworks: string[];
  readonly proposedCommands: Record<string, string[]>;
  readonly uiGlobs: string[];
  readonly agentDocs: string[];
  readonly skillNames: string[];
  readonly trustStatus: string;
}

function registerSingleRepo(
  repoPathInput: string,
  options: {
    homeDir: string;
    name?: string;
    trust: boolean;
    db: StateDb;
    config: ConfigManager;
  },
): AddRepoSummary {
  const realPath = fs.realpathSync(repoPathInput);
  const stat = fs.statSync(realPath);
  if (!stat.isDirectory()) {
    throw new Error(`Path is not a directory: ${realPath}`);
  }

  const gitMarker = path.join(realPath, '.git');
  if (!fs.existsSync(gitMarker)) {
    throw new Error(`Not a git repository (missing .git): ${realPath}`);
  }

  const stack = detectRepoStack(realPath);
  const existing = options.db.getRepoByPath(realPath);
  const repoId = existing?.id ?? generateId();
  const displayName = options.name?.trim() || existing?.name || path.basename(realPath);

  const loadedLocal = options.config.loadRepoLocalConfig(realPath);
  let trustedLocalHash: string | null = existing?.trustedLocalHash ?? null;
  let trustedAt: number | null = existing?.trustedAt ?? null;
  let trustStatus = 'none (no .gridstone.json)';

  if (loadedLocal) {
    const currentHash = computeTrustHash(loadedLocal.config, realPath);
    if (options.trust) {
      trustedLocalHash = currentHash;
      trustedAt = Date.now();
      trustStatus = `trusted (${currentHash.slice(0, 12)}...)`;
    } else if (trustedLocalHash && trustedLocalHash.toLowerCase() === currentHash.toLowerCase()) {
      trustStatus = `trusted (${currentHash.slice(0, 12)}...)`;
    } else {
      trustStatus = `quarantined — pass --trust to approve (${currentHash.slice(0, 12)}...)`;
    }
  }

  options.db.upsertRepo({
    id: repoId,
    name: displayName,
    path: realPath,
    defaultBranch: stack.defaultBranch,
    stack,
    configOverride: existing?.configOverride ?? {},
    trustedLocalHash,
    trustedAt,
    archived: false,
  });

  const reposConfig = options.config.readReposConfig();
  const existingIdx = reposConfig.repos.findIndex(
    (entry) => entry.path === realPath || entry.id === repoId,
  );
  const nextEntry = {
    ...(existingIdx >= 0 ? reposConfig.repos[existingIdx] : {}),
    id: repoId,
    name: displayName,
    path: realPath,
    defaultBranch: stack.defaultBranch,
    commands: existing?.configOverride?.commands ?? stack.proposedCommands,
  };
  if (existingIdx >= 0) {
    reposConfig.repos[existingIdx] = nextEntry;
  } else {
    reposConfig.repos.push(nextEntry);
  }
  options.config.writeReposConfig(reposConfig);

  return {
    id: repoId,
    name: displayName,
    path: realPath,
    defaultBranch: stack.defaultBranch,
    languages: stack.languages,
    frameworks: stack.frameworks,
    proposedCommands: stack.proposedCommands,
    uiGlobs: stack.uiGlobs,
    agentDocs: stack.agentDocs,
    skillNames: stack.skills.map((sk) => sk.name),
    trustStatus,
  };
}

function formatSummary(summary: AddRepoSummary, io: CliIo): void {
  const s = createStyler(io.isTty);
  const commandsEntries = Object.entries(summary.proposedCommands);
  const cmdText =
    commandsEntries.length === 0
      ? s.dim('none detected')
      : commandsEntries
          .map(
            ([key, argv]) =>
              `\n    ${s.cyan(key)}: [${argv.map((a) => JSON.stringify(a)).join(', ')}]`,
          )
          .join('');

  io.stdout(`${s.green('●')} ${s.bold(summary.name)} ${s.dim(`(${summary.defaultBranch})`)}\n`);
  io.stdout(`  Path:       ${summary.path}\n`);
  io.stdout(`  ID:         ${s.dim(summary.id)}\n`);
  io.stdout(
    `  Languages:  ${summary.languages.length > 0 ? summary.languages.join(', ') : s.dim('none')}\n`,
  );
  io.stdout(
    `  Frameworks: ${summary.frameworks.length > 0 ? summary.frameworks.join(', ') : s.dim('none')}\n`,
  );
  io.stdout(`  Commands:   ${cmdText}\n`);
  io.stdout(
    `  UI globs:   ${summary.uiGlobs.length > 0 ? summary.uiGlobs.join(', ') : s.dim('none')}\n`,
  );
  io.stdout(
    `  Agent docs: ${summary.agentDocs.length > 0 ? summary.agentDocs.join(', ') : s.dim('none')}\n`,
  );
  io.stdout(
    `  Skills:     ${summary.skillNames.length > 0 ? summary.skillNames.join(', ') : s.dim('none')}\n`,
  );
  io.stdout(`  Trust Hash: ${summary.trustStatus}\n`);
}

export async function runAddCommand(
  positionals: readonly string[],
  flags: Map<string, string | boolean>,
  io: CliIo,
): Promise<number> {
  const target = positionals[0] ?? '.';
  const scanMode = getBooleanFlag(flags, 'scan', false);
  const trust = getBooleanFlag(flags, 'trust', false);
  const explicitName = getStringFlag(flags, 'name');
  const homeDir = resolveHomeDir(getStringFlag(flags, 'home'));

  const dbPath = path.join(homeDir, 'state.db');
  const db = new StateDb(dbPath);
  const config = new ConfigManager({ homeDir });

  try {
    if (scanMode) {
      let realRoot: string;
      try {
        realRoot = fs.realpathSync(target);
      } catch {
        io.stderr(`error: scan directory does not exist: ${target}\n`);
        return 1;
      }

      const found = scanWorkspace(realRoot);
      if (found.length === 0) {
        io.stdout(`No git repositories found under ${realRoot}.\n`);
        return 0;
      }

      io.stdout(`Found ${found.length} git repositories under ${realRoot}:\n\n`);
      for (let i = 0; i < found.length; i += 1) {
        const repo = found[i]!;
        const summary = registerSingleRepo(repo.path, {
          homeDir,
          trust,
          db,
          config,
        });
        formatSummary(summary, io);
        if (i < found.length - 1) {
          io.stdout('\n');
        }
      }
      return 0;
    }

    const repoPath = isGitUrl(target) ? cloneGitUrl(target, homeDir, explicitName) : target;
    if (!fs.existsSync(repoPath)) {
      io.stderr(`error: path does not exist: ${repoPath}\n`);
      return 1;
    }

    const summary = registerSingleRepo(repoPath, {
      homeDir,
      name: explicitName,
      trust,
      db,
      config,
    });
    formatSummary(summary, io);
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    io.stderr(`error: ${message}\n`);
    return 1;
  } finally {
    db.close();
  }
}

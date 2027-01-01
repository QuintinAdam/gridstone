import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SecurityError } from '../security/errors.js';
import { assertSafePath, expandTilde, getGridstoneHome } from '../security/paths.js';
import type {
  GlobalRepoEntry,
  GlobalReposConfig,
  GridstoneSettings,
  RepoLocalConfig,
  StackProfile,
  WorktreeMode,
} from '../types/domain.js';
import type { RuntimeId } from '../types/runtime.js';
import {
  GlobalReposConfigSchema,
  GridstoneSettingsSchema,
  RepoLocalConfigSchema,
} from './schemas.js';
import { type ExecutableFieldName, partitionLocalConfig } from './trust.js';

const MAX_LOCAL_CONFIG_BYTES = 256 * 1024;

export interface LoadedRepoLocalConfig {
  path: string;
  config: RepoLocalConfig;
}

export interface EffectiveRepoConfig {
  repoPath: string;
  displayName: string;
  defaultBranch: string;
  runtime: RuntimeId;
  model?: string;
  preset: string;
  budgetUsd: number;
  worktreeMode: WorktreeMode;
  worktreeRoot: string;
  worktreeCommand?: string[];
  commands: Record<string, string[]>;
  agentDocs: string[];
  uiGlobs: string[];
  skillDirs: string[];
  envAllowlist: string[];
  guardrails?: RepoLocalConfig['guardrails'];
  trustStatus: {
    hasLocalConfig: boolean;
    trusted: boolean;
    quarantined: boolean;
    localHash: string | null;
    trustedLocalHash: string | null;
    quarantinedFields: ExecutableFieldName[];
  };
}

export interface ResolveRepoConfigOptions {
  globalEntry?: Partial<GlobalRepoEntry>;
  stackProfile?: StackProfile;
  trustedLocalHash?: string | null;
  runOverride?: {
    runtime?: RuntimeId;
    model?: string;
    preset?: string;
    budgetUsd?: number;
    worktreeMode?: WorktreeMode;
    commands?: Record<string, string[]>;
  };
  defaults?: Partial<GlobalReposConfig['defaults']>;
}

export function createDefaultGlobalReposConfig(homeDir = getGridstoneHome()): GlobalReposConfig {
  return {
    version: 1,
    defaults: {
      runtime: 'claude',
      preset: 'full-quest',
      budgetUsd: 5,
      worktreeRoot: path.join(homeDir, 'worktrees'),
      notifications: {
        desktop: true,
        webPush: false,
      },
    },
    repos: [],
  };
}

export function createDefaultSettings(): GridstoneSettings {
  return {
    version: 1,
    theme: 'obsidian-stone',
    stealthMode: false,
    stealthTheme: 'iron-slate',
    stealthRecordLedger: true,
    ironmanMode: 'none',
    dailyBudgetUsd: 25,
    logRetentionDays: 30,
    enabledPlugins: {},
    notifications: {
      desktop: true,
      webPush: false,
      audioChimes: false,
    },
  };
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  const content = `${JSON.stringify(data, null, 2)}\n`;
  let fd: number | undefined;
  try {
    fd = fs.openSync(tmpPath, 'w', 0o600);
    fs.writeFileSync(fd, content, { encoding: 'utf8' });
    try {
      fs.fsyncSync(fd);
    } catch {
      // Best-effort fsync (some filesystems do not support it).
    }
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmpPath, filePath);
    fs.chmodSync(filePath, 0o600);
    try {
      const dirFd = fs.openSync(dir, 'r');
      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }
    } catch {
      // Best-effort directory fsync.
    }
  } catch (err) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error on cleanup path.
      }
    }
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error if temp file was never created or already renamed.
    }
    throw err;
  }
}

function readJsonBounded(filePath: string, maxBytes: number): unknown {
  const stat = fs.statSync(filePath);
  if (stat.size > maxBytes) {
    throw new SecurityError('FILE_TOO_LARGE', `Config file exceeds ${maxBytes} bytes: ${filePath}`);
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  try {
    return JSON.parse(raw) as unknown;
  } catch (err) {
    throw new Error(`Failed to parse JSON in ${filePath}: ${(err as Error).message}`, {
      cause: err,
    });
  }
}

function parseWithContext<T>(
  filePath: string,
  schema: { parse: (val: unknown) => T },
  value: unknown,
): T {
  try {
    return schema.parse(value);
  } catch (err) {
    throw new Error(`Invalid config in ${filePath}: ${(err as Error).message}`, { cause: err });
  }
}

export class ConfigManager {
  readonly homeDir: string;

  constructor(options: { homeDir?: string } = {}) {
    this.homeDir = options.homeDir
      ? path.resolve(expandTilde(options.homeDir))
      : getGridstoneHome();
  }

  get reposConfigPath(): string {
    return path.join(this.homeDir, 'repos.json');
  }

  get settingsPath(): string {
    return path.join(this.homeDir, 'settings.json');
  }

  readReposConfig(): GlobalReposConfig {
    if (!fs.existsSync(this.reposConfigPath)) {
      return createDefaultGlobalReposConfig(this.homeDir);
    }
    const parsed = readJsonBounded(this.reposConfigPath, MAX_LOCAL_CONFIG_BYTES);
    return parseWithContext(
      this.reposConfigPath,
      GlobalReposConfigSchema,
      parsed,
    ) as GlobalReposConfig;
  }

  writeReposConfig(config: GlobalReposConfig): GlobalReposConfig {
    const validated = GlobalReposConfigSchema.parse(config) as GlobalReposConfig;
    writeJsonAtomic(this.reposConfigPath, validated);
    return validated;
  }

  readSettings(): GridstoneSettings {
    if (!fs.existsSync(this.settingsPath)) {
      return createDefaultSettings();
    }
    const parsed = readJsonBounded(this.settingsPath, MAX_LOCAL_CONFIG_BYTES);
    return parseWithContext(
      this.settingsPath,
      GridstoneSettingsSchema,
      parsed,
    ) as GridstoneSettings;
  }

  writeSettings(settings: GridstoneSettings): GridstoneSettings {
    const validated = GridstoneSettingsSchema.parse(settings) as GridstoneSettings;
    writeJsonAtomic(this.settingsPath, validated);
    return validated;
  }

  loadRepoLocalConfig(repoPath: string): LoadedRepoLocalConfig | null {
    const expandedRepoPath = expandTilde(repoPath);
    const candidate = path.join(expandedRepoPath, '.gridstone.json');
    if (!fs.existsSync(candidate)) {
      return null;
    }
    const safePath = assertSafePath(expandedRepoPath, '.gridstone.json');
    const parsed = readJsonBounded(safePath, MAX_LOCAL_CONFIG_BYTES);
    const config = parseWithContext(safePath, RepoLocalConfigSchema, parsed) as RepoLocalConfig;
    return { path: safePath, config };
  }

  /**
   * Resolves effective repository configuration following Gridstone precedence:
   * runOverride -> globalEntry -> trusted <repo>/.gridstone.json -> stackProfile -> defaults -> builtins.
   * Untrusted executable fields in `<repo>/.gridstone.json` are quarantined.
   */
  resolveEffectiveRepoConfig(
    repoPath: string,
    options: ResolveRepoConfigOptions = {},
  ): EffectiveRepoConfig {
    const expandedRepoPath = expandTilde(repoPath);
    const builtinDefaults = createDefaultGlobalReposConfig(this.homeDir).defaults;
    const defaults = {
      ...builtinDefaults,
      ...(options.defaults ?? {}),
    };

    const loadedLocal = this.loadRepoLocalConfig(expandedRepoPath);
    const trustedLocalHash = options.trustedLocalHash ?? null;

    let safeLocal: RepoLocalConfig = {};
    let trustStatus: EffectiveRepoConfig['trustStatus'] = {
      hasLocalConfig: false,
      trusted: true,
      quarantined: false,
      localHash: null,
      trustedLocalHash,
      quarantinedFields: [],
    };

    if (loadedLocal) {
      const partition = partitionLocalConfig(
        loadedLocal.config,
        trustedLocalHash,
        expandedRepoPath,
      );
      safeLocal = partition.safeConfig;
      trustStatus = {
        hasLocalConfig: true,
        trusted: partition.trusted,
        quarantined: partition.quarantined,
        localHash: partition.localHash,
        trustedLocalHash: partition.trustedLocalHash,
        quarantinedFields: partition.quarantinedFields,
      };
    }

    const stack = options.stackProfile;
    const entry = options.globalEntry;
    const override = options.runOverride;

    // Commands merge (low -> high): stack -> trusted local -> global entry -> run override
    const commands: Record<string, string[]> = {
      ...(stack?.proposedCommands ?? {}),
      ...(safeLocal.commands ?? {}),
      ...(entry?.commands ?? {}),
      ...(override?.commands ?? {}),
    };

    const displayName = entry?.name ?? safeLocal.displayName ?? path.basename(expandedRepoPath);
    const defaultBranch =
      entry?.defaultBranch ?? safeLocal.defaultBranch ?? stack?.defaultBranch ?? 'main';

    const runtime = override?.runtime ?? entry?.runtime ?? defaults.runtime;
    const model = override?.model ?? entry?.model ?? defaults.model;
    const preset = override?.preset ?? safeLocal.defaultPreset ?? defaults.preset;
    const budgetUsd = override?.budgetUsd ?? entry?.budgetUsd ?? defaults.budgetUsd;
    const worktreeMode: WorktreeMode =
      override?.worktreeMode ?? entry?.worktreeMode ?? 'git-worktree';
    const worktreeCommand = entry?.worktreeCommand ?? safeLocal.worktreeCommand;

    const agentDocs = Array.from(
      new Set([...(stack?.agentDocs ?? []), ...(safeLocal.agentDocs ?? [])]),
    );
    const uiGlobs = Array.from(
      new Set([...(stack?.uiGlobs ?? []), ...(safeLocal.globs?.ui ?? [])]),
    );
    const skillDirs = safeLocal.skillDirs ?? ['.agents/skills', '.claude/skills'];

    return {
      repoPath: expandedRepoPath,
      displayName,
      defaultBranch,
      runtime,
      model,
      preset,
      budgetUsd,
      worktreeMode,
      worktreeRoot: defaults.worktreeRoot,
      worktreeCommand,
      commands,
      agentDocs,
      uiGlobs,
      skillDirs,
      envAllowlist: entry?.envAllowlist ?? [],
      guardrails: safeLocal.guardrails,
      trustStatus,
    };
  }
}

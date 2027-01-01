import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type ApprovalMode,
  type BankPreset,
  type CheckpointRecord,
  type CollectionLogItem,
  ConfigManager,
  type CostEntry,
  type GridstoneSettings,
  type IronmanMode,
  NotificationDispatcher,
  type PermissionCategory,
  type PermissionRecord,
  type PipelineDefinition,
  type PresetRecord,
  type RepoRecord,
  type RunRecord,
  type RuntimeId,
  type SkillId,
  type SkillProgress,
  type SlayerDifficulty,
  type SlayerTask,
  type StageRecord,
  type StateDb,
  WorktreeManager,
  type WorktreeMode,
  type XpEvent,
  detectRepoStack,
  generateId,
  redactObject,
  redactSecrets,
  safeSpawn,
  scanWorkspace,
} from '@gridstone/core';
import {
  CheckpointManager,
  type GateDecision,
  type PipelineEvent,
  PipelineRunner,
  computePipelineHash,
  listBuiltinPresets,
  parsePipeline,
  serializePipelineYaml,
  validatePipeline,
} from '@gridstone/pipeline';
import {
  BUILTIN_THEMES,
  COLLECTION_CATALOG,
  type ClueTier,
  ClueTrailService,
  IronmanTracker,
  PluginRegistry,
  ProgressionEngine,
  type ResolvedPluginView,
  type SkillCardTheme,
  SlayerService,
  type ThemeDefinition,
  buildSkillProgress,
  createEmptyCollectionMetrics,
  evaluateCollectionLog,
  levelForXp,
  renderSkillCardSvg,
  validateCustomTheme,
} from '@gridstone/progression';
import {
  type DoctorReport,
  type RuntimeRegistry,
  assertIronmanAllowed,
  createDefaultRegistry,
  runDoctor,
} from '@gridstone/runtimes';

export class BadRequestError extends Error {
  readonly status = 400;
  readonly code: string;
  constructor(message: string, code = 'BAD_REQUEST') {
    super(message);
    this.name = 'BadRequestError';
    this.code = code;
  }
}

export class NotFoundError extends Error {
  readonly status = 404;
  readonly code: string;
  constructor(message: string, code = 'NOT_FOUND') {
    super(message);
    this.name = 'NotFoundError';
    this.code = code;
  }
}

export class ConflictError extends Error {
  readonly status = 409;
  readonly code: string;
  constructor(message: string, code = 'CONFLICT') {
    super(message);
    this.name = 'ConflictError';
    this.code = code;
  }
}

export interface ActiveRunHandle {
  runId: string;
  runner: PipelineRunner;
  promise: Promise<void>;
  stageDbIds: Map<string, string>;
  stageRuntimes: Map<string, RuntimeId>;
  stageTurnHadUsage: Map<string, boolean>;
  planMarkdownBuffer: string;
}

interface PendingPermissionWaiter {
  permissionId: string;
  runId: string;
  kind: 'gate' | 'tool';
  cleanup?: () => void;
  resolveGate?: (decision: GateDecision) => void;
  resolveTool?: (decision: {
    requestId: string;
    decision: 'allow_once' | 'allow_session' | 'deny';
    reason?: string;
  }) => void;
  requestId?: string;
}

export interface LaunchRunInput {
  repoId: string;
  presetId?: string;
  title?: string;
  prompt: string;
  runtime?: RuntimeId;
  model?: string;
  approvalMode?: ApprovalMode;
  worktreeMode?: WorktreeMode;
  ironmanMode?: IronmanMode;
  budgetUsd?: number;
  bankPresetId?: string;
  parentRunId?: string;
  forkedCheckpointId?: string;
  worktreePath?: string;
  branch?: string;
  changedFiles?: string[];
  artifacts?: string[];
}

export interface ForkRunInput {
  checkpointId: string;
  runtime?: RuntimeId;
  model?: string;
  prompt?: string;
  title?: string;
}

export interface OrchestratorOptions {
  db: StateDb;
  homeDir: string;
  configManager?: ConfigManager;
  runtimeRegistry?: RuntimeRegistry;
  worktreeManager?: WorktreeManager;
  checkpointManager?: CheckpointManager;
  notificationDispatcher?: NotificationDispatcher;
}

export interface DailyCostPoint {
  day: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  entryCount: number;
}

function expandLeadingTilde(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function isGitRepoDir(dirPath: string): boolean {
  try {
    return fs.existsSync(path.join(dirPath, '.git'));
  } catch {
    return false;
  }
}

const IRONMAN_RANK: Record<IronmanMode, number> = {
  none: 0,
  standard: 1,
  hardcore: 2,
};

function strictestIronmanMode(...modes: Array<IronmanMode | undefined>): IronmanMode {
  let best: IronmanMode = 'none';
  for (const mode of modes) {
    if (mode && IRONMAN_RANK[mode] > IRONMAN_RANK[best]) {
      best = mode;
    }
  }
  return best;
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'run'
  );
}

export class GridstoneOrchestrator {
  readonly db: StateDb;
  readonly homeDir: string;
  readonly configManager: ConfigManager;
  readonly runtimeRegistry: RuntimeRegistry;
  readonly worktreeManager: WorktreeManager;
  readonly checkpointManager: CheckpointManager;
  readonly notifications: NotificationDispatcher;
  readonly progression: ProgressionEngine;
  readonly plugins: PluginRegistry;
  readonly slayer: SlayerService;
  readonly clues: ClueTrailService;
  readonly ironman: IronmanTracker;

  private readonly activeRuns = new Map<string, ActiveRunHandle>();
  private readonly pendingWaiters = new Map<string, PendingPermissionWaiter>();

  constructor(options: OrchestratorOptions) {
    this.db = options.db;
    this.homeDir = options.homeDir;
    this.configManager = options.configManager ?? new ConfigManager({ homeDir: options.homeDir });
    this.runtimeRegistry = options.runtimeRegistry ?? createDefaultRegistry();
    this.worktreeManager = options.worktreeManager ?? new WorktreeManager();
    this.checkpointManager = options.checkpointManager ?? new CheckpointManager();

    const globalRepos = this.configManager.readReposConfig();
    this.notifications =
      options.notificationDispatcher ??
      new NotificationDispatcher({
        desktop: globalRepos.defaults.notifications?.desktop ?? false,
        hook: globalRepos.defaults.notifications?.hook,
      });

    const settings = this.configManager.readSettings();
    this.plugins = new PluginRegistry(settings.enabledPlugins);
    for (const row of this.db.listPluginSettings()) {
      this.plugins.setEnabled(row.pluginId, row.enabled);
      this.plugins.updateSettings(row.pluginId, row.settings);
    }

    this.ironman = new IronmanTracker({ mode: settings.ironmanMode });
    this.progression = this.hydrateProgression();
    this.slayer = new SlayerService();
    this.clues = new ClueTrailService();

    this.seedBuiltinPresets();
  }

  private hydrateProgression(): ProgressionEngine {
    const skillRows = this.db.listSkillsXp();
    const skillXp = {} as Record<SkillId, number>;
    for (const row of skillRows) {
      skillXp[row.skillId] = row.xp;
    }
    const events = this.db.listXpEvents({ limit: 2000 });
    return new ProgressionEngine({
      skillXp,
      dedupeKeys: events.map((e) => e.dedupeKey),
      events,
    });
  }

  private seedBuiltinPresets(): void {
    for (const def of listBuiltinPresets()) {
      const yaml = serializePipelineYaml(def);
      const hash = computePipelineHash(def);
      this.db.upsertPreset({
        id: def.id,
        name: def.name,
        description: def.description ?? '',
        source: 'builtin',
        repoId: null,
        definitionYaml: yaml,
        definitionHash: hash,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Repositories
  // ---------------------------------------------------------------------------

  listRepos(includeArchived = false): RepoRecord[] {
    return this.db.listRepos(includeArchived);
  }

  getRepo(id: string): RepoRecord | null {
    return this.db.getRepo(id);
  }

  addRepo(input: {
    path: string;
    name?: string;
    defaultBranch?: string;
    runtime?: RuntimeId;
    model?: string;
    budgetUsd?: number;
    worktreeMode?: WorktreeMode;
    commands?: Record<string, string[]>;
  }): RepoRecord {
    const resolvedInput = path.resolve(expandLeadingTilde(input.path));
    let canonicalPath: string;
    try {
      canonicalPath = fs.realpathSync(resolvedInput);
    } catch {
      throw new NotFoundError(`Repository path does not exist: ${resolvedInput}`);
    }
    const stat = fs.statSync(canonicalPath);
    if (!stat.isDirectory()) {
      throw new BadRequestError(`Repository path is not a directory: ${canonicalPath}`);
    }

    const existing = this.db.getRepoByPath(canonicalPath);
    const stack = detectRepoStack(canonicalPath);
    const id = existing?.id ?? generateId();
    const name = input.name?.trim() || existing?.name || path.basename(canonicalPath);
    const defaultBranch =
      input.defaultBranch?.trim() || stack.defaultBranch || existing?.defaultBranch || 'main';

    const configOverride = {
      ...(existing?.configOverride ?? {}),
      ...(input.runtime ? { runtime: input.runtime } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.budgetUsd !== undefined ? { budgetUsd: input.budgetUsd } : {}),
      ...(input.worktreeMode ? { worktreeMode: input.worktreeMode } : {}),
      ...(input.commands ? { commands: input.commands } : {}),
    };

    const repo = this.db.upsertRepo({
      id,
      name,
      path: canonicalPath,
      defaultBranch,
      stack,
      configOverride,
      archived: false,
    });

    this.syncRepoIntoGlobalConfig(repo);
    return repo;
  }

  previewRepo(rawPath: string) {
    const resolvedInput = path.resolve(expandLeadingTilde(rawPath));
    let canonicalPath: string;
    try {
      canonicalPath = fs.realpathSync(resolvedInput);
    } catch {
      throw new NotFoundError(`Repository path does not exist: ${resolvedInput}`);
    }
    const stat = fs.statSync(canonicalPath);
    if (!stat.isDirectory()) {
      throw new BadRequestError(`Repository path is not a directory: ${canonicalPath}`);
    }
    const stack = detectRepoStack(canonicalPath);
    const effective = this.configManager.resolveEffectiveRepoConfig(canonicalPath, {
      stackProfile: stack,
      trustedLocalHash: null,
    });
    return {
      path: canonicalPath,
      name: path.basename(canonicalPath),
      defaultBranch: stack.defaultBranch || 'main',
      isGitRepo: isGitRepoDir(canonicalPath),
      registered: this.db.getRepoByPath(canonicalPath) !== null,
      stack,
      trustStatus: effective.trustStatus,
    };
  }

  private removeRepoFromGlobalConfig(id: string, repoPath?: string): void {
    try {
      const cfg = this.configManager.readReposConfig();
      const filtered = cfg.repos.filter((r) => r.id !== id && (!repoPath || r.path !== repoPath));
      if (filtered.length !== cfg.repos.length) {
        cfg.repos = filtered;
        this.configManager.writeReposConfig(cfg);
      }
    } catch {
      // Keep DB deletion authoritative even if global config cannot be updated.
    }
  }

  private syncRepoIntoGlobalConfig(repo: RepoRecord): void {
    try {
      const cfg = this.configManager.readReposConfig();
      const idx = cfg.repos.findIndex((r) => r.id === repo.id || r.path === repo.path);
      const entry = {
        id: repo.id,
        name: repo.name,
        path: repo.path,
        defaultBranch: repo.defaultBranch,
        ...(repo.configOverride.runtime ? { runtime: repo.configOverride.runtime } : {}),
        ...(repo.configOverride.model ? { model: repo.configOverride.model } : {}),
        ...(repo.configOverride.budgetUsd !== undefined
          ? { budgetUsd: repo.configOverride.budgetUsd }
          : {}),
        ...(repo.configOverride.worktreeMode
          ? { worktreeMode: repo.configOverride.worktreeMode }
          : {}),
        ...(repo.configOverride.commands ? { commands: repo.configOverride.commands } : {}),
      };
      if (idx >= 0) {
        cfg.repos[idx] = entry;
      } else {
        cfg.repos.push(entry);
      }
      this.configManager.writeReposConfig(cfg);
    } catch {
      // Keep DB write authoritative even if global config cannot be updated.
    }
  }

  scanRepos(parentDir: string, maxDepth = 2) {
    const scanned = scanWorkspace(parentDir, { maxDepth });
    return scanned.map((entry) => ({
      ...entry,
      registered: this.db.getRepoByPath(entry.path) !== null,
      stack: detectRepoStack(entry.path),
    }));
  }

  async cloneRepo(url: string, targetParent: string, folderName?: string): Promise<RepoRecord> {
    const trimmedUrl = url.trim();
    if (!/^https:\/\/|^git@|^ssh:\/\//.test(trimmedUrl)) {
      throw new BadRequestError('Clone URL must use https://, git@, or ssh:// scheme');
    }
    const resolvedParent = path.resolve(expandLeadingTilde(targetParent));
    fs.mkdirSync(resolvedParent, { recursive: true });
    const realParent = fs.realpathSync(resolvedParent);
    const derivedName =
      folderName?.trim() ||
      trimmedUrl
        .split('/')
        .pop()
        ?.replace(/\.git$/i, '') ||
      'repo';
    const safeName = derivedName.replace(/[^A-Za-z0-9._-]/g, '-');
    if (!safeName || safeName === '.' || safeName === '..' || safeName.startsWith('-')) {
      throw new BadRequestError(`Invalid clone folder name: "${derivedName}"`);
    }
    const destPath = path.join(realParent, safeName);

    const res = await safeSpawn('git', ['clone', '--', trimmedUrl, destPath], {
      cwd: realParent,
      timeoutMs: 120_000,
    });
    if (res.exitCode !== 0) {
      throw new Error(`git clone failed: ${redactSecrets(res.stderr.trim() || res.stdout.trim())}`);
    }
    return this.addRepo({ path: destPath, name: safeName });
  }

  updateRepo(
    id: string,
    patch: Partial<{
      name: string;
      defaultBranch: string;
      archived: boolean;
      configOverride: RepoRecord['configOverride'];
    }>,
  ): RepoRecord | null {
    const existing = this.db.getRepo(id);
    if (!existing) return null;
    if (patch.archived !== undefined) {
      this.db.archiveRepo(id, patch.archived);
    }
    const updated = this.db.upsertRepo({
      id: existing.id,
      name: patch.name?.trim() || existing.name,
      path: existing.path,
      defaultBranch: patch.defaultBranch?.trim() || existing.defaultBranch,
      stack: existing.stack,
      configOverride: patch.configOverride
        ? { ...existing.configOverride, ...patch.configOverride }
        : existing.configOverride,
      trustedLocalHash: existing.trustedLocalHash,
      trustedAt: existing.trustedAt,
      archived: patch.archived ?? existing.archived,
    });
    this.syncRepoIntoGlobalConfig(updated);
    return updated;
  }

  getRepoTrustStatus(id: string) {
    const repo = this.db.getRepo(id);
    if (!repo) return null;
    if (!fs.existsSync(repo.path)) {
      return {
        hasLocalConfig: false,
        trusted: true,
        quarantined: false,
        localHash: null,
        trustedLocalHash: repo.trustedLocalHash,
        quarantinedFields: [] as string[],
      };
    }
    const effective = this.configManager.resolveEffectiveRepoConfig(repo.path, {
      globalEntry: repo.configOverride,
      stackProfile: repo.stack,
      trustedLocalHash: repo.trustedLocalHash,
    });
    return effective.trustStatus;
  }

  trustRepo(id: string, approvedHash?: string): RepoRecord | null {
    const repo = this.db.getRepo(id);
    if (!repo) return null;
    const status = this.getRepoTrustStatus(id);
    const hashToStore = approvedHash?.trim() || status?.localHash || null;
    if (!hashToStore) {
      return repo;
    }
    if (status?.localHash && hashToStore.toLowerCase() !== status.localHash.toLowerCase()) {
      throw new ConflictError(
        'Provided trust hash does not match current .gridstone.json executable hash',
      );
    }
    const updated = this.db.updateRepoTrust(id, hashToStore, Date.now());
    this.db.appendEvent({
      kind: 'system',
      level: 'info',
      payload: { type: 'repo_trusted', repoId: id, hash: hashToStore },
    });
    return updated;
  }

  deleteRepo(id: string): boolean {
    const existing = this.db.getRepo(id);
    const deleted = this.db.deleteRepo(id);
    if (deleted) {
      this.removeRepoFromGlobalConfig(id, existing?.path);
    }
    return deleted;
  }

  // ---------------------------------------------------------------------------
  // Runtimes
  // ---------------------------------------------------------------------------

  listRuntimeMetadata() {
    return this.runtimeRegistry.list().map((adapter) => ({
      id: adapter.id,
      capabilities: adapter.capabilities,
    }));
  }

  async runRuntimesDoctor(options?: {
    ping?: boolean;
    pingMode?: 'control_plane' | 'minimal_inference';
    redact?: boolean;
  }): Promise<DoctorReport> {
    return runDoctor(this.runtimeRegistry, {
      ping: options?.ping ?? false,
      pingMode: options?.pingMode ?? 'control_plane',
      redact: options?.redact ?? true,
    });
  }

  async pingRuntime(
    runtimeId: RuntimeId,
    mode: 'control_plane' | 'minimal_inference' = 'control_plane',
  ) {
    const adapter = this.runtimeRegistry.get(runtimeId);
    const result = await adapter.healthPing({ mode });
    return {
      ...result,
      warnings: result.warnings.map((w) => redactSecrets(w)),
      errorMessage: result.errorMessage ? redactSecrets(result.errorMessage) : undefined,
    };
  }

  async listRuntimeModels(runtimeId: RuntimeId): Promise<readonly string[]> {
    const adapter = this.runtimeRegistry.get(runtimeId);
    return adapter.listModels();
  }

  // ---------------------------------------------------------------------------
  // Presets & Bank Presets
  // ---------------------------------------------------------------------------

  listPresets(repoId?: string): PresetRecord[] {
    return this.db.listPresets(repoId);
  }

  getPreset(id: string): PresetRecord | null {
    return this.db.getPreset(id);
  }

  validatePresetSource(source: string, format: 'yaml' | 'json' | 'auto' = 'auto') {
    const validated = parsePipeline(source, format);
    return {
      valid: true,
      definition: validated.definition,
      levels: validated.levels.map((lvl) => lvl.map((s) => s.id)),
      ordered: validated.ordered.map((s) => s.id),
      hash: computePipelineHash(validated.definition),
    };
  }

  savePreset(input: {
    id?: string;
    name?: string;
    description?: string;
    source?: 'global' | 'repo';
    repoId?: string | null;
    definitionYaml?: string;
    definition?: PipelineDefinition;
  }): PresetRecord {
    const validated = input.definitionYaml
      ? parsePipeline(input.definitionYaml, 'auto')
      : validatePipeline(input.definition);
    const def = validated.definition;
    const id = input.id?.trim() || def.id;
    const existing = this.db.getPreset(id);
    if (existing?.source === 'builtin') {
      throw new ConflictError(
        `Cannot overwrite built-in preset "${id}". Save with a custom id instead.`,
      );
    }
    const normalizedDef: PipelineDefinition = {
      ...def,
      id,
      name: input.name?.trim() || def.name,
      description: input.description ?? def.description,
    };
    const yaml = serializePipelineYaml(normalizedDef);
    const hash = computePipelineHash(normalizedDef);
    return this.db.upsertPreset({
      id,
      name: normalizedDef.name,
      description: normalizedDef.description ?? '',
      source: input.source ?? 'global',
      repoId: input.repoId ?? null,
      definitionYaml: yaml,
      definitionHash: hash,
    });
  }

  deletePreset(id: string): boolean {
    const existing = this.db.getPreset(id);
    if (!existing) return false;
    if (existing.source === 'builtin') {
      throw new ConflictError(`Cannot delete built-in preset "${id}"`);
    }
    return this.db.deletePreset(id);
  }

  listBankPresets(repoId?: string): BankPreset[] {
    return this.db.listBankPresets(repoId);
  }

  saveBankPreset(input: {
    id?: string;
    name: string;
    description?: string;
    repoId?: string | null;
    runtime: RuntimeId;
    model?: string | null;
    pipelinePresetId: string;
    skills?: string[];
    worktreeMode?: WorktreeMode;
    ironmanMode?: IronmanMode;
    approvalMode?: ApprovalMode;
    budgetUsd?: number | null;
  }): BankPreset {
    if (!this.db.getPreset(input.pipelinePresetId)) {
      throw new NotFoundError(`Unknown pipeline preset: "${input.pipelinePresetId}"`);
    }
    return this.db.upsertBankPreset({
      id: input.id?.trim() || generateId(),
      name: input.name.trim(),
      description: input.description ?? '',
      repoId: input.repoId ?? null,
      runtime: input.runtime,
      model: input.model ?? null,
      pipelinePresetId: input.pipelinePresetId,
      skills: input.skills ?? [],
      worktreeMode: input.worktreeMode ?? 'git-worktree',
      ironmanMode: input.ironmanMode ?? 'none',
      approvalMode: input.approvalMode ?? 'ask',
      budgetUsd: input.budgetUsd ?? null,
    });
  }

  deleteBankPreset(id: string): boolean {
    return this.db.deleteBankPreset(id);
  }

  // ---------------------------------------------------------------------------
  // Runs Lifecycle
  // ---------------------------------------------------------------------------

  listRuns(filter?: {
    repoId?: string;
    status?: RunRecord['status'];
    limit?: number;
  }): RunRecord[] {
    return this.db.listRuns(filter);
  }

  getRunDetail(runId: string) {
    const run = this.db.getRun(runId);
    if (!run) return null;
    return {
      run,
      stages: this.db.listStagesForRun(runId),
      checkpoints: this.db.listCheckpointsForRun(runId),
      permissions: this.db.listPermissions({ runId }),
      costSummary: this.db.summarizeCosts({ runId }),
    };
  }

  async launchRun(input: LaunchRunInput): Promise<RunRecord> {
    const repo = this.db.getRepo(input.repoId);
    if (!repo) {
      throw new NotFoundError(`Repository not found: ${input.repoId}`);
    }

    const bank = input.bankPresetId ? this.db.getBankPreset(input.bankPresetId) : null;
    const settings = this.configManager.readSettings();

    const presetId = input.presetId ?? bank?.pipelinePresetId ?? 'quick-strike';
    const presetRecord = this.db.getPreset(presetId);
    if (!presetRecord) {
      throw new NotFoundError(`Pipeline preset not found: ${presetId}`);
    }

    const validatedPipeline = parsePipeline(presetRecord.definitionYaml, 'yaml');

    const effectiveConfig = fs.existsSync(repo.path)
      ? this.configManager.resolveEffectiveRepoConfig(repo.path, {
          globalEntry: repo.configOverride,
          stackProfile: repo.stack,
          trustedLocalHash: repo.trustedLocalHash,
        })
      : null;

    const runtime: RuntimeId = input.runtime ?? bank?.runtime ?? effectiveConfig?.runtime ?? 'mock';
    const model: string | null = input.model ?? bank?.model ?? effectiveConfig?.model ?? null;
    const ironmanMode: IronmanMode = strictestIronmanMode(
      settings.ironmanMode,
      bank?.ironmanMode,
      input.ironmanMode,
    );
    const approvalMode: ApprovalMode = input.approvalMode ?? bank?.approvalMode ?? 'ask';
    const worktreeMode: WorktreeMode =
      input.worktreeMode ?? bank?.worktreeMode ?? effectiveConfig?.worktreeMode ?? 'git-worktree';
    const budgetUsd =
      input.budgetUsd ??
      bank?.budgetUsd ??
      validatedPipeline.definition.defaults?.budgetUsd ??
      effectiveConfig?.budgetUsd ??
      5.0;

    // Enforce Ironman local-only barrier on default and every per-stage runtime BEFORE launching
    if (ironmanMode !== 'none') {
      assertIronmanAllowed(runtime, { ironmanMode: true, model: model ?? undefined });
      for (const stageDef of validatedPipeline.ordered) {
        if (stageDef.runtime && stageDef.runtime !== '${run.runtime}') {
          assertIronmanAllowed(stageDef.runtime, {
            ironmanMode: true,
            model: stageDef.model ?? model ?? undefined,
          });
        }
      }
    }

    const runId = generateId();
    const title =
      input.title?.trim() ||
      input.prompt.trim().split('\n')[0]?.slice(0, 72) ||
      `${presetRecord.name} Run`;

    let worktreePath = input.worktreePath ?? repo.path;
    const branch: string | null =
      input.branch ?? `gridstone/${sanitizeSlug(title)}-${runId.slice(-6)}`;
    let baseCommit: string | null = null;

    const wantsWorktree =
      !input.worktreePath &&
      validatedPipeline.definition.defaults?.worktree !== false &&
      worktreeMode === 'git-worktree' &&
      isGitRepoDir(repo.path);

    let worktreeFallbackReason: string | null = null;
    if (wantsWorktree) {
      try {
        const wtRoot = path.join(this.homeDir, 'worktrees', sanitizeSlug(repo.name));
        const info = await this.worktreeManager.create({
          repoPath: repo.path,
          mode: 'git-worktree',
          branch,
          baseRef: 'HEAD',
          worktreeRoot: wtRoot,
        });
        worktreePath = info.path;
        baseCommit = info.commit;
      } catch (err) {
        // Fallback to primary checkout only when worktree creation fails (e.g. unborn repo),
        // and emit a loud warning event so the operator knows the checkout is shared.
        worktreeFallbackReason = redactSecrets(err instanceof Error ? err.message : String(err));
        worktreePath = repo.path;
        console.warn(
          `[gridstone] Worktree creation failed for repo "${repo.name}" (${runId}); falling back to primary checkout: ${worktreeFallbackReason}`,
        );
      }
    } else if (isGitRepoDir(worktreePath)) {
      try {
        baseCommit = await this.worktreeManager.getCurrentCommit(worktreePath);
      } catch {
        baseCommit = null;
      }
    }

    const run = this.db.createRun({
      id: runId,
      repoId: repo.id,
      presetId: presetRecord.id,
      title,
      prompt: input.prompt,
      status: 'running',
      ironmanMode,
      branch,
      worktreePath,
      baseCommit,
      parentRunId: input.parentRunId ?? null,
      forkedCheckpointId: input.forkedCheckpointId ?? null,
      runtimeDefault: runtime,
      modelDefault: model,
      budgetUsd,
      startedAt: Date.now(),
    });

    const stageDbIds = new Map<string, string>();
    for (const stageDef of validatedPipeline.ordered) {
      const stageDbId = `${runId}:${stageDef.id}:1`;
      stageDbIds.set(stageDef.id, stageDbId);
      const stageRuntime: RuntimeId =
        stageDef.runtime && stageDef.runtime !== '${run.runtime}' ? stageDef.runtime : runtime;
      this.db.createStage({
        id: stageDbId,
        runId,
        stageKey: stageDef.id,
        label: stageDef.label,
        lane: stageDef.lane ?? 'default',
        attempt: 1,
        status: 'pending',
        runtime: stageRuntime,
        model: stageDef.model === '${run.model}' ? model : (stageDef.model ?? model),
      });
    }

    this.db.appendEvent({
      runId,
      kind: 'system',
      level: 'info',
      payload: {
        type: 'run_created',
        runId,
        repoId: repo.id,
        presetId: presetRecord.id,
        runtime,
        model,
        ironmanMode,
        parentRunId: input.parentRunId ?? null,
      },
    });

    if (worktreeFallbackReason) {
      this.db.appendEvent({
        runId,
        kind: 'system',
        level: 'warn',
        payload: {
          type: 'worktree_fallback',
          repoId: repo.id,
          worktreePath,
          reason: worktreeFallbackReason,
        },
      });
    }

    const runner = new PipelineRunner();
    const stageRuntimes = new Map<string, RuntimeId>();
    for (const stageDef of validatedPipeline.ordered) {
      const stageRuntime: RuntimeId =
        stageDef.runtime && stageDef.runtime !== '${run.runtime}' ? stageDef.runtime : runtime;
      stageRuntimes.set(stageDef.id, stageRuntime);
    }
    const handle: ActiveRunHandle = {
      runId,
      runner,
      stageDbIds,
      stageRuntimes,
      stageTurnHadUsage: new Map(),
      planMarkdownBuffer: '',
      promise: Promise.resolve(),
    };
    this.activeRuns.set(runId, handle);

    const commandRegistry = effectiveConfig?.commands ?? repo.stack.proposedCommands ?? {};
    const useCheckpointManager = isGitRepoDir(worktreePath) ? this.checkpointManager : undefined;

    handle.promise = this.executeRun(handle, {
      run,
      repo,
      pipeline: validatedPipeline,
      worktreePath,
      runtime,
      model,
      approvalMode,
      ironmanMode,
      commandRegistry,
      useCheckpointManager,
      changedFiles: input.changedFiles,
      artifacts: input.artifacts,
    });

    return run;
  }

  private async executeRun(
    handle: ActiveRunHandle,
    ctx: {
      run: RunRecord;
      repo: RepoRecord;
      pipeline: ReturnType<typeof parsePipeline>;
      worktreePath: string;
      runtime: RuntimeId;
      model: string | null;
      approvalMode: ApprovalMode;
      ironmanMode: IronmanMode;
      commandRegistry: Record<string, string[]>;
      useCheckpointManager?: CheckpointManager;
      changedFiles?: string[];
      artifacts?: string[];
    },
  ): Promise<void> {
    const { run, repo, pipeline, worktreePath, runtime, model, ironmanMode } = ctx;

    try {
      const gitChangedFiles = async (): Promise<readonly string[]> => {
        if (ctx.changedFiles) {
          return ctx.changedFiles;
        }
        if (!isGitRepoDir(worktreePath)) {
          return [];
        }
        const files = new Set<string>();
        const diffArgs = run.baseCommit
          ? ['diff', '--name-only', run.baseCommit, '--']
          : ['diff', '--name-only', 'HEAD', '--'];
        const diffRes = await safeSpawn('git', diffArgs, { cwd: worktreePath, timeoutMs: 10_000 });
        if (diffRes.exitCode === 0) {
          for (const line of diffRes.stdout.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (trimmed) files.add(trimmed);
          }
        }
        const untrackedRes = await safeSpawn(
          'git',
          ['ls-files', '--others', '--exclude-standard'],
          { cwd: worktreePath, timeoutMs: 10_000 },
        );
        if (untrackedRes.exitCode === 0) {
          for (const line of untrackedRes.stdout.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (trimmed) files.add(trimmed);
          }
        }
        return [...files];
      };

      const gitRepoFiles = async (): Promise<readonly string[]> => {
        if (!isGitRepoDir(worktreePath)) {
          return [];
        }
        const res = await safeSpawn('git', ['ls-files'], {
          cwd: worktreePath,
          timeoutMs: 10_000,
          maxOutputBytes: 2 * 1024 * 1024,
        });
        if (res.exitCode !== 0) {
          return [];
        }
        return res.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
      };

      const gitDiff = async (): Promise<{ diffStat: string; diffText: string }> => {
        if (!isGitRepoDir(worktreePath)) {
          return { diffStat: '', diffText: '' };
        }
        const baseRef = run.baseCommit ?? 'HEAD';
        const [statRes, textRes] = await Promise.all([
          safeSpawn('git', ['diff', '--stat', baseRef, '--'], {
            cwd: worktreePath,
            timeoutMs: 15_000,
          }),
          safeSpawn('git', ['diff', baseRef, '--'], {
            cwd: worktreePath,
            timeoutMs: 15_000,
          }),
        ]);
        return {
          diffStat: statRes.exitCode === 0 ? redactSecrets(statRes.stdout) : '',
          diffText: textRes.exitCode === 0 ? redactSecrets(textRes.stdout) : '',
        };
      };

      const getRunArtifacts = async (): Promise<readonly string[]> => {
        const list = [...(ctx.artifacts ?? [])];
        const artifactsDir = path.join(worktreePath, '.gridstone', 'artifacts');
        if (fs.existsSync(artifactsDir)) {
          try {
            for (const entry of fs.readdirSync(artifactsDir)) {
              const full = path.join(artifactsDir, entry);
              if (fs.statSync(full).isFile() && !list.includes(full)) {
                list.push(full);
              }
            }
          } catch {
            // Ignore unreadable artifacts dir.
          }
        }
        return list;
      };

      const result = await handle.runner.run({
        pipeline,
        runId: run.id,
        worktreePath,
        prompt: run.prompt,
        runtimeDefault: runtime,
        modelDefault: model ?? undefined,
        approvalModeDefault: ctx.approvalMode,
        ironmanMode: ironmanMode !== 'none',
        branch: run.branch ?? undefined,
        changedFiles: ctx.changedFiles,
        getChangedFiles: gitChangedFiles,
        getRepoFiles: gitRepoFiles,
        getDiff: gitDiff,
        artifacts: ctx.artifacts,
        getArtifacts: getRunArtifacts,
        commandRegistry: ctx.commandRegistry,
        commandExecutor: async (argv, cwd, signal) => {
          const executable = argv[0];
          if (!executable) {
            return {
              argv: [],
              exitCode: 1,
              stdout: '',
              stderr: 'Empty command argv',
              durationMs: 0,
            };
          }
          const startedAt = Date.now();
          try {
            const res = await safeSpawn(executable, argv.slice(1), {
              cwd,
              signal,
              timeoutMs: 60_000,
            });
            return {
              argv,
              exitCode: res.exitCode ?? 1,
              stdout: redactSecrets(res.stdout),
              stderr: redactSecrets(res.stderr),
              durationMs: Date.now() - startedAt,
            };
          } catch (err) {
            return {
              argv,
              exitCode: 1,
              stdout: '',
              stderr: redactSecrets((err as Error).message),
              durationMs: Date.now() - startedAt,
            };
          }
        },
        resolveAdapter: (rid) => {
          if (ironmanMode !== 'none') {
            const rawStageModel = ctx.pipeline.ordered.find((s) => s.runtime === rid)?.model;
            const resolvedModel =
              rawStageModel && rawStageModel !== '${run.model}'
                ? rawStageModel
                : (ctx.model ?? undefined);
            assertIronmanAllowed(rid, {
              ironmanMode: true,
              model: resolvedModel,
            });
          }
          return this.runtimeRegistry.get(rid);
        },
        checkpointManager: ctx.useCheckpointManager,
        onGate: async (gateReq) => {
          const permId = generateId();
          const stageDbId = handle.stageDbIds.get(gateReq.stageId) ?? null;
          const perm = this.db.createPermission({
            id: permId,
            runId: run.id,
            stageId: stageDbId,
            repoId: repo.id,
            category: gateReq.category,
            title: `${gateReq.label} (${repo.name})`,
            detail: {
              stageKey: gateReq.stageId,
              label: gateReq.label,
              category: gateReq.category,
              prompt: run.prompt,
            },
          });
          this.db.updateRun(run.id, { status: 'waiting_approval' });
          this.db.appendEvent({
            runId: run.id,
            stageId: stageDbId,
            kind: 'permission',
            level: 'info',
            payload: { type: 'permission_requested', permission: perm },
          });

          if (gateReq.notify) {
            void this.notifications.dispatch({
              event: 'permission_requested',
              runId: run.id,
              repo: repo.name,
              status: 'waiting_approval',
              title: `Approval needed: ${gateReq.label}`,
              body: `${repo.name} — ${run.title}`,
              urgency: 'normal',
            });
          }

          return new Promise<GateDecision>((resolve) => {
            const onAbort = () => {
              this.pendingWaiters.delete(permId);
              this.db.decidePermission(permId, 'expired', 'run cancelled', 'system');
              resolve({ decision: 'cancel', note: 'run cancelled' });
            };
            if (gateReq.signal.aborted) {
              onAbort();
              return;
            }
            gateReq.signal.addEventListener('abort', onAbort, { once: true });
            const cleanup = () => {
              gateReq.signal.removeEventListener('abort', onAbort);
            };
            this.pendingWaiters.set(permId, {
              permissionId: permId,
              runId: run.id,
              kind: 'gate',
              cleanup,
              resolveGate: (decision) => {
                cleanup();
                resolve(decision);
              },
            });
          });
        },
        onPermissionRequest: async (req) => {
          const permId = generateId();
          const stageDbId = handle.stageDbIds.get(req.stageId) ?? null;
          const redactedInput = redactObject(req.input);
          const perm = this.db.createPermission({
            id: permId,
            runId: run.id,
            stageId: stageDbId,
            repoId: repo.id,
            category: 'tool_exec',
            title: `Allow tool: ${req.toolName}`,
            detail: {
              requestId: req.requestId,
              toolName: req.toolName,
              summary: redactSecrets(req.summary),
              input: redactedInput,
              riskLevel: req.riskLevel,
            },
          });
          this.db.updateRun(run.id, { status: 'waiting_approval' });
          this.db.appendEvent({
            runId: run.id,
            stageId: stageDbId,
            kind: 'permission',
            level: 'warn',
            payload: { type: 'permission_requested', permission: perm },
          });
          void this.notifications.dispatch({
            event: 'permission_requested',
            runId: run.id,
            repo: repo.name,
            status: 'waiting_approval',
            title: `Tool approval needed: ${req.toolName}`,
            body: `${repo.name} — ${redactSecrets(req.summary)}`,
            urgency: req.riskLevel === 'high' ? 'critical' : 'normal',
          });

          return new Promise((resolve) => {
            const abortSignal = req.signal;
            const onAbort = () => {
              this.pendingWaiters.delete(permId);
              this.db.decidePermission(permId, 'expired', 'run cancelled', 'system');
              resolve({
                requestId: req.requestId,
                decision: 'deny',
                reason: 'run cancelled',
              });
            };
            if (abortSignal?.aborted) {
              onAbort();
              return;
            }
            abortSignal?.addEventListener('abort', onAbort, { once: true });
            const cleanup = () => {
              abortSignal?.removeEventListener('abort', onAbort);
            };
            this.pendingWaiters.set(permId, {
              permissionId: permId,
              runId: run.id,
              kind: 'tool',
              requestId: req.requestId,
              cleanup,
              resolveTool: (decision) => {
                cleanup();
                resolve(decision);
              },
            });
          });
        },
        onEvent: (ev) => {
          this.handlePipelineEvent(handle, run, repo, ev);
        },
      });

      this.db.updateRun(run.id, {
        status: result.status,
        totalCostUsd: result.totalCostUsd,
        totalInputTokens: result.totalInputTokens,
        totalOutputTokens: result.totalOutputTokens,
        ...(handle.planMarkdownBuffer ? { planMarkdown: handle.planMarkdownBuffer } : {}),
        errorSummary: result.errorSummary ? redactSecrets(result.errorSummary) : null,
        finishedAt: Date.now(),
      });

      const changedAfterRun = await gitChangedFiles();
      const diffAfterRun = await gitDiff();
      if (result.status === 'completed') {
        this.awardVerifiedRunXp(run, repo, result.totalCostUsd, {
          runtime,
          stages: [...result.stages.values()],
          changedFiles: changedAfterRun,
          hasDiff: diffAfterRun.diffText.trim().length > 0,
        });
      }

      if (result.status === 'completed') {
        void this.notifications.dispatch({
          event: 'run_completed',
          runId: run.id,
          repo: repo.name,
          status: 'completed',
          title: `Run completed: ${run.title}`,
          body: `${repo.name} finished in ${(result.durationMs / 1000).toFixed(1)}s ($${result.totalCostUsd.toFixed(4)})`,
          urgency: 'normal',
        });
      } else if (result.status === 'failed' || result.status === 'circuit_open') {
        void this.notifications.dispatch({
          event: result.status === 'circuit_open' ? 'circuit_breaker' : 'run_failed',
          runId: run.id,
          repo: repo.name,
          status: result.status,
          title:
            result.status === 'circuit_open'
              ? `Circuit breaker opened: ${run.title}`
              : `Run failed: ${run.title}`,
          body: result.errorSummary ? redactSecrets(result.errorSummary) : repo.name,
          urgency: 'critical',
        });
      }

      if (ironmanMode !== 'none') {
        const hasVerifyFailure = [...result.stages.values()].some(
          (st) =>
            (st.lane === 'verify' || st.stageId.startsWith('verify')) &&
            st.status !== 'completed' &&
            st.status !== 'skipped',
        );
        this.ironman.recordRun({
          runId: run.id,
          inferenceEgressBytes: 0,
          ciPassed:
            result.status === 'completed' &&
            runtime !== 'mock' &&
            run.presetId !== 'review-only' &&
            !hasVerifyFailure,
          driftTripped: result.status === 'circuit_open',
        });
      }
    } catch (err) {
      const safeErr = redactSecrets((err as Error).message);
      this.db.updateRun(run.id, {
        status: 'failed',
        errorSummary: safeErr,
        finishedAt: Date.now(),
      });
      this.db.appendEvent({
        runId: run.id,
        kind: 'system',
        level: 'error',
        payload: { type: 'run_failed', error: safeErr },
      });
    } finally {
      this.activeRuns.delete(run.id);
      // Clean up any dangling waiters for this run
      for (const [permId, waiter] of this.pendingWaiters.entries()) {
        if (waiter.runId === run.id) {
          waiter.cleanup?.();
          this.pendingWaiters.delete(permId);
        }
      }
    }
  }

  private handlePipelineEvent(
    handle: ActiveRunHandle,
    run: RunRecord,
    repo: RepoRecord,
    ev: PipelineEvent,
  ): void {
    const stageDbId = 'stageId' in ev ? (handle.stageDbIds.get(ev.stageId) ?? null) : null;

    switch (ev.type) {
      case 'stage_started': {
        handle.stageRuntimes.set(ev.stageId, ev.runtime);
        handle.stageTurnHadUsage.set(ev.stageId, false);
        if (stageDbId) {
          this.db.updateStage(stageDbId, {
            status: 'running',
            ...(ev.model !== undefined ? { model: ev.model } : {}),
            startedAt: ev.ts,
          });
        }
        this.db.appendEvent({
          runId: run.id,
          stageId: stageDbId,
          kind: 'stage_state',
          level: 'info',
          payload: {
            stageKey: ev.stageId,
            label: ev.label,
            lane: ev.lane,
            runtime: ev.runtime,
            status: 'running',
          },
          ts: ev.ts,
        });
        break;
      }
      case 'stage_skipped': {
        if (stageDbId) {
          this.db.updateStage(stageDbId, {
            status: 'skipped',
            output: { reasons: ev.reasons },
            finishedAt: ev.ts,
          });
        }
        this.db.appendEvent({
          runId: run.id,
          stageId: stageDbId,
          kind: 'stage_state',
          level: 'info',
          payload: { stageKey: ev.stageId, status: 'skipped', reasons: ev.reasons },
          ts: ev.ts,
        });
        break;
      }
      case 'stage_waiting_approval': {
        if (stageDbId) {
          this.db.updateStage(stageDbId, { status: 'waiting_approval' });
        }
        this.db.appendEvent({
          runId: run.id,
          stageId: stageDbId,
          kind: 'stage_state',
          level: 'info',
          payload: { stageKey: ev.stageId, status: 'waiting_approval', category: ev.category },
          ts: ev.ts,
        });
        break;
      }
      case 'stage_completed': {
        if (ev.stageId === 'plan' && handle.planMarkdownBuffer) {
          this.db.updateRun(run.id, { planMarkdown: handle.planMarkdownBuffer });
        }
        if (stageDbId) {
          this.db.updateStage(stageDbId, {
            status: 'completed',
            turnsUsed: ev.turnsUsed,
            costUsd: ev.costUsd,
            ...(ev.output ? { output: redactObject(ev.output) } : {}),
            finishedAt: ev.ts,
          });
        }
        this.db.appendEvent({
          runId: run.id,
          stageId: stageDbId,
          kind: 'stage_state',
          level: 'info',
          payload: {
            stageKey: ev.stageId,
            status: 'completed',
            turnsUsed: ev.turnsUsed,
            costUsd: ev.costUsd,
          },
          ts: ev.ts,
        });
        break;
      }
      case 'stage_failed':
      case 'stage_cancelled': {
        if (ev.stageId === 'plan' && handle.planMarkdownBuffer) {
          this.db.updateRun(run.id, { planMarkdown: handle.planMarkdownBuffer });
        }
        const nextStatus = ev.type === 'stage_failed' ? 'failed' : 'cancelled';
        if (stageDbId) {
          this.db.updateStage(stageDbId, {
            status: nextStatus,
            output: ev.error ? { error: redactSecrets(ev.error) } : null,
            finishedAt: ev.ts,
          });
        }
        this.db.appendEvent({
          runId: run.id,
          stageId: stageDbId,
          kind: 'stage_state',
          level: ev.type === 'stage_failed' ? 'error' : 'warn',
          payload: {
            stageKey: ev.stageId,
            status: nextStatus,
            error: ev.error ? redactSecrets(ev.error) : undefined,
          },
          ts: ev.ts,
        });
        break;
      }
      case 'agent_event': {
        const ae = ev.event;
        const stageRuntime = handle.stageRuntimes.get(ev.stageId) ?? run.runtimeDefault;
        if (ae.type === 'session_init' && stageDbId) {
          this.db.updateStage(stageDbId, { sessionId: ae.sessionId, model: ae.model });
        }
        if (ae.type === 'text_delta') {
          const safeText = redactSecrets(ae.text);
          this.db.appendEvent({
            runId: run.id,
            stageId: stageDbId,
            kind: 'log',
            level: 'info',
            payload: { type: 'text_delta', text: safeText, stageKey: ev.stageId },
            ts: ev.ts,
          });
          // Buffer plan text in memory instead of doing synchronous DB read/write per token.
          if (ev.stageId === 'plan') {
            handle.planMarkdownBuffer += safeText;
          }
        } else if (ae.type === 'thinking_delta') {
          this.db.appendEvent({
            runId: run.id,
            stageId: stageDbId,
            kind: 'log',
            level: 'debug',
            payload: { type: 'thinking_delta', text: redactSecrets(ae.text), stageKey: ev.stageId },
            ts: ev.ts,
          });
        } else if (ae.type === 'tool_start') {
          this.db.appendEvent({
            runId: run.id,
            stageId: stageDbId,
            kind: 'tool_call',
            level: 'info',
            payload: {
              toolCallId: ae.toolCallId,
              toolName: ae.toolName,
              input: redactObject(ae.input),
              stageKey: ev.stageId,
            },
            ts: ev.ts,
          });
        } else if (ae.type === 'tool_end') {
          this.db.appendEvent({
            runId: run.id,
            stageId: stageDbId,
            kind: 'tool_result',
            level: ae.isError ? 'warn' : 'info',
            payload: {
              toolCallId: ae.toolCallId,
              toolName: ae.toolName,
              isError: ae.isError,
              outputPreview: redactSecrets(ae.outputPreview),
              durationMs: ae.durationMs,
              stageKey: ev.stageId,
            },
            ts: ev.ts,
          });
        } else if (ae.type === 'usage_update') {
          handle.stageTurnHadUsage.set(ev.stageId, true);
          const entry = this.db.recordCostEntry({
            runId: run.id,
            stageId: stageDbId,
            repoId: repo.id,
            runtime: stageRuntime,
            model: ae.usage.model ?? run.modelDefault ?? stageRuntime,
            inputTokens: ae.usage.inputTokens,
            outputTokens: ae.usage.outputTokens,
            cacheReadTokens: ae.usage.cacheReadTokens ?? 0,
            cacheWriteTokens: ae.usage.cacheWriteTokens ?? 0,
            costUsd: ae.usage.costUsd ?? 0,
            source: ae.usage.costSource,
            pricingVersion: 'v1',
            ts: ev.ts,
          });
          this.db.appendEvent({
            runId: run.id,
            stageId: stageDbId,
            kind: 'cost',
            level: 'info',
            payload: { entry },
            ts: ev.ts,
          });
        } else if (ae.type === 'turn_complete') {
          const hadUsage = handle.stageTurnHadUsage.get(ev.stageId) ?? false;
          handle.stageTurnHadUsage.set(ev.stageId, false);
          if (
            !hadUsage &&
            ae.usage &&
            ((ae.usage.costUsd ?? 0) > 0 || ae.usage.inputTokens > 0 || ae.usage.outputTokens > 0)
          ) {
            const entry = this.db.recordCostEntry({
              runId: run.id,
              stageId: stageDbId,
              repoId: repo.id,
              runtime: stageRuntime,
              model: ae.usage.model ?? run.modelDefault ?? stageRuntime,
              inputTokens: ae.usage.inputTokens,
              outputTokens: ae.usage.outputTokens,
              cacheReadTokens: ae.usage.cacheReadTokens ?? 0,
              cacheWriteTokens: ae.usage.cacheWriteTokens ?? 0,
              costUsd: ae.usage.costUsd ?? 0,
              source: ae.usage.costSource,
              pricingVersion: 'v1',
              ts: ev.ts,
            });
            this.db.appendEvent({
              runId: run.id,
              stageId: stageDbId,
              kind: 'cost',
              level: 'info',
              payload: { entry },
              ts: ev.ts,
            });
          }
        } else if (ae.type === 'error') {
          this.db.appendEvent({
            runId: run.id,
            stageId: stageDbId,
            kind: 'log',
            level: 'error',
            payload: { type: 'error', code: ae.code, message: redactSecrets(ae.message) },
            ts: ev.ts,
          });
        }
        break;
      }
      case 'command_result': {
        this.db.appendEvent({
          runId: run.id,
          stageId: stageDbId,
          kind: 'log',
          level: ev.result.exitCode === 0 ? 'info' : 'error',
          payload: {
            type: 'command_result',
            argv: ev.result.argv,
            exitCode: ev.result.exitCode,
            stdout: redactSecrets(ev.result.stdout.slice(0, 4000)),
            stderr: redactSecrets(ev.result.stderr.slice(0, 4000)),
            durationMs: ev.result.durationMs,
            stageKey: ev.stageId,
          },
          ts: ev.ts,
        });
        break;
      }
      case 'checkpoint_created': {
        this.db.createCheckpoint({
          ...ev.checkpoint,
          stageId: stageDbId,
        });
        this.db.appendEvent({
          runId: run.id,
          stageId: stageDbId,
          kind: 'system',
          level: 'info',
          payload: {
            type: 'checkpoint_created',
            phase: ev.phase,
            checkpoint: ev.checkpoint,
          },
          ts: ev.ts,
        });
        break;
      }
      case 'guardrail_result': {
        this.db.appendEvent({
          runId: run.id,
          stageId: stageDbId,
          kind: 'guardrail',
          level: ev.outcome.ok ? 'info' : 'warn',
          payload: {
            stageKey: ev.stageId,
            outcome: ev.outcome,
          },
          ts: ev.ts,
        });
        break;
      }
      case 'pr_watch_result': {
        if (ev.outcome.prNumber !== undefined || ev.outcome.prUrl !== undefined) {
          this.db.updateRun(run.id, {
            ...(ev.outcome.prNumber !== undefined ? { prNumber: ev.outcome.prNumber } : {}),
            ...(ev.outcome.prUrl !== undefined ? { prUrl: ev.outcome.prUrl } : {}),
          });
        }
        this.db.appendEvent({
          runId: run.id,
          stageId: stageDbId,
          kind: 'guardrail',
          level: ev.outcome.ok ? 'info' : 'warn',
          payload: {
            type: 'pr_watch_result',
            stageKey: ev.stageId,
            outcome: {
              ...ev.outcome,
              summary: redactSecrets(ev.outcome.summary),
            },
          },
          ts: ev.ts,
        });
        break;
      }
      case 'circuit_breaker_tripped': {
        this.db.appendEvent({
          runId: run.id,
          stageId: stageDbId,
          kind: 'guardrail',
          level: 'error',
          payload: { type: 'circuit_breaker_tripped', status: ev.status },
          ts: ev.ts,
        });
        break;
      }
      case 'run_completed':
      case 'run_failed':
      case 'run_cancelled':
      case 'run_circuit_open': {
        this.db.appendEvent({
          runId: run.id,
          kind: 'system',
          level: ev.type === 'run_completed' ? 'info' : 'warn',
          payload: {
            type: ev.type,
            status: ev.status,
            durationMs: ev.durationMs,
            errorSummary: ev.errorSummary ? redactSecrets(ev.errorSummary) : undefined,
          },
          ts: ev.ts,
        });
        break;
      }
      default:
        break;
    }
  }

  private awardVerifiedRunXp(
    run: RunRecord,
    repo: RepoRecord,
    totalCostUsd: number,
    evidence: {
      runtime: RuntimeId;
      stages: ReadonlyArray<{ stageId: string; lane: string; status: string }>;
      changedFiles: readonly string[];
      hasDiff: boolean;
    },
  ): void {
    const hasFailedVerify = evidence.stages.some(
      (st) =>
        (st.lane === 'verify' || st.stageId.startsWith('verify')) &&
        st.status !== 'completed' &&
        st.status !== 'skipped',
    );
    const hasRealChanges = evidence.changedFiles.length > 0 || evidence.hasDiff;
    const isMock = evidence.runtime === 'mock' || run.runtimeDefault === 'mock';
    const isReviewOnly = run.presetId === 'review-only';
    const ciPassed = !isMock && !isReviewOnly && !hasFailedVerify && hasRealChanges;

    if (!ciPassed) {
      return;
    }

    const mergeSha =
      run.baseCommit ?? crypto.createHash('sha256').update(run.id).digest('hex').slice(0, 12);
    const actions = [
      this.progression.evaluate(
        {
          skillId: 'smithing',
          action: 'full_quest_green',
          repoId: repo.id,
          mergeSha,
          ciPassed,
        },
        { runId: run.id, runStatus: 'completed', evidenceRef: `run:${run.id}` },
      ),
    ];

    if (run.budgetUsd && totalCostUsd <= run.budgetUsd) {
      actions.push(
        this.progression.evaluate(
          {
            skillId: 'alchemy',
            action: 'pr_under_ceiling',
            runId: run.id,
            repoId: repo.id,
            headSha: mergeSha,
            underBudget: true,
            ciPassed,
          },
          { runId: run.id, runStatus: 'completed', evidenceRef: `budget:${run.id}` },
        ),
      );
    }

    if (run.ironmanMode !== 'none') {
      actions.push(
        this.progression.evaluate(
          {
            skillId: 'alchemy',
            action: 'ironman_local_run',
            runId: run.id,
            repoId: repo.id,
            headSha: mergeSha,
            inferenceEgressBytes: 0,
            ciPassed,
          },
          { runId: run.id, runStatus: 'completed', evidenceRef: `ironman:${run.id}` },
        ),
      );
    }

    for (const outcome of actions) {
      if (!outcome.awarded || !outcome.event) continue;
      const persisted = this.db.recordXpEvent(outcome.event, levelForXp);
      if (persisted.inserted) {
        this.db.appendEvent({
          runId: run.id,
          kind: 'xp',
          level: 'info',
          payload: {
            ...outcome.event,
            totalXp: persisted.totalXp,
            level: persisted.level,
            leveledUp: persisted.leveledUp,
          },
        });
      }
    }

    this.evaluateAndPersistCollection(run.id);
  }

  private evaluateAndPersistCollection(evidenceRunId: string | null): void {
    const completedRuns = this.db.listRuns({ status: 'completed', limit: 500 });
    const skills = this.getSkillsProgress();
    const highestSkillLevel = Math.max(1, ...skills.map((s) => s.level));
    const metrics = createEmptyCollectionMetrics();
    metrics.greenMerges = completedRuns.length;
    metrics.ironmanShips = completedRuns.filter((r) => r.ironmanMode !== 'none').length;
    metrics.budgetUnderCeilingRuns = completedRuns.filter(
      (r) => r.budgetUsd !== null && r.totalCostUsd <= r.budgetUsd,
    ).length;
    metrics.highestSkillLevel = highestSkillLevel;

    const existingRows = this.db.listCollectionLog().map((r) => {
      const cat = COLLECTION_CATALOG.find((c) => c.itemId === r.itemId);
      return {
        ...r,
        description: cat?.description ?? '',
      };
    });
    const evaluated = evaluateCollectionLog(metrics, existingRows, Date.now(), evidenceRunId);
    for (const item of evaluated.newlyUnlocked) {
      this.db.unlockCollectionItem(
        item.itemId,
        { category: item.category, name: item.name, rarity: item.rarity },
        evidenceRunId,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Permissions, Steering, Cancel, Rewind, Fork
  // ---------------------------------------------------------------------------

  listPermissions(status?: PermissionRecord['status'], runId?: string): PermissionRecord[] {
    return this.db.listPermissions({ status, runId });
  }

  decidePermission(
    permissionId: string,
    decision: 'approve' | 'allow_once' | 'allow_session' | 'deny',
    note?: string,
    decidedBy = 'user',
  ): PermissionRecord | null {
    const normalized = decision === 'deny' ? 'denied' : 'approved';
    const updated = this.db.decidePermission(permissionId, normalized, note ?? null, decidedBy);
    if (!updated) return null;

    if (updated.runId) {
      this.db.appendEvent({
        runId: updated.runId,
        stageId: updated.stageId,
        kind: 'permission',
        level: 'info',
        payload: { type: 'permission_decided', permission: updated },
      });
      if (this.activeRuns.has(updated.runId)) {
        this.db.updateRun(updated.runId, { status: 'running' });
      }
    }

    const waiter = this.pendingWaiters.get(permissionId);
    if (waiter) {
      this.pendingWaiters.delete(permissionId);
      if (waiter.kind === 'gate' && waiter.resolveGate) {
        waiter.resolveGate({
          decision: normalized === 'approved' ? 'approve' : 'deny',
          note,
        });
      } else if (waiter.kind === 'tool' && waiter.resolveTool) {
        const toolDecision =
          decision === 'deny'
            ? 'deny'
            : decision === 'allow_session'
              ? 'allow_session'
              : 'allow_once';
        waiter.resolveTool({
          requestId: waiter.requestId ?? permissionId,
          decision: toolDecision,
          reason: note,
        });
      }
    }

    return updated;
  }

  async steerRun(runId: string, message: string, stageId?: string): Promise<boolean> {
    const handle = this.activeRuns.get(runId);
    if (!handle) return false;
    const safeMsg = redactSecrets(message);
    this.db.appendEvent({
      runId,
      kind: 'system',
      level: 'info',
      payload: { type: 'steer', message: safeMsg, stageId },
    });
    if (stageId) {
      return handle.runner.steerActiveStage(stageId, safeMsg);
    }
    return (await handle.runner.steerAll(safeMsg)) > 0;
  }

  private expireWaitersForRun(runId: string, reason: string): void {
    for (const [permId, waiter] of [...this.pendingWaiters.entries()]) {
      if (waiter.runId !== runId) continue;
      this.pendingWaiters.delete(permId);
      waiter.cleanup?.();
      this.db.decidePermission(permId, 'expired', reason, 'system');
      if (waiter.kind === 'gate' && waiter.resolveGate) {
        waiter.resolveGate({ decision: 'cancel', note: reason });
      } else if (waiter.kind === 'tool' && waiter.resolveTool) {
        waiter.resolveTool({
          requestId: waiter.requestId ?? permId,
          decision: 'deny',
          reason,
        });
      }
    }
    for (const perm of this.db.listPermissions({ status: 'pending', runId })) {
      this.db.decidePermission(perm.id, 'expired', reason, 'system');
    }
  }

  async cancelRun(runId: string, reason = 'cancelled by user'): Promise<boolean> {
    this.expireWaitersForRun(runId, reason);
    const handle = this.activeRuns.get(runId);
    if (!handle) {
      const existing = this.db.getRun(runId);
      if (!existing) return false;
      if (
        existing.status === 'running' ||
        existing.status === 'waiting_approval' ||
        existing.status === 'queued'
      ) {
        this.db.updateRun(runId, {
          status: 'cancelled',
          errorSummary: reason,
          finishedAt: Date.now(),
        });
        return true;
      }
      return false;
    }
    await handle.runner.cancel(reason);
    return true;
  }

  async rewindRun(runId: string, checkpointId: string) {
    const run = this.db.getRun(runId);
    if (!run) throw new NotFoundError(`Run not found: ${runId}`);
    if (
      this.activeRuns.has(runId) ||
      run.status === 'running' ||
      run.status === 'waiting_approval' ||
      run.status === 'queued'
    ) {
      throw new ConflictError(`Cannot rewind run "${runId}" while it is active (${run.status})`);
    }
    const worktreePath = run.worktreePath;
    if (!worktreePath || !isGitRepoDir(worktreePath)) {
      throw new BadRequestError('Run does not have a git worktree to rewind');
    }
    const cp = this.db.getCheckpoint(checkpointId);
    if (cp && cp.runId !== run.id) {
      throw new BadRequestError(`Checkpoint "${checkpointId}" does not belong to run "${runId}"`);
    }
    const result = await this.checkpointManager.rewindToCheckpoint({
      runId,
      checkpointId,
      worktreePath,
    });
    this.db.appendEvent({
      runId,
      kind: 'system',
      level: 'info',
      payload: { type: 'run_rewound', checkpointId, gitCommitSha: result.gitCommitSha },
    });
    return result;
  }

  async forkRun(runId: string, input: ForkRunInput): Promise<RunRecord> {
    const parent = this.db.getRun(runId);
    if (!parent) throw new NotFoundError(`Parent run not found: ${runId}`);
    const repo = this.db.getRepo(parent.repoId);
    if (!repo) throw new NotFoundError(`Repository not found: ${parent.repoId}`);

    const cp = this.db.getCheckpoint(input.checkpointId);
    if (!cp) {
      throw new NotFoundError(`Checkpoint not found: ${input.checkpointId}`);
    }
    if (cp.runId !== parent.id) {
      throw new BadRequestError(
        `Checkpoint "${input.checkpointId}" does not belong to parent run "${parent.id}"`,
      );
    }

    let forkWorktreePath: string | undefined;
    let forkBranch: string | undefined;

    if (isGitRepoDir(repo.path)) {
      const wtRoot = path.join(this.homeDir, 'worktrees', sanitizeSlug(repo.name));
      fs.mkdirSync(wtRoot, { recursive: true, mode: 0o700 });
      const target = path.join(wtRoot, `fork-${runId.slice(-6)}-${Date.now()}`);
      const forked = await this.checkpointManager.forkFromCheckpoint({
        runId: parent.id,
        checkpointId: cp.id,
        repoRoot: repo.path,
        targetWorktreePath: target,
        allowedWorktreeParent: wtRoot,
      });
      forkWorktreePath = forked.worktreePath;
      forkBranch = forked.branchName;
    }

    const runtime = input.runtime ?? parent.runtimeDefault;
    const model = input.model ?? parent.modelDefault ?? undefined;

    const child = await this.launchRun({
      repoId: parent.repoId,
      presetId: parent.presetId,
      title: input.title ?? `${parent.title} (fork)`,
      prompt: input.prompt ?? parent.prompt,
      runtime,
      model,
      ironmanMode: parent.ironmanMode,
      budgetUsd: parent.budgetUsd ?? undefined,
      parentRunId: parent.id,
      forkedCheckpointId: input.checkpointId,
      worktreePath: forkWorktreePath,
      branch: forkBranch,
    });

    this.db.appendEvent({
      runId: child.id,
      kind: 'system',
      level: 'info',
      payload: {
        type: 'run_forked',
        parentRunId: parent.id,
        checkpointId: input.checkpointId,
        runtime,
        model: model ?? null,
      },
    });

    return child;
  }

  async getRunDiff(runId: string): Promise<{ diff: string; baseCommit: string | null }> {
    const run = this.db.getRun(runId);
    if (!run) throw new NotFoundError(`Run not found: ${runId}`);
    const cwd = run.worktreePath;
    if (!cwd || !fs.existsSync(cwd) || !isGitRepoDir(cwd)) {
      return { diff: '', baseCommit: run.baseCommit };
    }
    const args = run.baseCommit ? ['diff', run.baseCommit, '--'] : ['diff', 'HEAD', '--'];
    const res = await safeSpawn('git', args, { cwd, timeoutMs: 15_000 });
    return {
      diff: res.exitCode === 0 ? redactSecrets(res.stdout) : '',
      baseCommit: run.baseCommit,
    };
  }

  // ---------------------------------------------------------------------------
  // Costs
  // ---------------------------------------------------------------------------

  getCostsSummary(filter?: { repoId?: string; runtime?: RuntimeId; sinceTs?: number }) {
    const summary = this.db.summarizeCosts(filter);
    const entries = this.db.listCostEntries({ ...filter, limit: 1000 });
    const dailyMap = new Map<string, DailyCostPoint>();
    for (const entry of entries) {
      const day = new Date(entry.ts).toISOString().slice(0, 10);
      let pt = dailyMap.get(day);
      if (!pt) {
        pt = { day, costUsd: 0, inputTokens: 0, outputTokens: 0, entryCount: 0 };
        dailyMap.set(day, pt);
      }
      pt.costUsd = Math.round((pt.costUsd + entry.costUsd) * 1_000_000) / 1_000_000;
      pt.inputTokens += entry.inputTokens;
      pt.outputTokens += entry.outputTokens;
      pt.entryCount += 1;
    }
    const daily = [...dailyMap.values()].sort((a, b) => a.day.localeCompare(b.day));
    const settings = this.configManager.readSettings();
    return {
      ...summary,
      daily,
      dailyBudgetUsd: settings.dailyBudgetUsd,
      entries: entries.slice(0, 100),
    };
  }

  // ---------------------------------------------------------------------------
  // Progression (Skills, Collection, Slayer, Clue, Card SVG)
  // ---------------------------------------------------------------------------

  getSkillsProgress(): SkillProgress[] {
    const rows = this.db.listSkillsXp();
    return rows.map((row) => buildSkillProgress(row.skillId, row.xp, row.updatedAt));
  }

  listXpEvents(filter?: { limit?: number; skillId?: SkillId; runId?: string }): XpEvent[] {
    return this.db.listXpEvents(filter);
  }

  getCollectionLog(): {
    items: CollectionLogItem[];
    unlockedCount: number;
    totalSlots: number;
  } {
    const rows = new Map(this.db.listCollectionLog().map((r) => [r.itemId, r]));
    const items: CollectionLogItem[] = COLLECTION_CATALOG.map((entry) => {
      const existing = rows.get(entry.itemId);
      return {
        itemId: entry.itemId,
        category: entry.category,
        name: entry.name,
        description: entry.description,
        rarity: entry.rarity,
        unlockCount: existing?.unlockCount ?? 0,
        firstUnlockedAt: existing?.firstUnlockedAt ?? null,
        lastUnlockedAt: existing?.lastUnlockedAt ?? null,
        evidenceRunId: existing?.evidenceRunId ?? null,
      };
    });
    return {
      items,
      unlockedCount: items.filter((i) => i.unlockCount > 0).length,
      totalSlots: items.length,
    };
  }

  listSlayerTasks(status?: SlayerTask['status']): SlayerTask[] {
    return this.db.listSlayerTasks(status);
  }

  createSlayerTask(input: {
    repoId: string;
    title: string;
    sourceRef?: string | null;
    difficulty: SlayerDifficulty;
    targetCount?: number;
    rewardXp?: number;
  }): SlayerTask {
    const id = generateId();
    const task = this.slayer.offerTask({
      id,
      repoId: input.repoId,
      title: input.title,
      sourceRef: input.sourceRef,
      difficulty: input.difficulty,
      targetCount: input.targetCount,
      rewardXp: input.rewardXp,
    });
    return this.db.createSlayerTask(task);
  }

  transitionSlayerTask(
    id: string,
    action: 'accept' | 'defer' | 'complete' | 'abandon',
  ): SlayerTask | null {
    const existing = this.db.getSlayerTask(id);
    if (!existing) return null;

    if (action === 'accept') {
      return this.db.updateSlayerTask(id, { status: 'active' });
    }
    if (action === 'defer') {
      return this.db.updateSlayerTask(id, { status: 'skipped' });
    }
    if (action === 'abandon') {
      return this.db.updateSlayerTask(id, { status: 'abandoned' });
    }
    const now = Date.now();
    const updated = this.db.updateSlayerTask(id, {
      status: 'completed',
      progressCount: existing.targetCount,
      completedAt: now,
    });
    if (updated) {
      const ev = this.progression.evaluate(
        {
          skillId: 'slayer',
          action: 'task_closed',
          repoId: existing.repoId,
          issueOrTodoRef: existing.sourceRef ?? existing.id,
          mergeSha: `slayer-${existing.id.slice(0, 8)}`,
          difficulty: existing.difficulty,
          issueAgeMinutes: 60,
        },
        { runStatus: 'completed', evidenceRef: `slayer:${existing.id}` },
      );
      if (ev.awarded && ev.event) {
        const persisted = this.db.recordXpEvent(ev.event, levelForXp);
        if (persisted.inserted) {
          this.db.appendEvent({
            kind: 'xp',
            level: 'info',
            payload: {
              ...ev.event,
              totalXp: persisted.totalXp,
              level: persisted.level,
              leveledUp: persisted.leveledUp,
            },
          });
        }
      }
    }
    return updated;
  }

  startClueTrail(input: { id?: string; title: string; tier: ClueTier }) {
    return this.clues.start({
      id: input.id ?? generateId(),
      title: input.title,
      tier: input.tier,
    });
  }

  advanceClueTrail(
    id: string,
    input: { note: string; verifiedRootCause?: string; approveFix?: boolean },
  ) {
    if (input.approveFix) {
      return this.clues.approveFix(id, input.note);
    }
    return this.clues.advance(id, {
      note: input.note,
      verifiedRootCause: input.verifiedRootCause,
    });
  }

  renderProgressionCardSvg(
    options: {
      handle?: string;
      theme?: SkillCardTheme;
      stealth?: boolean;
    } = {},
  ): string {
    const settings = this.configManager.readSettings();
    const skills = this.getSkillsProgress();
    const collection = this.getCollectionLog();
    return renderSkillCardSvg({
      handle: options.handle ?? 'engineer',
      skills,
      collectionUnlocked: collection.unlockedCount,
      collectionTotal: collection.totalSlots,
      ironmanMode: settings.ironmanMode,
      theme: options.theme ?? (settings.stealthMode ? 'stealth' : 'dark'),
      stealth: options.stealth ?? settings.stealthMode,
    });
  }

  // ---------------------------------------------------------------------------
  // Plugins, Settings & Themes
  // ---------------------------------------------------------------------------

  listPlugins(): ResolvedPluginView[] {
    const settings = this.configManager.readSettings();
    return this.plugins.getVisiblePlugins({
      stealth: settings.stealthMode,
      ironmanMode: settings.ironmanMode,
    });
  }

  updatePlugin(
    pluginId: string,
    patch: { enabled?: boolean; settings?: Record<string, unknown> },
  ): ResolvedPluginView | null {
    const existing = this.plugins.get(pluginId);
    if (!existing) return null;
    if (patch.enabled !== undefined) {
      this.plugins.setEnabled(pluginId, patch.enabled);
    }
    if (patch.settings) {
      this.plugins.updateSettings(pluginId, patch.settings);
    }
    const updated = this.plugins.get(pluginId)!;
    this.db.setPluginSettings(pluginId, updated.enabled, updated.settings);
    const settings = this.configManager.readSettings();
    settings.enabledPlugins[pluginId] = updated.enabled;
    this.configManager.writeSettings(settings);
    return this.listPlugins().find((p) => p.id === pluginId) ?? null;
  }

  getSettings(): GridstoneSettings {
    return this.configManager.readSettings();
  }

  updateSettings(patch: Partial<GridstoneSettings>): GridstoneSettings {
    const current = this.configManager.readSettings();
    const next: GridstoneSettings = {
      ...current,
      ...patch,
      notifications: {
        ...current.notifications,
        ...(patch.notifications ?? {}),
      },
      enabledPlugins: {
        ...current.enabledPlugins,
        ...(patch.enabledPlugins ?? {}),
      },
    };
    const saved = this.configManager.writeSettings(next);
    this.ironman.setMode(saved.ironmanMode);
    this.notifications.configure({ desktop: saved.notifications.desktop });
    return saved;
  }

  listThemes(): ThemeDefinition[] {
    const themes: ThemeDefinition[] = [...BUILTIN_THEMES];
    const customDir = path.join(this.homeDir, 'themes');
    if (fs.existsSync(customDir)) {
      try {
        for (const file of fs.readdirSync(customDir)) {
          if (!file.endsWith('.json')) continue;
          const raw = JSON.parse(fs.readFileSync(path.join(customDir, file), 'utf8'));
          const validated = validateCustomTheme(raw);
          if (validated.valid && validated.theme) {
            themes.push(validated.theme);
          }
        }
      } catch {
        // Ignore invalid custom theme directory entries.
      }
    }
    return themes;
  }

  // ---------------------------------------------------------------------------
  // Demo Seed Data (fictional repos + mock runtime)
  // ---------------------------------------------------------------------------

  seedDemoData(): { repos: RepoRecord[]; runs: RunRecord[]; bankPresets: BankPreset[] } {
    const existingRepos = this.db.listRepos(true);
    const hasDemoRepo = existingRepos.some(
      (r) => r.id === 'demo-acme-api' || r.id === 'demo-forge-web' || r.id === 'demo-vault-cli',
    );
    if (existingRepos.length > 0 || hasDemoRepo) {
      return {
        repos: this.db.listRepos(false),
        runs: this.db.listRuns({ limit: 50 }),
        bankPresets: this.db.listBankPresets(),
      };
    }

    const demoRoot = path.join(this.homeDir, 'demo-repos');
    const demoSpecs: Array<{
      name: string;
      defaultBranch: string;
      languages: string[];
      frameworks: string[];
      proposedCommands: Record<string, string[]>;
      uiGlobs: string[];
    }> = [
      {
        name: 'acme-api',
        defaultBranch: 'main',
        languages: ['TypeScript', 'SQL'],
        frameworks: ['Node', 'Hono'],
        proposedCommands: { test: ['pnpm', 'test'], lint: ['pnpm', 'lint'] },
        uiGlobs: [],
      },
      {
        name: 'forge-web',
        defaultBranch: 'main',
        languages: ['TypeScript', 'CSS'],
        frameworks: ['Vue 3', 'Vite'],
        proposedCommands: { test: ['pnpm', 'test'], build: ['pnpm', 'build'] },
        uiGlobs: ['**/*.{vue,css,ts}'],
      },
      {
        name: 'vault-cli',
        defaultBranch: 'main',
        languages: ['Rust'],
        frameworks: ['Tokio', 'Clap'],
        proposedCommands: { test: ['cargo', 'test'], lint: ['cargo', 'clippy'] },
        uiGlobs: [],
      },
    ];

    const repos: RepoRecord[] = [];
    for (const spec of demoSpecs) {
      const repoDir = path.join(demoRoot, spec.name);
      fs.mkdirSync(repoDir, { recursive: true });
      const repo = this.db.upsertRepo({
        id: `demo-${spec.name}`,
        name: spec.name,
        path: fs.realpathSync(repoDir),
        defaultBranch: spec.defaultBranch,
        stack: {
          languages: spec.languages,
          frameworks: spec.frameworks,
          defaultBranch: spec.defaultBranch,
          proposedCommands: spec.proposedCommands,
          uiGlobs: spec.uiGlobs,
          agentDocs: ['AGENTS.md'],
          designDocs: [],
          skills: [],
          toolchains: {},
          hasMakefile: false,
          makefileTargets: [],
          binHelpers: [],
          safetyRules: [],
          detectedAt: Date.now(),
        },
        configOverride: { runtime: 'mock', model: 'mock-fast' },
      });
      repos.push(repo);
    }

    const bankPresets: BankPreset[] = [
      this.saveBankPreset({
        id: 'demo-quick-api',
        name: 'API Quick Strike',
        description: 'Fast isolated fix with unit test verification',
        repoId: repos[0]!.id,
        runtime: 'mock',
        model: 'mock-fast',
        pipelinePresetId: 'quick-strike',
        skills: ['smithing', 'warding'],
        worktreeMode: 'git-worktree',
        ironmanMode: 'none',
        approvalMode: 'ask',
        budgetUsd: 2.5,
      }),
      this.saveBankPreset({
        id: 'demo-local-ironman',
        name: 'Local-Only Audit',
        description: 'Zero-egress root-cause investigation',
        repoId: repos[2]!.id,
        runtime: 'mock',
        model: 'mock-local',
        pipelinePresetId: 'clue-trail',
        skills: ['architecture', 'alchemy'],
        worktreeMode: 'branch-only',
        ironmanMode: 'standard',
        approvalMode: 'plan',
        budgetUsd: 0.0,
      }),
    ];

    const now = Date.now();
    const run1 = this.db.createRun({
      id: 'demo-run-001',
      repoId: repos[0]!.id,
      presetId: 'full-quest',
      title: 'Add rate-limit headers to /v1/tokens',
      prompt: 'Implement sliding-window rate limit headers and tests.',
      status: 'completed',
      ironmanMode: 'none',
      branch: 'feat/rate-limit-headers',
      worktreePath: repos[0]!.path,
      runtimeDefault: 'mock',
      modelDefault: 'mock-reasoning',
      budgetUsd: 5.0,
      planMarkdown:
        '## Plan\n- [x] Add token bucket counter\n- [x] Emit X-RateLimit headers\n- [x] Add integration tests',
      startedAt: now - 3_600_000,
      finishedAt: now - 3_000_000,
      createdAt: now - 3_600_000,
    });

    const run2 = this.db.createRun({
      id: 'demo-run-002',
      repoId: repos[1]!.id,
      presetId: 'full-quest',
      title: 'Refactor keyboard shortcut registry',
      prompt: 'Extract global shortcut bindings into composable module.',
      status: 'waiting_approval',
      ironmanMode: 'none',
      branch: 'feat/shortcut-registry',
      worktreePath: repos[1]!.path,
      runtimeDefault: 'mock',
      modelDefault: 'mock-fast',
      budgetUsd: 5.0,
      planMarkdown:
        '## Plan\n- [ ] Extract `useShortcuts` composable\n- [ ] Deduplicate Cmd+K handlers\n- [ ] Add focus-trap unit tests',
      startedAt: now - 900_000,
      createdAt: now - 900_000,
    });

    this.db.createStage({
      id: 'demo-stage-1',
      runId: run2.id,
      stageKey: 'plan',
      label: 'Plan',
      lane: 'default',
      status: 'completed',
      runtime: 'mock',
      model: 'mock-fast',
      turnsUsed: 2,
      costUsd: 0.12,
      startedAt: now - 890_000,
      finishedAt: now - 850_000,
    });
    this.db.createStage({
      id: 'demo-stage-2',
      runId: run2.id,
      stageKey: 'approve-plan',
      label: 'Plan Approval',
      lane: 'default',
      status: 'waiting_approval',
      runtime: 'mock',
      model: 'mock-fast',
      startedAt: now - 850_000,
    });

    this.db.createPermission({
      id: 'demo-perm-001',
      runId: run2.id,
      stageId: 'demo-stage-2',
      repoId: repos[1]!.id,
      category: 'plan_approval',
      title: 'Plan Approval (forge-web)',
      detail: {
        stageKey: 'approve-plan',
        summary: 'Approve refactor plan touching 3 files in src/composables/',
      },
    });

    this.db.recordCostEntry({
      runId: run1.id,
      stageId: null,
      repoId: repos[0]!.id,
      runtime: 'claude',
      model: 'claude-sonnet-4-5',
      inputTokens: 18500,
      outputTokens: 4200,
      cacheReadTokens: 8000,
      cacheWriteTokens: 0,
      costUsd: 0.1209,
      source: 'reported',
      pricingVersion: 'v1',
      ts: now - 86_400_000,
    });
    this.db.updateRun(run1.id, {
      totalCostUsd: 0.1209,
      totalInputTokens: 18500,
      totalOutputTokens: 4200,
    });
    this.db.recordCostEntry({
      runId: run2.id,
      stageId: 'demo-stage-1',
      repoId: repos[1]!.id,
      runtime: 'mock',
      model: 'mock-fast',
      inputTokens: 4200,
      outputTokens: 1100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0,
      source: 'local_free',
      pricingVersion: 'v1',
      ts: now - 850_000,
    });
    this.db.updateRun(run2.id, {
      totalCostUsd: 0,
      totalInputTokens: 4200,
      totalOutputTokens: 1100,
    });

    // Seed modest authentic skill XP
    this.db.setSkillXp('architecture', 1420, levelForXp(1420));
    this.db.setSkillXp('smithing', 2890, levelForXp(2890));
    this.db.setSkillXp('warding', 980, levelForXp(980));
    this.db.setSkillXp('slayer', 650, levelForXp(650));
    this.db.setSkillXp('alchemy', 1200, levelForXp(1200));
    this.db.setSkillXp('agility', 540, levelForXp(540));

    this.db.unlockCollectionItem(
      'first-stone-laid',
      { category: 'craftsmanship', name: 'First Stone Laid', rarity: 'common' },
      run1.id,
    );

    this.createSlayerTask({
      repoId: repos[0]!.id,
      title: 'Resolve flaky retry timeout test in tokens spec',
      sourceRef: 'gh#142',
      difficulty: 'medium',
      rewardXp: 650,
    });

    return {
      repos,
      runs: [this.db.getRun(run1.id) ?? run1, this.db.getRun(run2.id) ?? run2],
      bankPresets,
    };
  }

  async stopAll(): Promise<void> {
    const active = [...this.activeRuns.values()];
    for (const handle of active) {
      this.expireWaitersForRun(handle.runId, 'server shutdown');
    }
    for (const [permId, waiter] of [...this.pendingWaiters.entries()]) {
      this.pendingWaiters.delete(permId);
      waiter.cleanup?.();
      this.db.decidePermission(permId, 'expired', 'server shutdown', 'system');
      if (waiter.kind === 'gate' && waiter.resolveGate) {
        waiter.resolveGate({ decision: 'cancel', note: 'server shutdown' });
      } else if (waiter.kind === 'tool' && waiter.resolveTool) {
        waiter.resolveTool({
          requestId: waiter.requestId ?? permId,
          decision: 'deny',
          reason: 'server shutdown',
        });
      }
    }
    await Promise.allSettled(active.map((h) => h.runner.cancel('server shutdown')));
    await Promise.allSettled(active.map((h) => h.promise));
  }
}

import fs from 'node:fs';
import path from 'node:path';
import {
  ConfigManager,
  type IronmanMode,
  RUNTIME_IDS,
  type RepoRecord,
  type RuntimeId,
  StateDb,
  detectRepoStack,
} from '@gridstone/core';
import { getBuiltinPreset, parsePipeline, validatePipeline } from '@gridstone/pipeline';
import { IronmanViolationError, assertIronmanAllowed } from '@gridstone/runtimes';
import { getBooleanFlag, getStringFlag } from '../utils/args.js';
import {
  extractSessionCookie,
  isProcessAlive,
  readDaemonLock,
  resolveHomeDir,
} from '../utils/daemon.js';
import type { CliIo } from '../utils/format.js';
import { createStyler } from '../utils/format.js';

function isRuntimeId(value: string): value is RuntimeId {
  return (RUNTIME_IDS as readonly string[]).includes(value);
}

function parseIronmanFlag(flags: Map<string, string | boolean>): IronmanMode {
  const raw = flags.get('ironman');
  if (raw === undefined || raw === false) {
    return 'none';
  }
  if (raw === true || raw === 'standard') {
    return 'standard';
  }
  if (raw === 'hardcore') {
    return 'hardcore';
  }
  if (raw === 'none') {
    return 'none';
  }
  throw new Error(`Invalid --ironman value "${String(raw)}". Expected standard | hardcore | none.`);
}

function findRepo(db: StateDb, repoQuery: string): RepoRecord | null {
  const byId = db.getRepo(repoQuery);
  if (byId) {
    return byId;
  }

  const all = db.listRepos(true);
  const byName = all.find((r) => r.name.toLowerCase() === repoQuery.toLowerCase());
  if (byName) {
    return byName;
  }

  if (fs.existsSync(repoQuery)) {
    const real = fs.realpathSync(repoQuery);
    return db.getRepoByPath(real);
  }
  return null;
}

export async function runPipelineCommand(
  positionals: readonly string[],
  flags: Map<string, string | boolean>,
  io: CliIo,
): Promise<number> {
  const s = createStyler(io.isTty);
  const repoQuery = positionals[0];
  if (!repoQuery) {
    io.stderr(
      'error: usage: gridstone run <repo> --preset <id> --prompt "..." [--runtime <id>] [--model <m>] [--ironman] [--dry-run]\n',
    );
    return 1;
  }

  const presetId = getStringFlag(flags, 'preset') ?? 'full-quest';
  const prompt = getStringFlag(flags, 'prompt') ?? '';
  const dryRun = getBooleanFlag(flags, 'dry-run', false);
  const runtimeOverride = getStringFlag(flags, 'runtime');
  const modelOverride = getStringFlag(flags, 'model');
  const homeDir = resolveHomeDir(getStringFlag(flags, 'home'));

  if (!prompt.trim() && !dryRun) {
    io.stderr('error: --prompt "..." is required unless --dry-run is specified.\n');
    return 1;
  }

  let ironmanMode: IronmanMode;
  try {
    ironmanMode = parseIronmanFlag(flags);
  } catch (err) {
    io.stderr(`error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }

  const config = new ConfigManager({ homeDir });
  const settings = config.readSettings();
  if (ironmanMode === 'none' && settings.ironmanMode !== 'none') {
    ironmanMode = settings.ironmanMode;
  }

  const dbPath = path.join(homeDir, 'state.db');
  const db = new StateDb(dbPath);
  try {
    const repo = findRepo(db, repoQuery);
    let repoPath = repo?.path;
    let repoName = repo?.name;

    if (!repo && dryRun && fs.existsSync(repoQuery)) {
      repoPath = fs.realpathSync(repoQuery);
      repoName = path.basename(repoPath);
    }

    if (!repoPath || !repoName) {
      io.stderr(
        `error: repository "${repoQuery}" not found. Register it first with "gridstone add <path>".\n`,
      );
      return 1;
    }

    const reposConfig = config.readReposConfig();
    const globalEntry = reposConfig.repos.find(
      (r) => r.path === repoPath || (repo && r.id === repo.id),
    );
    const stack = repo?.stack ?? detectRepoStack(repoPath);
    const effective = config.resolveEffectiveRepoConfig(repoPath, {
      globalEntry,
      stackProfile: stack,
      trustedLocalHash: repo?.trustedLocalHash ?? null,
      defaults: reposConfig.defaults,
      runOverride: {
        runtime: runtimeOverride && isRuntimeId(runtimeOverride) ? runtimeOverride : undefined,
        model: modelOverride,
        preset: presetId,
      },
    });

    if (runtimeOverride && !isRuntimeId(runtimeOverride)) {
      io.stderr(`error: unknown runtime "${runtimeOverride}". Valid: ${RUNTIME_IDS.join(', ')}.\n`);
      return 1;
    }

    const runtime: RuntimeId = effective.runtime;
    const model = effective.model;

    // Resolve preset from built-in or DB
    const builtinPreset = getBuiltinPreset(presetId);
    const dbPreset = builtinPreset ? undefined : db.getPreset(presetId);
    if (!builtinPreset && !dbPreset) {
      io.stderr(
        `error: unknown preset "${presetId}". Run "gridstone presets list" to see available presets.\n`,
      );
      return 1;
    }

    const validated = builtinPreset
      ? validatePipeline(builtinPreset)
      : parsePipeline(dbPreset!.definitionYaml, 'auto');

    // Enforce Ironman Mode runtime rules
    if (ironmanMode !== 'none') {
      try {
        assertIronmanAllowed(runtime, { ironmanMode: true, model: model ?? undefined });
        for (const stage of validated.ordered) {
          if (stage.runtime && stage.runtime !== '${run.runtime}') {
            const stageModel =
              stage.model && stage.model !== '${run.model}' ? stage.model : (model ?? undefined);
            assertIronmanAllowed(stage.runtime, { ironmanMode: true, model: stageModel });
          }
        }
      } catch (err) {
        const message =
          err instanceof IronmanViolationError
            ? err.message
            : err instanceof Error
              ? err.message
              : String(err);
        io.stderr(`error: Ironman validation failed: ${message}\n`);
        return 1;
      }
    }

    if (dryRun) {
      io.stdout(
        `\n${s.bold(s.gold('Gridstone Dry Run'))} — ${validated.definition.name} (${validated.definition.id})\n`,
      );
      io.stdout(`  Repo:      ${repoName} ${s.dim(`(${repoPath})`)}\n`);
      io.stdout(`  Runtime:   ${runtime}${model ? ` (${model})` : ''}\n`);
      io.stdout(`  Ironman:   ${ironmanMode}\n`);
      io.stdout(
        `  Stages:    ${validated.ordered.length} across ${validated.levels.length} DAG levels\n\n`,
      );
      for (let i = 0; i < validated.levels.length; i += 1) {
        const level = validated.levels[i]!;
        const names = level.map((st) => `${st.id} [${st.kind}]`).join(', ');
        io.stdout(`  Level ${i + 1}:   ${names}\n`);
      }
      io.stdout(`\n${s.green('●')} DAG and Ironman checks passed.\n`);
      return 0;
    }

    if (!repo) {
      io.stderr(`error: repository "${repoQuery}" must be registered before launching a run.\n`);
      return 1;
    }

    const lock = readDaemonLock(homeDir);
    if (!lock || !isProcessAlive(lock.pid)) {
      io.stderr(
        'error: no running Gridstone daemon found. Run "gridstone start" first, or pass --dry-run to validate locally.\n',
      );
      return 1;
    }

    let cookie: string | null = null;
    try {
      const authRes = await fetch(`${lock.url}/auth/local`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: lock.url,
        },
        body: JSON.stringify({ token: lock.token }),
      });
      if (!authRes.ok) {
        const body = await authRes.text().catch(() => '');
        io.stderr(
          `error: daemon authentication failed (HTTP ${authRes.status})${body ? `: ${body}` : ''}\n`,
        );
        return 1;
      }
      cookie = extractSessionCookie(authRes);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      io.stderr(`error: failed to reach daemon at ${lock.url}: ${message}\n`);
      return 1;
    }

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      origin: lock.url,
    };
    if (cookie) {
      headers.cookie = cookie;
    } else {
      headers.authorization = `Bearer ${lock.token}`;
    }

    let response: Response;
    try {
      response = await fetch(`${lock.url}/api/runs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          repoId: repo.id,
          presetId: validated.definition.id,
          prompt: prompt.trim(),
          runtime,
          ...(model ? { model } : {}),
          ironmanMode,
          ...(effective.budgetUsd !== undefined ? { budgetUsd: effective.budgetUsd } : {}),
        }),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      io.stderr(`error: failed to submit run to daemon: ${message}\n`);
      return 1;
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      io.stderr(`error: run launch failed (HTTP ${response.status})${body ? `: ${body}` : ''}\n`);
      return 1;
    }

    const payload = (await response.json()) as { run?: { id: string } };
    const runId = payload.run?.id;
    if (!runId) {
      io.stderr('error: daemon did not return a created run id.\n');
      return 1;
    }

    io.stdout(`${s.green('●')} Launched run ${s.bold(runId)}\n`);
    io.stdout(`  Repo:    ${repo.name}\n`);
    io.stdout(`  Preset:  ${validated.definition.id}\n`);
    io.stdout(`  Runtime: ${runtime}${model ? ` (${model})` : ''}\n`);
    io.stdout(`  Ironman: ${ironmanMode}\n`);
    return 0;
  } finally {
    db.close();
  }
}

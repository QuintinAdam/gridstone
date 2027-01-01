import fs from 'node:fs';
import path from 'node:path';
import type { BuiltinPresetId } from '@gridstone/core';
import { StateDb } from '@gridstone/core';
import {
  computePipelineHash,
  exportPresetYaml,
  getBuiltinPreset,
  listBuiltinPresets,
  parsePipeline,
  serializePipelineYaml,
} from '@gridstone/pipeline';
import { getStringFlag } from '../utils/args.js';
import { resolveHomeDir } from '../utils/daemon.js';
import type { CliIo } from '../utils/format.js';
import { createStyler, formatTable } from '../utils/format.js';

export async function runPresetsCommand(
  positionals: readonly string[],
  flags: Map<string, string | boolean>,
  io: CliIo,
): Promise<number> {
  const subcommand = positionals[0] ?? 'list';
  const homeDir = resolveHomeDir(getStringFlag(flags, 'home'));
  const dbPath = path.join(homeDir, 'state.db');
  const s = createStyler(io.isTty);

  if (subcommand === 'list') {
    const builtins = listBuiltinPresets();
    let customPresets: ReturnType<StateDb['listPresets']> = [];
    if (fs.existsSync(dbPath)) {
      const db = new StateDb(dbPath);
      try {
        customPresets = db.listPresets();
      } finally {
        db.close();
      }
    }

    const rows: string[][] = [];
    const seen = new Set<string>();
    for (const preset of builtins) {
      seen.add(preset.id);
      rows.push([
        s.bold(preset.id),
        preset.name,
        'builtin',
        String(preset.stages.length),
        preset.description ?? '',
      ]);
    }
    for (const preset of customPresets) {
      if (seen.has(preset.id)) {
        continue;
      }
      let stageCount = '-';
      try {
        stageCount = String(parsePipeline(preset.definitionYaml, 'auto').definition.stages.length);
      } catch {
        stageCount = '?';
      }
      rows.push([s.bold(preset.id), preset.name, preset.source, stageCount, preset.description]);
    }

    io.stdout(`${formatTable(['ID', 'NAME', 'SOURCE', 'STAGES', 'DESCRIPTION'], rows)}\n`);
    return 0;
  }

  if (subcommand === 'export') {
    const presetId = positionals[1];
    if (!presetId) {
      io.stderr('error: usage: gridstone presets export <id> [--out file.yml]\n');
      return 1;
    }

    let yamlText: string | null = null;
    const builtin = getBuiltinPreset(presetId);
    if (builtin) {
      yamlText = exportPresetYaml(presetId as BuiltinPresetId);
    } else if (fs.existsSync(dbPath)) {
      const db = new StateDb(dbPath);
      try {
        const row = db.getPreset(presetId);
        if (row) {
          yamlText = row.definitionYaml;
        }
      } finally {
        db.close();
      }
    }

    if (!yamlText) {
      io.stderr(
        `error: unknown preset "${presetId}". Run "gridstone presets list" to inspect available presets.\n`,
      );
      return 1;
    }

    const outFile = getStringFlag(flags, 'out');
    if (outFile) {
      const resolvedOut = path.resolve(outFile);
      fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
      fs.writeFileSync(resolvedOut, yamlText, 'utf8');
      io.stdout(`Exported preset "${presetId}" to ${resolvedOut}\n`);
    } else {
      io.stdout(yamlText);
      if (!yamlText.endsWith('\n')) {
        io.stdout('\n');
      }
    }
    return 0;
  }

  if (subcommand === 'import') {
    const filePath = positionals[1];
    if (!filePath) {
      io.stderr('error: usage: gridstone presets import <file.yml>\n');
      return 1;
    }
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      io.stderr(`error: preset file not found: ${resolved}\n`);
      return 1;
    }

    const raw = fs.readFileSync(resolved, 'utf8');
    let validated: ReturnType<typeof parsePipeline>;
    try {
      validated = parsePipeline(raw, 'auto');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      io.stderr(`error: invalid preset definition: ${message}\n`);
      return 1;
    }

    const definition = validated.definition;
    if (getBuiltinPreset(definition.id)) {
      io.stderr(
        `error: cannot overwrite built-in preset "${definition.id}". Use a custom preset id instead.\n`,
      );
      return 1;
    }
    const hash = computePipelineHash(definition);
    const yamlText = serializePipelineYaml(definition);

    const db = new StateDb(dbPath);
    try {
      db.upsertPreset({
        id: definition.id,
        name: definition.name,
        description: definition.description ?? '',
        source: 'global',
        repoId: null,
        definitionYaml: yamlText,
        definitionHash: hash,
      });
    } finally {
      db.close();
    }

    io.stdout(
      `${s.green('●')} Imported preset ${s.bold(definition.id)} (${definition.stages.length} stages, hash ${hash.slice(0, 12)}...)\n`,
    );
    return 0;
  }

  io.stderr(
    `error: unknown presets subcommand "${subcommand}". Expected: list | export | import.\n`,
  );
  return 1;
}

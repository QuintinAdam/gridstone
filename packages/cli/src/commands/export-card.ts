import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigManager, StateDb } from '@gridstone/core';
import {
  type SkillCardTheme,
  buildSkillProgress,
  renderSkillCardSvg,
} from '@gridstone/progression';
import { getBooleanFlag, getStringFlag } from '../utils/args.js';
import { resolveHomeDir } from '../utils/daemon.js';
import type { CliIo } from '../utils/format.js';
import { createStyler, formatBytes } from '../utils/format.js';

function defaultHandle(): string {
  try {
    return os.userInfo().username || 'engineer';
  } catch {
    return process.env.USER || 'engineer';
  }
}

export async function runExportCardCommand(
  flags: Map<string, string | boolean>,
  io: CliIo,
): Promise<number> {
  const s = createStyler(io.isTty);
  const outPath = path.resolve(getStringFlag(flags, 'out') ?? 'card.svg');
  const stealth = getBooleanFlag(flags, 'stealth', false);
  const rawTheme = getStringFlag(flags, 'theme') ?? (stealth ? 'stealth' : 'dark');
  const handle = getStringFlag(flags, 'handle') ?? defaultHandle();
  const homeDir = resolveHomeDir(getStringFlag(flags, 'home'));

  if (rawTheme !== 'dark' && rawTheme !== 'light' && rawTheme !== 'stealth') {
    io.stderr(`error: invalid --theme "${rawTheme}". Expected dark | light | stealth.\n`);
    return 1;
  }
  const theme: SkillCardTheme = stealth ? 'stealth' : rawTheme;

  const config = new ConfigManager({ homeDir });
  const settings = config.readSettings();
  const dbPath = path.join(homeDir, 'state.db');

  let svg: string;
  if (fs.existsSync(dbPath)) {
    const db = new StateDb(dbPath);
    try {
      const skillRows = db.listSkillsXp();
      const skills = skillRows.map((row) => buildSkillProgress(row.skillId, row.xp, row.updatedAt));
      const collectionRows = db.listCollectionLog();
      const collectionUnlocked = collectionRows.filter((item) => item.unlockCount > 0).length;

      svg = renderSkillCardSvg({
        handle,
        skills,
        collectionUnlocked,
        ironmanMode: settings.ironmanMode,
        theme,
        stealth,
      });
    } finally {
      db.close();
    }
  } else {
    svg = renderSkillCardSvg({
      handle,
      skills: [],
      collectionUnlocked: 0,
      ironmanMode: settings.ironmanMode,
      theme,
      stealth,
    });
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, svg, 'utf8');
  const byteSize = Buffer.byteLength(svg, 'utf8');
  io.stdout(
    `${s.green('●')} Wrote ${s.bold(outPath)} (${formatBytes(byteSize)}, ${byteSize} bytes)\n`,
  );
  return 0;
}

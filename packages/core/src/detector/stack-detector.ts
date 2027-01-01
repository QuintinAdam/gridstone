import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { expandTilde } from '../security/paths.js';
import type { DiscoveredSkill, StackProfile } from '../types/domain.js';

const MAX_READ_BYTES = 64 * 1024;
const MAX_PACKAGE_JSON_BYTES = 512 * 1024;
const MAX_MAKEFILE_TARGETS = 50;
const MAX_BIN_HELPERS = 50;
const MAX_SKILLS = 100;

function statSafe(filePath: string): fs.Stats | null {
  try {
    return fs.statSync(filePath);
  } catch {
    return null;
  }
}

function fileExists(filePath: string): boolean {
  return statSafe(filePath)?.isFile() ?? false;
}

function dirExists(filePath: string): boolean {
  return statSafe(filePath)?.isDirectory() ?? false;
}

function readBounded(filePath: string, maxBytes = MAX_READ_BYTES): string | null {
  const st = statSafe(filePath);
  if (!st || !st.isFile()) {
    return null;
  }
  const size = Math.min(st.size, maxBytes);
  if (size <= 0) {
    return '';
  }
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(size);
    const bytesRead = fs.readSync(fd, buffer, 0, size, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function readDirNames(dirPath: string): string[] {
  try {
    return fs.readdirSync(dirPath);
  } catch {
    return [];
  }
}

function resolveCommonGitDir(gitDir: string): string {
  const commonDirContent = readBounded(path.join(gitDir, 'commondir'), 1024)?.trim();
  if (commonDirContent) {
    return path.resolve(gitDir, commonDirContent);
  }
  return gitDir;
}

function stripHashComments(content: string): string {
  return content
    .split(/\r?\n/)
    .map((line) => {
      let quote: '"' | "'" | null = null;
      let escaped = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === '\\' && quote === '"') {
          escaped = true;
          continue;
        }
        if (quote) {
          if (ch === quote) {
            quote = null;
          }
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '#') {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join('\n');
}

function detectDefaultBranch(repoPath: string): string {
  const gitEntry = path.join(repoPath, '.git');
  const st = statSafe(gitEntry);
  if (!st) {
    return 'main';
  }

  let gitDir = gitEntry;
  if (st.isFile()) {
    // Worktree pointer file: "gitdir: /path/to/gitdir"
    const content = readBounded(gitEntry, 4096);
    const match = content?.match(/^gitdir:\s*(.+)$/m);
    if (match?.[1]) {
      gitDir = path.resolve(repoPath, match[1].trim());
    }
  }

  const commonDir = resolveCommonGitDir(gitDir);
  for (const baseDir of commonDir === gitDir ? [gitDir] : [gitDir, commonDir]) {
    const originHead = readBounded(path.join(baseDir, 'refs', 'remotes', 'origin', 'HEAD'), 1024);
    if (originHead) {
      const m = originHead.match(/ref:\s*refs\/remotes\/origin\/(\S+)/);
      if (m?.[1]) {
        return m[1];
      }
    }
  }

  const head = readBounded(path.join(gitDir, 'HEAD'), 1024);
  if (head) {
    const m = head.match(/ref:\s*refs\/heads\/(\S+)/);
    if (m?.[1]) {
      return m[1];
    }
  }

  if (fileExists(path.join(commonDir, 'refs', 'heads', 'main'))) {
    return 'main';
  }
  if (fileExists(path.join(commonDir, 'refs', 'heads', 'master'))) {
    return 'master';
  }

  const packedRefs = readBounded(path.join(commonDir, 'packed-refs'), 128 * 1024);
  if (packedRefs) {
    if (/^[0-9a-f]+\s+refs\/remotes\/origin\/main$/m.test(packedRefs)) {
      return 'main';
    }
    if (/^[0-9a-f]+\s+refs\/remotes\/origin\/master$/m.test(packedRefs)) {
      return 'master';
    }
    if (/^[0-9a-f]+\s+refs\/heads\/main$/m.test(packedRefs)) {
      return 'main';
    }
    if (/^[0-9a-f]+\s+refs\/heads\/master$/m.test(packedRefs)) {
      return 'master';
    }
  }

  return 'main';
}

function parseMakefileTargets(content: string): string[] {
  const targets = new Set<string>();
  const skip = new Set([
    '.PHONY',
    '.DEFAULT',
    '.SUFFIXES',
    '.PRECIOUS',
    '.SILENT',
    '.EXPORT_ALL_VARIABLES',
  ]);

  for (const rawLine of content.split(/\r?\n/)) {
    if (targets.size >= MAX_MAKEFILE_TARGETS) {
      break;
    }
    const line = rawLine.trimEnd();
    if (!line || line.startsWith('\t') || line.startsWith('#') || line.startsWith(' ')) {
      continue;
    }
    const match = /^([A-Za-z0-9_.-]+)\s*:(?![=:])/.exec(line);
    const target = match?.[1];
    if (!target || skip.has(target) || target.startsWith('%')) {
      continue;
    }
    targets.add(target);
  }
  return [...targets];
}

function parseJustfileTargets(content: string): string[] {
  const targets = new Set<string>();
  for (const rawLine of content.split(/\r?\n/)) {
    if (targets.size >= MAX_MAKEFILE_TARGETS) {
      break;
    }
    if (
      !rawLine ||
      rawLine.startsWith(' ') ||
      rawLine.startsWith('\t') ||
      rawLine.startsWith('#')
    ) {
      continue;
    }
    const match = /^([A-Za-z][A-Za-z0-9_-]*)(?:\s+[^:]*)?:(?!=)/.exec(rawLine);
    if (match?.[1]) {
      targets.add(match[1]);
    }
  }
  return [...targets];
}

function parseMiseTools(content: string, toolchains: Record<string, string>): void {
  let inTools = false;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    if (line.startsWith('[')) {
      inTools = line === '[tools]';
      continue;
    }
    if (!inTools) {
      continue;
    }
    const match = /^([A-Za-z0-9_-]+)\s*=\s*["']?([^"'\s#]+)["']?/.exec(line);
    if (match?.[1] && match[2]) {
      toolchains[match[1]] = match[2];
    }
  }
}

function parseToolVersions(content: string, toolchains: Record<string, string>): void {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) {
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts[0] && parts[1]) {
      toolchains[parts[0]] = parts[1];
    }
  }
}

function parseSkillFrontmatter(
  content: string,
  fallbackName: string,
): { name: string; description: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (match?.[1]) {
    try {
      const parsed = parseYaml(match[1]) as unknown;
      if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        const name =
          typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : fallbackName;
        const description = typeof obj.description === 'string' ? obj.description.trim() : '';
        return { name, description };
      }
    } catch {
      // Fall through to simple regex fallback.
    }
  }
  return { name: fallbackName, description: '' };
}

function discoverSkills(repoPath: string): DiscoveredSkill[] {
  const skills: DiscoveredSkill[] = [];
  const roots = ['.agents/skills', '.claude/skills'];

  for (const relRoot of roots) {
    const absRoot = path.join(repoPath, relRoot);
    if (!dirExists(absRoot)) {
      continue;
    }
    for (const entry of readDirNames(absRoot)) {
      if (skills.length >= MAX_SKILLS) {
        return skills;
      }
      const skillFile = path.join(absRoot, entry, 'SKILL.md');
      const content = readBounded(skillFile, 16 * 1024);
      if (content === null) {
        continue;
      }
      const { name, description } = parseSkillFrontmatter(content, entry);
      skills.push({
        name,
        description,
        path: path.posix.join(relRoot, entry, 'SKILL.md'),
      });
    }
  }

  return skills;
}

function detectBinHelpers(repoPath: string): string[] {
  const binDir = path.join(repoPath, 'bin');
  if (!dirExists(binDir)) {
    return [];
  }
  const helpers: string[] = [];
  for (const entry of readDirNames(binDir).sort()) {
    if (helpers.length >= MAX_BIN_HELPERS) {
      break;
    }
    const fullPath = path.join(binDir, entry);
    const st = statSafe(fullPath);
    if (st?.isFile() && (st.mode & 0o111) !== 0) {
      helpers.push(`bin/${entry}`);
    }
  }
  return helpers;
}

function setProposedCommand(
  proposed: Record<string, string[]>,
  key: string,
  stack: string,
  argv: string[],
): void {
  if (!proposed[key]) {
    proposed[key] = argv;
  } else {
    proposed[`${key}:${stack}`] = argv;
  }
}

function addScriptCommand(
  proposed: Record<string, string[]>,
  key: string,
  pm: string,
  scriptName: string,
): void {
  if (proposed[key]) {
    return;
  }
  if (pm === 'npm') {
    proposed[key] = ['npm', 'run', scriptName];
  } else if (pm === 'pnpm') {
    proposed[key] = ['pnpm', scriptName];
  } else if (pm === 'yarn') {
    proposed[key] = ['yarn', scriptName];
  } else if (pm === 'bun') {
    proposed[key] = ['bun', 'run', scriptName];
  } else {
    proposed[key] = ['npm', 'run', scriptName];
  }
}

/**
 * Fast, read-only repository stack auto-detector.
 * Uses only `stat`, `readdir`, and bounded file reads (<= 64 KB, 512 KB for `package.json`).
 * Executes zero subprocesses.
 */
export function detectRepoStack(rawRepoPath: string): StackProfile {
  const repoPath = expandTilde(rawRepoPath);
  const languages = new Set<string>();
  const frameworks = new Set<string>();
  const proposedCommands: Record<string, string[]> = {};
  const uiGlobs = new Set<string>();
  const agentDocs: string[] = [];
  const designDocs: string[] = [];
  const toolchains: Record<string, string> = {};
  const safetyRules: string[] = [];
  const monorepo = new Set<string>();
  let packageManager: string | undefined;
  let hasMakefile = false;
  let makefileTargets: string[] = [];
  let hasJustfile = false;
  let justfileTargets: string[] = [];

  const rootEntries = readDirNames(repoPath);
  const rootSet = new Set(rootEntries);

  if (rootSet.has('pnpm-workspace.yaml')) monorepo.add('pnpm-workspace');
  if (rootSet.has('turbo.json')) monorepo.add('turborepo');
  if (rootSet.has('nx.json')) monorepo.add('nx');
  if (rootSet.has('lerna.json')) monorepo.add('lerna');
  if (rootSet.has('go.work')) monorepo.add('go-workspace');

  // ---------------------------------------------------------------------------
  // JS / TS
  // ---------------------------------------------------------------------------
  const pkgJsonContent = readBounded(path.join(repoPath, 'package.json'), MAX_PACKAGE_JSON_BYTES);
  if (pkgJsonContent !== null) {
    languages.add('javascript');
    if (rootSet.has('tsconfig.json')) {
      languages.add('typescript');
    }

    if (rootSet.has('pnpm-lock.yaml') || rootSet.has('pnpm-workspace.yaml')) {
      packageManager = 'pnpm';
    } else if (rootSet.has('bun.lockb') || rootSet.has('bun.lock')) {
      packageManager = 'bun';
    } else if (rootSet.has('yarn.lock')) {
      packageManager = 'yarn';
    } else if (rootSet.has('package-lock.json')) {
      packageManager = 'npm';
    } else {
      packageManager = 'npm';
    }

    try {
      const pkg = JSON.parse(pkgJsonContent) as Record<string, unknown>;
      if (pkg.workspaces) {
        monorepo.add('npm-workspaces');
      }
      if (typeof pkg.packageManager === 'string') {
        const pmPrefix = pkg.packageManager.split('@')[0];
        if (
          pmPrefix === 'pnpm' ||
          pmPrefix === 'yarn' ||
          pmPrefix === 'bun' ||
          pmPrefix === 'npm'
        ) {
          packageManager = pmPrefix;
        }
      }

      const deps: Record<string, unknown> = {
        ...((pkg.dependencies && typeof pkg.dependencies === 'object'
          ? pkg.dependencies
          : {}) as Record<string, unknown>),
        ...((pkg.devDependencies && typeof pkg.devDependencies === 'object'
          ? pkg.devDependencies
          : {}) as Record<string, unknown>),
      };

      if ('typescript' in deps) {
        languages.add('typescript');
      }

      const frameworkChecks: ReadonlyArray<[string, string]> = [
        ['vue', 'vue'],
        ['nuxt', 'nuxt'],
        ['react', 'react'],
        ['next', 'next'],
        ['svelte', 'svelte'],
        ['astro', 'astro'],
        ['hono', 'hono'],
        ['express', 'express'],
        ['fastify', 'fastify'],
        ['vite', 'vite'],
        ['vitest', 'vitest'],
        ['@playwright/test', 'playwright'],
        ['tailwindcss', 'tailwindcss'],
      ];
      for (const [dep, label] of frameworkChecks) {
        if (dep in deps) {
          frameworks.add(label);
        }
      }

      if ('vue' in deps || 'nuxt' in deps) {
        uiGlobs.add('**/*.vue');
      }
      if ('react' in deps || 'next' in deps) {
        uiGlobs.add('**/*.tsx');
        uiGlobs.add('**/*.jsx');
      }
      if ('svelte' in deps) {
        uiGlobs.add('**/*.svelte');
      }
      if ('tailwindcss' in deps || dirExists(path.join(repoPath, 'src', 'styles'))) {
        uiGlobs.add('**/*.css');
      }

      const scripts =
        pkg.scripts && typeof pkg.scripts === 'object'
          ? (pkg.scripts as Record<string, unknown>)
          : {};
      const scriptKeys = ['test', 'lint', 'typecheck', 'build', 'format', 'check', 'dev'] as const;
      for (const key of scriptKeys) {
        if (typeof scripts[key] === 'string') {
          addScriptCommand(proposedCommands, key, packageManager, key);
        }
      }
    } catch {
      // Ignore malformed package.json during read-only detection.
    }
  }

  // ---------------------------------------------------------------------------
  // Ruby / Rails
  // ---------------------------------------------------------------------------
  const gemfileContent = readBounded(path.join(repoPath, 'Gemfile'));
  if (gemfileContent !== null) {
    const cleanGemfile = stripHashComments(gemfileContent);
    languages.add('ruby');
    const hasBinRails = fileExists(path.join(repoPath, 'bin', 'rails'));
    const hasBinRspec = fileExists(path.join(repoPath, 'bin', 'rspec'));
    const hasBinRubocop = fileExists(path.join(repoPath, 'bin', 'rubocop'));

    if (/['"]rails['"]/.test(cleanGemfile) || hasBinRails) {
      frameworks.add('rails');
      uiGlobs.add('app/views/**/*');
      uiGlobs.add('app/assets/**/*');
    }
    if (/['"]rspec(?:-rails)?['"]/.test(cleanGemfile) || hasBinRspec) {
      frameworks.add('rspec');
      setProposedCommand(
        proposedCommands,
        'test',
        'ruby',
        hasBinRspec ? ['bin/rspec'] : ['bundle', 'exec', 'rspec'],
      );
    } else if (hasBinRails) {
      setProposedCommand(proposedCommands, 'test', 'ruby', ['bin/rails', 'test']);
    }
    if (/['"]rubocop['"]/.test(cleanGemfile) || hasBinRubocop) {
      frameworks.add('rubocop');
      setProposedCommand(
        proposedCommands,
        'lint',
        'ruby',
        hasBinRubocop ? ['bin/rubocop'] : ['bundle', 'exec', 'rubocop'],
      );
    }
    if (/['"]sidekiq['"]/.test(cleanGemfile)) {
      frameworks.add('sidekiq');
    }
  }

  // ---------------------------------------------------------------------------
  // Rust
  // ---------------------------------------------------------------------------
  const cargoTomlContent = readBounded(path.join(repoPath, 'Cargo.toml'));
  if (cargoTomlContent !== null) {
    const cleanCargo = stripHashComments(cargoTomlContent);
    if (/^\s*\[workspace\]/m.test(cleanCargo)) {
      monorepo.add('cargo-workspace');
    }
    languages.add('rust');
    setProposedCommand(proposedCommands, 'test', 'rust', ['cargo', 'test']);
    setProposedCommand(proposedCommands, 'build', 'rust', ['cargo', 'build']);
    setProposedCommand(proposedCommands, 'lint', 'rust', ['cargo', 'clippy']);
    setProposedCommand(proposedCommands, 'format', 'rust', ['cargo', 'fmt', '--check']);
  }

  // ---------------------------------------------------------------------------
  // Python
  // ---------------------------------------------------------------------------
  const pyprojectContent = readBounded(path.join(repoPath, 'pyproject.toml'));
  const hasRuffToml = rootSet.has('ruff.toml') || rootSet.has('.ruff.toml');
  const hasPytestIni = rootSet.has('pytest.ini');
  if (pyprojectContent !== null || hasRuffToml || hasPytestIni) {
    languages.add('python');
    const hasUv = rootSet.has('uv.lock');
    const hasPoetry = rootSet.has('poetry.lock');
    const runner = hasUv ? ['uv', 'run'] : hasPoetry ? ['poetry', 'run'] : [];
    if (!packageManager) {
      if (hasUv) {
        packageManager = 'uv';
      } else if (hasPoetry) {
        packageManager = 'poetry';
      }
    }

    const lowerPy = stripHashComments(pyprojectContent ?? '').toLowerCase();
    if (lowerPy.includes('fastapi')) {
      frameworks.add('fastapi');
    }
    if (lowerPy.includes('django')) {
      frameworks.add('django');
    }
    if (lowerPy.includes('flask')) {
      frameworks.add('flask');
    }
    if (lowerPy.includes('pytest') || hasPytestIni) {
      frameworks.add('pytest');
      setProposedCommand(proposedCommands, 'test', 'python', [...runner, 'pytest']);
    }
    if (lowerPy.includes('ruff') || hasRuffToml) {
      frameworks.add('ruff');
      setProposedCommand(proposedCommands, 'lint', 'python', [...runner, 'ruff', 'check', '.']);
      setProposedCommand(proposedCommands, 'format', 'python', [
        ...runner,
        'ruff',
        'format',
        '--check',
        '.',
      ]);
    }
    if (lowerPy.includes('mypy')) {
      setProposedCommand(proposedCommands, 'typecheck', 'python', [...runner, 'mypy', '.']);
    }
  }

  // ---------------------------------------------------------------------------
  // Go
  // ---------------------------------------------------------------------------
  if (rootSet.has('go.mod') || rootSet.has('go.work')) {
    languages.add('go');
    setProposedCommand(proposedCommands, 'test', 'go', ['go', 'test', './...']);
    setProposedCommand(proposedCommands, 'build', 'go', ['go', 'build', './...']);
    if (rootSet.has('.golangci.yml') || rootSet.has('.golangci.yaml')) {
      frameworks.add('golangci-lint');
      setProposedCommand(proposedCommands, 'lint', 'go', ['golangci-lint', 'run']);
    } else {
      setProposedCommand(proposedCommands, 'lint', 'go', ['go', 'vet', './...']);
    }
  }

  // ---------------------------------------------------------------------------
  // Terraform / IaC
  // ---------------------------------------------------------------------------
  const hasTfFiles =
    rootEntries.some((name) => name.endsWith('.tf')) ||
    rootSet.has('.terraform.lock.hcl') ||
    rootSet.has('terragrunt.hcl');
  if (hasTfFiles) {
    languages.add('terraform');
    frameworks.add(rootSet.has('terragrunt.hcl') ? 'terragrunt' : 'terraform');
    setProposedCommand(proposedCommands, 'validate', 'terraform', ['terraform', 'validate']);
    setProposedCommand(proposedCommands, 'format', 'terraform', ['terraform', 'fmt', '-check']);
    safetyRules.push('Terraform auto-detection proposes read-only validate and fmt -check only.');
  }

  // ---------------------------------------------------------------------------
  // Toolchains
  // ---------------------------------------------------------------------------
  const miseContent = readBounded(path.join(repoPath, 'mise.toml'));
  if (miseContent) {
    parseMiseTools(miseContent, toolchains);
  }
  const toolVersionsContent = readBounded(path.join(repoPath, '.tool-versions'));
  if (toolVersionsContent) {
    parseToolVersions(toolVersionsContent, toolchains);
  }
  const versionFiles: ReadonlyArray<[string, string]> = [
    ['.node-version', 'node'],
    ['.nvmrc', 'node'],
    ['.ruby-version', 'ruby'],
    ['.python-version', 'python'],
  ];
  for (const [fileName, key] of versionFiles) {
    const content = readBounded(path.join(repoPath, fileName), 256);
    const trimmed = content?.trim();
    if (trimmed && !toolchains[key]) {
      toolchains[key] = trimmed;
    }
  }
  const rustToolchain = readBounded(path.join(repoPath, 'rust-toolchain.toml'), 2048);
  if (rustToolchain) {
    const m = /channel\s*=\s*["']([^"']+)["']/.exec(rustToolchain);
    if (m?.[1] && !toolchains.rust) {
      toolchains.rust = m[1];
    }
  }

  // ---------------------------------------------------------------------------
  // Makefile / Justfile
  // ---------------------------------------------------------------------------
  const makefileContent =
    readBounded(path.join(repoPath, 'Makefile')) ?? readBounded(path.join(repoPath, 'makefile'));
  if (makefileContent !== null) {
    hasMakefile = true;
    makefileTargets = parseMakefileTargets(makefileContent);
  }
  const justfileContent =
    readBounded(path.join(repoPath, 'Justfile')) ?? readBounded(path.join(repoPath, 'justfile'));
  if (justfileContent !== null) {
    hasJustfile = true;
    justfileTargets = parseJustfileTargets(justfileContent);
  }

  // ---------------------------------------------------------------------------
  // bin/* helpers
  // ---------------------------------------------------------------------------
  const binHelpers = detectBinHelpers(repoPath);

  // ---------------------------------------------------------------------------
  // Agent docs & design docs
  // ---------------------------------------------------------------------------
  const candidateAgentDocs = [
    'AGENTS.md',
    'CLAUDE.md',
    'GEMINI.md',
    '.github/copilot-instructions.md',
    'CONTRIBUTING.md',
  ];
  for (const rel of candidateAgentDocs) {
    if (fileExists(path.join(repoPath, rel))) {
      agentDocs.push(rel);
    }
  }

  const candidateDesignDocs = ['DESIGN.md', 'docs/DESIGN.md', 'docs/UI.md', 'docs/BRAND.md'];
  for (const rel of candidateDesignDocs) {
    if (fileExists(path.join(repoPath, rel))) {
      designDocs.push(rel);
    }
  }

  // ---------------------------------------------------------------------------
  // Skills
  // ---------------------------------------------------------------------------
  const skills = discoverSkills(repoPath);

  return {
    languages: [...languages].sort(),
    frameworks: [...frameworks].sort(),
    packageManager,
    defaultBranch: detectDefaultBranch(repoPath),
    proposedCommands,
    uiGlobs: [...uiGlobs].sort(),
    agentDocs,
    designDocs,
    skills,
    toolchains,
    hasMakefile,
    makefileTargets,
    ...(hasJustfile ? { hasJustfile, justfileTargets } : {}),
    ...(monorepo.size > 0 ? { monorepo: [...monorepo].sort() } : {}),
    binHelpers,
    safetyRules,
    detectedAt: Date.now(),
  };
}

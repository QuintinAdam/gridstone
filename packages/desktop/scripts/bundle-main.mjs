import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgRoot = path.resolve(__dirname, '..');
const distDir = path.join(pkgRoot, 'dist');

fs.mkdirSync(distDir, { recursive: true });

const mainOut = path.join(distDir, 'main.mjs');
const preloadOut = path.join(distDir, 'preload.cjs');

await esbuild.build({
  entryPoints: [path.join(pkgRoot, 'src/main.ts')],
  outfile: mainOut,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  external: ['electron', 'electron-updater', 'bufferutil', 'utf-8-validate', 'node:sqlite'],
  banner: {
    js: "import { createRequire as __gsCreateRequire } from 'node:module';\nconst require = __gsCreateRequire(import.meta.url);",
  },
  logLevel: 'info',
});

await esbuild.build({
  entryPoints: [path.join(pkgRoot, 'src/preload.ts')],
  outfile: preloadOut,
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node22',
  external: ['electron'],
  logLevel: 'info',
});

for (const outPath of [mainOut, preloadOut]) {
  if (!fs.existsSync(outPath)) {
    throw new Error(`Expected bundle output missing: ${outPath}`);
  }
  const stat = fs.statSync(outPath);
  if (stat.size <= 0) {
    throw new Error(`Expected bundle output to be non-empty: ${outPath}`);
  }
  console.log(`Bundled ${path.relative(pkgRoot, outPath)} (${stat.size} bytes)`);
}

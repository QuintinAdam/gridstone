#!/usr/bin/env node
import { installSqliteWarningFilter } from './warnings.js';

// Install BEFORE any dynamic import touches `node:sqlite` (Node 22.13–22.21).
installSqliteWarningFilter();

async function main(): Promise<void> {
  const { runCli } = await import('./index.js');
  const exitCode = await runCli(process.argv.slice(2));
  process.exitCode = exitCode;
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`error: ${message}\n`);
  process.exitCode = 1;
});

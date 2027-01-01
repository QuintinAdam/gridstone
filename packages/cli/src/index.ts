import { runAddCommand } from './commands/add.js';
import { runDoctorCommand } from './commands/doctor.js';
import { runExportCardCommand } from './commands/export-card.js';
import { CLI_VERSION, printHelp, printVersion } from './commands/help.js';
import { runPairCommand } from './commands/pair.js';
import { runPresetsCommand } from './commands/presets.js';
import { runPipelineCommand } from './commands/run.js';
import { runStartCommand } from './commands/start.js';
import { getBooleanFlag, parseArgs } from './utils/args.js';
import { type CliIo, createDefaultIo } from './utils/format.js';

export const CLI_PACKAGE_VERSION = CLI_VERSION;

export {
  type GridstoneServerInstance,
  type GridstoneServerOptions,
  startServerFromCli,
} from './server-adapter.js';
export { getBooleanFlag, getNumberFlag, getStringFlag, parseArgs } from './utils/args.js';
export {
  type DaemonLockInfo,
  detectTailscaleIp,
  isProcessAlive,
  isTailscaleIpv4,
  readDaemonLock,
  removeDaemonLockIfOwned,
  writeDaemonLock,
} from './utils/daemon.js';
export { type CliIo, createDefaultIo, formatBytes, formatTable } from './utils/format.js';
export { installSqliteWarningFilter } from './warnings.js';

/**
 * Main CLI dispatcher. Returns a process exit code (`0` on success, non-zero on failure).
 */
export async function runCli(
  argv: readonly string[],
  io: CliIo = createDefaultIo(),
): Promise<number> {
  const parsed = parseArgs(argv);

  if (getBooleanFlag(parsed.flags, 'version', false)) {
    printVersion(io);
    return 0;
  }

  if (
    getBooleanFlag(parsed.flags, 'help', false) ||
    parsed.command === undefined ||
    parsed.command === 'help'
  ) {
    printHelp(io);
    return 0;
  }

  try {
    switch (parsed.command) {
      case 'start':
      case 'up':
        return await runStartCommand({ flags: parsed.flags, io });

      case 'dev':
        return await runStartCommand({ flags: parsed.flags, io, forceDemo: true });

      case 'add':
        return await runAddCommand(parsed.positionals, parsed.flags, io);

      case 'doctor':
        return await runDoctorCommand(parsed.flags, io);

      case 'presets':
        return await runPresetsCommand(parsed.positionals, parsed.flags, io);

      case 'run':
        return await runPipelineCommand(parsed.positionals, parsed.flags, io);

      case 'pair':
        return await runPairCommand(parsed.flags, io);

      case 'export-card':
        return await runExportCardCommand(parsed.flags, io);

      default:
        io.stderr(
          `error: unknown command "${parsed.command}". Run "gridstone --help" for usage.\n`,
        );
        return 1;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    io.stderr(`error: ${message}\n`);
    return 1;
  }
}

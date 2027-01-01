const SQLITE_WARNING_NAME = 'ExperimentalWarning';
const SQLITE_WARNING_SUBSTRING = 'SQLite';

let installed = false;

/**
 * Installs a narrow `process.emitWarning` wrapper that suppresses ONLY Node's
 * built-in `ExperimentalWarning` for `node:sqlite` (Node 22.13–22.21).
 * All other warnings pass through unchanged.
 */
export function installSqliteWarningFilter(): void {
  if (installed) {
    return;
  }
  installed = true;

  const originalEmitWarning = process.emitWarning.bind(process);

  const wrappedEmitWarning: typeof process.emitWarning = (
    warning: string | Error,
    ...args: unknown[]
  ): void => {
    const isSqliteObject =
      warning instanceof Error &&
      warning.name === SQLITE_WARNING_NAME &&
      warning.message.includes(SQLITE_WARNING_SUBSTRING);

    const firstArg = args[0];
    const isSqliteString =
      typeof warning === 'string' &&
      warning.includes(SQLITE_WARNING_SUBSTRING) &&
      (firstArg === SQLITE_WARNING_NAME ||
        (typeof firstArg === 'object' &&
          firstArg !== null &&
          'type' in firstArg &&
          (firstArg as { type?: unknown }).type === SQLITE_WARNING_NAME));

    if (isSqliteObject || isSqliteString) {
      return;
    }

    (originalEmitWarning as (...inner: unknown[]) => void)(warning, ...args);
  };

  process.emitWarning = wrappedEmitWarning;
}

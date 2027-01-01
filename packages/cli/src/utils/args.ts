export interface ParsedArgs {
  readonly command: string | undefined;
  readonly positionals: string[];
  readonly flags: Map<string, string | boolean>;
}

const VALUE_FLAGS = new Set([
  'port',
  'host',
  'name',
  'timeout',
  'out',
  'preset',
  'prompt',
  'runtime',
  'model',
  'theme',
  'handle',
  'home',
  'cwd',
]);

const OPTIONAL_VALUE_FLAGS = new Set(['ironman']);
const IRONMAN_VALUES = new Set(['standard', 'hardcore', 'none']);

const BOOLEAN_FLAGS = new Set([
  'help',
  'version',
  'tailscale',
  'desktop',
  'stealth',
  'demo',
  'open',
  'scan',
  'trust',
  'json',
  'redact',
  'dry-run',
  'ping',
]);

const KNOWN_FLAGS = new Set([...VALUE_FLAGS, ...OPTIONAL_VALUE_FLAGS, ...BOOLEAN_FLAGS]);

const FLAG_ALIASES: Readonly<Record<string, string>> = {
  h: 'help',
  v: 'version',
  p: 'port',
  o: 'out',
  n: 'name',
  r: 'runtime',
  m: 'model',
  t: 'theme',
};

/**
 * Parses CLI argv into a command, positional arguments, and typed flags.
 * Supports `--flag`, `--flag value`, `--flag=value`, `--no-flag`, short aliases,
 * and `--` end-of-options separator. Rejects unknown flags and missing flag values.
 */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();

  let afterSeparator = false;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] ?? '';

    if (afterSeparator) {
      positionals.push(token);
      continue;
    }

    if (token === '--') {
      afterSeparator = true;
      continue;
    }

    if (token.startsWith('--')) {
      const body = token.slice(2);
      const eqIndex = body.indexOf('=');
      if (eqIndex !== -1) {
        const key = body.slice(0, eqIndex);
        const val = body.slice(eqIndex + 1);
        if (!KNOWN_FLAGS.has(key)) {
          throw new Error(`Unknown flag "--${key}". Run "gridstone --help" for valid options.`);
        }
        flags.set(key, val);
        continue;
      }

      if (body.startsWith('no-') && body.length > 3) {
        const key = body.slice(3);
        if (!BOOLEAN_FLAGS.has(key)) {
          throw new Error(`Unknown flag "--${body}". Run "gridstone --help" for valid options.`);
        }
        flags.set(key, false);
        continue;
      }

      if (!KNOWN_FLAGS.has(body)) {
        throw new Error(`Unknown flag "--${body}". Run "gridstone --help" for valid options.`);
      }

      if (VALUE_FLAGS.has(body)) {
        const next = argv[i + 1];
        if (next === undefined) {
          throw new Error(`Flag "--${body}" requires a value.`);
        }
        flags.set(body, next);
        i += 1;
        continue;
      }

      if (OPTIONAL_VALUE_FLAGS.has(body)) {
        const next = argv[i + 1];
        if (next !== undefined && IRONMAN_VALUES.has(next)) {
          flags.set(body, next);
          i += 1;
          continue;
        }
      }

      flags.set(body, true);
      continue;
    }

    if (token.startsWith('-') && token.length > 1) {
      const short = token.slice(1);
      if (short.length === 1) {
        const mapped = FLAG_ALIASES[short];
        if (!mapped || !KNOWN_FLAGS.has(mapped)) {
          throw new Error(`Unknown flag "-${short}". Run "gridstone --help" for valid options.`);
        }
        if (VALUE_FLAGS.has(mapped)) {
          const next = argv[i + 1];
          if (next === undefined) {
            throw new Error(`Flag "-${short}" (--${mapped}) requires a value.`);
          }
          flags.set(mapped, next);
          i += 1;
          continue;
        }
        flags.set(mapped, true);
        continue;
      }

      // Combined boolean short flags like -hv
      for (const ch of short) {
        const mapped = FLAG_ALIASES[ch];
        if (!mapped || !BOOLEAN_FLAGS.has(mapped)) {
          throw new Error(`Unknown flag "-${ch}". Run "gridstone --help" for valid options.`);
        }
        flags.set(mapped, true);
      }
      continue;
    }

    positionals.push(token);
  }

  const command = positionals[0];
  return {
    command,
    positionals: positionals.slice(1),
    flags,
  };
}

export function getStringFlag(
  flags: Map<string, string | boolean>,
  name: string,
): string | undefined {
  const val = flags.get(name);
  if (typeof val === 'string') {
    return val;
  }
  return undefined;
}

export function getBooleanFlag(
  flags: Map<string, string | boolean>,
  name: string,
  defaultValue = false,
): boolean {
  const val = flags.get(name);
  if (typeof val === 'boolean') {
    return val;
  }
  if (typeof val === 'string') {
    const lower = val.toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') {
      return true;
    }
    if (lower === 'false' || lower === '0' || lower === 'no') {
      return false;
    }
  }
  return defaultValue;
}

export function getNumberFlag(
  flags: Map<string, string | boolean>,
  name: string,
): number | undefined {
  const raw = getStringFlag(flags, name);
  if (raw === undefined) {
    return undefined;
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid numeric value for --${name}: "${raw}"`);
  }
  return num;
}

const REDACTED = '[REDACTED]';

const SECRET_PATTERNS: ReadonlyArray<{ regex: RegExp; replacement: string }> = [
  // Complete PEM private key blocks
  {
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: REDACTED,
  },
  // Truncated PEM private key blocks (only consume PEM header/base64 lines)
  {
    regex:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----(?:\r?\n(?:[A-Za-z0-9+/=]+|[A-Za-z0-9-]+:\s*[^\r\n]*))*/g,
    replacement: REDACTED,
  },
  // Anthropic keys
  { regex: /sk-ant-[A-Za-z0-9_-]{8,}/g, replacement: REDACTED },
  // OpenAI / generic sk- keys
  { regex: /sk-[A-Za-z0-9_-]{12,}/g, replacement: REDACTED },
  // Google API keys
  { regex: /AIza[0-9A-Za-z_-]{16,}/g, replacement: REDACTED },
  // GitHub classic & fine-grained tokens
  { regex: /gh[pousr]_[A-Za-z0-9_]{16,}/g, replacement: REDACTED },
  { regex: /github_pat_[A-Za-z0-9_]{16,}/g, replacement: REDACTED },
  // Slack & GitLab tokens
  { regex: /xox[baprs]-[A-Za-z0-9-]{10,}/g, replacement: REDACTED },
  { regex: /glpat-[A-Za-z0-9_-]{16,}/g, replacement: REDACTED },
  // AWS access key IDs
  { regex: /AKIA[0-9A-Z]{16}/g, replacement: REDACTED },
  // HTTP Authorization Bearer / Basic values
  { regex: /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, replacement: `$1${REDACTED}` },
  { regex: /(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, replacement: `$1${REDACTED}` },
];

const KV_SECRET_REGEX =
  /\b([A-Za-z0-9_]*(?:API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|PRIVATE_?KEY|CREDENTIAL|ACCESS_?KEY)\b\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}\]]+)/gi;

const SENSITIVE_KEY_REGEX =
  /token|secret|password|passwd|api_?key|authorization|cookie|private_?key|credential/i;
const NON_SENSITIVE_KEY_SUFFIX_REGEX =
  /(?:^|[_-])(?:method|state|mode|count|limit|usage|budget|source|type|status)$/i;
const NON_SENSITIVE_CAMEL_SUFFIX_REGEX =
  /(?:Method|State|Mode|Count|Limit|Usage|Budget|Source|Type|Status)$/;

function isSensitiveObjectKey(key: string): boolean {
  if (!SENSITIVE_KEY_REGEX.test(key)) {
    return false;
  }
  if (NON_SENSITIVE_KEY_SUFFIX_REGEX.test(key) || NON_SENSITIVE_CAMEL_SUFFIX_REGEX.test(key)) {
    return false;
  }
  return true;
}

const ENV_SECRET_NAME_REGEX = /(?:TOKEN|SECRET|PASSWORD|API_?KEY|PRIVATE_?KEY|CREDENTIAL|AUTH)/i;

const registeredSecrets = new Set<string>();

export function registerEnvSecret(value: string | undefined): void {
  if (typeof value === 'string' && value.length >= 12) {
    registeredSecrets.add(value);
  }
}

export function registerEnvSecretsFromEnv(env: NodeJS.ProcessEnv = process.env): void {
  for (const [key, value] of Object.entries(env)) {
    if (ENV_SECRET_NAME_REGEX.test(key) && typeof value === 'string' && value.length >= 12) {
      registeredSecrets.add(value);
    }
  }
}

export function clearRegisteredSecrets(): void {
  registeredSecrets.clear();
}

export function redactPaths(input: string): string {
  if (!input) {
    return input;
  }
  return input
    .replace(/(^|[\s"'`(:=,])\/(?:Users|home)\/[^/\s"'`,:;)\]]+/g, '$1~')
    .replace(/(^|[\s"'`(:=,])[A-Za-z]:\\Users\\[^\\\s"'`,:;)\]]+/gi, '$1~');
}

export function redactSecrets(
  input: string,
  extraSecrets: readonly string[] = [],
  options?: { redactPaths?: boolean },
): string {
  if (!input) {
    return input;
  }

  let output = input;

  for (const { regex, replacement } of SECRET_PATTERNS) {
    output = output.replace(regex, replacement);
  }

  output = output.replace(KV_SECRET_REGEX, (_match, prefix: string, value: string) => {
    if (value === REDACTED || value === `"${REDACTED}"` || value === `'${REDACTED}'`) {
      return `${prefix}${value}`;
    }
    if (value.startsWith('"') && value.endsWith('"')) {
      return `${prefix}"${REDACTED}"`;
    }
    if (value.startsWith("'") && value.endsWith("'")) {
      return `${prefix}'${REDACTED}'`;
    }
    return `${prefix}${REDACTED}`;
  });

  const literalSecrets = [...registeredSecrets, ...extraSecrets]
    .filter((s) => typeof s === 'string' && s.length >= 12)
    .sort((a, b) => b.length - a.length);

  for (const secret of literalSecrets) {
    if (output.includes(secret)) {
      output = output.split(secret).join(REDACTED);
    }
  }

  if (options?.redactPaths) {
    output = redactPaths(output);
  }

  return output;
}

export function redactObject<T>(
  value: T,
  extraSecrets: readonly string[] = [],
  options?: { redactPaths?: boolean },
): T {
  const seen = new WeakSet<object>();

  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      return redactSecrets(node, extraSecrets, options);
    }
    if (node === null || typeof node !== 'object') {
      return node;
    }
    if (seen.has(node)) {
      return '[CIRCULAR]';
    }
    seen.add(node);

    if (Array.isArray(node)) {
      return node.map((item) => walk(item));
    }

    if (node instanceof Date || node instanceof RegExp) {
      return node;
    }

    if (node instanceof Error) {
      const errObj: Record<string, unknown> = {
        name: redactSecrets(node.name, extraSecrets, options),
        message: redactSecrets(node.message, extraSecrets, options),
      };
      if (node.stack !== undefined) {
        errObj.stack = redactSecrets(node.stack, extraSecrets, options);
      }
      for (const [k, v] of Object.entries(node)) {
        errObj[k] = walk(v);
      }
      return errObj;
    }

    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
      if (isSensitiveObjectKey(key)) {
        if (typeof val === 'string' && val.length > 0) {
          result[key] = REDACTED;
          continue;
        }
        if (Array.isArray(val)) {
          result[key] = val.map((item) =>
            typeof item === 'string' && item.length > 0 ? REDACTED : walk(item),
          );
          continue;
        }
      }
      result[key] = walk(val);
    }
    return result;
  };

  return walk(value) as T;
}

const REDACTED = '[REDACTED]';

const SECRET_PATTERNS: ReadonlyArray<{ regex: RegExp; replacement: string }> = [
  // PEM private key blocks (complete or truncated)
  {
    regex:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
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
  // AWS access key IDs
  { regex: /AKIA[0-9A-Z]{16}/g, replacement: REDACTED },
  // HTTP Authorization Bearer / Basic values
  { regex: /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, replacement: `$1${REDACTED}` },
  { regex: /(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, replacement: `$1${REDACTED}` },
];

const SENSITIVE_KEY_REGEX = /token|secret|password|api_?key|authorization|cookie|private_?key/i;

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

export function redactSecrets(input: string, extraSecrets: readonly string[] = []): string {
  if (!input) {
    return input;
  }

  let output = input;

  for (const { regex, replacement } of SECRET_PATTERNS) {
    output = output.replace(regex, replacement);
  }

  const literalSecrets = [...registeredSecrets, ...extraSecrets]
    .filter((s) => typeof s === 'string' && s.length >= 12)
    .sort((a, b) => b.length - a.length);

  for (const secret of literalSecrets) {
    if (output.includes(secret)) {
      output = output.split(secret).join(REDACTED);
    }
  }

  return output;
}

export function redactObject<T>(value: T, extraSecrets: readonly string[] = []): T {
  const seen = new WeakSet<object>();

  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      return redactSecrets(node, extraSecrets);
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

    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
      if (SENSITIVE_KEY_REGEX.test(key)) {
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

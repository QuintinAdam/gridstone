const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\bsk-ant-[A-Za-z0-9_-]{8,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bAIza[A-Za-z0-9_-]{20,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bBasic\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

const SENSITIVE_KEY_NAME =
  /(?:^|[_-])(token|secret|password|passwd|api_?key|authorization|cookie|private_?key|credential|auth)(?:$|[_-])/i;

const KV_SECRET_PATTERN =
  /(\b(?:token|secret|password|passwd|api_?key|authorization|cookie|private_?key|credential)\b\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}\]]+)/gi;

const EMAIL_PATTERN = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;

const UUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

const ORG_ID_PATTERN = /\borg[-_][A-Za-z0-9]{6,}\b/gi;

const KNOWN_SECRET_ENV_KEYS = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'OPENAI_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'AZURE_OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'MISTRAL_API_KEY',
  'GROQ_API_KEY',
  'TOGETHER_API_KEY',
  'COHERE_API_KEY',
  'DEEPSEEK_API_KEY',
  'XAI_API_KEY',
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'NPM_TOKEN',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'BEDROCK_API_KEY',
  'VERTEX_AI_API_KEY',
]);

export const REDACTED_MARKER = '[REDACTED]';

function collectSecretEnvValues(env: NodeJS.ProcessEnv | undefined): string[] {
  if (!env) return [];
  const secrets: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    if (!value || value.length < 12) continue;
    if (KNOWN_SECRET_ENV_KEYS.has(key) || SENSITIVE_KEY_NAME.test(key)) {
      secrets.push(value);
    }
  }
  secrets.sort((a, b) => b.length - a.length);
  return secrets;
}

export function redactSecrets(
  input: string,
  env: NodeJS.ProcessEnv | undefined = process.env,
): string {
  if (!input) return input;
  let result = input;

  for (const pattern of SECRET_VALUE_PATTERNS) {
    result = result.replace(pattern, (match) => {
      if (/^Bearer\s+/i.test(match)) return `Bearer ${REDACTED_MARKER}`;
      if (/^Basic\s+/i.test(match)) return `Basic ${REDACTED_MARKER}`;
      return REDACTED_MARKER;
    });
  }

  result = result.replace(KV_SECRET_PATTERN, (_match, prefix: string, value: string) => {
    if (
      value === REDACTED_MARKER ||
      value === `"${REDACTED_MARKER}"` ||
      value === `'${REDACTED_MARKER}'`
    ) {
      return `${prefix}${value}`;
    }
    if (/^authorization\s*[:=]\s*$/i.test(prefix) && /^(?:Bearer|Basic)$/i.test(value)) {
      return `${prefix}${value}`;
    }
    if (value.startsWith('"') && value.endsWith('"')) {
      return `${prefix}"${REDACTED_MARKER}"`;
    }
    if (value.startsWith("'") && value.endsWith("'")) {
      return `${prefix}'${REDACTED_MARKER}'`;
    }
    return `${prefix}${REDACTED_MARKER}`;
  });

  for (const secretValue of collectSecretEnvValues(env)) {
    if (result.includes(secretValue)) {
      result = result.split(secretValue).join(REDACTED_MARKER);
    }
  }

  return result;
}

export function redactObject<T>(value: T, env: NodeJS.ProcessEnv | undefined = process.env): T {
  if (typeof value === 'string') {
    return redactSecrets(value, env) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item, env)) as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_NAME.test(key) && (typeof val === 'string' || typeof val === 'number')) {
        out[key] = REDACTED_MARKER;
      } else {
        out[key] = redactObject(val, env);
      }
    }
    return out as T;
  }
  return value;
}

export function maskEmail(email: string): string {
  return email.replace(EMAIL_PATTERN, '[redacted]');
}

export function stripOrgIdentifiers(text: string): string {
  return text.replace(UUID_PATTERN, '[UUID]').replace(ORG_ID_PATTERN, '[ORG]');
}

export function redactDiagnosticText(
  text: string,
  redact = true,
  env: NodeJS.ProcessEnv | undefined = process.env,
): string {
  const scrubbed = redactSecrets(text, env);
  if (!redact) return scrubbed;
  return stripOrgIdentifiers(maskEmail(scrubbed));
}

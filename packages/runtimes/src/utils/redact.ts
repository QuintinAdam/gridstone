import {
  redactObject as coreRedactObject,
  redactSecrets as coreRedactSecrets,
  redactPaths,
} from '@gridstone/core';

const SENSITIVE_KEY_NAME =
  /(?:^|[_-])(token|secret|password|passwd|api_?key|authorization|cookie|private_?key|credential)(?:$|[_-])/i;

const NON_SENSITIVE_KEY_SUFFIX =
  /(?:^|[_-])(?:method|state|mode|count|limit|usage|budget|source|type|status)$/i;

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
    if (
      KNOWN_SECRET_ENV_KEYS.has(key) ||
      (SENSITIVE_KEY_NAME.test(key) && !NON_SENSITIVE_KEY_SUFFIX.test(key))
    ) {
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
  return coreRedactSecrets(input, collectSecretEnvValues(env));
}

export function redactObject<T>(value: T, env: NodeJS.ProcessEnv | undefined = process.env): T {
  return coreRedactObject(value, collectSecretEnvValues(env));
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
  return redactPaths(stripOrgIdentifiers(maskEmail(scrubbed)));
}

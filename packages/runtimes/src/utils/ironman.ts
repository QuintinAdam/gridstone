import dns from 'node:dns/promises';
import net from 'node:net';
import {
  type RuntimeId,
  type TurnRequest,
  isLoopbackIp as coreIsLoopbackIp,
} from '@gridstone/core';

export class IronmanViolationError extends Error {
  public readonly code = 'IRONMAN_VIOLATION' as const;

  constructor(message: string) {
    super(message);
    this.name = 'IronmanViolationError';
  }
}

export const IRONMAN_BLOCKED_RUNTIMES: ReadonlySet<RuntimeId> = new Set<RuntimeId>([
  'claude',
  'agy',
  'codex',
  'gemini',
]);

export const IRONMAN_STRIPPED_ENV_KEYS: readonly string[] = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'OPENAI_API_KEY',
  'OPENAI_ORG_ID',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'AZURE_OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'MISTRAL_API_KEY',
  'GROQ_API_KEY',
  'TOGETHER_API_KEY',
  'COHERE_API_KEY',
  'DEEPSEEK_API_KEY',
  'XAI_API_KEY',
  'BEDROCK_API_KEY',
  'VERTEX_AI_API_KEY',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'GITHUB_TOKEN',
  'GH_TOKEN',
];

const LOCAL_MODEL_PREFIXES = [
  'ollama/',
  'local/',
  'lmstudio/',
  'vllm/',
  'llamacpp/',
  'local-openai/',
];

const SECRET_ENV_PATTERN = /(API_KEY|TOKEN|SECRET|CREDENTIAL|ACCESS_KEY|PASSWORD|PRIVATE_KEY)$/i;

export function assertIronmanAllowed(runtimeId: RuntimeId, req?: Partial<TurnRequest>): void {
  if (req && !req.ironmanMode) {
    return;
  }

  if (IRONMAN_BLOCKED_RUNTIMES.has(runtimeId)) {
    throw new IronmanViolationError(
      `Runtime "${runtimeId}" is blocked in Ironman Mode (local-only barrier).`,
    );
  }

  if (runtimeId === 'pi' || runtimeId === 'omp') {
    const model = req?.model?.trim();
    if (!model) {
      throw new IronmanViolationError(
        `Runtime "${runtimeId}" requires an explicit local-provider model prefix (${LOCAL_MODEL_PREFIXES.join(', ')}) in Ironman Mode.`,
      );
    }
    const lower = model.toLowerCase();
    if (!LOCAL_MODEL_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
      throw new IronmanViolationError(
        `Model "${model}" on runtime "${runtimeId}" is not in the local-provider allowlist (${LOCAL_MODEL_PREFIXES.join(', ')}) and is blocked in Ironman Mode.`,
      );
    }
  }
}

export function isLoopbackIp(address: string): boolean {
  return coreIsLoopbackIp(address);
}

export interface LookupAddressResult {
  readonly address: string;
  readonly family: number;
}

export type HostLookupFn = (hostname: string) => Promise<readonly LookupAddressResult[]>;

const defaultHostLookup: HostLookupFn = async (hostname: string) => {
  return dns.lookup(hostname, { all: true, verbatim: true });
};

export async function assertLoopbackUrl(
  urlStr: string,
  options?: { lookup?: HostLookupFn },
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new IronmanViolationError(`Invalid loopback endpoint URL: "${urlStr}".`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new IronmanViolationError(
      `Unsupported protocol "${parsed.protocol}" for local runtime endpoint; only http: or https: are allowed.`,
    );
  }

  if (/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(urlStr)) {
    throw new IronmanViolationError('Credentials are not allowed in loopback endpoint URLs.');
  }
  if (parsed.username || parsed.password) {
    throw new IronmanViolationError('Credentials are not allowed in loopback endpoint URLs.');
  }

  const rawHost = parsed.hostname;
  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  const lowerHost = host.toLowerCase();

  if (net.isIP(host) !== 0) {
    if (!isLoopbackIp(host)) {
      throw new IronmanViolationError(
        `Non-loopback IP "${host}" is blocked by Ironman loopback policy.`,
      );
    }
    return parsed;
  }

  if (lowerHost !== 'localhost') {
    throw new IronmanViolationError(
      `Host "${host}" is blocked by Ironman loopback policy; only localhost, 127.0.0.0/8, or ::1 are allowed.`,
    );
  }

  const lookup = options?.lookup ?? defaultHostLookup;
  let resolved: readonly LookupAddressResult[];
  try {
    resolved = await lookup(host);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new IronmanViolationError(`DNS lookup failed for "${host}": ${message}`);
  }

  if (resolved.length === 0) {
    throw new IronmanViolationError(`DNS lookup returned no addresses for "${host}".`);
  }

  for (const entry of resolved) {
    if (!isLoopbackIp(entry.address)) {
      throw new IronmanViolationError(
        `DNS rebinding blocked: "${host}" resolved to non-loopback address "${entry.address}".`,
      );
    }
  }

  return parsed;
}

export function sanitizeIronmanEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const sanitized: NodeJS.ProcessEnv = { ...env };
  for (const key of IRONMAN_STRIPPED_ENV_KEYS) {
    delete sanitized[key];
  }
  for (const key of Object.keys(sanitized)) {
    if (SECRET_ENV_PATTERN.test(key)) {
      delete sanitized[key];
    }
  }
  sanitized.PI_OFFLINE = '1';
  sanitized.NO_PROXY = '*';
  sanitized.no_proxy = '*';
  return sanitized;
}

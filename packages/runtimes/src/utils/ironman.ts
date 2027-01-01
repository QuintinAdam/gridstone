import dns from 'node:dns/promises';
import net from 'node:net';
import type { RuntimeId, TurnRequest } from '@gridstone/core';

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

const CLOUD_MODEL_PREFIXES = ['anthropic/', 'openai/', 'google/', 'bedrock/', 'vertex/'];

export function assertIronmanAllowed(runtimeId: RuntimeId, req?: Partial<TurnRequest>): void {
  if (req && !req.ironmanMode) {
    return;
  }

  if (IRONMAN_BLOCKED_RUNTIMES.has(runtimeId)) {
    throw new IronmanViolationError(
      `Runtime "${runtimeId}" is blocked in Ironman Mode (local-only barrier).`,
    );
  }

  if ((runtimeId === 'pi' || runtimeId === 'omp') && req?.model) {
    const lower = req.model.toLowerCase();
    if (CLOUD_MODEL_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
      throw new IronmanViolationError(
        `Model "${req.model}" on runtime "${runtimeId}" targets a cloud provider and is blocked in Ironman Mode.`,
      );
    }
  }
}

export function isLoopbackIp(address: string): boolean {
  const normalized = address.trim().toLowerCase();
  if (normalized === '::1' || normalized === '0:0:0:0:0:0:0:1') {
    return true;
  }

  const ipv4Candidate = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
  if (net.isIPv4(ipv4Candidate)) {
    const firstOctet = Number.parseInt(ipv4Candidate.split('.')[0] ?? '', 10);
    return firstOctet === 127;
  }

  return false;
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
  sanitized.PI_OFFLINE = '1';
  sanitized.NO_PROXY = '*';
  sanitized.no_proxy = '*';
  return sanitized;
}

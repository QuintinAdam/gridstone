import type { CostEntry } from '../types/domain.js';
import type { RuntimeId } from '../types/runtime.js';

export const PRICING_VERSION = 'v1';

export interface ModelPricing {
  /** USD per 1,000,000 input tokens */
  inputPerMillion: number;
  /** USD per 1,000,000 output tokens */
  outputPerMillion: number;
  /** USD per 1,000,000 cache read tokens */
  cacheReadPerMillion: number;
  /** USD per 1,000,000 cache write tokens */
  cacheWritePerMillion: number;
}

export interface TokenUsageInput {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export interface CostEstimateResult {
  costUsd: number;
  source: 'estimated' | 'local_free';
  pricingVersion: string;
}

export interface CostBucketSummary {
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  entryCount: number;
}

export interface CostSummary {
  pricingVersion: string;
  totalCostUsd: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
  entryCount: number;
  byRuntime: Record<string, CostBucketSummary>;
  byRepo: Record<string, CostBucketSummary>;
  byModel: Record<string, CostBucketSummary>;
  bySource: Record<string, CostBucketSummary>;
}

const ZERO_PRICING: ModelPricing = {
  inputPerMillion: 0,
  outputPerMillion: 0,
  cacheReadPerMillion: 0,
  cacheWritePerMillion: 0,
};

/**
 * Versioned reference pricing table (USD per 1M tokens).
 * Ordered exact lookup first, then longest prefix match.
 */
export const MODEL_PRICING_TABLE: Readonly<Record<string, ModelPricing>> = {
  // Anthropic
  'claude-opus-4-6': {
    inputPerMillion: 15,
    outputPerMillion: 75,
    cacheReadPerMillion: 1.5,
    cacheWritePerMillion: 18.75,
  },
  'claude-opus-4-1': {
    inputPerMillion: 15,
    outputPerMillion: 75,
    cacheReadPerMillion: 1.5,
    cacheWritePerMillion: 18.75,
  },
  'claude-opus-4': {
    inputPerMillion: 15,
    outputPerMillion: 75,
    cacheReadPerMillion: 1.5,
    cacheWritePerMillion: 18.75,
  },
  'claude-sonnet-4-6': {
    inputPerMillion: 3,
    outputPerMillion: 15,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
  },
  'claude-sonnet-4-5': {
    inputPerMillion: 3,
    outputPerMillion: 15,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
  },
  'claude-sonnet-4': {
    inputPerMillion: 3,
    outputPerMillion: 15,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
  },
  'claude-3-7-sonnet': {
    inputPerMillion: 3,
    outputPerMillion: 15,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
  },
  'claude-3-5-sonnet': {
    inputPerMillion: 3,
    outputPerMillion: 15,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
  },
  'claude-haiku-4-5': {
    inputPerMillion: 1,
    outputPerMillion: 5,
    cacheReadPerMillion: 0.1,
    cacheWritePerMillion: 1.25,
  },
  'claude-3-5-haiku': {
    inputPerMillion: 0.8,
    outputPerMillion: 4,
    cacheReadPerMillion: 0.08,
    cacheWritePerMillion: 1,
  },
  'claude-3-haiku': {
    inputPerMillion: 0.25,
    outputPerMillion: 1.25,
    cacheReadPerMillion: 0.03,
    cacheWritePerMillion: 0.3,
  },

  // OpenAI
  'gpt-5': {
    inputPerMillion: 1.25,
    outputPerMillion: 10,
    cacheReadPerMillion: 0.125,
    cacheWritePerMillion: 0,
  },
  'gpt-4.1-nano': {
    inputPerMillion: 0.1,
    outputPerMillion: 0.4,
    cacheReadPerMillion: 0.025,
    cacheWritePerMillion: 0,
  },
  'gpt-4.1-mini': {
    inputPerMillion: 0.4,
    outputPerMillion: 1.6,
    cacheReadPerMillion: 0.1,
    cacheWritePerMillion: 0,
  },
  'gpt-4.1': {
    inputPerMillion: 2,
    outputPerMillion: 8,
    cacheReadPerMillion: 0.5,
    cacheWritePerMillion: 0,
  },
  'gpt-4o-mini': {
    inputPerMillion: 0.15,
    outputPerMillion: 0.6,
    cacheReadPerMillion: 0.075,
    cacheWritePerMillion: 0,
  },
  'gpt-4o': {
    inputPerMillion: 2.5,
    outputPerMillion: 10,
    cacheReadPerMillion: 1.25,
    cacheWritePerMillion: 0,
  },
  'o4-mini': {
    inputPerMillion: 1.1,
    outputPerMillion: 4.4,
    cacheReadPerMillion: 0.275,
    cacheWritePerMillion: 0,
  },
  'o3-mini': {
    inputPerMillion: 1.1,
    outputPerMillion: 4.4,
    cacheReadPerMillion: 0.55,
    cacheWritePerMillion: 0,
  },
  o3: {
    inputPerMillion: 2,
    outputPerMillion: 8,
    cacheReadPerMillion: 0.5,
    cacheWritePerMillion: 0,
  },
  'o1-mini': {
    inputPerMillion: 1.1,
    outputPerMillion: 4.4,
    cacheReadPerMillion: 0.55,
    cacheWritePerMillion: 0,
  },
  o1: {
    inputPerMillion: 15,
    outputPerMillion: 60,
    cacheReadPerMillion: 7.5,
    cacheWritePerMillion: 0,
  },
  'codex-mini': {
    inputPerMillion: 1.5,
    outputPerMillion: 6,
    cacheReadPerMillion: 0.375,
    cacheWritePerMillion: 0,
  },

  // Google Gemini
  'gemini-2.5-pro': {
    inputPerMillion: 1.25,
    outputPerMillion: 10,
    cacheReadPerMillion: 0.3125,
    cacheWritePerMillion: 0,
  },
  'gemini-2.5-flash': {
    inputPerMillion: 0.3,
    outputPerMillion: 2.5,
    cacheReadPerMillion: 0.075,
    cacheWritePerMillion: 0,
  },
  'gemini-2.0-flash-lite': {
    inputPerMillion: 0.075,
    outputPerMillion: 0.3,
    cacheReadPerMillion: 0,
    cacheWritePerMillion: 0,
  },
  'gemini-2.0-flash': {
    inputPerMillion: 0.1,
    outputPerMillion: 0.4,
    cacheReadPerMillion: 0.025,
    cacheWritePerMillion: 0,
  },

  // Local / mock
  mock: ZERO_PRICING,
  'mock-fast': ZERO_PRICING,
};

const LOCAL_FREE_RUNTIMES = new Set<RuntimeId>(['ollama', 'local-openai', 'mock']);

const SORTED_PRICING_KEYS = Object.keys(MODEL_PRICING_TABLE).sort((a, b) => b.length - a.length);

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function matchesPrefixBoundary(candidate: string, key: string): boolean {
  if (!candidate.startsWith(key)) {
    return false;
  }
  if (candidate.length === key.length) {
    return true;
  }
  const next = candidate[key.length];
  return next === '-' || next === ':' || next === '@' || next === '.' || next === '_';
}

export function lookupModelPricing(model: string, runtime?: RuntimeId): ModelPricing | null {
  if (runtime && LOCAL_FREE_RUNTIMES.has(runtime)) {
    return ZERO_PRICING;
  }

  const normalized = model.trim().toLowerCase();
  if (!normalized) {
    return null;
  }

  if (normalized in MODEL_PRICING_TABLE) {
    return MODEL_PRICING_TABLE[normalized]!;
  }

  // Strip provider prefixes like "anthropic/claude-sonnet-4" or "openai/gpt-4o"
  const afterSlash = normalized.includes('/') ? normalized.split('/').pop()! : normalized;
  if (afterSlash in MODEL_PRICING_TABLE) {
    return MODEL_PRICING_TABLE[afterSlash]!;
  }

  for (const key of SORTED_PRICING_KEYS) {
    if (matchesPrefixBoundary(normalized, key) || matchesPrefixBoundary(afterSlash, key)) {
      return MODEL_PRICING_TABLE[key]!;
    }
  }

  return null;
}

export function estimateCostUsd(
  model: string,
  usage: TokenUsageInput,
  runtime?: RuntimeId,
): CostEstimateResult {
  if (runtime && LOCAL_FREE_RUNTIMES.has(runtime)) {
    return { costUsd: 0, source: 'local_free', pricingVersion: PRICING_VERSION };
  }

  const pricing = lookupModelPricing(model, runtime);
  if (!pricing) {
    return { costUsd: 0, source: 'estimated', pricingVersion: PRICING_VERSION };
  }

  if (
    pricing.inputPerMillion === 0 &&
    pricing.outputPerMillion === 0 &&
    pricing.cacheReadPerMillion === 0 &&
    pricing.cacheWritePerMillion === 0
  ) {
    return { costUsd: 0, source: 'local_free', pricingVersion: PRICING_VERSION };
  }

  const input = Math.max(0, usage.inputTokens);
  const output = Math.max(0, usage.outputTokens);
  const cacheRead = Math.max(0, usage.cacheReadTokens ?? 0);
  const cacheWrite = Math.max(0, usage.cacheWriteTokens ?? 0);

  const cost =
    (input / 1_000_000) * pricing.inputPerMillion +
    (output / 1_000_000) * pricing.outputPerMillion +
    (cacheRead / 1_000_000) * pricing.cacheReadPerMillion +
    (cacheWrite / 1_000_000) * pricing.cacheWritePerMillion;

  return {
    costUsd: roundUsd(cost),
    source: 'estimated',
    pricingVersion: PRICING_VERSION,
  };
}

function addToBucket(map: Record<string, CostBucketSummary>, key: string, entry: CostEntry): void {
  let bucket = map[key];
  if (!bucket) {
    bucket = {
      costUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      entryCount: 0,
    };
    map[key] = bucket;
  }
  bucket.costUsd = roundUsd(bucket.costUsd + entry.costUsd);
  bucket.inputTokens += entry.inputTokens;
  bucket.outputTokens += entry.outputTokens;
  bucket.cacheReadTokens += entry.cacheReadTokens;
  bucket.cacheWriteTokens += entry.cacheWriteTokens;
  bucket.entryCount += 1;
}

export function buildCostSummary(entries: readonly CostEntry[]): CostSummary {
  const summary: CostSummary = {
    pricingVersion: PRICING_VERSION,
    totalCostUsd: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    entryCount: 0,
    byRuntime: {},
    byRepo: {},
    byModel: {},
    bySource: {},
  };

  for (const entry of entries) {
    summary.totalCostUsd = roundUsd(summary.totalCostUsd + entry.costUsd);
    summary.totalInputTokens += entry.inputTokens;
    summary.totalOutputTokens += entry.outputTokens;
    summary.totalCacheReadTokens += entry.cacheReadTokens;
    summary.totalCacheWriteTokens += entry.cacheWriteTokens;
    summary.entryCount += 1;

    addToBucket(summary.byRuntime, entry.runtime, entry);
    addToBucket(summary.byRepo, entry.repoId, entry);
    addToBucket(summary.byModel, entry.model, entry);
    addToBucket(summary.bySource, entry.source, entry);
  }

  return summary;
}

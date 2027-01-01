import type { RuntimeId, TokenUsage } from '@gridstone/core';

interface ModelPricing {
  readonly inputPerMillion: number;
  readonly outputPerMillion: number;
  readonly cacheReadPerMillion?: number;
  readonly cacheWritePerMillion?: number;
}

const LOCAL_FREE_RUNTIMES = new Set<RuntimeId>(['ollama', 'local-openai', 'mock']);

const MODEL_PRICING_TABLE: readonly (readonly [RegExp, ModelPricing])[] = [
  [
    /claude.*opus/i,
    {
      inputPerMillion: 15,
      outputPerMillion: 75,
      cacheReadPerMillion: 1.5,
      cacheWritePerMillion: 18.75,
    },
  ],
  [
    /claude.*sonnet/i,
    {
      inputPerMillion: 3,
      outputPerMillion: 15,
      cacheReadPerMillion: 0.3,
      cacheWritePerMillion: 3.75,
    },
  ],
  [
    /claude.*haiku/i,
    {
      inputPerMillion: 0.8,
      outputPerMillion: 4,
      cacheReadPerMillion: 0.08,
      cacheWritePerMillion: 1,
    },
  ],
  [
    /gpt-4\.1-mini|gpt-4o-mini/i,
    { inputPerMillion: 0.4, outputPerMillion: 1.6, cacheReadPerMillion: 0.1 },
  ],
  [/gpt-4\.1|gpt-4o/i, { inputPerMillion: 2.5, outputPerMillion: 10, cacheReadPerMillion: 1.25 }],
  [
    /codex|o3-mini|o4-mini/i,
    { inputPerMillion: 1.1, outputPerMillion: 4.4, cacheReadPerMillion: 0.275 },
  ],
  [/o3/i, { inputPerMillion: 2, outputPerMillion: 8, cacheReadPerMillion: 0.5 }],
  [/gemini.*pro/i, { inputPerMillion: 1.25, outputPerMillion: 10, cacheReadPerMillion: 0.3125 }],
  [/gemini.*flash/i, { inputPerMillion: 0.15, outputPerMillion: 0.6, cacheReadPerMillion: 0.0375 }],
];

export function lookupModelPricing(model: string | undefined): ModelPricing | undefined {
  if (!model) return undefined;
  for (const [pattern, pricing] of MODEL_PRICING_TABLE) {
    if (pattern.test(model)) {
      return pricing;
    }
  }
  return undefined;
}

export interface EstimateUsageInput {
  readonly runtimeId: RuntimeId;
  readonly model?: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  readonly reportedCostUsd?: number;
}

export function estimateUsage(input: EstimateUsageInput): TokenUsage {
  const inputTokens = Math.max(0, Math.round(input.inputTokens));
  const outputTokens = Math.max(0, Math.round(input.outputTokens));
  const cacheReadTokens =
    input.cacheReadTokens !== undefined
      ? Math.max(0, Math.round(input.cacheReadTokens))
      : undefined;
  const cacheWriteTokens =
    input.cacheWriteTokens !== undefined
      ? Math.max(0, Math.round(input.cacheWriteTokens))
      : undefined;

  if (LOCAL_FREE_RUNTIMES.has(input.runtimeId)) {
    return {
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      costUsd: 0,
      costSource: 'local_free',
      model: input.model,
    };
  }

  if (
    typeof input.reportedCostUsd === 'number' &&
    Number.isFinite(input.reportedCostUsd) &&
    input.reportedCostUsd >= 0
  ) {
    return {
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      costUsd: input.reportedCostUsd,
      costSource: 'reported',
      model: input.model,
    };
  }

  if (input.runtimeId === 'agy') {
    return {
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      costUsd: undefined,
      costSource: 'quota',
      model: input.model,
    };
  }

  const pricing = lookupModelPricing(input.model);
  if (!pricing) {
    return {
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      costUsd: undefined,
      costSource: 'estimated',
      model: input.model,
    };
  }

  const cost =
    (inputTokens * pricing.inputPerMillion +
      outputTokens * pricing.outputPerMillion +
      (cacheReadTokens ?? 0) * (pricing.cacheReadPerMillion ?? 0) +
      (cacheWriteTokens ?? 0) * (pricing.cacheWritePerMillion ?? 0)) /
    1_000_000;

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    costUsd: Number(cost.toFixed(6)),
    costSource: 'estimated',
    model: input.model,
  };
}

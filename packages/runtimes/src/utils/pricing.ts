import {
  type ModelPricing,
  type RuntimeId,
  type TokenUsage,
  lookupModelPricing as coreLookupModelPricing,
  estimateCostUsd,
} from '@gridstone/core';

const LOCAL_FREE_RUNTIMES = new Set<RuntimeId>(['ollama', 'local-openai', 'mock']);

export function lookupModelPricing(model: string | undefined): ModelPricing | undefined {
  if (!model) return undefined;
  return coreLookupModelPricing(model) ?? undefined;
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

  const pricing = input.model ? coreLookupModelPricing(input.model, input.runtimeId) : null;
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

  const est = estimateCostUsd(
    input.model!,
    { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens },
    input.runtimeId,
  );

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    costUsd: est.costUsd,
    costSource: est.source,
    model: input.model,
  };
}

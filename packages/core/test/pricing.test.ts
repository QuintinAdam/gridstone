import { describe, expect, it } from 'vitest';
import {
  PRICING_VERSION,
  buildCostSummary,
  estimateCostUsd,
  lookupModelPricing,
} from '../src/pricing/index.js';

describe('pricing', () => {
  it('estimates costs for Anthropic, OpenAI, Google, local, and mock models', () => {
    const claude = estimateCostUsd('claude-sonnet-4-5-20250929', {
      inputTokens: 1_000_000,
      outputTokens: 100_000,
    });
    expect(claude.pricingVersion).toBe(PRICING_VERSION);
    expect(claude.source).toBe('estimated');
    expect(claude.costUsd).toBeCloseTo(4.5, 6);

    const openai = estimateCostUsd('gpt-4o-mini', {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(openai.costUsd).toBeCloseTo(0.75, 6);

    const gemini = estimateCostUsd('gemini-2.5-flash', {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(gemini.costUsd).toBeCloseTo(2.8, 6);

    const ollama = estimateCostUsd(
      'llama3:8b',
      { inputTokens: 50_000, outputTokens: 10_000 },
      'ollama',
    );
    expect(ollama.costUsd).toBe(0);
    expect(ollama.source).toBe('local_free');

    const mock = estimateCostUsd('mock', { inputTokens: 50_000, outputTokens: 10_000 }, 'mock');
    expect(mock.costUsd).toBe(0);
    expect(mock.source).toBe('local_free');
  });

  it('aggregates cost summaries across runtimes, repos, models, and sources', () => {
    const summary = buildCostSummary([
      {
        id: 1,
        runId: 'r1',
        stageId: null,
        repoId: 'repo-a',
        runtime: 'claude',
        model: 'claude-sonnet-4-5',
        inputTokens: 1000,
        outputTokens: 200,
        cacheReadTokens: 100,
        cacheWriteTokens: 0,
        costUsd: 0.006,
        source: 'estimated',
        pricingVersion: 'v1',
        ts: 1,
      },
      {
        id: 2,
        runId: 'r2',
        stageId: null,
        repoId: 'repo-a',
        runtime: 'ollama',
        model: 'qwen2.5-coder',
        inputTokens: 500,
        outputTokens: 100,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0,
        source: 'local_free',
        pricingVersion: 'v1',
        ts: 2,
      },
    ]);

    expect(summary.entryCount).toBe(2);
    expect(summary.totalCostUsd).toBeCloseTo(0.006, 6);
    expect(summary.totalInputTokens).toBe(1500);
    expect(summary.byRuntime.claude?.entryCount).toBe(1);
    expect(summary.byRuntime.ollama?.costUsd).toBe(0);
    expect(summary.byRepo['repo-a']?.entryCount).toBe(2);
    expect(summary.bySource.local_free?.entryCount).toBe(1);
  });

  it('enforces delimiter boundaries during prefix lookup', () => {
    expect(lookupModelPricing('o3')).not.toBeNull();
    expect(lookupModelPricing('o3-2025-04-16')).not.toBeNull();
    expect(lookupModelPricing('o30-local')).toBeNull();
  });
});

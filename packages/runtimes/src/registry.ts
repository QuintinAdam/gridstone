import { RUNTIME_IDS, type RuntimeAdapter, type RuntimeId } from '@gridstone/core';
import { AgyAdapter, type AgyAdapterOptions } from './adapters/agy.js';
import { ClaudeAdapter, type ClaudeAdapterOptions } from './adapters/claude.js';
import { CodexAdapter, type CodexAdapterOptions } from './adapters/codex.js';
import { GeminiAdapter, type GeminiAdapterOptions } from './adapters/gemini.js';
import { LocalOpenAiAdapter, type LocalOpenAiAdapterOptions } from './adapters/local-openai.js';
import { MockRuntimeAdapter, type MockRuntimeAdapterOptions } from './adapters/mock.js';
import { OllamaAdapter, type OllamaAdapterOptions } from './adapters/ollama.js';
import { OmpAdapter } from './adapters/omp.js';
import type { PiFamilyAdapterOptions } from './adapters/pi-base.js';
import { PiAdapter } from './adapters/pi.js';

export interface DefaultRegistryConfig {
  readonly claude?: ClaudeAdapterOptions;
  readonly agy?: AgyAdapterOptions;
  readonly pi?: PiFamilyAdapterOptions;
  readonly omp?: PiFamilyAdapterOptions;
  readonly codex?: CodexAdapterOptions;
  readonly gemini?: GeminiAdapterOptions;
  readonly ollama?: OllamaAdapterOptions;
  readonly localOpenAi?: LocalOpenAiAdapterOptions;
  readonly mock?: MockRuntimeAdapterOptions;
}

export class RuntimeRegistry {
  private readonly adapters = new Map<RuntimeId, RuntimeAdapter>();

  register(adapter: RuntimeAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  get(id: RuntimeId): RuntimeAdapter {
    const adapter = this.adapters.get(id);
    if (!adapter) {
      throw new Error(`Runtime adapter "${id}" is not registered.`);
    }
    return adapter;
  }

  has(id: RuntimeId): boolean {
    return this.adapters.has(id);
  }

  list(): readonly RuntimeAdapter[] {
    return [...this.adapters.values()];
  }

  listIds(): readonly RuntimeId[] {
    return [...this.adapters.keys()];
  }
}

export function createDefaultRegistry(config: DefaultRegistryConfig = {}): RuntimeRegistry {
  const registry = new RuntimeRegistry();
  registry.register(new ClaudeAdapter(config.claude));
  registry.register(new AgyAdapter(config.agy));
  registry.register(new PiAdapter(config.pi));
  registry.register(new OmpAdapter(config.omp));
  registry.register(new CodexAdapter(config.codex));
  registry.register(new GeminiAdapter(config.gemini));
  registry.register(new OllamaAdapter(config.ollama));
  registry.register(new LocalOpenAiAdapter(config.localOpenAi));
  registry.register(new MockRuntimeAdapter(config.mock));

  // Sanity guard: ensure all 9 canonical RuntimeIds are registered.
  for (const id of RUNTIME_IDS) {
    if (!registry.has(id)) {
      throw new Error(`Default registry missing required runtime "${id}".`);
    }
  }

  return registry;
}

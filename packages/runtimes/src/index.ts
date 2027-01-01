export const RUNTIMES_PACKAGE_VERSION = '0.1.0';

// Utilities
export {
  type BinaryVersionResult,
  DEFAULT_PROBE_TIMEOUT_MS,
  getAugmentedPath,
  getAugmentedPathDirs,
  parseSemver,
  probeBinaryVersion,
  resolveBinary,
} from './utils/binary.js';
export {
  assertIronmanAllowed,
  assertLoopbackUrl,
  type HostLookupFn,
  IRONMAN_BLOCKED_RUNTIMES,
  IRONMAN_STRIPPED_ENV_KEYS,
  IronmanViolationError,
  isLoopbackIp,
  type LookupAddressResult,
  sanitizeIronmanEnv,
} from './utils/ironman.js';
export {
  type JsonLineParseResult,
  NdjsonLineSplitter,
  parseJsonLine,
  type SseEvent,
  SseParser,
  StderrCollector,
} from './utils/ndjson.js';
export {
  type EstimateUsageInput,
  estimateUsage,
  lookupModelPricing,
} from './utils/pricing.js';
export {
  maskEmail,
  REDACTED_MARKER,
  redactDiagnosticText,
  redactObject,
  redactSecrets,
  stripOrgIdentifiers,
} from './utils/redact.js';
export {
  AsyncEventQueue,
  buildChildEnv,
  type CancellationTimings,
  type CancelProcessGroupOptions,
  cancelProcessGroup,
  DEFAULT_CANCELLATION_TIMINGS,
  type ExecCommandOptions,
  type ExecCommandResult,
  execCommand,
  inferToolRiskLevel,
  nowIso,
  previewText,
  type SafeSpawnOptions,
  safeSpawn,
  signalProcessGroup,
} from './utils/spawn.js';

// Adapters
export {
  AgyAdapter,
  type AgyAdapterOptions,
  buildAgyAcpArgs,
  buildAgyArgs,
} from './adapters/agy.js';
export { buildClaudeArgs, ClaudeAdapter, type ClaudeAdapterOptions } from './adapters/claude.js';
export { buildCodexArgs, CodexAdapter, type CodexAdapterOptions } from './adapters/codex.js';
export {
  buildGeminiArgs,
  GeminiAdapter,
  type GeminiAdapterOptions,
  isGeminiFatalAuthError,
  isGeminiSchemaWarning,
} from './adapters/gemini.js';
export {
  LocalOpenAiAdapter,
  type LocalOpenAiAdapterOptions,
} from './adapters/local-openai.js';
export {
  MOCK_SCENARIOS,
  MockRuntimeAdapter,
  type MockRuntimeAdapterOptions,
  type MockScenario,
} from './adapters/mock.js';
export { OllamaAdapter, type OllamaAdapterOptions } from './adapters/ollama.js';
export {
  buildOmpArgs,
  OMP_BUDGET_EXCEEDED_EXIT_CODE,
  OmpAdapter,
  type OmpBuildArgsOptions,
} from './adapters/omp.js';
export {
  buildPiArgs,
  PiAdapter,
  type PiBuildArgsOptions,
} from './adapters/pi.js';
export {
  BasePiFamilyAdapter,
  escapePositionalPrompt,
  type PiFamilyAdapterOptions,
  type PiTurnExitContext,
} from './adapters/pi-base.js';

// Registry & Doctor
export {
  type DoctorOptions,
  type DoctorReport,
  type DoctorRuntimeEntry,
  FORBIDDEN_AUTH_COMMANDS,
  runDoctor,
} from './doctor.js';
export {
  createDefaultRegistry,
  type DefaultRegistryConfig,
  RuntimeRegistry,
} from './registry.js';

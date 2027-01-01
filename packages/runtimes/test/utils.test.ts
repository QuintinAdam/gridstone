import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  IronmanViolationError,
  NdjsonLineSplitter,
  REDACTED_MARKER,
  SseParser,
  StderrCollector,
  assertIronmanAllowed,
  assertLoopbackUrl,
  buildChildEnv,
  cancelProcessGroup,
  estimateUsage,
  getAugmentedPath,
  isLoopbackIp,
  maskEmail,
  parseSemver,
  redactDiagnosticText,
  redactObject,
  redactSecrets,
  safeSpawn,
  sanitizeIronmanEnv,
  stripOrgIdentifiers,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STUBBORN_FIXTURE = path.join(__dirname, 'fixtures', 'mock-stubborn.mjs');

describe('redact utilities', () => {
  it('scrubs API keys, Bearer/Basic headers, PEM blocks, structured keys, and secret env values', () => {
    const fakeEnv: NodeJS.ProcessEnv = {
      CUSTOM_SERVICE_TOKEN: 'super-secret-env-value-999',
    };
    const input = [
      'anthropic=sk-ant-api03-abcdef1234567890',
      'openai=sk-1234567890abcdef1234567890',
      'google=AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz1234',
      'gh=ghp_1234567890abcdef1234567890',
      'aws=AKIAIOSFODNN7EXAMPLE',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
      'Authorization: Basic dXNlcjpwYXNzMTIzNA==',
      'api_key: "my-secret-value-xyz"',
      'custom=super-secret-env-value-999',
      '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY-----',
    ].join('\n');

    const scrubbed = redactSecrets(input, fakeEnv);
    expect(scrubbed).not.toContain('sk-ant-api03-abcdef1234567890');
    expect(scrubbed).not.toContain('sk-1234567890abcdef1234567890');
    expect(scrubbed).not.toContain('AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz1234');
    expect(scrubbed).not.toContain('ghp_1234567890abcdef1234567890');
    expect(scrubbed).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(scrubbed).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(scrubbed).not.toContain('dXNlcjpwYXNzMTIzNA==');
    expect(scrubbed).not.toContain('my-secret-value-xyz');
    expect(scrubbed).not.toContain('super-secret-env-value-999');
    expect(scrubbed).not.toContain('MIIEvQIBADANBg');
    expect(scrubbed).toContain(REDACTED_MARKER);
    expect(scrubbed).toContain(`Bearer ${REDACTED_MARKER}`);
    expect(scrubbed).toContain(`Basic ${REDACTED_MARKER}`);
  });

  it('redacts sensitive object keys recursively', () => {
    const out = redactObject({
      ok: true,
      apiKey: 'secret-123',
      nested: { password: 'pw', note: 'hello sk-ant-1234567890' },
    });
    expect(out.ok).toBe(true);
    expect(out.apiKey).toBe(REDACTED_MARKER);
    expect(out.nested.password).toBe(REDACTED_MARKER);
    expect(out.nested.note).toBe(`hello ${REDACTED_MARKER}`);
  });

  it('fully redacts emails and strips UUIDs/org IDs when diagnostic redaction is enabled', () => {
    expect(maskEmail('user@example.com')).toBe('[redacted]');
    expect(maskEmail('a@domain.org')).toBe('[redacted]');
    const stripped = stripOrgIdentifiers(
      'org=org_AbCdEf123456 id=123e4567-e89b-12d3-a456-426614174000',
    );
    expect(stripped).toBe('org=[ORG] id=[UUID]');
    expect(
      redactDiagnosticText(
        'alice@example.com org_abcdef123456 123e4567-e89b-12d3-a456-426614174000',
        true,
      ),
    ).toBe('[redacted] [ORG] [UUID]');
  });

  it('unconditionally strips GRIDSTONE_* env vars from child env', () => {
    const clean = buildChildEnv({
      env: {
        PATH: '/usr/bin',
        GRIDSTONE_HOME: '/tmp/secret-home',
        GRIDSTONE_TOKEN: 'secret-token',
        gridstone_custom: 'lower',
        KEEP_ME: 'ok',
      },
      ironmanMode: false,
    });
    expect(clean.GRIDSTONE_HOME).toBeUndefined();
    expect(clean.GRIDSTONE_TOKEN).toBeUndefined();
    expect(clean.gridstone_custom).toBeUndefined();
    expect(clean.KEEP_ME).toBe('ok');
  });
});

describe('ndjson and sse splitting', () => {
  it('survives multi-byte UTF-8 characters split across chunks', () => {
    const splitter = new NdjsonLineSplitter();
    const raw = Buffer.from('{"text":"Hello 🚀 world"}\n{"text":"end"}\r\n', 'utf8');
    const emojiIdx = raw.indexOf(Buffer.from('🚀', 'utf8'));

    const lines1 = splitter.push(raw.subarray(0, emojiIdx + 2));
    const lines2 = splitter.push(raw.subarray(emojiIdx + 2));
    const lines3 = splitter.flush();

    expect(lines1).toEqual([]);
    expect([...lines2, ...lines3]).toEqual(['{"text":"Hello 🚀 world"}', '{"text":"end"}']);
  });

  it('isolates and redacts stderr lines', () => {
    const seen: string[] = [];
    const collector = new StderrCollector({ onLine: (l) => seen.push(l) });
    collector.push('warn: settings.json invalid\n');
    collector.push('leak: Bearer abcdef1234567890');
    collector.flush();

    expect(collector.getLines()).toEqual([
      'warn: settings.json invalid',
      `leak: Bearer ${REDACTED_MARKER}`,
    ]);
    expect(seen).toHaveLength(2);
  });

  it('parses chunked SSE events including [DONE]', () => {
    const parser = new SseParser();
    const part1 = parser.push('data: {"a":1}\n\ndata: {"b":');
    const part2 = parser.push('2}\n\ndata: [DONE]\n\n');
    expect(part1).toEqual([{ event: undefined, data: '{"a":1}' }]);
    expect(part2).toEqual([
      { event: undefined, data: '{"b":2}' },
      { event: undefined, data: '[DONE]' },
    ]);
  });
});

describe('binary & pricing utilities', () => {
  it('appends macOS augmented PATH directories without duplicating existing entries', () => {
    const result = getAugmentedPath('/usr/bin:/usr/local/bin', '/Users/test');
    const parts = result.split(path.delimiter);
    expect(parts).toContain('/Users/test/.local/bin');
    expect(parts).toContain('/Users/test/.npm-global/bin');
    expect(parts).toContain('/Users/test/.bun/bin');
    expect(parts).toContain('/Users/test/.cargo/bin');
    expect(parts).toContain('/Users/test/.local/share/mise/shims');
    expect(parts).toContain('/Users/test/.asdf/shims');
    expect(parts).toContain('/Users/test/.volta/bin');
    expect(parts).toContain('/opt/homebrew/bin');
    expect(parts.filter((p) => p === '/usr/local/bin')).toHaveLength(1);
  });

  it('parses semver strings cleanly with boundaries', () => {
    expect(parseSemver('claude 2.1.10 (abc)')).toBe('2.1.10');
    expect(parseSemver('v1.2.3-beta.1')).toBe('1.2.3-beta.1');
    expect(parseSemver('omp/19.4.4')).toBe('19.4.4');
    expect(parseSemver('foo1.2.3bar')).toBeUndefined();
    expect(parseSemver('no version here')).toBeUndefined();
  });

  it('caps NdjsonLineSplitter lines to protect against unbounded memory growth', () => {
    const splitter = new NdjsonLineSplitter({ maxLineLength: 16 });
    expect(splitter.push('x'.repeat(32))).toEqual([]);
    expect(splitter.push('still-oversized\n{"ok":true}\n')).toEqual(['{"ok":true}']);
    expect(splitter.droppedOversizedLines).toBe(1);
  });

  it('tags costSource accurately across reported, estimated, quota, and local_free', () => {
    expect(
      estimateUsage({ runtimeId: 'ollama', inputTokens: 100, outputTokens: 50 }),
    ).toMatchObject({ costUsd: 0, costSource: 'local_free' });
    expect(
      estimateUsage({
        runtimeId: 'claude',
        inputTokens: 100,
        outputTokens: 50,
        reportedCostUsd: 0.042,
      }),
    ).toMatchObject({ costUsd: 0.042, costSource: 'reported' });
    expect(estimateUsage({ runtimeId: 'agy', inputTokens: 100, outputTokens: 50 })).toMatchObject({
      costUsd: undefined,
      costSource: 'quota',
    });
    const est = estimateUsage({
      runtimeId: 'codex',
      model: 'o4-mini',
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(est.costSource).toBe('estimated');
    expect(est.costUsd).toBeGreaterThan(0);

    // Reconciled core pricing + boundary checks
    expect(
      estimateUsage({
        runtimeId: 'codex',
        model: 'gpt-4o-mini',
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
      }).costUsd,
    ).toBeCloseTo(0.75, 6);
    expect(
      estimateUsage({
        runtimeId: 'codex',
        model: 'o30-local',
        inputTokens: 1_000,
        outputTokens: 1_000,
      }).costUsd,
    ).toBeUndefined();
  });
});

describe('ironman 3-layer enforcement', () => {
  it('blocks cloud runtimes and requires local-provider allowlist for pi/omp in Ironman mode', () => {
    for (const id of ['claude', 'agy', 'codex', 'gemini'] as const) {
      expect(() => assertIronmanAllowed(id, { ironmanMode: true })).toThrow(IronmanViolationError);
    }
    expect(() =>
      assertIronmanAllowed('pi', { ironmanMode: true, model: 'anthropic/claude-sonnet-4' }),
    ).toThrow(IronmanViolationError);
    expect(() => assertIronmanAllowed('pi', { ironmanMode: true })).toThrow(IronmanViolationError);
    expect(() =>
      assertIronmanAllowed('omp', { ironmanMode: true, model: 'unprefixed-model' }),
    ).toThrow(IronmanViolationError);
    expect(() =>
      assertIronmanAllowed('pi', { ironmanMode: true, model: 'ollama/qwen2.5-coder' }),
    ).not.toThrow();
    expect(() =>
      assertIronmanAllowed('omp', { ironmanMode: true, model: 'lmstudio/qwen2.5-coder' }),
    ).not.toThrow();
    expect(() => assertIronmanAllowed('ollama', { ironmanMode: true })).not.toThrow();
  });

  it('validates loopback IPs and blocks non-loopback or DNS-rebound hosts', async () => {
    expect(isLoopbackIp('127.0.0.1')).toBe(true);
    expect(isLoopbackIp('127.42.0.9')).toBe(true);
    expect(isLoopbackIp('::1')).toBe(true);
    expect(isLoopbackIp('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopbackIp('10.0.0.1')).toBe(false);
    expect(isLoopbackIp('169.254.169.254')).toBe(false);

    await expect(assertLoopbackUrl('http://127.0.0.1:11434/api/tags')).resolves.toBeInstanceOf(URL);
    await expect(assertLoopbackUrl('http://[::1]:11434/api/tags')).resolves.toBeInstanceOf(URL);
    await expect(assertLoopbackUrl('http://example.com/api/tags')).rejects.toThrow(
      IronmanViolationError,
    );
    await expect(assertLoopbackUrl('http://10.0.0.5:11434/api/tags')).rejects.toThrow(
      IronmanViolationError,
    );

    await expect(
      assertLoopbackUrl('http://localhost:11434/api/tags', {
        lookup: async () => [{ address: '127.0.0.1', family: 4 }],
      }),
    ).resolves.toBeInstanceOf(URL);

    await expect(
      assertLoopbackUrl('http://localhost:11434/api/tags', {
        lookup: async () => [
          { address: '127.0.0.1', family: 4 },
          { address: '93.184.216.34', family: 4 },
        ],
      }),
    ).rejects.toThrow(IronmanViolationError);
  });

  it('sanitizes child env in Ironman mode including secret env patterns', () => {
    const clean = sanitizeIronmanEnv({
      PATH: '/usr/bin',
      HTTP_PROXY: 'http://proxy:8080',
      HTTPS_PROXY: 'http://proxy:8080',
      ALL_PROXY: 'socks5://proxy:1080',
      ANTHROPIC_API_KEY: 'sk-ant-123',
      OPENAI_API_KEY: 'sk-123',
      GEMINI_API_KEY: 'AIza123',
      CUSTOM_PROVIDER_TOKEN: 'secret-tok',
      MY_DB_PASSWORD: 'pw',
    });
    expect(clean.HTTP_PROXY).toBeUndefined();
    expect(clean.HTTPS_PROXY).toBeUndefined();
    expect(clean.ALL_PROXY).toBeUndefined();
    expect(clean.ANTHROPIC_API_KEY).toBeUndefined();
    expect(clean.OPENAI_API_KEY).toBeUndefined();
    expect(clean.GEMINI_API_KEY).toBeUndefined();
    expect(clean.CUSTOM_PROVIDER_TOKEN).toBeUndefined();
    expect(clean.MY_DB_PASSWORD).toBeUndefined();
    expect(clean.PI_OFFLINE).toBe('1');
    expect(clean.NO_PROXY).toBe('*');
  });
});

describe('process-group cancellation escalation ladder', () => {
  it('escalates from SIGINT -> SIGTERM -> SIGKILL when child ignores signals', async () => {
    const child = safeSpawn(process.execPath, [STUBBORN_FIXTURE], {
      env: { ...process.env, IGNORE_SIGINT: '1', IGNORE_SIGTERM: '1' },
    });

    await new Promise<void>((resolve) => {
      child.stdout.once('data', () => resolve());
    });

    const signals: NodeJS.Signals[] = [];
    await cancelProcessGroup(child, {
      timings: {
        protocolWaitMs: 20,
        sigintWaitMs: 60,
        sigtermWaitMs: 60,
        sigkillWaitMs: 500,
      },
      onProtocolCancel: () => {},
      onSignal: (sig) => signals.push(sig),
    });

    expect(signals).toEqual(['SIGINT', 'SIGTERM', 'SIGKILL']);
    expect(child.signalCode === 'SIGKILL' || child.exitCode !== null).toBe(true);
  });
});

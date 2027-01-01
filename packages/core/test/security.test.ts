import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SecurityError,
  assertSafePath,
  clearRegisteredSecrets,
  expandTilde,
  generateId,
  generateToken,
  getGridstoneHome,
  hashToken,
  isLoopbackIp,
  redactObject,
  redactPaths,
  redactSecrets,
  registerEnvSecret,
  safeSpawn,
  sanitizeChildEnv,
  validateLoopbackHost,
  validateLoopbackWithDns,
  verifyTokenConstantTime,
} from '../src/security/index.js';

describe('security/paths', () => {
  let tmpRoot: string;
  let outsideDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-sec-root-'));
    outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-sec-out-'));
    fs.mkdirSync(path.join(tmpRoot, 'src'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, '.git', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, '.git', 'config'), '[core]\n');
    fs.writeFileSync(path.join(tmpRoot, 'src', 'index.ts'), 'export {};\n');
    fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'nope');
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
    Reflect.deleteProperty(process.env, 'GRIDSTONE_HOME');
  });

  it('allows valid existing and non-existent leaf paths inside root', () => {
    const existing = assertSafePath(tmpRoot, 'src/index.ts');
    expect(existing).toBe(path.join(fs.realpathSync(tmpRoot), 'src', 'index.ts'));

    const futureLeaf = assertSafePath(tmpRoot, 'src/nested/new-file.ts');
    expect(futureLeaf).toBe(path.join(fs.realpathSync(tmpRoot), 'src', 'nested', 'new-file.ts'));
  });

  it('rejects null bytes and traversal outside root', () => {
    expect(() => assertSafePath(tmpRoot, 'src/a\0b.ts')).toThrow(SecurityError);
    expect(() => assertSafePath(tmpRoot, '../outside.txt')).toThrow(SecurityError);
    expect(() => assertSafePath(tmpRoot, path.join(outsideDir, 'secret.txt'))).toThrow(
      SecurityError,
    );
  });

  it('rejects symlinks escaping root (existing and non-existent leaf)', () => {
    const link = path.join(tmpRoot, 'escape-link');
    fs.symlinkSync(outsideDir, link);
    expect(() => assertSafePath(tmpRoot, 'escape-link/secret.txt')).toThrow(SecurityError);
    expect(() => assertSafePath(tmpRoot, 'escape-link/new-file.txt')).toThrow(SecurityError);
  });

  it('blocks writes into .git/hooks, .git/config, .git/info/attributes, .git/modules/*/config, and .git pointer files', () => {
    expect(() => assertSafePath(tmpRoot, '.git/hooks/pre-commit')).toThrow(SecurityError);
    expect(() => assertSafePath(tmpRoot, '.git/config')).toThrow(SecurityError);
    expect(() => assertSafePath(tmpRoot, '.git/config.lock')).toThrow(SecurityError);
    expect(() => assertSafePath(tmpRoot, '.git/info/attributes')).toThrow(SecurityError);
    expect(() => assertSafePath(tmpRoot, '.git/modules/sub/config')).toThrow(SecurityError);

    const wtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-sec-wt-'));
    try {
      fs.writeFileSync(path.join(wtDir, '.git'), 'gitdir: /some/other/dir\n');
      expect(() => assertSafePath(wtDir, '.git')).toThrow(SecurityError);
    } finally {
      fs.rmSync(wtDir, { recursive: true, force: true });
    }
  });

  it('rejects dangling symlinks and expands tilde in getGridstoneHome', () => {
    const dangling = path.join(tmpRoot, 'dangling-link');
    fs.symlinkSync(path.join(outsideDir, 'missing-target'), dangling);
    expect(() => assertSafePath(tmpRoot, 'dangling-link')).toThrow(SecurityError);
    expect(() => assertSafePath(tmpRoot, 'dangling-link/child.txt')).toThrow(SecurityError);

    expect(expandTilde('~')).toBe(os.homedir());
    expect(expandTilde('~/foo/bar')).toBe(path.join(os.homedir(), 'foo/bar'));
    expect(expandTilde('~\\foo')).toBe(path.join(os.homedir(), 'foo'));
    expect(expandTilde('/abs/path')).toBe('/abs/path');

    process.env.GRIDSTONE_HOME = '~/custom-gs';
    expect(getGridstoneHome()).toBe(path.join(os.homedir(), 'custom-gs'));
  });

  it('respects GRIDSTONE_HOME override', () => {
    const custom = path.join(tmpRoot, 'custom-home');
    process.env.GRIDSTONE_HOME = custom;
    expect(getGridstoneHome()).toBe(path.resolve(custom));

    Reflect.deleteProperty(process.env, 'GRIDSTONE_HOME');
    expect(getGridstoneHome()).toBe(path.join(os.homedir(), '.gridstone'));
  });
});

describe('security/redact', () => {
  afterEach(() => {
    clearRegisteredSecrets();
  });

  it('scrubs common secret formats and registered env secrets', () => {
    const customSecret = 'my-ultra-secret-value-12345';
    registerEnvSecret(customSecret);
    registerEnvSecret('short'); // length < 12 should be ignored

    const sample = [
      'anthropic=sk-ant-api03-abcdef1234567890',
      'openai=sk-proj-abcdef1234567890',
      'google=AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz',
      'gh=ghp_1234567890abcdefghijklmnop',
      'slack=xoxb-1234567890-abcdef123456',
      `gitlab=${'glpat-'}1234567890abcdefghij`,
      'env=ANTHROPIC_API_KEY=plain-env-secret-value',
      'aws=AKIAIOSFODNN7EXAMPLE',
      'auth=Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
      'basic=Basic dXNlcjpwYXNzMTIzNDU=',
      'pem=-----BEGIN PRIVATE KEY-----\nMIIEowIBAAKCAQEA',
      `custom=${customSecret}`,
      'short=short',
    ].join('\n');

    const redacted = redactSecrets(sample);
    expect(redacted).not.toContain('sk-ant-api03');
    expect(redacted).not.toContain('sk-proj-');
    expect(redacted).not.toContain('AIzaSy');
    expect(redacted).not.toContain('ghp_1234567890');
    expect(redacted).not.toContain('xoxb-1234567890');
    expect(redacted).not.toContain('glpat-1234567890');
    expect(redacted).not.toContain('plain-env-secret-value');
    expect(redacted).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(redacted).not.toContain('eyJhbGci');
    expect(redacted).not.toContain('dXNlcjpwYXNz');
    expect(redacted).not.toContain('MIIEowIBAAKCAQEA');
    expect(redacted).not.toContain(customSecret);
    expect(redacted).toContain('Bearer [REDACTED]');
    expect(redacted).toContain('Basic [REDACTED]');
    expect(redacted).toContain('short=short');
    expect(redacted).toContain('ANTHROPIC_API_KEY=[REDACTED]');
  });

  it('redacts sensitive object keys while preserving numeric counters, auth metadata, and Errors', () => {
    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;

    const err = new Error('boom sk-ant-secret1234567890');
    const input = {
      apiKey: 'plain-value-here',
      auth_method: 'oauth',
      auth_state: 'authenticated',
      auth_mode: 'browser',
      token_count: 99,
      output_token_limit: 4096,
      err,
      nested: {
        password: 'hunter2password',
        authorization: 'Bearer abcdefghijkl',
        cookie: 'sid=123456',
        private_key: 'xyz',
        inputTokens: 420,
        note: 'token sk-ant-secret123456789',
      },
      circular,
    };

    const result = redactObject(input);
    expect(result.apiKey).toBe('[REDACTED]');
    expect(result.auth_method).toBe('oauth');
    expect(result.auth_state).toBe('authenticated');
    expect(result.auth_mode).toBe('browser');
    expect(result.token_count).toBe(99);
    expect(result.output_token_limit).toBe(4096);
    expect((result.err as unknown as Record<string, unknown>).name).toBe('Error');
    expect((result.err as unknown as Record<string, unknown>).message).toBe('boom [REDACTED]');
    expect(typeof (result.err as unknown as Record<string, unknown>).stack).toBe('string');
    expect(result.nested.password).toBe('[REDACTED]');
    expect(result.nested.authorization).toBe('[REDACTED]');
    expect(result.nested.cookie).toBe('[REDACTED]');
    expect(result.nested.private_key).toBe('[REDACTED]');
    expect(result.nested.inputTokens).toBe(420);
    expect(result.nested.note).not.toContain('sk-ant-');
    expect((result.circular as Record<string, unknown>).self).toBe('[CIRCULAR]');

    expect(redactPaths('/Users/alice/.local/bin/pi')).toBe('~/.local/bin/pi');
    expect(redactPaths('err in /home/bob/repo/a.ts')).toBe('err in ~/repo/a.ts');
    expect(redactPaths('C:\\Users\\Carol\\bin\\pi.exe')).toBe('~\\bin\\pi.exe');
    expect(redactPaths('https://example.com/home/bob')).toBe('https://example.com/home/bob');
  });
});

describe('security/tokens', () => {
  it('generates tokens, hashes with SHA-256, and verifies in constant time', () => {
    const token = generateToken(32);
    expect(token.length).toBeGreaterThanOrEqual(40);
    const hash = hashToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyTokenConstantTime(token, hash)).toBe(true);
    expect(verifyTokenConstantTime(`${token}x`, hash)).toBe(false);
    expect(verifyTokenConstantTime(token, 'not-a-hash')).toBe(false);
  });

  it('generates UUIDv7 IDs', () => {
    const id = generateId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('security/loopback', () => {
  it('accepts strictly loopback hosts and rejects external/unsafe URLs', () => {
    expect(validateLoopbackHost('http://127.0.0.1:4370/api').hostname).toBe('127.0.0.1');
    expect(validateLoopbackHost('http://127.0.0.2:4370/api').hostname).toBe('127.0.0.2');
    expect(validateLoopbackHost('http://[::1]:11434/').hostname).toBe('[::1]');
    expect(validateLoopbackHost('https://localhost:8443/v1').hostname).toBe('localhost');
    expect(isLoopbackIp('::ffff:7f00:0001')).toBe(true);
    expect(isLoopbackIp('0:0:0:0:0:ffff:7f00:0002')).toBe(true);
    expect(isLoopbackIp('::ffff:0a00:0001')).toBe(false);

    expect(() => validateLoopbackHost('http://0.0.0.0:4370')).toThrow(SecurityError);
    expect(() => validateLoopbackHost('http://example.com')).toThrow(SecurityError);
    expect(() => validateLoopbackHost('http://169.254.169.254/latest')).toThrow(SecurityError);
    expect(() => validateLoopbackHost('ftp://127.0.0.1:21')).toThrow(SecurityError);
    expect(() => validateLoopbackHost('http://user:pass@127.0.0.1:4370')).toThrow(SecurityError);
    expect(() => validateLoopbackHost('http://@127.0.0.1:4370')).toThrow(SecurityError);
  });

  it('validates DNS resolution for localhost', async () => {
    const url = await validateLoopbackWithDns('http://127.0.0.1:4370');
    expect(url.hostname).toBe('127.0.0.1');
    const localUrl = await validateLoopbackWithDns('http://localhost:4370');
    expect(localUrl.hostname).toBe('localhost');
  });
});

describe('security/spawn', () => {
  it('strips GRIDSTONE_* secrets from sanitized child env', () => {
    const env = sanitizeChildEnv(
      {
        PATH: '/usr/bin',
        HOME: '/tmp',
        GRIDSTONE_LOCAL_TOKEN: 'supersecret',
        GRIDSTONE_API_KEY: 'secret',
        AWS_SECRET_ACCESS_KEY: 'secret',
        CUSTOM_ALLOWED: 'yes',
      },
      ['CUSTOM_ALLOWED'],
    );
    expect(env.PATH).toBe('/usr/bin');
    expect(env.CUSTOM_ALLOWED).toBe('yes');
    expect(env.GRIDSTONE_LOCAL_TOKEN).toBeUndefined();
    expect(env.GRIDSTONE_API_KEY).toBeUndefined();
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
  });

  it('executes with shell: false and captures stdout safely', async () => {
    const res = await safeSpawn(process.execPath, [
      '-e',
      'console.log(process.argv[1])',
      '$(echo pwned)',
    ]);
    expect(res.exitCode).toBe(0);
    expect(res.stdout.trim()).toBe('$(echo pwned)');
  });

  it('enforces timeout and marks timedOut', async () => {
    const res = await safeSpawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], {
      timeoutMs: 120,
    });
    expect(res.timedOut).toBe(true);
  });

  it('rejects null bytes in argv', async () => {
    await expect(safeSpawn(process.execPath, ['bad\0arg'])).rejects.toThrow(SecurityError);
  });
});

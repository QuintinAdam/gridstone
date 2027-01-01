import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  RUNTIME_LOGIN_COMMANDS,
  SHELL_PATH_END_MARKER,
  SHELL_PATH_START_MARKER,
  buildDefaultDevPaths,
  extractShellPathFromOutput,
  getRuntimeLoginCommand,
  isAllowedExternalUrl,
  isLoopbackUrl,
  mergePaths,
} from '../src/helpers.js';

describe('@gridstone/desktop helpers', () => {
  describe('getRuntimeLoginCommand', () => {
    it('returns whitelisted commands for supported runtimes', () => {
      expect(getRuntimeLoginCommand('claude')).toEqual(['claude', 'auth', 'login']);
      expect(getRuntimeLoginCommand('agy')).toEqual(['agy', 'login']);
      expect(getRuntimeLoginCommand('pi')).toEqual(['pi', 'auth', 'login']);
      expect(getRuntimeLoginCommand('omp')).toEqual(['omp', 'login']);
      expect(getRuntimeLoginCommand('codex')).toEqual(['codex', 'login']);
      expect(getRuntimeLoginCommand('gemini')).toEqual(['gemini']);
      expect(getRuntimeLoginCommand('ollama')).toEqual(['ollama', 'serve']);
      expect(Object.keys(RUNTIME_LOGIN_COMMANDS).sort()).toEqual([
        'agy',
        'claude',
        'codex',
        'gemini',
        'ollama',
        'omp',
        'pi',
      ]);
    });

    it('returns a copy so callers cannot mutate the whitelist', () => {
      const cmd = getRuntimeLoginCommand('claude') as string[];
      cmd.push('--injected');
      expect(getRuntimeLoginCommand('claude')).toEqual(['claude', 'auth', 'login']);
    });

    it('rejects runtimes without login commands, unknown IDs, arbitrary input, and prototype keys', () => {
      expect(getRuntimeLoginCommand('local-openai')).toBeNull();
      expect(getRuntimeLoginCommand('mock')).toBeNull();
      expect(getRuntimeLoginCommand('')).toBeNull();
      expect(getRuntimeLoginCommand('unknown')).toBeNull();
      expect(getRuntimeLoginCommand('claude && rm -rf /')).toBeNull();
      expect(getRuntimeLoginCommand('__proto__')).toBeNull();
      expect(getRuntimeLoginCommand('constructor')).toBeNull();
      expect(getRuntimeLoginCommand('toString')).toBeNull();
    });
  });

  describe('isAllowedExternalUrl', () => {
    it('allows http and https URLs', () => {
      expect(isAllowedExternalUrl('https://github.com/QuintinAdam/gridstone')).toBe(true);
      expect(isAllowedExternalUrl('http://127.0.0.1:4370/inbox')).toBe(true);
    });

    it('rejects non-http(s) schemes and malformed URLs', () => {
      expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
      expect(isAllowedExternalUrl('file:///etc/passwd')).toBe(false);
      expect(isAllowedExternalUrl('data:text/html,hi')).toBe(false);
      expect(isAllowedExternalUrl('ftp://example.com')).toBe(false);
      expect(isAllowedExternalUrl('gridstone://open')).toBe(false);
      expect(isAllowedExternalUrl('')).toBe(false);
      expect(isAllowedExternalUrl('not a url')).toBe(false);
    });
  });

  describe('isLoopbackUrl', () => {
    it('matches loopback URLs and optional expected port', () => {
      expect(isLoopbackUrl('http://127.0.0.1:4370/', 4370)).toBe(true);
      expect(isLoopbackUrl('http://localhost:4370/inbox', 4370)).toBe(true);
      expect(isLoopbackUrl('http://[::1]:4370/', 4370)).toBe(true);
      expect(isLoopbackUrl('http://127.0.0.1:9999/', 4370)).toBe(false);
      expect(isLoopbackUrl('https://github.com/QuintinAdam/gridstone')).toBe(false);
      expect(isLoopbackUrl('file:///Users/test/index.html')).toBe(false);
    });
  });

  describe('mergePaths', () => {
    it('deduplicates and preserves order across existing and extra entries', () => {
      expect(mergePaths('/usr/bin:/bin::/usr/bin', ['/opt/homebrew/bin', '/bin', ''], ':')).toBe(
        '/usr/bin:/bin:/opt/homebrew/bin',
      );
      expect(mergePaths('', ['/a', '/b', '/a'], ':')).toBe('/a:/b');
    });

    it('supports custom delimiters', () => {
      expect(mergePaths('C:\\Windows;C:\\Tools', ['C:\\Tools', 'D:\\Bin'], ';')).toBe(
        'C:\\Windows;C:\\Tools;D:\\Bin',
      );
    });
  });

  describe('buildDefaultDevPaths', () => {
    it('builds standard developer CLI bin directories from homeDir', () => {
      const home = '/Users/dev';
      expect(buildDefaultDevPaths(home)).toEqual([
        path.join(home, '.local', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
        path.join(home, '.local', 'share', 'mise', 'shims'),
        path.join(home, '.cargo', 'bin'),
        path.join(home, '.volta', 'bin'),
        '/usr/bin',
        '/bin',
      ]);
    });
  });

  describe('extractShellPathFromOutput', () => {
    it('extracts PATH wrapped in sentinel markers and strips ANSI sequences/banners', () => {
      const noisy = `\u001b[32mWelcome banner!\u001b[0m\n${SHELL_PATH_START_MARKER}/opt/homebrew/bin:\u001b[1m/usr/bin\u001b[0m:/bin${SHELL_PATH_END_MARKER}\ntrailing noise`;
      expect(extractShellPathFromOutput(noisy)).toBe('/opt/homebrew/bin:/usr/bin:/bin');
    });

    it('returns null when markers are missing or extracted value is empty', () => {
      expect(extractShellPathFromOutput('/usr/bin:/bin')).toBeNull();
      expect(
        extractShellPathFromOutput(`${SHELL_PATH_START_MARKER}   ${SHELL_PATH_END_MARKER}`),
      ).toBeNull();
      expect(extractShellPathFromOutput(`${SHELL_PATH_START_MARKER}/usr/bin`)).toBeNull();
    });
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CircuitBreaker,
  MAX_DIFF_SUMMARY_BYTES,
  PR_WATCH_BACKOFF_SCHEDULE_MS,
  PrWatchTracker,
  TOOL_CALL_RING_BUFFER_SIZE,
  auditMediaForPii,
  buildAttachPrCommentArgs,
  checkDrift,
  compactDiffForJudge,
  getNextBackoffMs,
  isValidLuhn,
  parseCheckRuns,
  parseReviewThreads,
  reconcileTodos,
  scanTextForPii,
  shouldFailDrift,
  stripJpegMetadata,
  stripPngMetadata,
} from '../src/index.js';

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(0x12345678, 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function makeSyntheticPng(extraChunks: Buffer[]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = makePngChunk('IHDR', Buffer.alloc(13));
  const idat = makePngChunk('IDAT', Buffer.from([1, 2, 3, 4]));
  const iend = makePngChunk('IEND', Buffer.alloc(0));
  return Buffer.concat([sig, ihdr, ...extraChunks, idat, iend]);
}

function makeJpegSegment(marker: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = marker;
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

function makeSyntheticJpeg(): { buf: Buffer; scanData: Buffer } {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = makeJpegSegment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1'));
  const app1 = makeJpegSegment(0xe1, Buffer.from('Exif\0\0owner=dev@example.com', 'latin1'));
  const app2 = makeJpegSegment(0xe2, Buffer.from('ICC_PROFILE\0secret-icc', 'latin1'));
  const app12 = makeJpegSegment(0xec, Buffer.from('Ducky\0picture-info', 'latin1'));
  const app13 = makeJpegSegment(0xed, Buffer.from('Photoshop 3.0\0iptc-author', 'latin1'));
  const com = makeJpegSegment(0xfe, Buffer.from('captured from /Users/alice/app', 'latin1'));
  const scanData = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xaa, 0xbb, 0xff, 0xd9,
  ]);
  return {
    buf: Buffer.concat([soi, app0, app1, app2, app12, app13, com, scanData]),
    scanData,
  };
}

describe('drift guardrail', () => {
  it('caps compact diff summary to 16 KB and invokes pluggable judge', async () => {
    const bigDiff = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,1 +1,1 @@',
      ...Array.from({ length: 1000 }, (_, i) => `@@ -${i},1 +${i},1 @@ ${'é'.repeat(20)}`),
    ].join('\n');

    const compact = compactDiffForJudge(['src/a.ts'], '1 file changed', bigDiff);
    expect(Buffer.byteLength(compact, 'utf8')).toBeLessThanOrEqual(MAX_DIFF_SUMMARY_BYTES);

    let receivedBytes = 0;
    const judgeResult = await checkDrift({
      planMarkdown: 'Update `src/a.ts`',
      changedFiles: ['src/a.ts', 'src/unexpected.ts'],
      diffText: bigDiff,
      judge: async (input) => {
        receivedBytes = Buffer.byteLength(input.compactDiff, 'utf8');
        return {
          status: 'major_drift',
          unexpectedFiles: ['src/unexpected.ts'],
          missingPlanItems: [],
          summary: 'Unexpected file modified.',
        };
      },
    });
    expect(receivedBytes).toBeLessThanOrEqual(MAX_DIFF_SUMMARY_BYTES);
    expect(shouldFailDrift(judgeResult, 'major_drift')).toBe(true);
  });

  it('uses heuristic fallback when no judge callback is provided', async () => {
    const aligned = await checkDrift({
      planMarkdown: '- [x] Update `src/foo.ts`\n- [x] Add `test/foo.test.ts`',
      changedFiles: ['src/foo.ts', 'test/foo.test.ts'],
    });
    expect(aligned.status).toBe('aligned');

    const major = await checkDrift({
      planMarkdown: '- [ ] Update `src/foo.ts`',
      changedFiles: ['src/other.ts', 'src/unrelated.ts'],
    });
    expect(major.status).toBe('major_drift');
    expect(major.unexpectedFiles).toEqual(['src/other.ts', 'src/unrelated.ts']);
    expect(major.missingPlanItems).toEqual(['Update `src/foo.ts`']);

    // Full relative path in plan must not match same basename in another directory.
    const sameBasenameDrift = await checkDrift({
      planMarkdown: '- [x] Update `packages/foo/index.ts`',
      changedFiles: ['packages/bar/index.ts'],
    });
    expect(sameBasenameDrift.unexpectedFiles).toEqual(['packages/bar/index.ts']);
  });
});

describe('todo reconciliation guardrail', () => {
  it('detects unchecked plan items (ignoring fenced blocks), runtime todos, and added diff stubs', () => {
    const planMarkdown = `
# Plan
- [x] Done task
- [ ] Pending task
\`\`\`md
- [ ] Ignored inside fence
\`\`\`
`;
    const diffText = `
diff --git a/src/service.ts b/src/service.ts
+++ b/src/service.ts
@@ -10,2 +10,5 @@
 const a = 1;
+// TODO: handle retry case
+// FIXME: validate input
 const b = 2;
`;
    const result = reconcileTodos({
      planMarkdown,
      diffText,
      runtimeTodos: [{ text: 'Runtime leftover', done: false }],
      failOnUncheckedPlanItems: true,
    });
    expect(result.ok).toBe(false);
    expect(result.uncheckedPlanItems).toEqual(['Pending task', 'Runtime leftover']);
    expect(result.addedStubs).toEqual([
      { file: 'src/service.ts', line: 11, text: '// TODO: handle retry case' },
      { file: 'src/service.ts', line: 12, text: '// FIXME: validate input' },
    ]);
  });
});

describe('PII metadata scrubber and regex scanner', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('strips PNG tEXt, iTXt, zTXt, and eXIf chunks while keeping image chunks', () => {
    const textChunk = makePngChunk('tEXt', Buffer.from('Author\0alice@example.com', 'latin1'));
    const itxtChunk = makePngChunk('iTXt', Buffer.from('Comment\0\0\0\0\0/Users/alice', 'utf8'));
    const ztxtChunk = makePngChunk(
      'zTXt',
      Buffer.concat([
        Buffer.from('Secret\0\0', 'latin1'),
        deflateSync(Buffer.from('sk-abcdefghijklmnopqrstuvwxyz1234')),
      ]),
    );
    const exifChunk = makePngChunk('eXIf', Buffer.from('EXIF 192.168.1.42', 'latin1'));

    const png = makeSyntheticPng([textChunk, itxtChunk, ztxtChunk, exifChunk]);
    const scrubbed = stripPngMetadata(png);
    expect(scrubbed.strippedChunks).toEqual(['tEXt', 'iTXt', 'zTXt', 'eXIf']);
    expect(scrubbed.buffer.includes(Buffer.from('tEXt'))).toBe(false);
    expect(scrubbed.buffer.includes(Buffer.from('iTXt'))).toBe(false);
    expect(scrubbed.buffer.includes(Buffer.from('zTXt'))).toBe(false);
    expect(scrubbed.buffer.includes(Buffer.from('eXIf'))).toBe(false);
    expect(scrubbed.buffer.includes(Buffer.from('IHDR'))).toBe(true);
    expect(scrubbed.buffer.includes(Buffer.from('IDAT'))).toBe(true);
    expect(scrubbed.buffer.includes(Buffer.from('IEND'))).toBe(true);
    expect(scrubbed.extractedMetadataText.length).toBe(4);
  });

  it('strips JPEG APP1, APP2, APP12, APP13, and COM segments while preserving SOS scan data byte-for-byte', () => {
    const { buf, scanData } = makeSyntheticJpeg();
    const scrubbed = stripJpegMetadata(buf);
    expect(scrubbed.strippedChunks).toEqual(['APP1', 'APP2', 'APP12', 'APP13', 'COM']);
    expect(scrubbed.buffer.includes(Buffer.from('owner=dev@example.com'))).toBe(false);
    expect(scrubbed.buffer.includes(Buffer.from('secret-icc'))).toBe(false);
    expect(scrubbed.buffer.includes(Buffer.from('picture-info'))).toBe(false);
    expect(scrubbed.buffer.includes(Buffer.from('iptc-author'))).toBe(false);
    expect(scrubbed.buffer.includes(Buffer.from('/Users/alice'))).toBe(false);
    expect(
      scrubbed.buffer.subarray(scrubbed.buffer.length - scanData.length).equals(scanData),
    ).toBe(true);
  });

  it('detects API keys, JWTs, emails, phones, Luhn credit cards, private/Tailscale IPs, and /Users paths', () => {
    expect(isValidLuhn('4111 1111 1111 1111')).toBe(true);
    expect(isValidLuhn('4111 1111 1111 1112')).toBe(false);

    const sample = [
      'openai=sk-1234567890abcdefghijklmnop',
      'gh=ghp_1234567890abcdefghij12345',
      'gho=gho_1234567890abcdefghij12345',
      'ghs=ghs_1234567890abcdefghij12345',
      'pat=github_pat_1234567890abcdefghij12345',
      `slack=${'xoxb'}-1234567890-1234567890-abcdef`,
      `gitlab=${'glpat'}-1234567890abcdefghij`,
      'aws=AKIAIOSFODNN7EXAMPLE',
      'gcp=AIzaSyD-1234567890abcdefghijklmnopqrstuvwxyz',
      '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkq\n-----END PRIVATE KEY-----',
      `jwt=${['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'].join('.')}`,
      'email=dev@example.org',
      'phone=(415) 555-0199',
      'card=4111-1111-1111-1111',
      'badcard=4111-1111-1111-1112',
      'lan=192.168.10.25',
      'tailscale=100.64.12.34',
      'ts6=fd7a:115c:a1e0::1234:5678',
      'path=/Users/developer/secret.env',
      'linux=/home/alice/.ssh/id_rsa',
      'win=C:\\Users\\bob\\secrets.txt',
    ].join('\n');

    const findings = scanTextForPii(sample, 'ocr');
    const kinds = new Set(findings.map((f) => f.kind));
    expect(kinds.has('api_key')).toBe(true);
    expect(kinds.has('token')).toBe(true);
    expect(kinds.has('email')).toBe(true);
    expect(kinds.has('phone')).toBe(true);
    expect(kinds.has('credit_card')).toBe(true);
    expect(kinds.has('private_ip')).toBe(true);
    expect(kinds.has('local_path')).toBe(true);
    expect(findings.filter((f) => f.kind === 'api_key').length).toBe(9);
    expect(findings.filter((f) => f.kind === 'token').length).toBe(2);
    expect(findings.filter((f) => f.kind === 'credit_card').length).toBe(1);
    expect(findings.filter((f) => f.kind === 'private_ip').length).toBe(3);
    expect(findings.filter((f) => f.kind === 'local_path').length).toBe(3);
    // Ensure raw secret is redacted in matchPreview.
    expect(findings.every((f) => !f.matchPreview.includes('1234567890'))).toBe(true);
  });

  it('runs auditMediaForPii with pluggable OCR callback and generates safe gh pr comment argv', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridstone-pii-'));
    tempDirs.push(dir);
    const pngPath = path.join(dir, 'shot.png');
    const png = makeSyntheticPng([makePngChunk('tEXt', Buffer.from('note\0clean', 'latin1'))]);
    fs.writeFileSync(pngPath, png);

    const cleanAudit = await auditMediaForPii({
      filePath: pngPath,
      ocrCallback: async () => ({ text: 'All buttons rendered cleanly', engine: 'vision' }),
    });
    expect(cleanAudit.clean).toBe(true);
    expect(cleanAudit.metadataStripped).toBe(true);
    expect(cleanAudit.ocrEngine).toBe('vision');

    const flaggedAudit = await auditMediaForPii({
      filePath: pngPath,
      ocrCallback: async () => ({
        text: `Token: ${['ghp', '1234567890abcdefghij12345'].join('_')}`,
        engine: 'vision',
      }),
    });
    expect(flaggedAudit.clean).toBe(false);
    expect(flaggedAudit.findings[0]?.kind).toBe('api_key');

    const args = buildAttachPrCommentArgs(42, '/tmp/body.md', [
      { path: '/tmp/shot.png', alt: 'Dashboard screenshot' },
    ]);
    expect(args).toEqual([
      'pr',
      'comment',
      '42',
      '--body-file',
      '/tmp/body.md',
      '--attach',
      '/tmp/shot.png#Dashboard screenshot',
    ]);
    expect(() => buildAttachPrCommentArgs('--evil', '/tmp/body.md', [])).toThrow(
      /Invalid PR identifier/,
    );
  });
});

describe('pr-watch guardrail', () => {
  it('handles ETag conditional polling, exponential backoff, check-runs, review threads, and bounded auto-fix', () => {
    expect(PR_WATCH_BACKOFF_SCHEDULE_MS).toEqual([15_000, 30_000, 60_000, 120_000]);
    expect(getNextBackoffMs(0)).toBe(15_000);
    expect(getNextBackoffMs(1)).toBe(30_000);
    expect(getNextBackoffMs(2)).toBe(60_000);
    expect(getNextBackoffMs(3)).toBe(120_000);
    expect(getNextBackoffMs(99)).toBe(120_000);

    const tracker = new PrWatchTracker({ maxAutoFixIterations: 2 });
    const first = tracker.recordPollResult(
      '/repos/org/app/commits/sha/check-runs',
      {
        status: 200,
        etag: '"abc123"',
        body: {
          check_runs: [
            { id: 1, name: 'lint', status: 'completed', conclusion: 'success' },
            { id: 2, name: 'test', status: 'completed', conclusion: 'failure' },
          ],
        },
      },
      {
        parseChecks: true,
        reviewThreadsPayload: {
          data: {
            repository: {
              pullRequest: {
                reviewThreads: {
                  nodes: [
                    { id: 't1', isResolved: true },
                    {
                      id: 't2',
                      isResolved: false,
                      path: 'src/a.ts',
                      line: 10,
                      comments: {
                        nodes: [{ body: 'Please fix null check', author: { login: 'reviewer' } }],
                      },
                    },
                  ],
                },
              },
            },
          },
        },
      },
    );

    expect(first.notModified).toBe(false);
    expect(first.needsAutoFix).toBe(true);
    expect(first.checks?.failed).toBe(1);
    expect(first.reviewThreads?.unresolved).toBe(1);
    expect(tracker.etags.getHeaders('/repos/org/app/commits/sha/check-runs')).toEqual({
      'If-None-Match': '"abc123"',
    });

    const notMod1 = tracker.recordPollResult('/repos/org/app/commits/sha/check-runs', {
      status: 304,
    });
    const notMod2 = tracker.recordPollResult('/repos/org/app/commits/sha/check-runs', {
      status: 304,
    });
    const notMod3 = tracker.recordPollResult('/repos/org/app/commits/sha/check-runs', {
      status: 304,
    });
    expect(notMod1.nextDelayMs).toBe(30_000);
    expect(notMod2.nextDelayMs).toBe(60_000);
    expect(notMod3.nextDelayMs).toBe(120_000);

    expect(tracker.recordAutoFixIteration().allowed).toBe(true);
    expect(tracker.recordAutoFixIteration().allowed).toBe(true);
    expect(tracker.recordAutoFixIteration().allowed).toBe(false);
    expect(
      tracker.shouldAttemptAutoFix(
        parseCheckRuns({ check_runs: [{ status: 'completed', conclusion: 'failure' }] }),
      ),
    ).toBe(false);
    expect(parseReviewThreads({ nodes: [{ id: 'x', isResolved: false }] }).unresolved).toBe(1);

    // 0 check runs must NOT report allGreen.
    expect(parseCheckRuns({ check_runs: [] }).allGreen).toBe(false);

    // HTTP 403 / 429 / 5xx must be treated as errors with exponential backoff (never resetting to 15s).
    const errTracker = new PrWatchTracker();
    const r429 = errTracker.recordPollResult('/checks', { status: 429 }, { parseChecks: true });
    expect(r429.error).toBe(true);
    expect(r429.status).toBe(429);
    expect(r429.nextDelayMs).toBe(15_000);
    const r503 = errTracker.recordPollResult('/checks', { status: 503 }, { parseChecks: true });
    expect(r503.error).toBe(true);
    expect(r503.nextDelayMs).toBe(30_000);
    const r403 = errTracker.recordPollResult('/checks', { status: 403 }, { parseChecks: true });
    expect(r403.error).toBe(true);
    expect(r403.nextDelayMs).toBe(60_000);
  });
});

describe('circuit breaker', () => {
  it('trips on maxTurnsPerStage, maxCostUsd, maxWallClockMs, and noProgressTurnLimit', () => {
    const turnCb = new CircuitBreaker({ maxTurnsPerStage: 2 });
    expect(turnCb.recordTurn().open).toBe(false);
    expect(turnCb.recordTurn().open).toBe(false);
    const turnTrip = turnCb.recordTurn();
    expect(turnTrip.open).toBe(true);
    expect(turnTrip.reason).toBe('max_turns');

    const costCb = new CircuitBreaker({ maxCostUsd: 1.0 });
    expect(costCb.recordCost(0.6).open).toBe(false);
    const costTrip = costCb.recordCost(0.5);
    expect(costTrip.open).toBe(true);
    expect(costTrip.reason).toBe('max_cost');

    let now = 1000;
    const clockCb = new CircuitBreaker({ maxWallClockMs: 500 }, { nowFn: () => now });
    now = 1600;
    const clockTrip = clockCb.checkWallClock();
    expect(clockTrip.open).toBe(true);
    expect(clockTrip.reason).toBe('max_wall_clock');

    const progressCb = new CircuitBreaker({ noProgressTurnLimit: 3 });
    expect(progressCb.recordTurn({ hasProgress: false }).open).toBe(false);
    expect(progressCb.recordTurn({ hasProgress: false }).open).toBe(false);
    const progressTrip = progressCb.recordTurn({ hasProgress: false });
    expect(progressTrip.open).toBe(true);
    expect(progressTrip.reason).toBe('no_progress');
  });

  it('trips on repeated identical tool calls within ring buffer of size 12 regardless of arg key order', () => {
    const cb = new CircuitBreaker({ identicalToolCallLimit: 3 });
    expect(cb.recordToolCall('read_file', { a: 1, b: 2 }, 'same   output').open).toBe(false);
    for (let i = 0; i < 5; i += 1) {
      expect(cb.recordToolCall('grep', { q: `term-${i}` }, `match-${i}`).open).toBe(false);
    }
    expect(cb.recordToolCall('read_file', { b: 2, a: 1 }, 'same output').open).toBe(false);
    const trip = cb.recordToolCall('read_file', { a: 1, b: 2 }, 'same\noutput');
    expect(trip.open).toBe(true);
    expect(trip.reason).toBe('identical_tool_call');
    expect(cb.getToolCallHistorySize()).toBeLessThanOrEqual(TOOL_CALL_RING_BUFFER_SIZE);
  });
});

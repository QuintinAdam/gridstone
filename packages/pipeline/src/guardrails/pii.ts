import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { type PiiAuditResult, type PiiFinding, sanitizeChildEnv } from '@gridstone/core';

export interface ExtendedPiiAuditResult extends PiiAuditResult {
  readonly warning?: string;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const STRIPPABLE_PNG_CHUNKS = new Set(['tEXt', 'iTXt', 'zTXt', 'eXIf']);

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.avi']);

export interface BinaryScrubResult {
  readonly buffer: Buffer;
  readonly strippedChunks: string[];
  readonly extractedMetadataText: string[];
}

export interface VideoScrubResult {
  readonly stripped: boolean;
  readonly reason?: string;
}

export interface OcrResult {
  readonly text: string;
  readonly engine: 'vision' | 'tesseract' | 'none';
}

export type OcrCallback = (filePath: string) => Promise<OcrResult>;

export interface PiiAuditInput {
  readonly filePath: string;
  readonly sanitizedOutputPath?: string;
  readonly stripMetadata?: boolean;
  readonly ocr?: 'auto' | 'vision' | 'tesseract' | 'none';
  readonly ocrCallback?: OcrCallback;
  readonly extraPatterns?: readonly string[];
  readonly skipVideoFfmpeg?: boolean;
}

export interface PrAttachmentSpec {
  readonly path: string;
  readonly alt: string;
}

function isPngBuffer(buf: Buffer): boolean {
  return buf.length >= PNG_SIGNATURE.length && buf.subarray(0, 8).equals(PNG_SIGNATURE);
}

function isJpegBuffer(buf: Buffer): boolean {
  return buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8;
}

function extractPngMetadataText(chunkType: string, data: Buffer): string | null {
  if (chunkType === 'tEXt') {
    return data.toString('latin1').replaceAll('\0', ': ');
  }
  if (chunkType === 'iTXt') {
    return data.toString('utf8').replaceAll('\0', ' ');
  }
  if (chunkType === 'zTXt') {
    const nulIdx = data.indexOf(0);
    if (nulIdx >= 0 && nulIdx + 2 <= data.length) {
      const key = data.subarray(0, nulIdx).toString('latin1');
      const compressionMethod = data[nulIdx + 1];
      if (compressionMethod === 0) {
        try {
          const inflated = inflateSync(data.subarray(nulIdx + 2)).toString('latin1');
          return `${key}: ${inflated}`;
        } catch {
          return key;
        }
      }
    }
    return null;
  }
  if (chunkType === 'eXIf') {
    // Capture printable ASCII runs inside EXIF blobs for regex scanning.
    const printable = data
      .toString('latin1')
      .replace(/[^\x20-\x7e]+/g, ' ')
      .trim();
    return printable || null;
  }
  return null;
}

/**
 * Pure-JS PNG metadata scrubber. Strips tEXt, iTXt, zTXt, and eXIf chunks while
 * preserving all image chunks and original CRCs byte-for-byte.
 */
export function stripPngMetadata(buffer: Buffer): BinaryScrubResult {
  if (!isPngBuffer(buffer)) {
    throw new Error('Input buffer is not a valid PNG file');
  }

  const kept: Buffer[] = [buffer.subarray(0, 8)];
  const strippedChunks: string[] = [];
  const extractedMetadataText: string[] = [];

  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const chunkType = buffer.toString('ascii', offset + 4, offset + 8);
    const chunkEnd = offset + 12 + length;

    if (chunkEnd > buffer.length) {
      throw new Error(`Truncated PNG chunk "${chunkType}" at offset ${offset}`);
    }

    if (STRIPPABLE_PNG_CHUNKS.has(chunkType)) {
      strippedChunks.push(chunkType);
      const data = buffer.subarray(offset + 8, offset + 8 + length);
      const extracted = extractPngMetadataText(chunkType, data);
      if (extracted) {
        extractedMetadataText.push(extracted);
      }
    } else {
      kept.push(buffer.subarray(offset, chunkEnd));
    }

    offset = chunkEnd;
    if (chunkType === 'IEND') {
      break;
    }
  }

  return {
    buffer: Buffer.concat(kept),
    strippedChunks,
    extractedMetadataText,
  };
}

const STRIPPABLE_JPEG_MARKERS: ReadonlyMap<number, string> = new Map([
  [0xe1, 'APP1'],
  [0xe2, 'APP2'],
  [0xec, 'APP12'],
  [0xed, 'APP13'],
  [0xfe, 'COM'],
]);

/**
 * Pure-JS JPEG metadata scrubber. Strips APP1 (EXIF/XMP), APP2 (ICC/MPF),
 * APP12 (Ducky/PictureInfo), APP13 (IPTC/Photoshop), and COM (comment) segments
 * while preserving image headers and entropy-coded scan data byte-for-byte.
 */
export function stripJpegMetadata(buffer: Buffer): BinaryScrubResult {
  if (!isJpegBuffer(buffer)) {
    throw new Error('Input buffer is not a valid JPEG file');
  }

  const kept: Buffer[] = [buffer.subarray(0, 2)];
  const strippedChunks: string[] = [];
  const extractedMetadataText: string[] = [];

  let offset = 2;
  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      throw new Error(`Expected JPEG marker prefix 0xFF at offset ${offset}`);
    }

    const markerStart = offset;
    while (offset < buffer.length && buffer[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buffer.length) {
      break;
    }

    const marker = buffer[offset]!;
    offset += 1;

    // SOS (Start of Scan): remainder of file is entropy-coded image stream + EOI.
    if (marker === 0xda) {
      kept.push(buffer.subarray(markerStart));
      break;
    }

    // EOI (End of Image)
    if (marker === 0xd9) {
      kept.push(buffer.subarray(markerStart, offset));
      break;
    }

    // Standalone markers without length field (TEM, RST0-RST7, SOI)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      kept.push(buffer.subarray(markerStart, offset));
      continue;
    }

    if (offset + 2 > buffer.length) {
      throw new Error(`Truncated JPEG segment length at offset ${offset}`);
    }
    const segLength = buffer.readUInt16BE(offset);
    if (segLength < 2) {
      throw new Error(`Invalid JPEG segment length ${segLength} at offset ${offset}`);
    }
    const segEnd = offset + segLength;
    if (segEnd > buffer.length) {
      throw new Error(`Truncated JPEG segment payload at offset ${offset}`);
    }

    const strippedLabel = STRIPPABLE_JPEG_MARKERS.get(marker);
    if (strippedLabel) {
      strippedChunks.push(strippedLabel);
      const payload = buffer.subarray(offset + 2, segEnd);
      const printable = payload
        .toString('latin1')
        .replace(/[^\x20-\x7e]+/g, ' ')
        .trim();
      if (printable) {
        extractedMetadataText.push(printable);
      }
    } else {
      kept.push(buffer.subarray(markerStart, segEnd));
    }

    offset = segEnd;
  }

  return {
    buffer: Buffer.concat(kept),
    strippedChunks,
    extractedMetadataText,
  };
}

function runCommandNoShell(
  binary: string,
  argv: string[],
  timeoutMs = 30_000,
): Promise<{ exitCode: number; stdout: string; stderr: string; notFound?: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(binary, argv, {
      env: sanitizeChildEnv(),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        resolve({ exitCode: 124, stdout: '', stderr: 'timed out' });
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (err.code === 'ENOENT') {
          resolve({ exitCode: 127, stdout: '', stderr: err.message, notFound: true });
        } else {
          resolve({ exitCode: 1, stdout: '', stderr: err.message });
        }
      }
    });

    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          exitCode: code ?? 1,
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
        });
      }
    });
  });
}

export async function isBinaryAvailable(
  binary: string,
  versionFlag = '--version',
): Promise<boolean> {
  const result = await runCommandNoShell(binary, [versionFlag], 5_000);
  return !result.notFound && result.exitCode === 0;
}

/**
 * Strips container metadata from a video file using `ffmpeg -map_metadata -1 -c copy`.
 * Gracefully returns `{ stripped: false, reason: 'ffmpeg_not_installed' }` if ffmpeg is absent.
 */
export async function stripVideoMetadata(
  inputPath: string,
  outputPath: string,
): Promise<VideoScrubResult> {
  const available = await isBinaryAvailable('ffmpeg', '-version');
  if (!available) {
    return { stripped: false, reason: 'ffmpeg_not_installed' };
  }

  const realInput = fs.realpathSync(inputPath);
  const absOutput = path.resolve(outputPath);
  if (realInput.startsWith('-') || absOutput.startsWith('-')) {
    throw new Error('Video paths must not begin with "-"');
  }

  const result = await runCommandNoShell('ffmpeg', [
    '-y',
    '-i',
    realInput,
    '-map_metadata',
    '-1',
    '-c',
    'copy',
    absOutput,
  ]);

  if (result.exitCode !== 0) {
    return { stripped: false, reason: result.stderr.trim() || `exit code ${result.exitCode}` };
  }
  return { stripped: true };
}

/**
 * Validates a candidate payment card number with the Luhn mod-10 checksum.
 */
export function isValidLuhn(input: string): boolean {
  const digits = input.replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(digits)) {
    return false;
  }
  // Reject trivial repeated digits like 0000000000000.
  if (/^(\d)\1+$/.test(digits)) {
    return false;
  }

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }

  return sum % 10 === 0;
}

export function redactPreview(match: string): string {
  const trimmed = match.trim();
  if (trimmed.length <= 6) {
    return '***';
  }
  const head = trimmed.slice(0, 3);
  const tail = trimmed.slice(-3);
  return `${head}…${tail}`;
}

const PEM_PRIVATE_KEY_PATTERN =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;

const API_KEY_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /\bgho_[A-Za-z0-9]{20,}\b/g,
  /\bghs_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bxoxb-[A-Za-z0-9-]{16,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{16,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
];

const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_PATTERN =
  /(?<![A-Za-z0-9])(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/g;
const CARD_CANDIDATE_PATTERN = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g;
const PRIVATE_IP_PATTERN =
  /\b(?:10\.(?:\d{1,3}\.){2}\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})\b/g;
const TAILSCALE_IPV6_PATTERN = /\bfd7a:115c:a1e0:(?:[0-9a-f]{0,4}:){0,4}[0-9a-f]{1,4}\b/gi;
const LOCAL_PATH_PATTERN =
  /(?:\/(?:Users|home)\/[A-Za-z0-9._-]+|[A-Za-z]:\\Users\\[A-Za-z0-9._-]+)/g;

function isValidIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return false;
  }
  return parts.every((part) => {
    const n = Number(part);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

/**
 * Scans text for secrets and PII, returning redacted match previews.
 */
export function scanTextForPii(
  text: string,
  source: PiiFinding['source'] = 'ocr',
  extraPatterns?: readonly string[],
): PiiFinding[] {
  const findings: PiiFinding[] = [];
  const seen = new Set<string>();

  const record = (kind: PiiFinding['kind'], raw: string) => {
    const key = `${kind}:${source}:${raw}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    findings.push({
      kind,
      matchPreview: redactPreview(raw),
      source,
    });
  };

  PEM_PRIVATE_KEY_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(PEM_PRIVATE_KEY_PATTERN)) {
    record('token', match[0]);
  }

  for (const pattern of API_KEY_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      record('api_key', match[0]);
    }
  }

  JWT_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(JWT_PATTERN)) {
    record('token', match[0]);
  }

  EMAIL_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(EMAIL_PATTERN)) {
    record('email', match[0]);
  }

  PHONE_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(PHONE_PATTERN)) {
    record('phone', match[0]);
  }

  CARD_CANDIDATE_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(CARD_CANDIDATE_PATTERN)) {
    const cleaned = match[0].trim();
    if (isValidLuhn(cleaned)) {
      record('credit_card', cleaned);
    }
  }

  PRIVATE_IP_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(PRIVATE_IP_PATTERN)) {
    if (isValidIpv4(match[0])) {
      record('private_ip', match[0]);
    }
  }

  TAILSCALE_IPV6_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(TAILSCALE_IPV6_PATTERN)) {
    record('private_ip', match[0]);
  }

  LOCAL_PATH_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(LOCAL_PATH_PATTERN)) {
    record('local_path', match[0]);
  }

  for (const custom of extraPatterns ?? []) {
    try {
      const regex = new RegExp(custom, 'g');
      for (const match of text.matchAll(regex)) {
        if (match[0]) {
          record('token', match[0]);
        }
      }
    } catch {
      // Ignore invalid user-supplied regex patterns safely.
    }
  }

  return findings;
}

export async function detectOcrEngine(
  preference: 'auto' | 'vision' | 'tesseract' | 'none' = 'auto',
): Promise<'vision' | 'tesseract' | 'none'> {
  if (preference === 'none') {
    return 'none';
  }
  if (preference === 'vision') {
    return process.platform === 'darwin' ? 'vision' : 'none';
  }
  if (preference === 'tesseract') {
    return (await isBinaryAvailable('tesseract', '--version')) ? 'tesseract' : 'none';
  }
  if (await isBinaryAvailable('tesseract', '--version')) {
    return 'tesseract';
  }
  return 'none';
}

async function runTesseractOcr(filePath: string): Promise<OcrResult> {
  const realPath = fs.realpathSync(filePath);
  if (realPath.startsWith('-')) {
    return { text: '', engine: 'none' };
  }
  const result = await runCommandNoShell('tesseract', [realPath, 'stdout'], 30_000);
  if (result.exitCode !== 0) {
    return { text: '', engine: 'none' };
  }
  return { text: result.stdout, engine: 'tesseract' };
}

/**
 * Full screenshot/video PII audit pipeline:
 * 1. Scans filename
 * 2. Strips binary metadata (PNG/JPEG pure JS; video via ffmpeg when available)
 * 3. Scans stripped metadata text for leaked secrets/PII
 * 4. Runs pluggable OCR callback (or tesseract fallback) and scans OCR text
 */
function writeFileAtomic(targetPath: string, data: Buffer): void {
  const dir = path.dirname(targetPath);
  const tmpPath = path.join(
    dir,
    `.${path.basename(targetPath)}.tmp.${process.pid}.${randomUUID().slice(0, 8)}`,
  );
  try {
    fs.writeFileSync(tmpPath, data);
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure if temp file was never created.
    }
    throw err;
  }
}

export async function auditMediaForPii(input: PiiAuditInput): Promise<ExtendedPiiAuditResult> {
  const realInput = fs.realpathSync(input.filePath);
  const ext = path.extname(realInput).toLowerCase();
  const shouldStrip = input.stripMetadata ?? true;
  const findings: PiiFinding[] = [];

  findings.push(...scanTextForPii(path.basename(realInput), 'filename', input.extraPatterns));

  let metadataStripped = false;
  let sanitizedPath: string | undefined;
  let warning: string | undefined;

  if (shouldStrip) {
    if (ext === '.png' || ext === '.jpg' || ext === '.jpeg') {
      const raw = fs.readFileSync(realInput);
      const scrubbed = ext === '.png' ? stripPngMetadata(raw) : stripJpegMetadata(raw);

      for (const metaText of scrubbed.extractedMetadataText) {
        findings.push(...scanTextForPii(metaText, 'metadata', input.extraPatterns));
      }

      if (scrubbed.strippedChunks.length > 0 || input.sanitizedOutputPath) {
        const targetPath = input.sanitizedOutputPath
          ? path.resolve(input.sanitizedOutputPath)
          : realInput;
        writeFileAtomic(targetPath, scrubbed.buffer);
        sanitizedPath = targetPath;
        metadataStripped = true;
      } else {
        metadataStripped = true;
      }
    } else if (VIDEO_EXTENSIONS.has(ext) && !input.skipVideoFfmpeg) {
      const targetPath = input.sanitizedOutputPath
        ? path.resolve(input.sanitizedOutputPath)
        : realInput.replace(/(\.[^.]+)$/, '.clean$1');
      const videoRes = await stripVideoMetadata(realInput, targetPath);
      metadataStripped = videoRes.stripped;
      if (videoRes.stripped) {
        sanitizedPath = targetPath;
      } else {
        warning =
          videoRes.reason === 'ffmpeg_not_installed'
            ? 'Video metadata stripping skipped because ffmpeg is not installed.'
            : `Video metadata stripping failed: ${videoRes.reason ?? 'unknown error'}`;
      }
    }
  }

  let ocrEngine: PiiAuditResult['ocrEngine'] = 'none';
  const ocrPref = input.ocr ?? 'auto';
  if (ocrPref !== 'none' && !VIDEO_EXTENSIONS.has(ext)) {
    if (input.ocrCallback) {
      const ocrResult = await input.ocrCallback(sanitizedPath ?? realInput);
      ocrEngine = ocrResult.engine;
      if (ocrResult.text) {
        findings.push(...scanTextForPii(ocrResult.text, 'ocr', input.extraPatterns));
      }
    } else {
      const detected = await detectOcrEngine(ocrPref);
      if (detected === 'tesseract') {
        const ocrResult = await runTesseractOcr(sanitizedPath ?? realInput);
        ocrEngine = ocrResult.engine;
        if (ocrResult.text) {
          findings.push(...scanTextForPii(ocrResult.text, 'ocr', input.extraPatterns));
        }
      }
    }
  }

  return {
    filePath: input.filePath,
    clean: findings.length === 0 && !warning,
    metadataStripped,
    ocrEngine,
    findings,
    ...(sanitizedPath ? { sanitizedPath } : {}),
    ...(warning ? { warning } : {}),
  };
}

/**
 * Builds a shell-safe argv array for `gh pr comment --attach '<file>#<alt>'`.
 * Caller MUST invoke with `spawn('gh', args, { shell: false })`.
 */
export function buildAttachPrCommentArgs(
  pr: number | string,
  bodyFile: string,
  attachments: readonly PrAttachmentSpec[],
): string[] {
  const prValue = String(pr).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(prValue) || prValue.startsWith('-')) {
    throw new Error(`Invalid PR identifier: "${prValue}"`);
  }
  if (!bodyFile || bodyFile.startsWith('-') || /[\r\n\0]/.test(bodyFile)) {
    throw new Error(`Invalid bodyFile path: "${bodyFile}"`);
  }

  const args: string[] = ['pr', 'comment', prValue, '--body-file', bodyFile];
  for (const attachment of attachments) {
    if (!attachment.path || attachment.path.startsWith('-') || /[\r\n\0#]/.test(attachment.path)) {
      throw new Error(`Invalid attachment path: "${attachment.path}"`);
    }
    const cleanAlt = attachment.alt.replace(/[\r\n\0]+/g, ' ').trim();
    if (!cleanAlt) {
      throw new Error(`Attachment alt text must be non-empty for "${attachment.path}"`);
    }
    args.push('--attach', `${attachment.path}#${cleanAlt}`);
  }

  return args;
}

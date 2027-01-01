import { StringDecoder } from 'node:string_decoder';
import { redactSecrets } from './redact.js';

export const MAX_NDJSON_LINE_BYTES = 16 * 1024 * 1024;

export class NdjsonLineSplitter {
  private readonly decoder = new StringDecoder('utf8');
  private readonly maxLineLength: number;
  private buffer = '';
  private skippingOversized = false;
  public droppedOversizedLines = 0;

  constructor(options?: { maxLineLength?: number }) {
    this.maxLineLength = options?.maxLineLength ?? MAX_NDJSON_LINE_BYTES;
  }

  push(chunk: Buffer | Uint8Array | string): string[] {
    const text = typeof chunk === 'string' ? chunk : this.decoder.write(Buffer.from(chunk));
    const lines: string[] = [];
    let offset = 0;

    while (offset < text.length) {
      const newlineIdx = text.indexOf('\n', offset);
      if (newlineIdx === -1) {
        if (!this.skippingOversized) {
          const remaining = text.slice(offset);
          if (this.buffer.length + remaining.length > this.maxLineLength) {
            this.buffer = '';
            this.skippingOversized = true;
            this.droppedOversizedLines += 1;
          } else {
            this.buffer += remaining;
          }
        }
        break;
      }

      if (this.skippingOversized) {
        this.skippingOversized = false;
        offset = newlineIdx + 1;
        continue;
      }

      const segment = text.slice(offset, newlineIdx);
      offset = newlineIdx + 1;
      if (this.buffer.length + segment.length > this.maxLineLength) {
        this.buffer = '';
        this.droppedOversizedLines += 1;
        continue;
      }

      let line = this.buffer + segment;
      this.buffer = '';
      if (line.endsWith('\r')) {
        line = line.slice(0, -1);
      }
      if (line.length > 0) {
        lines.push(line);
      }
    }

    return lines;
  }

  flush(): string[] {
    const tail = this.decoder.end();
    if (this.skippingOversized) {
      this.skippingOversized = false;
      this.buffer = '';
      return [];
    }
    if (tail) {
      if (this.buffer.length + tail.length > this.maxLineLength) {
        this.buffer = '';
        this.droppedOversizedLines += 1;
        return [];
      }
      this.buffer += tail;
    }
    const lines: string[] = [];
    let remaining = this.buffer;
    this.buffer = '';
    if (remaining.endsWith('\r')) {
      remaining = remaining.slice(0, -1);
    }
    if (remaining.length > 0) {
      lines.push(remaining);
    }
    return lines;
  }
}

export type JsonLineParseResult<T = Record<string, unknown>> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly raw: string; readonly error: string };

export function parseJsonLine<T = Record<string, unknown>>(line: string): JsonLineParseResult<T> {
  const trimmed = line.trim();
  if (!trimmed) {
    return { ok: false, raw: line, error: 'Empty line' };
  }
  try {
    return { ok: true, value: JSON.parse(trimmed) as T };
  } catch (err) {
    return {
      ok: false,
      raw: line,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export class StderrCollector {
  private readonly splitter = new NdjsonLineSplitter();
  private readonly lines: string[] = [];
  private readonly maxLines: number;
  private readonly env: NodeJS.ProcessEnv | undefined;
  private readonly onLine?: (line: string) => void;

  constructor(options?: {
    maxLines?: number;
    env?: NodeJS.ProcessEnv;
    onLine?: (line: string) => void;
  }) {
    this.maxLines = options?.maxLines ?? 200;
    this.env = options?.env;
    this.onLine = options?.onLine;
  }

  push(chunk: Buffer | Uint8Array | string): string[] {
    const rawLines = this.splitter.push(chunk);
    const scrubbed: string[] = [];
    for (const raw of rawLines) {
      const clean = redactSecrets(raw, this.env);
      this.record(clean);
      scrubbed.push(clean);
    }
    return scrubbed;
  }

  flush(): string[] {
    const rawLines = this.splitter.flush();
    const scrubbed: string[] = [];
    for (const raw of rawLines) {
      const clean = redactSecrets(raw, this.env);
      this.record(clean);
      scrubbed.push(clean);
    }
    return scrubbed;
  }

  getLines(): readonly string[] {
    return [...this.lines];
  }

  getCombined(): string {
    return this.lines.join('\n');
  }

  private record(line: string): void {
    if (this.lines.length >= this.maxLines) {
      this.lines.shift();
    }
    this.lines.push(line);
    this.onLine?.(line);
  }
}

export interface SseEvent {
  readonly event?: string;
  readonly data: string;
}

export class SseParser {
  private readonly decoder = new StringDecoder('utf8');
  private buffer = '';
  private currentEvent: string | undefined;
  private currentData: string[] = [];

  push(chunk: Buffer | Uint8Array | string): SseEvent[] {
    const text = typeof chunk === 'string' ? chunk : this.decoder.write(Buffer.from(chunk));
    this.buffer += text;

    const events: SseEvent[] = [];
    let newlineIdx = this.buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      let line = this.buffer.slice(0, newlineIdx);
      if (line.endsWith('\r')) {
        line = line.slice(0, -1);
      }
      this.buffer = this.buffer.slice(newlineIdx + 1);
      const evt = this.processLine(line);
      if (evt) events.push(evt);
      newlineIdx = this.buffer.indexOf('\n');
    }

    return events;
  }

  flush(): SseEvent[] {
    const tail = this.decoder.end();
    if (tail) {
      this.buffer += tail;
    }
    const events: SseEvent[] = [];
    if (this.buffer.length > 0) {
      const line = this.buffer.endsWith('\r') ? this.buffer.slice(0, -1) : this.buffer;
      this.buffer = '';
      const evt = this.processLine(line);
      if (evt) events.push(evt);
    }
    const finalEvt = this.dispatch();
    if (finalEvt) events.push(finalEvt);
    return events;
  }

  private processLine(line: string): SseEvent | undefined {
    if (line === '') {
      return this.dispatch();
    }
    if (line.startsWith(':')) {
      return undefined;
    }
    const colonIdx = line.indexOf(':');
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }

    if (field === 'data') {
      this.currentData.push(value);
    } else if (field === 'event') {
      this.currentEvent = value;
    }
    return undefined;
  }

  private dispatch(): SseEvent | undefined {
    if (this.currentData.length === 0) {
      this.currentEvent = undefined;
      return undefined;
    }
    const evt: SseEvent = {
      event: this.currentEvent,
      data: this.currentData.join('\n'),
    };
    this.currentEvent = undefined;
    this.currentData = [];
    return evt;
  }
}

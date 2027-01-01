export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly isTty: boolean;
}

export function createDefaultIo(): CliIo {
  return {
    stdout: (text: string) => {
      process.stdout.write(text);
    },
    stderr: (text: string) => {
      process.stderr.write(text);
    },
    isTty: Boolean(process.stdout.isTTY),
  };
}

export function supportsColor(isTty: boolean): boolean {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '') {
    return false;
  }
  if (process.env.FORCE_COLOR === '1') {
    return true;
  }
  return isTty;
}

function wrapAnsi(code: string, text: string, color: boolean): string {
  return color ? `\x1b[${code}m${text}\x1b[0m` : text;
}

export function createStyler(isTty: boolean) {
  const color = supportsColor(isTty);
  return {
    color,
    bold: (s: string) => wrapAnsi('1', s, color),
    dim: (s: string) => wrapAnsi('2', s, color),
    green: (s: string) => wrapAnsi('32', s, color),
    yellow: (s: string) => wrapAnsi('33', s, color),
    red: (s: string) => wrapAnsi('31', s, color),
    cyan: (s: string) => wrapAnsi('36', s, color),
    gray: (s: string) => wrapAnsi('90', s, color),
    gold: (s: string) => wrapAnsi('38;5;179', s, color),
  };
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: strip ANSI escape codes for column width math
const ANSI_PATTERN = /\x1b\[[0-9;]*m/g;

export function visibleLength(value: string): number {
  return value.replace(ANSI_PATTERN, '').length;
}

export function padEndVisible(value: string, targetWidth: number): string {
  const len = visibleLength(value);
  if (len >= targetWidth) {
    return value;
  }
  return value + ' '.repeat(targetWidth - len);
}

export function formatTable(
  headers: readonly string[],
  rows: ReadonlyArray<readonly string[]>,
): string {
  if (headers.length === 0) {
    return '';
  }
  const widths = headers.map((h, colIdx) => {
    let max = visibleLength(h);
    for (const row of rows) {
      const cell = row[colIdx] ?? '';
      max = Math.max(max, visibleLength(cell));
    }
    return max;
  });

  const lines: string[] = [];
  lines.push(headers.map((h, i) => padEndVisible(h, widths[i] ?? 0)).join('  '));
  lines.push(widths.map((w) => '-'.repeat(w)).join('  '));
  for (const row of rows) {
    lines.push(headers.map((_, i) => padEndVisible(row[i] ?? '', widths[i] ?? 0)).join('  '));
  }
  return lines.join('\n');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  return `${(kb / 1024).toFixed(2)} MB`;
}

import type { TodoReconcileResult } from '@gridstone/core';

export interface ParsedPlanTodos {
  readonly checked: string[];
  readonly unchecked: string[];
}

export interface AddedDiffStub {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

export interface RuntimeTodoItem {
  readonly text: string;
  readonly done: boolean;
}

export interface TodoReconcileInput {
  readonly planMarkdown: string;
  readonly diffText?: string;
  readonly runtimeTodos?: readonly RuntimeTodoItem[];
  readonly failOnUncheckedPlanItems?: boolean;
  readonly failOnAddedStubs?: boolean;
}

const TODO_CHECKBOX_PATTERN = /^\s*(?:[-*]|\d+\.)\s+\[([ xX])\]\s+(.+)$/;
const DIFF_STUB_PATTERN = /\b(?:TODO|FIXME|XXX)\b/;
const HUNK_HEADER_PATTERN = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function parsePlanTodos(planMarkdown: string): ParsedPlanTodos {
  const checked: string[] = [];
  const unchecked: string[] = [];
  let inFence = false;

  for (const rawLine of planMarkdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(rawLine)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const match = TODO_CHECKBOX_PATTERN.exec(rawLine);
    if (!match) {
      continue;
    }
    const marker = match[1];
    const text = match[2]?.trim() ?? '';
    if (!text) {
      continue;
    }
    if (marker === 'x' || marker === 'X') {
      checked.push(text);
    } else {
      unchecked.push(text);
    }
  }

  return { checked, unchecked };
}

export function extractAddedStubsFromDiff(diffText: string): AddedDiffStub[] {
  const stubs: AddedDiffStub[] = [];
  let currentFile = '';
  let nextNewLine = 0;

  for (const rawLine of diffText.split('\n')) {
    if (rawLine.startsWith('+++ ')) {
      const target = rawLine.slice(4).trim();
      currentFile = target.startsWith('b/') ? target.slice(2) : target;
      continue;
    }

    const hunk = HUNK_HEADER_PATTERN.exec(rawLine);
    if (hunk?.[1]) {
      nextNewLine = Number(hunk[1]);
      continue;
    }

    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      const addedContent = rawLine.slice(1);
      if (DIFF_STUB_PATTERN.test(addedContent)) {
        stubs.push({
          file: currentFile || 'unknown',
          line: nextNewLine,
          text: addedContent.trim(),
        });
      }
      nextNewLine += 1;
      continue;
    }

    if (rawLine.startsWith(' ')) {
      nextNewLine += 1;
    }
  }

  return stubs;
}

export function reconcileTodos(input: TodoReconcileInput): TodoReconcileResult {
  const failOnUnchecked = input.failOnUncheckedPlanItems ?? true;
  const failOnStubs = input.failOnAddedStubs ?? false;

  const parsedPlan = parsePlanTodos(input.planMarkdown);
  const uncheckedSet = new Set<string>(parsedPlan.unchecked);

  for (const runtimeTodo of input.runtimeTodos ?? []) {
    const text = runtimeTodo.text.trim();
    if (!text) {
      continue;
    }
    if (runtimeTodo.done) {
      uncheckedSet.delete(text);
    } else {
      uncheckedSet.add(text);
    }
  }

  const uncheckedPlanItems = [...uncheckedSet];
  const addedStubs = input.diffText ? extractAddedStubsFromDiff(input.diffText) : [];

  const failedUnchecked = failOnUnchecked && uncheckedPlanItems.length > 0;
  const failedStubs = failOnStubs && addedStubs.length > 0;
  const ok = !failedUnchecked && !failedStubs;

  const parts: string[] = [];
  if (uncheckedPlanItems.length === 0 && addedStubs.length === 0) {
    parts.push('All plan items completed and no new TODO/FIXME/XXX stubs detected.');
  } else {
    if (uncheckedPlanItems.length > 0) {
      parts.push(`${uncheckedPlanItems.length} unchecked plan item(s)`);
    }
    if (addedStubs.length > 0) {
      parts.push(`${addedStubs.length} newly added TODO/FIXME/XXX stub(s)`);
    }
  }

  return {
    ok,
    uncheckedPlanItems,
    addedStubs: addedStubs.map((stub) => ({
      file: stub.file,
      line: stub.line,
      text: stub.text,
    })),
    summary: parts.join('; '),
  };
}

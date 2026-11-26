// Finds flag keys in a file's text with the detection patterns. Pure.

import { KEY_CHARS, type DetectionPattern } from './patterns';

export interface FlagReference {
  key: string;
  /** Offset of the first character of the key (inside the quotes). */
  start: number;
  /** Offset just past the last character of the key. */
  end: number;
}

const QUOTED_KEY = new RegExp(`(["'\`])([${KEY_CHARS}]+)\\1`, 'g');

export function scanText(text: string, patterns: readonly DetectionPattern[]): FlagReference[] {
  const byStart = new Map<number, FlagReference>();
  for (const pattern of patterns) {
    pattern.regex.lastIndex = 0;
    for (const match of text.matchAll(pattern.regex)) {
      if (pattern.kind === 'list') {
        collectList(match, byStart);
      } else {
        const ref = singleKey(match);
        if (ref && !byStart.has(ref.start)) byStart.set(ref.start, ref);
      }
    }
  }
  return [...byStart.values()].sort((a, b) => a.start - b.start);
}

/** The reference whose key range contains `offset` (inclusive of the end). */
export function referenceAt(refs: readonly FlagReference[], offset: number): FlagReference | undefined {
  return refs.find((r) => offset >= r.start && offset <= r.end);
}

/** Whether a file looks like it uses Flagsmith at all. */
export function mentionsFlagsmith(text: string): boolean {
  return /flagsmith/i.test(text);
}

function singleKey(match: RegExpMatchArray): FlagReference | undefined {
  const indices = (match as RegExpMatchArray & { indices?: RegExpIndicesArray }).indices;
  if (!indices) return undefined;
  const named = match.groups?.key;
  const namedRange = indices.groups?.key;
  if (named && namedRange) return { key: named, start: namedRange[0], end: namedRange[1] };
  for (let i = match.length - 1; i >= 1; i--) {
    const range = indices[i];
    const value = match[i];
    if (value && range) return { key: value, start: range[0], end: range[1] };
  }
  return undefined;
}

function collectList(match: RegExpMatchArray, out: Map<number, FlagReference>): void {
  const indices = (match as RegExpMatchArray & { indices?: RegExpIndicesArray }).indices;
  const list = match.groups?.list;
  const range = indices?.groups?.list;
  if (list === undefined || !range) return;
  for (const inner of list.matchAll(QUOTED_KEY)) {
    const start = range[0] + (inner.index ?? 0) + 1;
    const key = inner[2];
    if (!out.has(start)) out.set(start, { key, start, end: start + key.length });
  }
}

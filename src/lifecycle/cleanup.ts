// "Clean up flag": removes a flag check from code and keeps one side of it. Pure.
//
// Only a few shapes are supported, so a cleanup is always correct or refused, never guessed:
//
//   JS / TS / Java:  if (flags.isFeatureEnabled('k')) { … } [else { … }]   (also hasFeature, and `!`)
//   JSX:             {flagsmith.hasFeature('k') && ( … )}                  (the Wrap template)
//   Python:          if flags.is_feature_enabled("k"):  …  [else: …]       (also `not`)
//
// These are exactly what FlagLens' own Wrap command writes, plus the plain if/else people
// write by hand. Anything else (else-if chains, conditions combining several checks, code on
// the same line as the braces) is refused with a reason.

export type KeepSide = 'on' | 'off';

export type CleanupResult =
  | { ok: true; start: number; end: number; replacement: string }
  | { ok: false; reason: string };

export type CleanupLanguage = 'brace' | 'jsx' | 'python';

export function cleanupLanguageFor(languageId: string): CleanupLanguage | undefined {
  switch (languageId) {
    case 'javascript':
    case 'typescript':
    case 'java':
      return 'brace';
    case 'javascriptreact':
    case 'typescriptreact':
      return 'jsx';
    case 'python':
      return 'python';
    default:
      return undefined;
  }
}

/**
 * Computes the edit that removes the flag check around the reference at `keyOffset`
 * (an offset inside the flag key) and keeps the `keep` side.
 */
export function cleanUpAt(
  text: string,
  keyOffset: number,
  key: string,
  keep: KeepSide,
  language: CleanupLanguage,
): CleanupResult {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  if (language === 'python') return cleanPython(text, keyOffset, key, keep, eol);
  if (language === 'jsx') {
    const jsx = cleanJsx(text, keyOffset, key, keep, eol);
    if (jsx.ok || jsx.reason !== NOT_THIS_SHAPE) return jsx;
  }
  const brace = cleanBraceIf(text, keyOffset, key, keep, eol);
  if (!brace.ok && brace.reason === NOT_THIS_SHAPE) return { ok: false, reason: UNSUPPORTED };
  return brace;
}

const NOT_THIS_SHAPE = 'not-this-shape';
const UNSUPPORTED =
  "This check isn't a shape FlagLens can safely remove. Supported: if (flag check) { … } else { … }, " +
  'the JSX {flag check && ( … )} block, and Python if/else.';

const BOOL_CALLS = 'hasFeature|isFeatureEnabled|is_feature_enabled';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `obj.hasFeature('key')`, optionally negated with `!` (JS) — the whole expression. */
function jsConditionRe(key: string): RegExp {
  return new RegExp(
    `^(!\\s*)?[A-Za-z_$][\\w$]*(?:\\s*\\??\\.\\s*[A-Za-z_$][\\w$]*)*\\s*\\??\\.\\s*(?:${BOOL_CALLS})\\s*\\(\\s*(["'\`])${escapeRegex(key)}\\2\\s*\\)$`,
  );
}

// ---- line helpers ----------------------------------------------------------

function lineStartOf(text: string, offset: number): number {
  const i = text.lastIndexOf('\n', offset - 1);
  return i < 0 ? 0 : i + 1;
}

function lineEndOf(text: string, offset: number): number {
  const i = text.indexOf('\n', offset);
  return i < 0 ? text.length : i;
}

/** End of the line after `offset` including its line break, if only whitespace follows. */
function swallowRestOfLine(text: string, offset: number): number | undefined {
  const end = lineEndOf(text, offset);
  if (text.slice(offset, end).trim() && text.slice(offset, end).trim() !== ';') return undefined;
  return end < text.length ? end + 1 : end;
}

function indentOf(line: string): string {
  return /^[ \t]*/.exec(line)![0];
}

/** Re-indents lines so the least-indented one starts at `indent`; blank lines stay blank. */
function reindent(lines: string[], indent: string): string[] {
  const nonBlank = lines.filter((l) => l.trim());
  if (!nonBlank.length) return [];
  const min = Math.min(...nonBlank.map((l) => indentOf(l).length));
  return lines.map((l) => (l.trim() ? indent + l.slice(min) : ''));
}

function trimBlankEdges(lines: string[]): string[] {
  let a = 0;
  let b = lines.length;
  while (a < b && !lines[a].trim()) a++;
  while (b > a && !lines[b - 1].trim()) b--;
  return lines.slice(a, b);
}

// ---- JS / TS / Java brace matching --------------------------------------

/**
 * Index of the bracket that closes the one at `open`, skipping strings, template literals
 * and comments. Returns -1 if unbalanced.
 */
export function matchBracket(text: string, open: number): number {
  const opener = text[open];
  const closer = opener === '(' ? ')' : opener === '{' ? '}' : opener === '[' ? ']' : '';
  if (!closer) return -1;
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {
      i = lineEndOf(text, i);
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) return -1;
      i = end + 1;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      i = skipString(text, i);
      if (i < 0) return -1;
      continue;
    }
    if (c === opener) depth++;
    else if (c === closer) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function skipString(text: string, start: number): number {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') {
      i++;
      continue;
    }
    if (quote === '`' && c === '$' && text[i + 1] === '{') {
      const close = matchBracket(text, i + 1);
      if (close < 0) return -1;
      i = close;
      continue;
    }
    if (c === quote) return i;
    if (c === '\n' && quote !== '`') return -1;
  }
  return -1;
}

function skipSpace(text: string, i: number): number {
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

/** The lines strictly inside a `{ … }` block; refuses code on the brace lines. */
function blockLines(text: string, open: number, close: number, eol: string): string[] | undefined {
  const inner = text.slice(open + 1, close);
  const lines = inner.split(/\r?\n/);
  if (lines.length === 1) {
    // Single-line block: `{ doThing(); }`
    return inner.trim() ? [inner.trim()] : [];
  }
  if (lines[0].trim() || lines[lines.length - 1].trim()) return undefined;
  void eol;
  return lines.slice(1, -1);
}

function cleanBraceIf(text: string, keyOffset: number, key: string, keep: KeepSide, eol: string): CleanupResult {
  const lineStart = lineStartOf(text, keyOffset);
  const line = text.slice(lineStart, lineEndOf(text, keyOffset));
  const head = /^([ \t]*)(\}\s*else\s+)?if\s*\(/.exec(line);
  if (!head) return { ok: false, reason: NOT_THIS_SHAPE };
  if (head[2]) return { ok: false, reason: 'This check is part of an else-if chain, which FlagLens leaves to you.' };
  const indent = head[1];
  const condOpen = lineStart + head[0].length - 1;
  const condClose = matchBracket(text, condOpen);
  if (condClose < 0 || keyOffset < condOpen || keyOffset > condClose) return { ok: false, reason: NOT_THIS_SHAPE };
  const cond = text.slice(condOpen + 1, condClose).trim();
  const condMatch = jsConditionRe(key).exec(cond);
  if (!condMatch) {
    return { ok: false, reason: 'The if condition does more than check this one flag, so FlagLens leaves it to you.' };
  }
  const negated = Boolean(condMatch[1]);

  const bodyOpen = skipSpace(text, condClose + 1);
  if (text[bodyOpen] !== '{') return { ok: false, reason: 'The if has no { … } block.' };
  const bodyClose = matchBracket(text, bodyOpen);
  if (bodyClose < 0) return { ok: false, reason: 'Unbalanced braces after the flag check.' };

  let end = bodyClose;
  let elseLines: string[] = [];
  const afterBody = skipSpace(text, bodyClose + 1);
  if (/^else\b/.test(text.slice(afterBody, afterBody + 5))) {
    const elseOpen = skipSpace(text, afterBody + 4);
    if (text.startsWith('if', elseOpen)) {
      return { ok: false, reason: 'This check is followed by else-if, which FlagLens leaves to you.' };
    }
    if (text[elseOpen] !== '{') return { ok: false, reason: 'The else has no { … } block.' };
    const elseClose = matchBracket(text, elseOpen);
    if (elseClose < 0) return { ok: false, reason: 'Unbalanced braces in the else block.' };
    const lines = blockLines(text, elseOpen, elseClose, eol);
    if (!lines) return { ok: false, reason: 'Code shares a line with the else braces.' };
    elseLines = lines;
    end = elseClose;
  }
  const bodyLines = blockLines(text, bodyOpen, bodyClose, eol);
  if (!bodyLines) return { ok: false, reason: 'Code shares a line with the if braces.' };

  const stmtEnd = swallowRestOfLine(text, end + 1);
  if (stmtEnd === undefined) return { ok: false, reason: 'Code follows the closing brace on the same line.' };

  const keepBody = (keep === 'on') !== negated;
  const kept = reindent(keepBody ? bodyLines : elseLines, indent);
  return { ok: true, start: lineStart, end: stmtEnd, replacement: joinLines(kept, eol, stmtEnd, text) };
}

function joinLines(lines: string[], eol: string, end: number, text: string): string {
  if (!lines.length) return '';
  // The removed range ended with a line break unless it ran to the end of the file.
  const hadBreak = end > 0 && text[end - 1] === '\n';
  return lines.join(eol) + (hadBreak ? eol : '');
}

// ---- JSX: {flagsmith.hasFeature('k') && ( … )} ---------------------------

function cleanJsx(text: string, keyOffset: number, key: string, keep: KeepSide, eol: string): CleanupResult {
  const lineStart = lineStartOf(text, keyOffset);
  const line = text.slice(lineStart, lineEndOf(text, keyOffset)).replace(/\r$/, '');
  const m = /^([ \t]*)\{\s*(.+?)\s*&&\s*\(\s*$/.exec(line);
  if (!m) return { ok: false, reason: NOT_THIS_SHAPE };
  const condMatch = jsConditionRe(key).exec(m[2]);
  if (!condMatch) {
    return { ok: false, reason: 'The JSX condition does more than check this one flag, so FlagLens leaves it to you.' };
  }
  const negated = Boolean(condMatch[1]);
  const parenOpen = text.lastIndexOf('(', lineStart + line.length);
  const parenClose = matchBracket(text, parenOpen);
  if (parenClose < 0) return { ok: false, reason: 'Unbalanced parentheses in the JSX block.' };
  const braceClose = skipSpace(text, parenClose + 1);
  if (text[braceClose] !== '}') return { ok: false, reason: 'The JSX block does not end with )}.' };
  const stmtEnd = swallowRestOfLine(text, braceClose + 1);
  if (stmtEnd === undefined) return { ok: false, reason: 'Code follows )} on the same line.' };

  const inner = text.slice(parenOpen + 1, parenClose).split(/\r?\n/);
  if (inner[0].trim() || inner[inner.length - 1].trim()) {
    return { ok: false, reason: 'Code shares a line with the JSX parentheses.' };
  }
  let body = trimBlankEdges(inner.slice(1, -1));
  if (body.length >= 2 && body[0].trim() === '<>' && body[body.length - 1].trim() === '</>') {
    body = body.slice(1, -1);
  }
  const keepBody = (keep === 'on') !== negated;
  const kept = keepBody ? reindent(body, m[1]) : [];
  return { ok: true, start: lineStart, end: stmtEnd, replacement: joinLines(kept, eol, stmtEnd, text) };
}

// ---- Python ----------------------------------------------------------------

function cleanPython(text: string, keyOffset: number, key: string, keep: KeepSide, eol: string): CleanupResult {
  const lines = text.split(/\r?\n/);
  // Line index of the reference.
  const lineIndex = text.slice(0, keyOffset).split(/\r?\n/).length - 1;
  const line = lines[lineIndex];
  const head = /^([ \t]*)(el)?if\s+(not\s+)?(.+?)\s*:\s*(#.*)?$/.exec(line);
  if (!head) return { ok: false, reason: UNSUPPORTED };
  if (head[2]) return { ok: false, reason: 'This check is an elif, which FlagLens leaves to you.' };
  const call = new RegExp(
    `^[A-Za-z_][\\w]*(?:\\.[A-Za-z_][\\w]*)*\\.is_feature_enabled\\(\\s*(["'])${escapeRegex(key)}\\1\\s*\\)$`,
  );
  if (!call.test(head[4])) {
    return { ok: false, reason: 'The if condition does more than check this one flag, so FlagLens leaves it to you.' };
  }
  const negated = Boolean(head[3]);
  const indent = head[1];

  const block = (from: number): { lines: string[]; next: number } => {
    let i = from;
    while (i < lines.length && (!lines[i].trim() || indentOf(lines[i]).length > indent.length)) i++;
    // Trailing blank lines belong after the block.
    let end = i;
    while (end > from && !lines[end - 1].trim()) end--;
    return { lines: lines.slice(from, end), next: end };
  };

  const body = block(lineIndex + 1);
  if (!body.lines.length) return { ok: false, reason: 'The if has no indented block.' };
  let elseLines: string[] = [];
  let lastLine = body.next; // exclusive
  const elseLine = lines[body.next];
  if (elseLine !== undefined && indentOf(elseLine) === indent && /^\s*elif\b/.test(elseLine)) {
    return { ok: false, reason: 'This check is followed by elif, which FlagLens leaves to you.' };
  }
  if (elseLine !== undefined && indentOf(elseLine) === indent && /^\s*else\s*:\s*(#.*)?$/.test(elseLine)) {
    const elseBlock = block(body.next + 1);
    elseLines = elseBlock.lines;
    lastLine = elseBlock.next;
  }

  const keepBody = (keep === 'on') !== negated;
  let kept = reindent(keepBody ? body.lines : elseLines, indent);
  if (kept.length === 1 && kept[0].trim() === 'pass') kept = [];

  const offsets = lineOffsets(text);
  const start = offsets[lineIndex];
  const end = lastLine < offsets.length ? offsets[lastLine] : text.length;
  return { ok: true, start, end, replacement: joinLines(kept, eol, end, text) };
}

function lineOffsets(text: string): number[] {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') out.push(i + 1);
  return out;
}

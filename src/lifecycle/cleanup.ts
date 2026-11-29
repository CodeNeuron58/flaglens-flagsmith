// "Clean up flag": removes a flag check from code and keeps one side of it. Pure.
//
// Only a few shapes are supported, so a cleanup is always correct or refused, never guessed.
//
// On/off checks (keep the "on" or the "off" code):
//   JS / TS / Java:  if (flags.isFeatureEnabled('k')) { … } [else { … }]   (also hasFeature, and `!`)
//   JSX:             {flagsmith.hasFeature('k') && ( … )}                  (the Wrap template)
//   Python:          if flags.is_feature_enabled("k"):  …  [else: …]       (also `not`)
//
// A/B value checks (keep the code for one served value, e.g. the winning variation):
//   JS / TS / Java:  if (flagsmith.getExperimentFlag('k')?.value === 'v') { … } else { … }
//                    if ((await flagsmith.getExperimentFlag('k', id)).value === 'v') { … } …
//                    if (flags.getFeatureValue('k') === 'v') { … }        (also !==, ==, !=)
//   JSX:             {flagsmith.getExperimentFlag('k')?.value === 'v' ? ( … ) : ( … )}
//   Python:          if flagsmith.get_experiment_flag("k", identifier=u).value == "v": … else: …
//
// These are what FlagLens' Wrap and Wrap as A/B Test write, plus the plain checks people write
// by hand. Anything else (else-if chains, combined conditions, code on the brace lines) is
// refused with a reason.

/** Keep the on/off side of a boolean check, or the code for one served value of an A/B check. */
export type KeepSide = 'on' | 'off' | { value: string };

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
  'It only removes if (check) { … } else { … }, the JSX {check && ( … )} and {check ? ( … ) : ( … )} blocks, ' +
  'and Python if/else; this one is a different shape (for example, a value read into a variable).';
const TOO_COMPLEX = 'The condition does more than check this one flag, so FlagLens leaves it to you.';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const JS_ID = '[A-Za-z_$][\\w$]*';
const JS_CHAIN = `${JS_ID}(?:\\s*\\??\\.\\s*${JS_ID})*`;

/** `obj.hasFeature('key')`, optionally negated with `!` (JS), as the whole condition. */
function jsBoolRe(key: string): RegExp {
  return new RegExp(
    `^(!\\s*)?${JS_CHAIN}\\s*\\??\\.\\s*(?:hasFeature|isFeatureEnabled)\\s*\\(\\s*(["'\`])${escapeRegex(key)}\\2\\s*\\)$`,
  );
}

function pyBoolRe(key: string): RegExp {
  return new RegExp(`^(not\\s+)?[A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)*\\.is_feature_enabled\\(\\s*(["'])${escapeRegex(key)}\\2\\s*\\)$`);
}

type Decision = { takeBody: boolean } | { reason: string };

/**
 * Which branch survives: the body (condition true) or the else branch.
 * Boolean checks need keep 'on' / 'off'; value checks need keep { value }.
 */
function decide(cond: string, key: string, keep: KeepSide, language: CleanupLanguage): Decision {
  const bool = (language === 'python' ? pyBoolRe(key) : jsBoolRe(key)).exec(cond);
  if (bool) {
    if (typeof keep === 'object') {
      return { reason: 'This is an on/off check, not an A/B check: choose to keep the "on" or the "off" code.' };
    }
    return { takeBody: (keep === 'on') !== Boolean(bool[1]) };
  }
  const value = valueCondition(cond, key, language);
  if (value) {
    if (typeof keep !== 'object') {
      return { reason: 'This is an A/B check on the flag\'s value: choose which variation to keep.' };
    }
    return { takeBody: (keep.value === value.value) !== value.negated };
  }
  return { reason: TOO_COMPLEX };
}

/** `<value read of key> === 'v'` (or !==, ==, !=), as the whole condition. */
export function valueCondition(
  cond: string,
  key: string,
  language: CleanupLanguage,
): { value: string; negated: boolean } | undefined {
  const read =
    language === 'python'
      ? `[A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)*\\.(?:get_experiment_flag|get_feature_value)\\(\\s*(["'])${escapeRegex(key)}\\1(?:\\s*,[^()]*)?\\s*\\)(?:\\.value)?`
      : jsValueRead(key);
  const re = new RegExp(`^(?:${read})\\s*(===|==|!==|!=)\\s*(["'\`])([^"'\`]*)\\${language === 'python' ? 3 : 4}$`);
  const m = re.exec(cond);
  if (!m) return undefined;
  const op = language === 'python' ? m[2] : m[3];
  const value = language === 'python' ? m[4] : m[5];
  return { value, negated: op.startsWith('!') };
}

/**
 * JS value read with exactly two capture groups before the comparison: the key's quote in
 * the `await` alternative (1) and in the plain alternative (2).
 */
function jsValueRead(key: string): string {
  const k = escapeRegex(key);
  const callWith = (g: number) =>
    `${JS_CHAIN}\\s*\\??\\.\\s*(?:getExperimentFlag|getValue|getFeatureValue)\\s*\\(\\s*(["'\`])${k}\\${g}(?:\\s*,[^()]*)?\\s*\\)`;
  return `\\(\\s*await\\s+${callWith(1)}\\s*\\)\\s*\\.\\s*value|${callWith(2)}(?:\\s*\\??\\.\\s*value)?`;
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
function reindent(lines: string[], indent: string, commentPrefix?: string): string[] {
  const isComment = (l: string) => commentPrefix !== undefined && l.trim().startsWith(commentPrefix);
  const code = lines.filter((l) => l.trim() && !isComment(l));
  const nonBlank = code.length ? code : lines.filter((l) => l.trim());
  if (!nonBlank.length) return [];
  const min = Math.min(...nonBlank.map((l) => indentOf(l).length));
  return lines.map((l) => {
    if (!l.trim()) return '';
    // A comment left of the code (e.g. at column 0) stays exactly where it was.
    if (isComment(l) && indentOf(l).length < min) return l;
    return indent + l.slice(min);
  });
}

function trimBlankEdges(lines: string[]): string[] {
  let a = 0;
  let b = lines.length;
  while (a < b && !lines[a].trim()) a++;
  while (b > a && !lines[b - 1].trim()) b--;
  return lines.slice(a, b);
}

/** Drops a wrapping `<>` … `</>` fragment, as the Wrap templates write it. */
function unwrapFragment(lines: string[]): string[] {
  const body = trimBlankEdges(lines);
  if (body.length >= 2 && body[0].trim() === '<>' && body[body.length - 1].trim() === '</>') return body.slice(1, -1);
  return body;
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
function blockLines(text: string, open: number, close: number): string[] | undefined {
  const inner = text.slice(open + 1, close);
  const lines = inner.split(/\r?\n/);
  if (lines.length === 1) {
    // Single-line block: `{ doThing(); }`
    return inner.trim() ? [inner.trim()] : [];
  }
  if (lines[0].trim() || lines[lines.length - 1].trim()) return undefined;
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
  const decision = decide(text.slice(condOpen + 1, condClose).trim(), key, keep, 'brace');
  if ('reason' in decision) return { ok: false, reason: decision.reason };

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
    const lines = blockLines(text, elseOpen, elseClose);
    if (!lines) return { ok: false, reason: 'Code shares a line with the else braces.' };
    elseLines = lines;
    end = elseClose;
  }
  const bodyLines = blockLines(text, bodyOpen, bodyClose);
  if (!bodyLines) return { ok: false, reason: 'Code shares a line with the if braces.' };

  const stmtEnd = swallowRestOfLine(text, end + 1);
  if (stmtEnd === undefined) return { ok: false, reason: 'Code follows the closing brace on the same line.' };

  const kept = reindent(decision.takeBody ? bodyLines : elseLines, indent);
  return { ok: true, start: lineStart, end: stmtEnd, replacement: joinLines(kept, eol, stmtEnd, text) };
}

function joinLines(lines: string[], eol: string, end: number, text: string): string {
  if (!lines.length) return '';
  // The removed range ended with a line break unless it ran to the end of the file.
  const hadBreak = end > 0 && text[end - 1] === '\n';
  return lines.join(eol) + (hadBreak ? eol : '');
}

// ---- JSX: {check && ( … )} and {check ? ( … ) : ( … )} ----------------------

/** Lines inside a `( … )` group, refusing code on the paren lines. */
function parenLines(text: string, open: number, close: number): string[] | undefined {
  const inner = text.slice(open + 1, close).split(/\r?\n/);
  if (inner.length < 2 || inner[0].trim() || inner[inner.length - 1].trim()) return undefined;
  return inner.slice(1, -1);
}

function cleanJsx(text: string, keyOffset: number, key: string, keep: KeepSide, eol: string): CleanupResult {
  const lineStart = lineStartOf(text, keyOffset);
  const line = text.slice(lineStart, lineEndOf(text, keyOffset)).replace(/\r$/, '');
  const m = /^([ \t]*)\{\s*(.+?)\s*(&&|\?)\s*\(\s*$/.exec(line);
  if (!m) return { ok: false, reason: NOT_THIS_SHAPE };
  const decision = decide(m[2], key, keep, 'jsx');
  if ('reason' in decision) return { ok: false, reason: decision.reason };

  const firstOpen = lineStart + line.lastIndexOf('(');
  const firstClose = matchBracket(text, firstOpen);
  if (firstClose < 0) return { ok: false, reason: 'Unbalanced parentheses in the JSX block.' };
  const first = parenLines(text, firstOpen, firstClose);
  if (!first) return { ok: false, reason: 'Code shares a line with the JSX parentheses.' };

  let second: string[] = [];
  let close = firstClose;
  if (m[3] === '?') {
    const colon = skipSpace(text, firstClose + 1);
    if (text[colon] !== ':') return { ok: false, reason: 'The JSX ternary has no : ( … ) part.' };
    const secondOpen = skipSpace(text, colon + 1);
    if (text[secondOpen] !== '(') return { ok: false, reason: 'The JSX ternary\'s else part isn\'t a ( … ) block.' };
    const secondClose = matchBracket(text, secondOpen);
    if (secondClose < 0) return { ok: false, reason: 'Unbalanced parentheses in the JSX ternary.' };
    const lines = parenLines(text, secondOpen, secondClose);
    if (!lines) return { ok: false, reason: 'Code shares a line with the JSX parentheses.' };
    second = lines;
    close = secondClose;
  }
  const braceClose = skipSpace(text, close + 1);
  if (text[braceClose] !== '}') return { ok: false, reason: 'The JSX block does not end with }.' };
  const stmtEnd = swallowRestOfLine(text, braceClose + 1);
  if (stmtEnd === undefined) return { ok: false, reason: 'Code follows the JSX block on the same line.' };

  const keptRaw = decision.takeBody ? first : second;
  const kept = reindent(unwrapFragment(keptRaw), m[1]);
  return { ok: true, start: lineStart, end: stmtEnd, replacement: joinLines(kept, eol, stmtEnd, text) };
}

// ---- Python ----------------------------------------------------------------

function cleanPython(text: string, keyOffset: number, key: string, keep: KeepSide, eol: string): CleanupResult {
  const lines = text.split(/\r?\n/);
  // Line index of the reference.
  const lineIndex = text.slice(0, keyOffset).split(/\r?\n/).length - 1;
  const line = lines[lineIndex];
  const head = /^([ \t]*)(el)?if\s+(.+?)\s*:\s*(#.*)?$/.exec(line);
  if (!head) return { ok: false, reason: UNSUPPORTED };
  if (head[2]) return { ok: false, reason: 'This check is an elif, which FlagLens leaves to you.' };
  const decision = decide(head[3], key, keep, 'python');
  if ('reason' in decision) return { ok: false, reason: decision.reason };
  const indent = head[1];

  const block = (from: number): { lines: string[]; next: number } => {
    let i = from;
    // Blank lines and comment-only lines don't end a block (a comment can sit at column 0).
    const continues = (l: string) => !l.trim() || l.trim().startsWith('#') || indentOf(l).length > indent.length;
    while (i < lines.length && continues(lines[i])) i++;
    // ...but comments right after the block's last statement belong after it.
    while (i > from && (!lines[i - 1].trim() || (lines[i - 1].trim().startsWith('#') && indentOf(lines[i - 1]).length <= indent.length))) i--;
    // Trailing blank lines belong after the block.
    let end = i;
    while (end > from && !lines[end - 1].trim()) end--;
    return { lines: lines.slice(from, end), next: end };
  };

  const body = block(lineIndex + 1);
  if (!body.lines.length) return { ok: false, reason: 'The if has no indented block.' };
  if (body.lines.some((l) => l.includes('"""') || l.includes("'''"))) {
    return { ok: false, reason: 'The block contains a triple-quoted string, which FlagLens can\'t re-indent safely.' };
  }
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

  let kept = reindent(decision.takeBody ? body.lines : elseLines, indent, '#');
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

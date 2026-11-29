// Templates for "Wrap as A/B test": the selected code becomes the control (A), and a variant
// (B) runs when Flagsmith serves the variant's value. Pure.
//
// The checks use the experiment SDK calls, which record an exposure for the experiment:
//   JS client  flagsmith.getExperimentFlag('k')?.value            (@flagsmith/flagsmith 12.4+)
//   Node       (await flagsmith.getExperimentFlag('k', id)).value  (@flagsmith/nodejs 9.1+, enableEvents)
//   Python     flagsmith.get_experiment_flag("k", identifier=id).value   (flagsmith 6.3+)

export interface AbTemplate {
  id: string;
  label: string;
  detail: string;
  kind: 'brace' | 'jsx' | 'python';
  /** The condition, with ${key} and ${variant} placeholders. */
  condition: string;
  comment: (text: string) => string;
}

const JS_CLIENT: AbTemplate = {
  id: 'ab-js-client',
  label: "flagsmith.getExperimentFlag('…')?.value === '…'",
  detail: 'Flagsmith JavaScript client SDK 12.4+ (records an exposure)',
  kind: 'brace',
  condition: "flagsmith.getExperimentFlag('${key}')?.value === '${variant}'",
  comment: (t) => `// ${t}`,
};

const JS_SERVER: AbTemplate = {
  id: 'ab-js-server',
  label: "(await flagsmith.getExperimentFlag('…', userId)).value === '…'",
  detail: 'Flagsmith Node.js SDK 9.1+ with enableEvents (replace userId with your identity)',
  kind: 'brace',
  condition: "(await flagsmith.getExperimentFlag('${key}', userId)).value === '${variant}'",
  comment: (t) => `// ${t}`,
};

const JSX: AbTemplate = {
  id: 'ab-jsx',
  label: "{flagsmith.getExperimentFlag('…')?.value === '…' ? (…) : (…)}",
  detail: 'Render one JSX version or the other',
  kind: 'jsx',
  condition: "flagsmith.getExperimentFlag('${key}')?.value === '${variant}'",
  comment: (t) => `{/* ${t} */}`,
};

const PYTHON: AbTemplate = {
  id: 'ab-python',
  label: 'flagsmith.get_experiment_flag("…", identifier=user_id).value == "…"',
  detail: 'Flagsmith Python SDK 6.3+ (replace user_id with your identity)',
  kind: 'python',
  condition: 'flagsmith.get_experiment_flag("${key}", identifier=user_id).value == "${variant}"',
  comment: (t) => `# ${t}`,
};

export function abTemplatesFor(languageId: string): AbTemplate[] {
  switch (languageId) {
    case 'javascript':
    case 'typescript':
      return [JS_CLIENT, JS_SERVER];
    case 'javascriptreact':
    case 'typescriptreact':
      return [JSX, JS_CLIENT, JS_SERVER];
    case 'python':
      return [PYTHON];
    default:
      return [];
  }
}

function linesOf(text: string): string[] {
  return text.split(/\r?\n/);
}

function baseIndent(lines: string[]): string {
  const first = lines.find((l) => l.trim()) ?? '';
  return /^\s*/.exec(first)![0];
}

/** Moves lines from their own base indent to `indent`, keeping relative indentation. */
function shift(lines: string[], indent: string): string[] {
  const base = baseIndent(lines);
  return lines.map((l) => {
    if (!l.trim()) return '';
    const rest = l.startsWith(base) ? l.slice(base.length) : l.trimStart();
    return indent + rest;
  });
}

/**
 * Builds the A/B block. `control` is the selected code (version A); `variant` is version B,
 * or undefined to start B as a commented copy of A for the user to edit.
 */
export function wrapAb(
  control: string,
  variant: string | undefined,
  key: string,
  variantValue: string,
  template: AbTemplate,
  indentUnit: string,
  eol: '\n' | '\r\n' = '\n',
): string {
  const a = linesOf(control);
  const base = baseIndent(a);
  const b =
    variant !== undefined
      ? linesOf(variant)
      : [base + template.comment(`Variant "${variantValue}": edit this copy`), ...a];
  const cond = template.condition.replace(/\$\{key\}/g, key).replace(/\$\{variant\}/g, variantValue);
  const i1 = base + indentUnit;
  const i2 = i1 + indentUnit;
  let out: string[];
  switch (template.kind) {
    case 'brace':
      out = [
        `${base}if (${cond}) {`,
        ...shift(b, i1),
        `${base}} else {`,
        ...shift(a, i1),
        `${base}}`,
      ];
      break;
    case 'python':
      out = [`${base}if ${cond}:`, ...shift(b, i1), `${base}else:`, ...shift(a, i1)];
      break;
    case 'jsx':
      out = [
        `${base}{${cond} ? (`,
        `${i1}<>`,
        ...shift(b, i2),
        `${i1}</>`,
        `${base}) : (`,
        `${i1}<>`,
        ...shift(a, i2),
        `${i1}</>`,
        `${base})}`,
      ];
      break;
  }
  return out.join(eol);
}

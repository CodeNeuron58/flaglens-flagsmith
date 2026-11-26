// Templates and text transformation for "Wrap selection in flag". Pure.

export interface WrapTemplate {
  id: string;
  label: string;
  detail: string;
  /** Lines before the body. A leading "\t" means one indent unit deeper than the selection. */
  open: string[];
  /** Lines after the body, same "\t" convention. */
  close: string[];
  /** How many indent units the body moves in. */
  bodyDepth: number;
}

const JS_CLIENT: WrapTemplate = {
  id: 'js-client',
  label: "if (flagsmith.hasFeature('…'))",
  detail: 'Flagsmith JavaScript client SDK',
  open: ["if (flagsmith.hasFeature('${key}')) {"],
  close: ['}'],
  bodyDepth: 1,
};

const JS_SERVER: WrapTemplate = {
  id: 'js-server',
  label: "if (flags.isFeatureEnabled('…'))",
  detail: 'Flagsmith Node.js server SDK (flags from getEnvironmentFlags / getIdentityFlags)',
  open: ["if (flags.isFeatureEnabled('${key}')) {"],
  close: ['}'],
  bodyDepth: 1,
};

const JSX: WrapTemplate = {
  id: 'jsx',
  label: "{flagsmith.hasFeature('…') && (…)}",
  detail: 'Conditionally render JSX',
  open: ["{flagsmith.hasFeature('${key}') && (", '\t<>'],
  close: ['\t</>', ')}'],
  bodyDepth: 2,
};

const PYTHON: WrapTemplate = {
  id: 'python',
  label: 'if flags.is_feature_enabled("…"):',
  detail: 'Flagsmith Python SDK',
  open: ['if flags.is_feature_enabled("${key}"):'],
  close: [],
  bodyDepth: 1,
};

export function templatesFor(languageId: string): WrapTemplate[] {
  switch (languageId) {
    case 'javascript':
    case 'typescript':
      return [JS_CLIENT, JS_SERVER];
    case 'javascriptreact':
    case 'typescriptreact':
      return [JS_CLIENT, JSX, JS_SERVER];
    case 'python':
      return [PYTHON];
    default:
      return [];
  }
}

/**
 * Wraps whole lines of code in a template.
 * The wrapper sits at the indentation of the first non-blank line; the body moves in by
 * `bodyDepth` units, keeping its relative indentation. Blank lines stay blank.
 */
export function wrapLines(
  text: string,
  key: string,
  template: WrapTemplate,
  indentUnit: string,
  eol: '\n' | '\r\n' = '\n',
): string {
  const lines = text.split(/\r?\n/);
  const firstCode = lines.find((l) => l.trim().length > 0) ?? '';
  const base = firstCode.match(/^\s*/)?.[0] ?? '';
  const render = (line: string) => {
    const depth = line.match(/^\t*/)?.[0].length ?? 0;
    return base + indentUnit.repeat(depth) + line.slice(depth).replace(/\$\{key\}/g, key);
  };
  const bodyIndent = indentUnit.repeat(template.bodyDepth);
  const body = lines.map((line) => {
    if (!line.trim()) return '';
    const rest = line.startsWith(base) ? line.slice(base.length) : line.trimStart();
    return base + bodyIndent + rest;
  });
  return [...template.open.map(render), ...body, ...template.close.map(render)].join(eol);
}

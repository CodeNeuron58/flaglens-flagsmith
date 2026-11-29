// Flag health across the workspace: which Flagsmith flags no code uses, and which keys in
// code don't exist in Flagsmith. Pure.

export interface FlagHealth {
  /** In Flagsmith, but no reference anywhere in the workspace: candidates to archive. */
  unused: string[];
  /** Referenced in code, but not a flag in Flagsmith: always off or a typo. */
  missing: string[];
}

export function computeHealth(flagNames: readonly string[], referencedKeys: Iterable<string>): FlagHealth {
  const flags = new Set(flagNames);
  const referenced = new Set(referencedKeys);
  return {
    unused: [...flags].filter((name) => !referenced.has(name)).sort(),
    missing: [...referenced].filter((key) => !flags.has(key)).sort(),
  };
}

export function healthSummary(health: FlagHealth): string {
  const parts: string[] = [];
  if (health.unused.length) parts.push(`${health.unused.length} unused`);
  if (health.missing.length) parts.push(`${health.missing.length} missing`);
  return parts.length ? parts.join(' · ') : 'all flags in use';
}

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascriptreact',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescriptreact',
  py: 'python',
  go: 'go',
  java: 'java',
};

/** Language ID for a file path, by extension, or undefined if FlagLens doesn't know it. */
export function languageForPath(path: string): string | undefined {
  const ext = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase();
  return ext ? LANGUAGE_BY_EXTENSION[ext] : undefined;
}

/** A findFiles glob covering the extensions of the given languages. */
export function globForLanguages(languages: Iterable<string>): string | undefined {
  const wanted = new Set(languages);
  const exts = Object.entries(LANGUAGE_BY_EXTENSION)
    .filter(([, lang]) => wanted.has(lang))
    .map(([ext]) => ext);
  return exts.length ? `**/*.{${exts.join(',')}}` : undefined;
}

/** Folders never worth scanning for flag references. */
export const EXCLUDE_GLOB =
  '**/{node_modules,bower_components,dist,out,build,coverage,.git,.vscode-test,.next,.nuxt,vendor,venv,.venv,__pycache__,target}/**';

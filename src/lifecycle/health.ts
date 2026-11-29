// Flag health across the workspace: which Flagsmith flags no code uses, and which keys in
// code don't exist in Flagsmith. Pure.

export interface FlagHealth {
  /** In Flagsmith, but no reference anywhere in the workspace: candidates to archive. */
  unused: string[];
  /** Referenced in code, but not a flag in Flagsmith: always off or a typo. */
  missing: string[];
  /** Used in code but ready to clean up (experiment ended, or unchanged on/off everywhere). */
  stale?: string[];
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
  if (health.stale?.length) parts.push(`${health.stale.length} stale`);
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

export interface StaleInput {
  /** Enabled state per environment (undefined when the flag has no state there). */
  enabled: (boolean | undefined)[];
  /** Latest change to any of the flag's environment states (ISO date). */
  lastChanged?: string;
  /** When the flag was created (ISO date), used if no state has a date. */
  created?: string;
  /** An experiment on this flag has completed. */
  experimentEnded: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Why a flag looks ready to clean up, or undefined. A flag is stale when its experiment has
 * ended, or when it's on everywhere or off everywhere and hasn't changed for `staleAfterDays`.
 */
export function staleReason(input: StaleInput, now: Date, staleAfterDays: number): string | undefined {
  if (input.experimentEnded) return 'its experiment has ended';
  if (staleAfterDays <= 0 || !input.enabled.length || input.enabled.some((e) => e === undefined)) return undefined;
  const allOn = input.enabled.every((e) => e === true);
  const allOff = input.enabled.every((e) => e === false);
  if (!allOn && !allOff) return undefined;
  const since = Date.parse(input.lastChanged ?? input.created ?? '');
  if (Number.isNaN(since)) return undefined;
  const days = Math.floor((now.getTime() - since) / DAY_MS);
  if (days < staleAfterDays) return undefined;
  return `${allOn ? 'on' : 'off'} everywhere, unchanged for ${days} days`;
}

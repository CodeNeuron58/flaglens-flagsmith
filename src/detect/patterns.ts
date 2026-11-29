// Regular expressions that find flag keys in code. Pure.
//
// A "single" pattern captures one key, in a named group `key` (or else its last group).
// A "list" pattern captures a bracketed list in a named group `list`; every quoted key
// inside it is a flag reference (used for React's useFlags(['a', 'b'])).

export interface DetectionPattern {
  source: string;
  kind: 'single' | 'list';
  regex: RegExp;
}

/** Characters allowed in a flag key that FlagLens detects. */
export const KEY_CHARS = 'A-Za-z0-9_.\\-';

/**
 * Direct SDK calls:
 * - JS/React client: flagsmith.hasFeature('k'), flagsmith.getValue('k')
 * - Node server: flags.isFeatureEnabled('k'), flags.getFeatureValue('k'), flags.getFlag('k')
 * - Python: flags.is_feature_enabled("k"), flags.get_feature_value("k"), flags.get_flag("k")
 * - Go: flags.IsFeatureEnabled("k"), flags.GetFeatureValue("k"), flags.GetFlag("k")
 * - Experiments (these record an exposure): getExperimentFlag('k'), useExperiment('k'),
 *   get_experiment_flag("k"); Go's GetExperimentFlag(ctx, "k", …) is DEFAULT_GO_CTX_PATTERN.
 * Template literals with ${…} are skipped because `$`, `{` and `}` aren't key characters.
 */
export const DEFAULT_CALL_PATTERN =
  '\\b(?:hasFeature|getValue|isFeatureEnabled|getFeatureValue|getFlag|is_feature_enabled|get_feature_value|get_flag' +
  '|IsFeatureEnabled|GetFeatureValue|GetFlag|getExperimentFlag|useExperiment|get_experiment_flag)' +
  `\\s*\\(\\s*(["'\`])(?<key>[${KEY_CHARS}]+)\\1`;

/** Go experiment calls take a context first: client.GetExperimentFlag(ctx, "k", ec). */
export const DEFAULT_GO_CTX_PATTERN =
  '\\bGetExperimentFlag\\s*\\(\\s*[\\w.]+\\s*,\\s*' + `(["'\`])(?<key>[${KEY_CHARS}]+)\\1`;

/** React: useFlags(['a', 'b'], ['trait']) — only the first array holds flag keys. */
export const DEFAULT_LIST_PATTERN = '\\buseFlags\\s*\\(\\s*\\[(?<list>[^\\]]*)\\]';

export interface CompiledPatterns {
  patterns: DetectionPattern[];
  errors: string[];
}

export function compilePatterns(useDefaults: boolean, custom: readonly string[]): CompiledPatterns {
  const sources = [...(useDefaults ? [DEFAULT_CALL_PATTERN, DEFAULT_GO_CTX_PATTERN, DEFAULT_LIST_PATTERN] : []), ...custom];
  const patterns: DetectionPattern[] = [];
  const errors: string[] = [];
  for (const source of sources) {
    if (!source.trim()) continue;
    try {
      const regex = new RegExp(source, 'gd');
      if (regex.test('')) {
        errors.push(`Pattern matches empty text, ignored: ${source}`);
        continue;
      }
      regex.lastIndex = 0;
      patterns.push({ source, kind: source.includes('(?<list>') ? 'list' : 'single', regex });
    } catch (err) {
      errors.push(`Invalid pattern ${source}: ${(err as Error).message}`);
    }
  }
  return { patterns, errors };
}

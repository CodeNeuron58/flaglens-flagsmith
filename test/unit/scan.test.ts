import { describe, expect, it } from 'vitest';
import { compilePatterns } from '../../src/detect/patterns';
import { mentionsFlagsmith, referenceAt, scanText } from '../../src/detect/scan';

const { patterns } = compilePatterns(true, []);

function keys(text: string, p = patterns) {
  return scanText(text, p).map((r) => r.key);
}

/** Asserts each reference's range covers exactly its key. */
function expectRangesMatch(text: string, p = patterns) {
  for (const ref of scanText(text, p)) {
    expect(text.slice(ref.start, ref.end)).toBe(ref.key);
  }
}

describe('scanText with default patterns', () => {
  it('finds keys in single, double and backtick quotes', () => {
    const text = [
      "flagsmith.hasFeature('single_quote')",
      'flagsmith.getValue("double_quote")',
      'flagsmith.hasFeature(`backtick`)',
    ].join('\n');
    expect(keys(text)).toEqual(['single_quote', 'double_quote', 'backtick']);
    expectRangesMatch(text);
  });

  it('covers experiment and Go SDK calls', () => {
    const text = [
      "flagsmith.getExperimentFlag('exp_js')",
      "const v = useExperiment('exp_react')",
      'flagsmith.get_experiment_flag("exp_py", identifier="u1")',
      'client.GetExperimentFlag(ctx, "exp_go", ec)',
      'flags.IsFeatureEnabled("go_flag")',
      'flags.GetFeatureValue("go_value")',
    ].join('\n');
    expect(keys(text)).toEqual(['exp_js', 'exp_react', 'exp_py', 'exp_go', 'go_flag', 'go_value']);
    expectRangesMatch(text);
  });

  it('finds keys with hyphens and dots', () => {
    const text = "flags.isFeatureEnabled('checkout-v2.beta')";
    expect(keys(text)).toEqual(['checkout-v2.beta']);
    expectRangesMatch(text);
  });

  it('covers Node and Python server SDK calls', () => {
    const text = [
      "flags.isFeatureEnabled('a')",
      "flags.getFeatureValue('b')",
      "flags.getFlag('c')",
      'flags.is_feature_enabled("d")',
      'flags.get_feature_value("e")',
      'flags.get_flag("f")',
    ].join('\n');
    expect(keys(text)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('tolerates whitespace and newlines inside the call', () => {
    const text = 'flags.is_feature_enabled(\n    "spaced_flag"\n)';
    expect(keys(text)).toEqual(['spaced_flag']);
    expectRangesMatch(text);
  });

  it('finds every key in useFlags([...]) with the right ranges', () => {
    const text = "const flags = useFlags(['new_checkout', \"banner_text\", `dark-mode`], ['trait']);";
    expect(keys(text)).toEqual(['new_checkout', 'banner_text', 'dark-mode']);
    expectRangesMatch(text);
  });

  it('handles multi-line useFlags lists', () => {
    const text = "useFlags([\n  'one',\n  'two',\n])";
    expect(keys(text)).toEqual(['one', 'two']);
    expectRangesMatch(text);
  });

  it('ignores mismatched quotes, dynamic keys and template expressions', () => {
    const text = [
      "flagsmith.hasFeature('mismatched\")",
      'flagsmith.hasFeature(name)',
      'flagsmith.hasFeature(`flag_${suffix}`)',
      "flagsmith.hasFeature('')",
    ].join('\n');
    expect(keys(text)).toEqual([]);
  });

  it('does not match method names that merely end with a pattern', () => {
    expect(keys("thing.unhasFeature('x'); myGetValue('y')")).toEqual([]);
  });

  it('uses the key group even when the key text also appears in the call name', () => {
    const text = "flagsmith.getValue('getValue')";
    const [ref] = scanText(text, patterns);
    expect(ref.start).toBe(text.indexOf("'getValue'") + 1);
  });

  it('returns references sorted by position', () => {
    const text = "useFlags(['b']); flagsmith.hasFeature('a')";
    expect(scanText(text, patterns).map((r) => r.start)).toEqual(
      [...scanText(text, patterns).map((r) => r.start)].sort((x, y) => x - y),
    );
  });
});

describe('custom patterns', () => {
  it('supports a named key group', () => {
    const { patterns: custom, errors } = compilePatterns(false, [
      `isOn\\(\\s*["'](?<key>[\\w.-]+)["']`,
    ]);
    expect(errors).toEqual([]);
    expect(keys("if (isOn('wrapper_flag')) {}", custom)).toEqual(['wrapper_flag']);
  });

  it('falls back to the last capturing group', () => {
    const { patterns: custom } = compilePatterns(false, [`(feature)\\(["']([\\w-]+)["']\\)`]);
    expect(keys("feature('legacy')", custom)).toEqual(['legacy']);
  });

  it('reports invalid and empty-matching patterns instead of throwing', () => {
    const { patterns: custom, errors } = compilePatterns(false, ['(unclosed', '.*']);
    expect(custom).toHaveLength(0);
    expect(errors).toHaveLength(2);
  });

  it('does not double-count overlapping patterns', () => {
    const { patterns: both } = compilePatterns(true, [`hasFeature\\(['"](?<key>[\\w]+)['"]`]);
    expect(keys("flagsmith.hasFeature('dup')", both)).toEqual(['dup']);
  });
});

describe('helpers', () => {
  it('finds the reference at an offset, including its edges', () => {
    const text = "flagsmith.hasFeature('abc')";
    const refs = scanText(text, patterns);
    const start = text.indexOf('abc');
    expect(referenceAt(refs, start)?.key).toBe('abc');
    expect(referenceAt(refs, start + 3)?.key).toBe('abc');
    expect(referenceAt(refs, 0)).toBeUndefined();
  });

  it('detects files that use Flagsmith', () => {
    expect(mentionsFlagsmith("import flagsmith from 'flagsmith'")).toBe(true);
    expect(mentionsFlagsmith('from flagsmith import Flagsmith')).toBe(true);
    expect(mentionsFlagsmith("form.getValue('email')")).toBe(false);
  });
});

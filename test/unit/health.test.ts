import { describe, expect, it } from 'vitest';
import { computeHealth, globForLanguages, healthSummary, languageForPath } from '../../src/lifecycle/health';

describe('computeHealth', () => {
  it('finds unused flags and missing keys', () => {
    const health = computeHealth(['new_checkout', 'dark_mode', 'old_banner'], ['new_checkout', 'new_chekout', 'dark_mode']);
    expect(health).toEqual({ unused: ['old_banner'], missing: ['new_chekout'] });
    expect(healthSummary(health)).toBe('1 unused · 1 missing');
  });
  it('reports a healthy workspace', () => {
    expect(healthSummary(computeHealth(['a'], ['a']))).toBe('all flags in use');
  });
});

describe('languageForPath / globForLanguages', () => {
  it('maps extensions to language IDs', () => {
    expect(languageForPath('src/App.TSX')).toBe('typescriptreact');
    expect(languageForPath('server.mjs')).toBe('javascript');
    expect(languageForPath('main.go')).toBe('go');
    expect(languageForPath('README.md')).toBeUndefined();
  });
  it('builds a glob for the scanned languages only', () => {
    expect(globForLanguages(['python', 'go'])).toBe('**/*.{py,go}');
    expect(globForLanguages(['rust'])).toBeUndefined();
  });
});

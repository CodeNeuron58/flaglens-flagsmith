import { describe, expect, it } from 'vitest';
import { computeHealth, globForLanguages, healthSummary, languageForPath, staleReason } from '../../src/lifecycle/health';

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

describe('staleReason', () => {
  const now = new Date('2026-12-31T00:00:00Z');
  it('flags an ended experiment', () => {
    expect(staleReason({ enabled: [true, false], experimentEnded: true }, now, 30)).toBe('its experiment has ended');
  });
  it('flags on-everywhere flags unchanged for the threshold', () => {
    expect(staleReason({ enabled: [true, true], lastChanged: '2026-11-01T00:00:00Z', experimentEnded: false }, now, 30)).toBe(
      'on everywhere, unchanged for 60 days',
    );
  });
  it('ignores mixed, recent, or undated flags', () => {
    const base = { experimentEnded: false };
    expect(staleReason({ ...base, enabled: [true, false], lastChanged: '2020-01-01T00:00:00Z' }, now, 30)).toBeUndefined();
    expect(staleReason({ ...base, enabled: [false, false], lastChanged: '2026-12-20T00:00:00Z' }, now, 30)).toBeUndefined();
    expect(staleReason({ ...base, enabled: [false, false] }, now, 30)).toBeUndefined();
    expect(staleReason({ ...base, enabled: [false, false], lastChanged: '2020-01-01T00:00:00Z' }, now, 0)).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import {
  formatSplit,
  formatValue,
  multivariateSplit,
  servedValue,
  shortEnvName,
  stateSummary,
  stateWord,
} from '../../src/format';

describe('stateSummary', () => {
  it('lists each environment', () => {
    expect(
      stateSummary([
        { name: 'Development', enabled: true },
        { name: 'Staging', enabled: false },
        { name: 'Production', enabled: undefined },
      ]),
    ).toBe('on in dev · off in staging · — in prod');
  });

  it('collapses many environments to a count', () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ name: `env${i}`, enabled: i < 2 }));
    expect(stateSummary(rows)).toBe('on in 2/6 environments');
  });
});

describe('formatValue', () => {
  it('quotes strings and leaves numbers and booleans bare', () => {
    expect(formatValue('blue')).toBe('"blue"');
    expect(formatValue(42)).toBe('42');
    expect(formatValue(false)).toBe('false');
  });

  it('returns empty for missing values', () => {
    expect(formatValue(null)).toBe('');
    expect(formatValue(undefined)).toBe('');
    expect(formatValue('')).toBe('');
  });

  it('truncates long values', () => {
    const out = formatValue('x'.repeat(100), 10);
    expect(out).toHaveLength(10);
    expect(out.endsWith('…')).toBe(true);
  });
});

describe('stateWord / shortEnvName', () => {
  it('describes states', () => {
    expect(stateWord({ enabled: true })).toBe('on');
    expect(stateWord({ enabled: false })).toBe('off');
    expect(stateWord(undefined)).toBe('—');
  });

  it('shortens common environment names', () => {
    expect(shortEnvName('Development')).toBe('dev');
    expect(shortEnvName('Production')).toBe('prod');
    expect(shortEnvName('QA')).toBe('QA');
  });
});

describe('multivariateSplit', () => {
  const feature = {
    multivariate_options: [
      { id: 1, type: 'unicode', string_value: 'green', default_percentage_allocation: 30 },
      { id: 2, type: 'unicode', string_value: 'orange', default_percentage_allocation: 20 },
    ],
  };

  it('returns undefined for standard flags', () => {
    expect(multivariateSplit({ multivariate_options: [] }, undefined)).toBeUndefined();
  });

  it('uses default allocations and gives the rest to control', () => {
    const parts = multivariateSplit(feature, { feature_state_value: 'blue' })!;
    expect(parts.map((p) => p.percentage)).toEqual([50, 30, 20]);
    expect(formatSplit(parts)).toBe('control "blue" 50% · "green" 30% · "orange" 20%');
  });

  it('prefers per-environment allocations', () => {
    const parts = multivariateSplit(feature, {
      feature_state_value: 'blue',
      multivariate_feature_state_values: [
        { multivariate_feature_option: 1, percentage_allocation: 50 },
        { multivariate_feature_option: 2, percentage_allocation: 50 },
      ],
    })!;
    expect(parts.map((p) => p.percentage)).toEqual([0, 50, 50]);
  });
});

describe('experiment-aware splits and served values', () => {
  const feature = {
    multivariate_options: [
      { id: 1, type: 'unicode', string_value: 'green', default_percentage_allocation: 0 },
      { id: 2, type: 'unicode', string_value: 'orange', default_percentage_allocation: 0 },
    ],
  };
  const envState = {
    feature_state_value: 'blue',
    multivariate_feature_state_values: [
      { multivariate_feature_option: 1, percentage_allocation: 0 },
      { multivariate_feature_option: 2, percentage_allocation: 0 },
    ],
  };

  it("shows a running experiment's own split instead of the environment's", () => {
    const rollout = {
      feature_state_value: { value: 'blue' },
      multivariate_feature_state_values: [
        { multivariate_feature_option: 1, percentage_allocation: 33 },
        { multivariate_feature_option: 2, percentage_allocation: 33 },
      ],
    };
    expect(formatSplit(multivariateSplit(feature, envState)!)).toBe('control "blue" 100% · "green" 0% · "orange" 0%');
    expect(formatSplit(multivariateSplit(feature, envState, rollout)!)).toBe('control "blue" 34% · "green" 33% · "orange" 33%');
  });

  it('serves the variation that gets 100% of the traffic', () => {
    const rolledOut = {
      feature_state_value: 'blue',
      multivariate_feature_state_values: [
        { multivariate_feature_option: 1, percentage_allocation: 100 },
        { multivariate_feature_option: 2, percentage_allocation: 0 },
      ],
    };
    expect(servedValue(feature, rolledOut)).toEqual({ value: 'green', viaVariant: true });
    expect(servedValue(feature, envState)).toEqual({ value: 'blue', viaVariant: false });
  });
});

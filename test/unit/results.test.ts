import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseResults, percent, signedPercent, verdict } from '../../src/lifecycle/results';

/** A real response from self-hosted Flagsmith (demo seed + simulate.mjs), no keys inside. */
const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'experiment-results.json'), 'utf8'));

describe('parseResults', () => {
  it('parses a real Flagsmith results payload', () => {
    const parsed = parseResults(fixture)!;
    expect(parsed.asOf).toMatch(/^\d{4}-/);
    expect(parsed.isFinal).toBe(false);
    const [metric] = parsed.metrics;
    expect(metric.control?.users).toBe(132);
    expect(metric.variants.map((v) => v.key)).toEqual(['green', 'orange']);
    expect(metric.variants[0]).toMatchObject({ users: 124, total: 21 });
    expect(metric.variants[0].chanceToWin).toBeCloseTo(0.942, 3);
  });

  it('copes with missing or empty results', () => {
    expect(parseResults({ results: null })).toBeUndefined();
    expect(parseResults(undefined)).toBeUndefined();
    expect(parseResults({ results: { payload: { metrics: [{}] } } })!.metrics[0].variants).toEqual([]);
  });
});

describe('verdict', () => {
  const make = (control: [number, number], variants: Record<string, [number, number, number?]>, srm?: number) =>
    parseResults({
      results: {
        as_of: '2026-11-29T00:00:00Z',
        payload: {
          srm_p_value: srm ?? null,
          metrics: [
            {
              metric_id: 1,
              variants: {
                control: { n: control[0], sum: control[1] },
                ...Object.fromEntries(Object.entries(variants).map(([k, [n, sum]]) => [k, { n, sum }])),
              },
              inference: Object.fromEntries(
                Object.entries(variants).map(([k, [, , chance]]) => [k, { lift: 0.3, chance_to_win: chance ?? 0.5 }]),
              ),
            },
          ],
        },
      },
    })!;

  it('says "collecting data" below Flagsmith\'s minimums', () => {
    const r = make([30, 4], { green: [28, 6, 0.99] });
    expect(verdict(r, r.metrics[0], true)).toEqual({ kind: 'collecting', users: 28, needed: 50 });
  });

  it('needs 5 conversions per variant for occurrence metrics', () => {
    const r = make([200, 3], { green: [200, 30, 0.99] });
    expect(verdict(r, r.metrics[0], true).kind).toBe('collecting');
    expect(verdict(r, r.metrics[0], false).kind).toBe('winner');
  });

  it('refuses to name a winner when the split looks wrong', () => {
    const r = make([200, 20], { green: [100, 30, 0.99] }, 0.0001);
    expect(verdict(r, r.metrics[0], true).kind).toBe('mismatch');
  });

  it('names a winner only at 95% chance to beat control', () => {
    const r = make([200, 20], { green: [200, 30, 0.97], orange: [200, 25, 0.8] });
    expect(verdict(r, r.metrics[0], true)).toMatchObject({ kind: 'winner', variant: { key: 'green' } });
    const close = make([200, 20], { green: [200, 22, 0.9] });
    expect(verdict(close, close.metrics[0], true)).toMatchObject({ kind: 'no-winner', best: { key: 'green' } });
  });

  it('names a winner for lower-is-better metrics (chance_to_win is already directional)', () => {
    const r = parseResults({
      results: {
        as_of: '2026-11-29T00:00:00Z',
        payload: {
          metrics: [
            {
              metric_id: 1,
              variants: { control: { n: 300, sum: 60 }, faster: { n: 300, sum: 30 } },
              // Flagsmith flips chance_to_win for lower-is-better metrics; the lift stays negative.
              inference: { faster: { lift: -0.5, chance_to_win: 0.99 } },
            },
          ],
        },
      },
    })!;
    expect(verdict(r, r.metrics[0], true)).toMatchObject({ kind: 'winner', variant: { key: 'faster' } });
  });

  it('the demo fixture is not yet conclusive (94% < 95%)', () => {
    const r = parseResults(fixture)!;
    expect(verdict(r, r.metrics[0], true)).toMatchObject({ kind: 'no-winner', best: { key: 'green' } });
  });
});

describe('formatting', () => {
  it('formats percentages', () => {
    expect(percent(0.9421)).toBe('94%');
    expect(signedPercent(1.48)).toBe('+148%');
    expect(signedPercent(-0.2)).toBe('-20%');
    expect(percent(undefined)).toBe('—');
  });
});

// Experiment results: parses Flagsmith's results payload and decides what can honestly be said
// about it. Pure.
//
// Payload (GET /environments/{key}/experiments/{id}/results/), Experimentation beta:
//   { results: { as_of, is_final, last_error_at, refresh_requested_at,
//       payload: { srm_p_value, metrics: [{ metric_id,
//         variants:  { [variantKey]: { n, sum, sum_squares } },          // "control" included
//         inference: { [variantKey]: { lift, ci_low, ci_high, chance_to_win } | null } }] } } }
// Parsed defensively: anything missing just leaves a field undefined.

/** Flagsmith's own thresholds for showing results (experimentation/constants.py). */
export const MIN_IDENTITIES_PER_VARIANT = 50;
export const MIN_CONVERSIONS_PER_VARIANT = 5;
/** A recommendation needs this chance of beating control (the dashboard's banner). */
export const WIN_THRESHOLD = 0.95;
/** Below this, the traffic split doesn't match the configured one: don't trust the results. */
export const SRM_THRESHOLD = 0.01;

export interface VariantResult {
  key: string;
  users: number;
  /** Sum of per-user values: conversions for an occurrence metric. */
  total: number;
  /** total / users */
  mean: number;
  lift?: number;
  ciLow?: number;
  ciHigh?: number;
  chanceToWin?: number;
}

export interface MetricResults {
  metricId: number;
  control?: VariantResult;
  variants: VariantResult[];
}

export interface ParsedResults {
  asOf?: string;
  isFinal: boolean;
  lastErrorAt?: string;
  srmPValue?: number;
  metrics: MetricResults[];
}

export type Verdict =
  | { kind: 'none' }
  | { kind: 'error' }
  | { kind: 'collecting'; users: number; needed: number }
  | { kind: 'mismatch' }
  | { kind: 'winner'; variant: VariantResult }
  | { kind: 'no-winner'; best?: VariantResult };

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export function parseResults(raw: unknown): ParsedResults | undefined {
  const results = (raw as { results?: unknown } | undefined)?.results as Record<string, unknown> | null | undefined;
  if (!results || typeof results !== 'object') return undefined;
  const payload = (results.payload ?? {}) as Record<string, unknown>;
  const metrics = Array.isArray(payload.metrics) ? payload.metrics : [];
  return {
    asOf: typeof results.as_of === 'string' ? results.as_of : undefined,
    isFinal: results.is_final === true,
    lastErrorAt: typeof results.last_error_at === 'string' ? results.last_error_at : undefined,
    srmPValue: num(payload.srm_p_value),
    metrics: metrics.map((m) => parseMetric(m as Record<string, unknown>)),
  };
}

function parseMetric(m: Record<string, unknown>): MetricResults {
  const variants = (m.variants ?? {}) as Record<string, Record<string, unknown>>;
  const inference = (m.inference ?? {}) as Record<string, Record<string, unknown> | null>;
  const all = Object.entries(variants).map(([key, stats]): VariantResult => {
    const users = num(stats?.n) ?? 0;
    const total = num(stats?.sum) ?? 0;
    const inf = inference[key] ?? undefined;
    return {
      key: key || '(unkeyed)',
      users,
      total,
      mean: users > 0 ? total / users : 0,
      lift: num(inf?.lift),
      ciLow: num(inf?.ci_low),
      ciHigh: num(inf?.ci_high),
      chanceToWin: num(inf?.chance_to_win),
    };
  });
  return {
    metricId: num(m.metric_id) ?? 0,
    control: all.find((v) => v.key === 'control'),
    variants: all.filter((v) => v.key !== 'control').sort((a, b) => a.key.localeCompare(b.key)),
  };
}

/**
 * What can be said about one metric. Never names a winner before Flagsmith's own minimums
 * are met, and never when the traffic split looks wrong.
 */
export function verdict(results: ParsedResults | undefined, metric: MetricResults | undefined, occurrence: boolean): Verdict {
  if (!results) return { kind: 'none' };
  if (results.lastErrorAt && !results.asOf) return { kind: 'error' };
  if (!metric || !metric.control) return { kind: 'collecting', users: 0, needed: MIN_IDENTITIES_PER_VARIANT };
  const arms = [metric.control, ...metric.variants];
  const fewest = Math.min(...arms.map((a) => a.users));
  const tooFewConversions = occurrence && arms.some((a) => a.total < MIN_CONVERSIONS_PER_VARIANT);
  if (fewest < MIN_IDENTITIES_PER_VARIANT || tooFewConversions) {
    return { kind: 'collecting', users: fewest, needed: MIN_IDENTITIES_PER_VARIANT };
  }
  if (results.srmPValue !== undefined && results.srmPValue < SRM_THRESHOLD) return { kind: 'mismatch' };
  const ranked = metric.variants
    .filter((v) => v.chanceToWin !== undefined)
    .sort((a, b) => (b.chanceToWin ?? 0) - (a.chanceToWin ?? 0));
  const best = ranked[0];
  // chance_to_win already means "moves the metric the good way": Flagsmith flips it for
  // lower-is-better metrics, so no separate lift-sign check (that would block those winners).
  if (best && (best.chanceToWin ?? 0) >= WIN_THRESHOLD) return { kind: 'winner', variant: best };
  return { kind: 'no-winner', best };
}

export function percent(value: number | undefined, digits = 0): string {
  if (value === undefined) return '—';
  return `${(value * 100).toFixed(digits)}%`;
}

export function signedPercent(value: number | undefined): string {
  if (value === undefined) return '—';
  const p = Math.round(value * 100);
  return `${p > 0 ? '+' : ''}${p}%`;
}

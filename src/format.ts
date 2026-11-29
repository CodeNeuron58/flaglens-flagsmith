// Small display helpers shared by the tree, hover and CodeLens. Pure.

import type { Feature, FeatureState, FlagValue } from './api/types';

/** Renders a remote-config value compactly; strings are quoted, long values truncated. */
export function formatValue(value: FlagValue | undefined, max = 40): string {
  if (value === null || value === undefined || value === '') return '';
  const text = typeof value === 'string' ? JSON.stringify(value) : String(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** "on" / "off" / "—" (no state in this environment). */
export function stateWord(state: Pick<FeatureState, 'enabled'> | undefined): string {
  if (!state) return '—';
  return state.enabled ? 'on' : 'off';
}

/** Short environment label for compact displays: "Development" -> "dev". */
export function shortEnvName(name: string): string {
  const lower = name.toLowerCase();
  const known: Record<string, string> = {
    development: 'dev',
    develop: 'dev',
    staging: 'staging',
    production: 'prod',
    testing: 'test',
  };
  return known[lower] ?? (name.length > 12 ? `${name.slice(0, 11)}…` : name);
}

/**
 * One-line summary across environments, e.g. "on in dev · off in staging · off in prod".
 * Collapses to counts when there are many environments.
 */
export function stateSummary(rows: { name: string; enabled: boolean | undefined }[], maxListed = 4): string {
  if (!rows.length) return 'no environments';
  if (rows.length > maxListed) {
    const on = rows.filter((r) => r.enabled).length;
    return `on in ${on}/${rows.length} environments`;
  }
  return rows
    .map((r) => `${r.enabled === undefined ? '—' : r.enabled ? 'on' : 'off'} in ${shortEnvName(r.name)}`)
    .join(' · ');
}

export interface SplitPart {
  label: string;
  percentage: number;
}

/**
 * The A/B split of a multivariate flag in one environment.
 * Each option gets its environment allocation (or the default); the remainder is the control value.
 * Returns undefined for flags without multivariate options.
 */
/**
 * The split to show: the environment's, or, when `rollout` is given (a running experiment),
 * the experiment's own split and control value.
 */
export function multivariateSplit(
  feature: Pick<Feature, 'multivariate_options'>,
  state: Pick<FeatureState, 'feature_state_value' | 'multivariate_feature_state_values'> | undefined,
  rollout?: {
    feature_state_value?: { value?: string };
    multivariate_feature_state_values?: { multivariate_feature_option: number; percentage_allocation: number }[];
  },
): SplitPart[] | undefined {
  const options = feature.multivariate_options ?? [];
  if (!options.length) return undefined;
  if (rollout) {
    state = {
      feature_state_value: rollout.feature_state_value?.value ?? state?.feature_state_value ?? null,
      multivariate_feature_state_values: rollout.multivariate_feature_state_values ?? [],
    };
  }
  const perEnv = new Map(
    (state?.multivariate_feature_state_values ?? []).map((v) => [
      v.multivariate_feature_option,
      v.percentage_allocation,
    ]),
  );
  const parts: SplitPart[] = options.map((option) => ({
    label: formatValue(optionValue(option), 24) || `option ${option.id}`,
    percentage: perEnv.get(option.id) ?? option.default_percentage_allocation ?? 0,
  }));
  const used = parts.reduce((sum, p) => sum + p.percentage, 0);
  const control = Math.max(0, Math.round((100 - used) * 100) / 100);
  return [
    { label: `control ${formatValue(state?.feature_state_value, 24) || '(default)'}`.trim(), percentage: control },
    ...parts,
  ];
}

/**
 * What users actually get: the variation's value when one gets 100% of the traffic (e.g. after
 * rolling out an experiment winner), otherwise the flag's own value.
 */
export function servedValue(
  feature: Pick<Feature, 'multivariate_options'>,
  state: Pick<FeatureState, 'feature_state_value' | 'multivariate_feature_state_values'> | undefined,
): { value: FlagValue; viaVariant: boolean } {
  const full = state?.multivariate_feature_state_values?.find((v) => v.percentage_allocation >= 100);
  const option = full ? feature.multivariate_options?.find((o) => o.id === full.multivariate_feature_option) : undefined;
  if (option) return { value: optionValue(option), viaVariant: true };
  return { value: state?.feature_state_value ?? null, viaVariant: false };
}

export function formatSplit(parts: SplitPart[]): string {
  return parts.map((p) => `${p.label} ${trimNumber(p.percentage)}%`).join(' · ');
}

function optionValue(option: {
  type?: string;
  string_value?: string | null;
  integer_value?: number | null;
  boolean_value?: boolean | null;
}): FlagValue {
  if (option.type === 'int' && option.integer_value != null) return option.integer_value;
  if (option.type === 'bool' && option.boolean_value != null) return option.boolean_value;
  return option.string_value ?? option.integer_value ?? option.boolean_value ?? null;
}

function trimNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '');
}

// Shapes of the Flagsmith Admin API responses FlagLens uses.
// Only the fields we read are typed; the API returns more.

export interface Paginated<T> {
  count?: number;
  next: string | null;
  previous?: string | null;
  results: T[];
}

export interface Project {
  id: number;
  uuid?: string;
  name: string;
  organisation: number;
}

export interface Environment {
  id: number;
  name: string;
  /** Client-side environment key, used in Admin API paths. */
  api_key: string;
  project: number;
  use_v2_feature_versioning?: boolean;
}

export interface MultivariateOption {
  id: number;
  key?: string | null;
  type?: string;
  string_value?: string | null;
  integer_value?: number | null;
  boolean_value?: boolean | null;
  default_percentage_allocation: number;
}

export interface Feature {
  id: number;
  name: string;
  description?: string | null;
  type?: 'STANDARD' | 'MULTIVARIATE' | string;
  default_enabled?: boolean;
  initial_value?: string | number | boolean | null;
  multivariate_options?: MultivariateOption[];
  is_archived?: boolean;
  created_date?: string;
}

export interface MultivariateStateValue {
  id?: number;
  multivariate_feature_option: number;
  percentage_allocation: number;
}

export type FlagValue = string | number | boolean | null;

export interface FeatureState {
  id: number;
  feature: number;
  environment: number;
  enabled: boolean;
  feature_state_value: FlagValue;
  identity?: number | null;
  feature_segment?: number | null;
  multivariate_feature_state_values?: MultivariateStateValue[];
  updated_at?: string;
}

/** An experiment metric (Experimentation, beta): counts one event per environment. */
export interface ExperimentMetric {
  id: number;
  name: string;
  /** e.g. "occurrence" */
  aggregation?: string;
  /** "up" or "down": which way is better. */
  direction?: string;
  definition?: { version?: number; event?: string };
}

/** An experiment (Experimentation, beta) on a multivariate flag in one environment. */
export interface Experiment {
  id: number;
  name: string;
  hypothesis?: string | null;
  /** e.g. "draft", "running", "ended" (exact values vary by server version). */
  status?: string | null;
  feature: number | { id: number; name?: string };
  metrics?: { metric: number | { id: number; name?: string }; expected_direction?: string }[];
  created_at?: string;
  started_at?: string | null;
  ended_at?: string | null;
  rollout_decision?: string | null;
  rollout_variant?: number | null;
  /** Only in the detail response: the split the experiment serves (separate from the environment's). */
  experiment_rollout?: ExperimentRollout | null;
}

export interface ExperimentRollout {
  enabled?: boolean;
  rollout_percentage?: number;
  feature_state_value?: { type?: string; value?: string };
  multivariate_feature_state_values?: { multivariate_feature_option: number; percentage_allocation: number }[];
}

export interface CreateExperimentInput {
  feature: number;
  name: string;
  hypothesis: string;
  metric: number;
  expectedDirection: 'increase' | 'decrease';
  rolloutPercentage: number;
  controlValue: FlagValue;
  /** Option id -> percentage; the control gets the remainder. */
  allocations: { optionId: number; percentage: number }[];
}

export interface CreateMetricInput {
  name: string;
  event: string;
  aggregation?: string;
  direction?: 'up' | 'down';
}

export interface CreateMultivariateOption {
  type: 'unicode';
  string_value: string;
  /** Stable variant key; experiments report exposures by it. */
  key?: string;
  default_percentage_allocation: number;
}

export interface CreateFeatureInput {
  name: string;
  description?: string;
  default_enabled?: boolean;
  initial_value?: string;
  multivariate_options?: CreateMultivariateOption[];
}

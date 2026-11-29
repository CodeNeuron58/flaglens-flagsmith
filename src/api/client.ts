// The only module that talks to Flagsmith. Pure: no VS Code imports, so it is unit-tested
// with a mocked fetch. Every request sends `Authorization: Api-Key <key>` to the configured
// server; the key never appears in error messages.

import type {
  CreateFeatureInput,
  CreateExperimentInput,
  CreateMetricInput,
  Environment,
  Experiment,
  ExperimentMetric,
  Feature,
  FeatureState,
  FlagValue,
  MultivariateOption,
  Paginated,
  Project,
} from './types';
import { apiBase } from './url';

export type ApiErrorKind =
  | 'unreachable'
  | 'timeout'
  | 'unauthorized'
  | 'forbidden'
  | 'notFound'
  | 'badRequest'
  | 'server'
  | 'invalidResponse';

export class FlagsmithApiError extends Error {
  constructor(
    message: string,
    readonly kind: ApiErrorKind,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'FlagsmithApiError';
  }

  /** True when reconnecting with a different key is the likely fix. */
  get isAuthError(): boolean {
    return this.kind === 'unauthorized';
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  /** Safety cap on pages followed per list call. */
  maxPages?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_PAGES = 200;
const PAGE_SIZE = 100;

export class FlagsmithClient {
  private readonly base: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly maxPages: number;

  constructor(
    readonly serverUrl: string,
    private readonly apiKey: string,
    options: ClientOptions = {},
  ) {
    this.base = apiBase(serverUrl);
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  }

  // ---- reads -------------------------------------------------------------

  listProjects(): Promise<Project[]> {
    return this.getAll<Project>('/projects/');
  }

  listEnvironments(projectId: number): Promise<Environment[]> {
    return this.getAll<Environment>(`/environments/?project=${projectId}`);
  }

  listFeatures(projectId: number): Promise<Feature[]> {
    return this.getAll<Feature>(`/projects/${projectId}/features/`);
  }

  /** Environment-level states only (identity and segment overrides are filtered out). */
  async listFeatureStates(environmentKey: string): Promise<FeatureState[]> {
    const states = await this.getAll<RawFeatureState>(
      `/environments/${encodeURIComponent(environmentKey)}/featurestates/`,
    );
    return states
      .filter((s) => s.identity == null && s.feature_segment == null)
      .map(normaliseFeatureState);
  }

  /** Experiment metrics of an environment. Fails with notFound when Experimentation is off. */
  listMetrics(environmentKey: string): Promise<ExperimentMetric[]> {
    return this.getAll<ExperimentMetric>(`/environments/${encodeURIComponent(environmentKey)}/experiment-metrics/`);
  }

  /** Experiments of an environment. Fails with notFound when Experimentation is off. */
  listExperiments(environmentKey: string): Promise<Experiment[]> {
    return this.getAll<Experiment>(`/environments/${encodeURIComponent(environmentKey)}/experiments/`);
  }

  /** One experiment with its rollout (the list endpoint leaves the rollout out). */
  getExperiment(environmentKey: string, experimentId: number): Promise<Experiment> {
    return this.request<Experiment>(`/environments/${encodeURIComponent(environmentKey)}/experiments/${experimentId}/`);
  }

  /** Latest computed results (raw: the shape is still a beta API, so callers parse defensively). */
  getExperimentResults(environmentKey: string, experimentId: number): Promise<unknown> {
    return this.request<unknown>(
      `/environments/${encodeURIComponent(environmentKey)}/experiments/${experimentId}/results/`,
    );
  }

  // ---- writes ------------------------------------------------------------

  /** Asks Flagsmith to recompute results (allowed at most once every 5 minutes). */
  refreshExperimentResults(environmentKey: string, experimentId: number): Promise<unknown> {
    return this.request<unknown>(
      `/environments/${encodeURIComponent(environmentKey)}/experiments/${experimentId}/results/refresh/`,
      { method: 'POST' },
    );
  }

  createExperiment(environmentKey: string, input: CreateExperimentInput): Promise<Experiment> {
    return this.request<Experiment>(`/environments/${encodeURIComponent(environmentKey)}/experiments/`, {
      method: 'POST',
      body: JSON.stringify(experimentBody(input)),
    });
  }

  /**
   * Ends an experiment and decides what the flag serves afterwards: the control, one variation
   * (by option id), or nothing (flag disabled). Can't be undone.
   */
  completeExperiment(
    environmentKey: string,
    experimentId: number,
    decision: 'control' | 'variant' | 'disable',
    variantOptionId?: number,
  ): Promise<Experiment> {
    return this.request<Experiment>(
      `/environments/${encodeURIComponent(environmentKey)}/experiments/${experimentId}/complete/`,
      {
        method: 'POST',
        body: JSON.stringify({
          rollout_decision: decision,
          ...(decision === 'variant' ? { rollout_variant: variantOptionId } : {}),
        }),
      },
    );
  }

  startExperiment(environmentKey: string, experimentId: number): Promise<Experiment> {
    return this.request<Experiment>(
      `/environments/${encodeURIComponent(environmentKey)}/experiments/${experimentId}/start/`,
      { method: 'POST' },
    );
  }

  /** Creates an experiment metric that counts `event` in one environment. */
  createMetric(environmentKey: string, input: CreateMetricInput): Promise<ExperimentMetric> {
    return this.request<ExperimentMetric>(`/environments/${encodeURIComponent(environmentKey)}/experiment-metrics/`, {
      method: 'POST',
      body: JSON.stringify({
        name: input.name,
        aggregation: input.aggregation ?? 'occurrence',
        direction: input.direction ?? 'up',
        definition: { version: 1, event: input.event },
      }),
    });
  }

  async createFeature(projectId: number, input: CreateFeatureInput): Promise<Feature> {
    const options = input.multivariate_options;
    const feature = await this.request<Feature>(`/projects/${projectId}/features/`, {
      method: 'POST',
      body: JSON.stringify({
        name: input.name,
        description: input.description ?? '',
        default_enabled: input.default_enabled ?? false,
        initial_value: input.initial_value ?? null,
        // `key` is read-only here; it's set below through the mv-options endpoint.
        ...(options ? { multivariate_options: options.map(({ key: _key, ...rest }) => rest) } : {}),
      }),
    });
    if (!options?.some((o) => o.key)) return feature;
    const created = feature.multivariate_options ?? [];
    for (const option of options) {
      const match = created.find((c) => c.string_value === option.string_value && !c.key);
      if (!match || !option.key) continue;
      const updated = await this.request<MultivariateOption>(
        `/projects/${projectId}/features/${feature.id}/mv-options/${match.id}/`,
        {
          method: 'PATCH',
          // The server validates the whole option even on PATCH.
          body: JSON.stringify({
            feature: feature.id,
            type: option.type,
            string_value: option.string_value,
            default_percentage_allocation: option.default_percentage_allocation,
            key: option.key,
          }),
        },
      );
      match.key = updated.key ?? option.key;
    }
    return feature;
  }

  /**
   * Turns a flag on or off in one environment.
   * Environments with v2 feature versioning reject direct feature-state edits, so they go
   * through the versioning endpoint and publish a new version immediately.
   */
  /** Archives a flag: it disappears from lists but keeps its history (nothing is deleted). */
  archiveFeature(projectId: number, featureId: number): Promise<Feature> {
    return this.request<Feature>(`/projects/${projectId}/features/${featureId}/`, {
      method: 'PATCH',
      body: JSON.stringify({ is_archived: true }),
    });
  }

  async setFeatureEnabled(
    environment: Pick<Environment, 'id' | 'api_key' | 'use_v2_feature_versioning'>,
    state: Pick<FeatureState, 'id' | 'feature' | 'feature_state_value'>,
    enabled: boolean,
  ): Promise<void> {
    const envKey = encodeURIComponent(environment.api_key);
    if (environment.use_v2_feature_versioning) {
      // The versioning routes take the numeric environment id, and the server
      // requires the value on every update, so the current one is sent back.
      await this.request(`/environments/${environment.id}/features/${state.feature}/versions/`, {
        method: 'POST',
        body: JSON.stringify({
          publish_immediately: true,
          feature_states_to_update: [
            { feature_segment: null, enabled, feature_state_value: typedValue(state.feature_state_value) },
          ],
        }),
      });
      return;
    }
    await this.request(`/environments/${envKey}/featurestates/${state.id}/`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    });
  }

  // ---- plumbing ----------------------------------------------------------

  /** Follows `next` links until every page is loaded. Accepts plain arrays too. */
  private async getAll<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    let next: string | null = withPageSize(path);
    let pages = 0;
    while (next) {
      if (++pages > this.maxPages) {
        throw new FlagsmithApiError(
          `Stopped after ${this.maxPages} pages while loading ${stripQuery(path)}.`,
          'invalidResponse',
        );
      }
      const body: unknown = await this.request<unknown>(next);
      if (Array.isArray(body)) {
        items.push(...(body as T[]));
        break;
      }
      if (!isPaginated<T>(body)) {
        throw new FlagsmithApiError(
          `Unexpected response from ${stripQuery(path)}: not a list.`,
          'invalidResponse',
        );
      }
      items.push(...body.results);
      next = body.next ? this.relativeNext(body.next) : null;
    }
    return items;
  }

  /**
   * Servers behind a proxy can return `next` links with the wrong host or scheme,
   * so keep only the path and query and resolve them against our base URL.
   */
  private relativeNext(next: string): string {
    try {
      const url = new URL(next, this.base);
      const idx = url.pathname.lastIndexOf('/api/v1/');
      const rel = idx >= 0 ? url.pathname.slice(idx + '/api/v1'.length) : url.pathname;
      return `${rel}${url.search}`;
    } catch {
      return next;
    }
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const url = `${this.base}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Api-Key ${this.apiKey}`,
          ...(init.headers as Record<string, string> | undefined),
        },
      });
    } catch (err) {
      if (controller.signal.aborted) {
        throw new FlagsmithApiError(
          `Flagsmith at ${this.serverUrl} did not respond within ${Math.round(this.timeoutMs / 1000)} s.`,
          'timeout',
        );
      }
      throw new FlagsmithApiError(
        `Can't reach Flagsmith at ${this.serverUrl}. Check the URL and that the server is running.${causeSuffix(err)}`,
        'unreachable',
      );
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw await toApiError(response, this.serverUrl, stripQuery(path));
    }
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new FlagsmithApiError(
        `Flagsmith at ${this.serverUrl} returned something that isn't JSON. Is this the API URL (not a different site)?`,
        'invalidResponse',
        response.status,
      );
    }
  }
}

/** Some serializers nest the feature and the typed value; accept both shapes. */
type RawFeatureState = Omit<FeatureState, 'feature' | 'feature_state_value'> & {
  feature: number | { id: number };
  feature_state_value: FlagValue | TypedValue | undefined;
};

interface TypedValue {
  type?: string;
  string_value?: string | null;
  integer_value?: number | null;
  boolean_value?: boolean | null;
}

export function normaliseFeatureState(raw: RawFeatureState): FeatureState {
  const feature = typeof raw.feature === 'object' && raw.feature !== null ? raw.feature.id : raw.feature;
  let value = raw.feature_state_value;
  if (value !== null && typeof value === 'object') {
    const typed = value as TypedValue;
    value =
      typed.type === 'int'
        ? (typed.integer_value ?? null)
        : typed.type === 'bool'
          ? (typed.boolean_value ?? null)
          : (typed.string_value ?? typed.integer_value ?? typed.boolean_value ?? null);
  }
  return { ...raw, feature, feature_state_value: (value ?? null) as FlagValue };
}

/** The create-experiment body documented in Flagsmith's experimentation guide. */
export function experimentBody(input: CreateExperimentInput): Record<string, unknown> {
  return {
    feature: input.feature,
    name: input.name,
    hypothesis: input.hypothesis,
    metrics: [{ metric: input.metric, expected_direction: input.expectedDirection }],
    experiment_rollout: {
      enabled: true,
      rollout_percentage: input.rolloutPercentage,
      feature_state_value: { type: 'string', value: input.controlValue === null ? 'control' : String(input.controlValue) },
      multivariate_feature_state_values: input.allocations.map((a) => ({
        multivariate_feature_option: a.optionId,
        percentage_allocation: a.percentage,
      })),
    },
  };
}

/** Converts a plain value into the typed shape the write endpoints expect. */
export function typedValue(value: FlagValue): TypedValue {
  if (typeof value === 'boolean') return { type: 'bool', boolean_value: value };
  if (typeof value === 'number' && Number.isInteger(value)) return { type: 'int', integer_value: value };
  return { type: 'unicode', string_value: value === null ? null : String(value) };
}

function isPaginated<T>(body: unknown): body is Paginated<T> {
  return (
    typeof body === 'object' &&
    body !== null &&
    Array.isArray((body as { results?: unknown }).results)
  );
}

function withPageSize(path: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}page_size=${PAGE_SIZE}`;
}

function stripQuery(path: string): string {
  const i = path.indexOf('?');
  return i >= 0 ? path.slice(0, i) : path;
}

function causeSuffix(err: unknown): string {
  const cause = (err as { cause?: { code?: string } } | undefined)?.cause;
  return cause?.code ? ` (${cause.code})` : '';
}

async function toApiError(
  response: Response,
  serverUrl: string,
  path: string,
): Promise<FlagsmithApiError> {
  const detail = await readDetail(response);
  switch (response.status) {
    case 401:
      return new FlagsmithApiError(
        'Flagsmith rejected the API key. Reconnect with a valid Organisation API key.',
        'unauthorized',
        401,
      );
    case 403:
      return new FlagsmithApiError(
        `The API key isn't allowed to do this${detail ? `: ${detail}` : '.'}`,
        'forbidden',
        403,
      );
    case 404:
      return new FlagsmithApiError(
        `Not found: ${path} on ${serverUrl}. Check the server URL points at your Flagsmith API.`,
        'notFound',
        404,
      );
    default:
      if (response.status >= 400 && response.status < 500) {
        return new FlagsmithApiError(
          detail ? `Flagsmith refused the request: ${detail}` : `Flagsmith refused the request (HTTP ${response.status}).`,
          'badRequest',
          response.status,
        );
      }
      return new FlagsmithApiError(
        `Flagsmith server error (HTTP ${response.status}). Try again in a moment.`,
        'server',
        response.status,
      );
  }
}

/** Pulls a human-readable reason out of a DRF-style error body. */
async function readDetail(response: Response): Promise<string | undefined> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return undefined;
  }
  if (!text) return undefined;
  try {
    const body = JSON.parse(text) as unknown;
    return flattenDetail(body)?.slice(0, 300);
  } catch {
    return undefined;
  }
}

function flattenDetail(body: unknown): string | undefined {
  if (typeof body === 'string') return body;
  if (Array.isArray(body)) {
    const parts = body.map(flattenDetail).filter(Boolean);
    return parts.length ? parts.join(' ') : undefined;
  }
  if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    if (typeof obj.detail === 'string') return obj.detail;
    const parts = Object.entries(obj)
      .map(([key, value]) => {
        const text = flattenDetail(value);
        if (!text) return undefined;
        return key === 'non_field_errors' ? text : `${key}: ${text}`;
      })
      .filter(Boolean);
    return parts.length ? parts.join('; ') : undefined;
  }
  return undefined;
}

// In-memory copy of projects, environments, flags and per-environment states.
// Every editor feature reads from here, so hovers and diagnostics never wait on the network.
// Pure: no VS Code imports.

import type { FlagsmithClient } from './api/client';
import type { Environment, Experiment, ExperimentMetric, Feature, FeatureState, Project } from './api/types';

export type CacheStatus = 'disconnected' | 'loading' | 'ready' | 'error';

export interface FeatureEnvState {
  environment: Environment;
  state: FeatureState | undefined;
}

type Listener = () => void;

const STATE_FETCH_CONCURRENCY = 4;

export class FlagCache {
  private client: FlagsmithClient | undefined;
  private generation = 0;
  private inflight: Promise<void> | undefined;
  /** The preferred project the in-flight load was started with. */
  private inflightProjectId: number | undefined;
  private readonly listeners = new Set<Listener>();

  private _status: CacheStatus = 'disconnected';
  private _lastError: Error | undefined;
  private _lastUpdated: Date | undefined;

  private _projects: Project[] = [];
  private _project: Project | undefined;
  private _environments: Environment[] = [];
  private _features: Feature[] = [];
  private featureByName = new Map<string, Feature>();
  /** envId -> featureId -> state */
  private states = new Map<number, Map<number, FeatureState>>();
  /** envId -> experiment metrics; absent when Experimentation is off or unreachable. */
  private metrics = new Map<number, ExperimentMetric[]>();
  /** envId -> experiments; absent when Experimentation is off or unreachable. */
  private experiments = new Map<number, Experiment[]>();

  /** Project to select on refresh; falls back to the first project. */
  preferredProjectId: number | undefined;

  // ---- lifecycle ---------------------------------------------------------

  get connected(): boolean {
    return this.client !== undefined;
  }

  get currentClient(): FlagsmithClient | undefined {
    return this.client;
  }

  /** Swaps the client. Passing undefined disconnects and clears all data. */
  setClient(client: FlagsmithClient | undefined): void {
    this.client = client;
    this.generation++;
    this.inflight = undefined;
    this.clearData();
    this._lastError = undefined;
    this._lastUpdated = undefined;
    this._status = client ? 'loading' : 'disconnected';
    this.emit();
  }

  onDidChange(listener: Listener): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  /**
   * Reloads everything. Concurrent calls share one request, unless the
   * preferred project changed since it started: then a new load runs after it,
   * so switching project never leaves the old project's flags on screen.
   * On failure the previous data stays available and `status` becomes 'error'.
   */
  refresh(): Promise<void> {
    if (!this.client) return Promise.resolve();
    if (this.inflight) {
      if (this.inflightProjectId === this.preferredProjectId) return this.inflight;
      return this.inflight.catch(() => undefined).then(() => this.refresh());
    }
    const run = this.load(this.client, this.generation).finally(() => {
      if (this.inflight === run) this.inflight = undefined;
    });
    this.inflight = run;
    this.inflightProjectId = this.preferredProjectId;
    return run;
  }

  private async load(client: FlagsmithClient, generation: number): Promise<void> {
    if (!this.hasData) {
      this._status = 'loading';
      this.emit();
    }
    try {
      const projects = await client.listProjects();
      const project =
        projects.find((p) => p.id === this.preferredProjectId) ?? projects[0] ?? undefined;

      let environments: Environment[] = [];
      let features: Feature[] = [];
      const states = new Map<number, Map<number, FeatureState>>();
      const metrics = new Map<number, ExperimentMetric[]>();
      const experiments = new Map<number, Experiment[]>();

      if (project) {
        [environments, features] = await Promise.all([
          client.listEnvironments(project.id),
          client.listFeatures(project.id),
        ]);
        features = features.filter((f) => !f.is_archived);
        await mapLimit(environments, STATE_FETCH_CONCURRENCY, async (env) => {
          const list = await client.listFeatureStates(env.api_key);
          states.set(env.id, new Map(list.map((s) => [s.feature, s])));
          // Metrics are optional (Experimentation is a beta that servers may not enable),
          // so a failure here never fails the refresh.
          try {
            metrics.set(env.id, await client.listMetrics(env.api_key));
            const list = await client.listExperiments(env.api_key);
            // Running experiments need their rollout (split and control value), which only
            // the detail endpoint returns. Fall back to the list entry if that fails.
            experiments.set(
              env.id,
              await Promise.all(
                list.map((e) =>
                  e.status === 'running' ? client.getExperiment(env.api_key, e.id).catch(() => e) : Promise.resolve(e),
                ),
              ),
            );
          } catch {
            // leave this environment without metrics / experiments
          }
        });
      }

      if (generation !== this.generation) return; // client changed mid-flight
      this._projects = projects;
      this._project = project;
      this._environments = environments;
      this._features = [...features].sort((a, b) => a.name.localeCompare(b.name));
      this.featureByName = new Map(this._features.map((f) => [f.name, f]));
      this.states = states;
      this.metrics = metrics;
      this.experiments = experiments;
      this._status = 'ready';
      this._lastError = undefined;
      this._lastUpdated = new Date();
      this.emit();
    } catch (err) {
      if (generation !== this.generation) return;
      this._status = 'error';
      this._lastError = err instanceof Error ? err : new Error(String(err));
      this.emit();
      throw this._lastError;
    }
  }

  // ---- reads -------------------------------------------------------------

  get status(): CacheStatus {
    return this._status;
  }

  get lastError(): Error | undefined {
    return this._lastError;
  }

  get lastUpdated(): Date | undefined {
    return this._lastUpdated;
  }

  /** True once at least one load succeeded for the current client. */
  get hasData(): boolean {
    return this._lastUpdated !== undefined;
  }

  get projects(): readonly Project[] {
    return this._projects;
  }

  get project(): Project | undefined {
    return this._project;
  }

  get environments(): readonly Environment[] {
    return this._environments;
  }

  get features(): readonly Feature[] {
    return this._features;
  }

  getFeature(name: string): Feature | undefined {
    return this.featureByName.get(name);
  }

  hasFeature(name: string): boolean {
    return this.featureByName.has(name);
  }

  featureNames(): string[] {
    return this._features.map((f) => f.name);
  }

  getEnvironment(id: number): Environment | undefined {
    return this._environments.find((e) => e.id === id);
  }

  getEnvironmentByKey(apiKey: string): Environment | undefined {
    return this._environments.find((e) => e.api_key === apiKey);
  }

  getState(featureId: number, environmentId: number): FeatureState | undefined {
    return this.states.get(environmentId)?.get(featureId);
  }

  /** One row per environment, in environment order. */
  statesForFeature(featureId: number): FeatureEnvState[] {
    return this._environments.map((environment) => ({
      environment,
      state: this.getState(featureId, environment.id),
    }));
  }

  // ---- local updates after writes ---------------------------------------

  /** Applies a toggle locally so the UI updates before the next refresh. */
  applyEnabled(featureId: number, environmentId: number, enabled: boolean): void {
    const state = this.getState(featureId, environmentId);
    if (!state) return;
    this.states.get(environmentId)?.set(featureId, { ...state, enabled });
    this.emit();
  }

  // ---- experiment metrics -------------------------------------------------

  /** True when at least one environment returned metrics (Experimentation is on). */
  get hasMetrics(): boolean {
    for (const list of this.metrics.values()) if (list.length) return true;
    return false;
  }

  metricsFor(environmentId: number): ExperimentMetric[] {
    return this.metrics.get(environmentId) ?? [];
  }

  /** Every distinct event name any metric counts, in any environment. */
  metricEvents(): string[] {
    const events = new Set<string>();
    for (const list of this.metrics.values()) {
      for (const m of list) if (m.definition?.event) events.add(m.definition.event);
    }
    return [...events].sort();
  }

  /** Metrics (with their environment) that count `event`. */
  metricsForEvent(event: string): { metric: ExperimentMetric; environment: Environment }[] {
    const out: { metric: ExperimentMetric; environment: Environment }[] = [];
    for (const environment of this._environments) {
      for (const metric of this.metricsFor(environment.id)) {
        if (metric.definition?.event === event) out.push({ metric, environment });
      }
    }
    return out;
  }

/** Experiments on a flag, with their environment, newest first. */
  experimentsForFeature(featureId: number): { experiment: Experiment; environment: Environment }[] {
    const out: { experiment: Experiment; environment: Environment }[] = [];
    for (const environment of this._environments) {
      for (const experiment of this.experiments.get(environment.id) ?? []) {
        const fid = typeof experiment.feature === 'object' ? experiment.feature.id : experiment.feature;
        if (fid === featureId) out.push({ experiment, environment });
      }
    }
    return out.sort((a, b) => b.experiment.id - a.experiment.id);
  }

  /** Adds a metric created through the API so warnings update before the next refresh. */
  addMetric(environmentId: number, metric: ExperimentMetric): void {
    this.metrics.set(environmentId, [...this.metricsFor(environmentId), metric]);
    this.emit();
  }

  // ---- internals ---------------------------------------------------------

  private clearData(): void {
    this._projects = [];
    this._project = undefined;
    this._environments = [];
    this._features = [];
    this.featureByName = new Map();
    this.states = new Map();
    this.metrics = new Map();
    this.experiments = new Map();
  }

  private emit(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // A failing listener must not break the others.
      }
    }
  }
}

/** Runs `fn` over `items` with at most `limit` in flight. */
export async function mapLimit<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

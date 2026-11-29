import { describe, expect, it, vi } from 'vitest';
import { FlagsmithClient } from '../../src/api/client';
import { FlagCache, mapLimit } from '../../src/cache';
import { fakeFetch, json, page } from './helpers';

const SERVER = 'http://localhost:8000';

function demoRoutes(overrides: Record<string, unknown> = {}) {
  return {
    'GET /projects/': page([{ id: 1, name: 'Shop', organisation: 1 }]),
    'GET /environments/': page([
      { id: 11, name: 'Development', api_key: 'dev', project: 1 },
      { id: 12, name: 'Production', api_key: 'prod', project: 1 },
    ]),
    'GET /projects/1/features/': page([
      { id: 100, name: 'new_checkout', description: 'New checkout flow' },
      { id: 101, name: 'banner_text' },
      { id: 102, name: 'old_flag', is_archived: true },
    ]),
    'GET /environments/dev/featurestates/': page([
      { id: 1, feature: 100, environment: 11, enabled: true, feature_state_value: null },
      { id: 2, feature: 101, environment: 11, enabled: true, feature_state_value: 'Hello' },
    ]),
    'GET /environments/prod/featurestates/': page([
      { id: 3, feature: 100, environment: 12, enabled: false, feature_state_value: null },
      { id: 4, feature: 101, environment: 12, enabled: true, feature_state_value: 'Hi' },
    ]),
    ...overrides,
  };
}

function connectedCache(routes = demoRoutes()) {
  const fake = fakeFetch(routes);
  const cache = new FlagCache();
  cache.setClient(new FlagsmithClient(SERVER, 'key', { fetch: fake.fetch }));
  return { cache, calls: fake.calls };
}

describe('FlagCache', () => {
  it('loads projects, environments, flags and states', async () => {
    const { cache } = connectedCache();
    await cache.refresh();
    expect(cache.status).toBe('ready');
    expect(cache.project?.name).toBe('Shop');
    expect(cache.environments.map((e) => e.name)).toEqual(['Development', 'Production']);
    expect(cache.featureNames()).toEqual(['banner_text', 'new_checkout']); // archived dropped, sorted
    const feature = cache.getFeature('new_checkout')!;
    const rows = cache.statesForFeature(feature.id);
    expect(rows.map((r) => r.state?.enabled)).toEqual([true, false]);
  });

  it('shares one request between concurrent refreshes', async () => {
    const { cache, calls } = connectedCache();
    await Promise.all([cache.refresh(), cache.refresh(), cache.refresh()]);
    expect(calls.filter((c) => c.url.includes('/projects/?')).length).toBe(1);
  });

  it('keeps previous data when a refresh fails', async () => {
    let fail = false;
    const routes = demoRoutes({
      'GET /projects/': () => (fail ? json({}, 500) : json(page([{ id: 1, name: 'Shop', organisation: 1 }]))),
    });
    const { cache } = connectedCache(routes);
    await cache.refresh();
    fail = true;
    await expect(cache.refresh()).rejects.toThrow(/server error/);
    expect(cache.status).toBe('error');
    expect(cache.hasData).toBe(true);
    expect(cache.hasFeature('new_checkout')).toBe(true);
  });

  it('handles an empty organisation', async () => {
    const { cache } = connectedCache(demoRoutes({ 'GET /projects/': page([]) }));
    await cache.refresh();
    expect(cache.status).toBe('ready');
    expect(cache.project).toBeUndefined();
    expect(cache.features).toHaveLength(0);
  });

  it('selects the preferred project', async () => {
    const { cache } = connectedCache(
      demoRoutes({
        'GET /projects/': page([
          { id: 1, name: 'Shop', organisation: 1 },
          { id: 2, name: 'Blog', organisation: 1 },
        ]),
        'GET /projects/2/features/': page([]),
      }),
    );
    cache.preferredProjectId = 2;
    await cache.refresh();
    expect(cache.project?.name).toBe('Blog');
  });

  it('reloads when the project changes during a refresh', async () => {
    let switchProject: (() => Promise<void>) | undefined;
    let second: Promise<void> | undefined;
    const { cache } = connectedCache(
      demoRoutes({
        'GET /projects/': page([
          { id: 1, name: 'Shop', organisation: 1 },
          { id: 2, name: 'Blog', organisation: 1 },
        ]),
        // While the background load is fetching project 1's flags, the user picks project 2.
        'GET /projects/1/features/': () => {
          if (switchProject) second = switchProject();
          switchProject = undefined;
          return json(page([{ id: 100, name: 'new_checkout' }]));
        },
        'GET /projects/2/features/': page([]),
      }),
    );
    switchProject = () => {
      cache.preferredProjectId = 2;
      return cache.refresh();
    };
    await cache.refresh();
    await second;
    expect(cache.project?.name).toBe('Blog');
  });

  it('loads experiment metrics when the server has them, and tolerates servers without', async () => {
    const { cache } = connectedCache(
      demoRoutes({
        'GET /environments/dev/experiment-metrics/': page([
          { id: 1, name: 'Purchases', aggregation: 'occurrence', direction: 'up', definition: { version: 1, event: 'purchase' } },
        ]),
        // prod: no route, so 404 (Experimentation off) and the refresh still succeeds
      }),
    );
    await cache.refresh();
    expect(cache.status).toBe('ready');
    expect(cache.hasMetrics).toBe(true);
    expect(cache.metricEvents()).toEqual(['purchase']);
    expect(cache.metricsForEvent('purchase').map((m) => m.environment.name)).toEqual(['Development']);
  });

  it('notifies listeners and clears on disconnect', async () => {
    const { cache } = connectedCache();
    const listener = vi.fn();
    cache.onDidChange(listener);
    await cache.refresh();
    expect(listener).toHaveBeenCalled();
    cache.setClient(undefined);
    expect(cache.status).toBe('disconnected');
    expect(cache.features).toHaveLength(0);
  });

  it('applies toggles locally', async () => {
    const { cache } = connectedCache();
    await cache.refresh();
    cache.applyEnabled(100, 12, true);
    expect(cache.getState(100, 12)?.enabled).toBe(true);
  });

  it('ignores results from a client that was replaced mid-flight', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const routes = demoRoutes({
      'GET /projects/': async () => {
        await gate;
        return json(page([{ id: 1, name: 'Old', organisation: 1 }]));
      },
    });
    const { cache } = connectedCache(routes);
    const pending = cache.refresh();
    cache.setClient(undefined);
    release();
    await pending;
    expect(cache.project).toBeUndefined();
    expect(cache.status).toBe('disconnected');
  });
});

describe('mapLimit', () => {
  it('never exceeds the limit', async () => {
    let active = 0;
    let peak = 0;
    await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    });
    expect(peak).toBe(3);
  });
});

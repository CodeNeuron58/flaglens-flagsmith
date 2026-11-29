import { describe, expect, it } from 'vitest';
import { experimentBody, FlagsmithApiError, FlagsmithClient, typedValue } from '../../src/api/client';
import { fakeFetch, json, page, type RecordedCall } from './helpers';

const SERVER = 'http://localhost:8000';
const KEY = 'ser.secret-org-key';

function client(routes: Parameters<typeof fakeFetch>[0], opts = {}) {
  const fake = fakeFetch(routes);
  return { api: new FlagsmithClient(SERVER, KEY, { fetch: fake.fetch, ...opts }), calls: fake.calls };
}

async function expectApiError(promise: Promise<unknown>): Promise<FlagsmithApiError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(FlagsmithApiError);
    return err as FlagsmithApiError;
  }
  throw new Error('expected an error');
}

describe('FlagsmithClient', () => {
  it('sends the Api-Key header to the configured server', async () => {
    const { api, calls } = client({ 'GET /projects/': page([{ id: 1, name: 'Shop', organisation: 1 }]) });
    const projects = await api.listProjects();
    expect(projects).toHaveLength(1);
    expect(calls[0].url.startsWith(`${SERVER}/api/v1/projects/`)).toBe(true);
    expect(calls[0].headers.Authorization).toBe(`Api-Key ${KEY}`);
  });

  it('follows pagination across pages', async () => {
    const first = Array.from({ length: 100 }, (_, i) => ({ id: i, name: `flag_${i}` }));
    const second = Array.from({ length: 100 }, (_, i) => ({ id: 100 + i, name: `flag_${100 + i}` }));
    const third = Array.from({ length: 30 }, (_, i) => ({ id: 200 + i, name: `flag_${200 + i}` }));
    const { api, calls } = client({
      'GET /projects/1/features/?page_size=100': page(first, `${SERVER}/api/v1/projects/1/features/?page=2&page_size=100`),
      'GET /projects/1/features/?page=2': page(second, `${SERVER}/api/v1/projects/1/features/?page=3&page_size=100`),
      'GET /projects/1/features/?page=3': page(third, null),
    });
    const features = await api.listFeatures(1);
    expect(features).toHaveLength(230);
    expect(calls).toHaveLength(3);
  });

  it('rewrites next links that point at a different host', async () => {
    const { api, calls } = client({
      'GET /projects/?page_size=100': page([{ id: 1 }], 'http://internal:8000/api/v1/projects/?page=2&page_size=100'),
      'GET /projects/?page=2': page([{ id: 2 }]),
    });
    await api.listProjects();
    expect(calls[1].url).toBe(`${SERVER}/api/v1/projects/?page=2&page_size=100`);
  });

  it('accepts plain array responses', async () => {
    const { api } = client({ 'GET /projects/': [{ id: 1 }, { id: 2 }] });
    expect(await api.listProjects()).toHaveLength(2);
  });

  it('filters identity and segment overrides out of feature states', async () => {
    const { api } = client({
      'GET /environments/env1/featurestates/': page([
        { id: 1, feature: 10, enabled: true, identity: null, feature_segment: null },
        { id: 2, feature: 10, enabled: false, identity: 5, feature_segment: null },
        { id: 3, feature: 10, enabled: false, identity: null, feature_segment: 7 },
      ]),
    });
    const states = await api.listFeatureStates('env1');
    expect(states.map((s) => s.id)).toEqual([1]);
  });

  it('normalises nested features and typed values', async () => {
    const { api } = client({
      'GET /environments/env1/featurestates/': page([
        { id: 1, feature: { id: 10, name: 'a' }, enabled: true, feature_state_value: { type: 'unicode', string_value: 'blue' } },
        { id: 2, feature: 11, enabled: true, feature_state_value: { type: 'int', integer_value: 3 } },
        { id: 3, feature: 12, enabled: false, feature_state_value: 'plain' },
      ]),
    });
    const states = await api.listFeatureStates('env1');
    expect(states.map((s) => [s.feature, s.feature_state_value])).toEqual([
      [10, 'blue'],
      [11, 3],
      [12, 'plain'],
    ]);
  });

  it('maps 401 to a friendly auth error without leaking the key', async () => {
    const { api } = client({ 'GET /projects/': () => json({ detail: 'Invalid token.' }, 401) });
    const err = await expectApiError(api.listProjects());
    expect(err.kind).toBe('unauthorized');
    expect(err.isAuthError).toBe(true);
    expect(err.message).toContain('rejected the API key');
    expect(err.message).not.toContain(KEY);
  });

  it('maps 403 with the server detail', async () => {
    const { api } = client({
      'POST /projects/1/features/': () => json({ detail: 'You do not have permission.' }, 403),
    });
    const err = await expectApiError(api.createFeature(1, { name: 'x' }));
    expect(err.kind).toBe('forbidden');
    expect(err.message).toContain('You do not have permission.');
  });

  it('maps 404 to a check-the-URL message', async () => {
    const { api } = client({});
    const err = await expectApiError(api.listProjects());
    expect(err.kind).toBe('notFound');
    expect(err.message).toContain('Check the server URL');
  });

  it('flattens field errors on 400', async () => {
    const { api } = client({
      'POST /projects/1/features/': () => json({ name: ['Feature with that name already exists.'] }, 400),
    });
    const err = await expectApiError(api.createFeature(1, { name: 'dup' }));
    expect(err.kind).toBe('badRequest');
    expect(err.message).toContain('name: Feature with that name already exists.');
  });

  it('maps 5xx to a server error', async () => {
    const { api } = client({ 'GET /projects/': () => new Response('boom', { status: 502 }) });
    const err = await expectApiError(api.listProjects());
    expect(err.kind).toBe('server');
  });

  it('maps network failures to "can\'t reach"', async () => {
    const api = new FlagsmithClient(SERVER, KEY, {
      fetch: async () => {
        throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
      },
    });
    const err = await expectApiError(api.listProjects());
    expect(err.kind).toBe('unreachable');
    expect(err.message).toBe(
      `Can't reach Flagsmith at ${SERVER}. Check the URL and that the server is running. (ECONNREFUSED)`,
    );
  });

  it('times out slow servers', async () => {
    const api = new FlagsmithClient(SERVER, KEY, {
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    });
    const err = await expectApiError(api.listProjects());
    expect(err.kind).toBe('timeout');
  });

  it('reports non-JSON responses', async () => {
    const { api } = client({ 'GET /projects/': () => new Response('<html>', { status: 200 }) });
    const err = await expectApiError(api.listProjects());
    expect(err.kind).toBe('invalidResponse');
  });

  it('creates flags off by default', async () => {
    const { api, calls } = client({
      'POST /projects/1/features/': (call: RecordedCall) => json({ id: 9, ...(call.body as object) }, 201),
    });
    const feature = await api.createFeature(1, { name: 'new_checkout' });
    expect(feature.id).toBe(9);
    expect(calls[0].body).toMatchObject({ name: 'new_checkout', default_enabled: false });
  });

  it('toggles with PATCH on classic environments', async () => {
    const { api, calls } = client({ 'PATCH /environments/env1/featurestates/5/': { id: 5 } });
    await api.setFeatureEnabled({ id: 3, api_key: 'env1' }, { id: 5, feature: 10, feature_state_value: null }, true);
    expect(calls[0].method).toBe('PATCH');
    expect(calls[0].body).toEqual({ enabled: true });
  });

  it('toggles through the versioning endpoint on v2-versioned environments', async () => {
    const { api, calls } = client({ 'POST /environments/3/features/10/versions/': json({}, 201) });
    await api.setFeatureEnabled(
      { id: 3, api_key: 'env1', use_v2_feature_versioning: true },
      { id: 5, feature: 10, feature_state_value: 'blue' },
      false,
    );
    expect(calls[0].method).toBe('POST');
    expect(calls[0].body).toMatchObject({
      publish_immediately: true,
      feature_states_to_update: [
        { feature_segment: null, enabled: false, feature_state_value: { type: 'unicode', string_value: 'blue' } },
      ],
    });
  });

  it('creates multivariate flags, then sets variant keys through mv-options', async () => {
    const { api, calls } = client({
      'POST /projects/2/features/': () =>
        json(
          { id: 9, name: 'ab', multivariate_options: [{ id: 4, string_value: 'green', key: null, default_percentage_allocation: 0 }] },
          201,
        ),
      'PATCH /projects/2/features/9/mv-options/4/': { id: 4, string_value: 'green', key: 'green' },
    });
    const feature = await api.createFeature(2, {
      name: 'ab',
      initial_value: 'control',
      multivariate_options: [{ type: 'unicode', string_value: 'green', key: 'green', default_percentage_allocation: 0 }],
    });
    // The create body must not send key (read-only there)...
    expect(calls[0].body).toMatchObject({ name: 'ab', multivariate_options: [{ string_value: 'green' }] });
    expect((calls[0].body as { multivariate_options: object[] }).multivariate_options[0]).not.toHaveProperty('key');
    // ...the PATCH sets it, with the full option body the server validates.
    expect(calls[1].method).toBe('PATCH');
    expect(calls[1].body).toEqual({
      feature: 9,
      type: 'unicode',
      string_value: 'green',
      default_percentage_allocation: 0,
      key: 'green',
    });
    expect(feature.multivariate_options?.[0].key).toBe('green');
  });

  it('archives a flag with PATCH is_archived', async () => {
    const { api, calls } = client({ 'PATCH /projects/2/features/7/': { id: 7, name: 'x', is_archived: true } });
    await api.archiveFeature(2, 7);
    expect(calls[0].method).toBe('PATCH');
    expect(calls[0].body).toEqual({ is_archived: true });
  });

  it('builds the documented create-experiment body', () => {
    expect(
      experimentBody({
        feature: 5,
        name: 'Button test',
        hypothesis: 'Green sells more',
        metric: 3,
        expectedDirection: 'increase',
        rolloutPercentage: 100,
        controlValue: 'blue',
        allocations: [{ optionId: 1, percentage: 50 }],
      }),
    ).toEqual({
      feature: 5,
      name: 'Button test',
      hypothesis: 'Green sells more',
      metrics: [{ metric: 3, expected_direction: 'increase' }],
      experiment_rollout: {
        enabled: true,
        rollout_percentage: 100,
        feature_state_value: { type: 'string', value: 'blue' },
        multivariate_feature_state_values: [{ multivariate_feature_option: 1, percentage_allocation: 50 }],
      },
    });
  });

  it('sends values in the typed shape', () => {
    expect(typedValue(7)).toEqual({ type: 'int', integer_value: 7 });
    expect(typedValue(true)).toEqual({ type: 'bool', boolean_value: true });
    expect(typedValue(1.5)).toEqual({ type: 'unicode', string_value: '1.5' });
    expect(typedValue(null)).toEqual({ type: 'unicode', string_value: null });
  });
});

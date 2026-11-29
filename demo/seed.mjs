#!/usr/bin/env node
// Seeds the demo Flagsmith server through its API. Safe to run more than once.
//
// Creates (if missing): a demo user, organisation "FlagLens Demo", project "Demo Shop",
// environments Development / Staging / Production, the demo flags and their states,
// and an Organisation API key for FlagLens. Writes the keys to demo/.flaglens-demo.env
// (git-ignored) and prints how to connect.
//
// Usage: node demo/seed.mjs [serverUrl]   (default http://localhost:8000)
// Env overrides: FLAGSMITH_URL, DEMO_EMAIL, DEMO_PASSWORD

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SERVER = (process.argv[2] || process.env.FLAGSMITH_URL || 'http://localhost:8000').replace(/\/+$/, '');
const API = `${SERVER}/api/v1`;
const EMAIL = process.env.DEMO_EMAIL || 'demo@flaglens.dev';
const PASSWORD = process.env.DEMO_PASSWORD || 'FlagLens-demo-2026!';
const ORG_NAME = 'FlagLens Demo';
const PROJECT_NAME = 'Demo Shop';
const ENVIRONMENTS = ['Development', 'Staging', 'Production'];

/** Demo flags. `states` maps environment name -> enabled. */
const FLAGS = [
  {
    name: 'new_checkout',
    description: 'The redesigned one-page checkout.',
    states: { Development: true, Staging: true, Production: false },
  },
  {
    name: 'banner_text',
    description: 'Promo banner shown at the top of the shop.',
    initial_value: 'Free shipping on orders over $50',
    states: { Development: true, Staging: true, Production: true },
  },
  {
    name: 'dark_mode',
    description: 'Dark theme for the shop.',
    states: { Development: true, Staging: false, Production: false },
  },
  {
    name: 'free_shipping',
    description: 'Waive shipping fees at checkout.',
    states: { Development: false, Staging: false, Production: false },
  },
  {
    name: 'checkout_button_color',
    description: 'A/B test of the checkout button colour.',
    initial_value: 'blue',
    multivariate: [
      { value: 'green', percentage: 25 },
      { value: 'orange', percentage: 25 },
    ],
    states: { Development: true, Staging: true, Production: true },
  },
];

let token;

async function call(method, path, body, { auth = true, okStatuses = [] } = {}) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (auth && token) headers.Authorization = `Token ${token}`;
  const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = text;
  }
  if (!res.ok && !okStatuses.includes(res.status)) {
    const err = new Error(`${method} ${path} -> HTTP ${res.status}: ${typeof data === 'string' ? data.slice(0, 200) : JSON.stringify(data)}`);
    err.status = res.status;
    throw err;
  }
  return { status: res.status, data };
}

async function list(path) {
  const items = [];
  let next = path;
  while (next) {
    const { data } = await call('GET', next);
    if (Array.isArray(data)) return data;
    items.push(...data.results);
    next = data.next ? data.next.slice(data.next.indexOf('/api/v1') + '/api/v1'.length) : null;
  }
  return items;
}

async function waitForServer() {
  process.stdout.write(`Waiting for Flagsmith at ${SERVER} `);
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`${SERVER}/health`);
      if (res.ok) {
        console.log(' ready.');
        return;
      }
    } catch {
      // not up yet
    }
    process.stdout.write('.');
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Flagsmith did not become ready at ${SERVER}. Is "docker compose up" running?`);
}

async function login() {
  const attempt = () =>
    call('POST', '/auth/login/', { email: EMAIL, password: PASSWORD }, { auth: false, okStatuses: [400, 401, 403] });
  let res = await attempt();
  if (res.status === 200 && res.data?.key) {
    token = res.data.key;
    console.log(`Logged in as ${EMAIL}.`);
    return;
  }
  console.log(`Creating demo user ${EMAIL}…`);
  const reg = await call(
    'POST',
    '/auth/users/',
    { email: EMAIL, password: PASSWORD, re_password: PASSWORD, first_name: 'FlagLens', last_name: 'Demo' },
    { auth: false, okStatuses: [400] },
  );
  if (reg.status === 400) {
    throw new Error(
      `Couldn't create or log in as ${EMAIL}: ${JSON.stringify(reg.data)}. ` +
        'If you created a different account in the dashboard, set DEMO_EMAIL and DEMO_PASSWORD.',
    );
  }
  res = await attempt();
  if (!res.data?.key) throw new Error(`Login failed after sign-up: ${JSON.stringify(res.data)}`);
  token = res.data.key;
}

async function ensureOrganisation() {
  const orgs = await list('/organisations/');
  const existing = orgs.find((o) => o.name === ORG_NAME);
  if (existing) return existing;
  console.log(`Creating organisation "${ORG_NAME}"…`);
  return (await call('POST', '/organisations/', { name: ORG_NAME })).data;
}

async function ensureProject(org) {
  const projects = await list(`/projects/?organisation=${org.id}`);
  const existing = projects.find((p) => p.name === PROJECT_NAME);
  if (existing) return existing;
  console.log(`Creating project "${PROJECT_NAME}"…`);
  return (await call('POST', '/projects/', { name: PROJECT_NAME, organisation: org.id })).data;
}

async function ensureEnvironments(project) {
  const envs = await list(`/environments/?project=${project.id}`);
  for (const name of ENVIRONMENTS) {
    if (!envs.some((e) => e.name === name)) {
      console.log(`Creating environment "${name}"…`);
      envs.push((await call('POST', '/environments/', { name, project: project.id })).data);
    }
  }
  return ENVIRONMENTS.map((name) => envs.find((e) => e.name === name));
}

async function ensureFlags(project) {
  const features = await list(`/projects/${project.id}/features/`);
  for (const flag of FLAGS) {
    if (features.some((f) => f.name === flag.name)) continue;
    console.log(`Creating flag "${flag.name}"…`);
    const body = {
      name: flag.name,
      description: flag.description,
      default_enabled: false,
      initial_value: flag.initial_value ?? null,
    };
    if (flag.multivariate) {
      body.multivariate_options = flag.multivariate.map((o) => ({
        type: 'unicode',
        string_value: o.value,
        key: o.value, // experiments report exposures by variant key
        default_percentage_allocation: o.percentage,
      }));
    }
    try {
      features.push((await call('POST', `/projects/${project.id}/features/`, body)).data);
    } catch (err) {
      if (!flag.multivariate) throw err;
      console.warn(`  Multivariate create failed (${err.message}); creating "${flag.name}" as a standard flag.`);
      delete body.multivariate_options;
      features.push((await call('POST', `/projects/${project.id}/features/`, body)).data);
    }
  }
  return features;
}

async function applyStates(features, environments) {
  for (const env of environments) {
    const states = (await list(`/environments/${env.api_key}/featurestates/`)).filter(
      (s) => s.identity == null && s.feature_segment == null,
    );
    for (const flag of FLAGS) {
      const feature = features.find((f) => f.name === flag.name);
      const state = feature && states.find((s) => s.feature === feature.id);
      const wanted = flag.states[env.name];
      if (!state || wanted === undefined || state.enabled === wanted) continue;
      await call('PATCH', `/environments/${env.api_key}/featurestates/${state.id}/`, { enabled: wanted });
    }
  }
  console.log('Flag states set.');
}

async function createOrgApiKey(org) {
  const { data } = await call('POST', `/organisations/${org.id}/master-api-keys/`, {
    name: `FlagLens demo ${new Date().toISOString().slice(0, 16)}`,
    is_admin: true,
  });
  if (!data?.key) throw new Error(`The server didn't return an API key: ${JSON.stringify(data)}`);
  return data.key;
}

async function main() {
  await waitForServer();
  await login();
  const org = await ensureOrganisation();
  const project = await ensureProject(org);
  const environments = await ensureEnvironments(project);
  const features = await ensureFlags(project);
  await applyStates(features, environments);
  const orgKey = await createOrgApiKey(org);
  const dev = environments[0];

  const envFile = join(here, '.flaglens-demo.env');
  writeFileSync(
    envFile,
    [
      '# Written by demo/seed.mjs. Demo-only credentials; git-ignored.',
      `FLAGSMITH_URL=${SERVER}`,
      `FLAGSMITH_ORG_API_KEY=${orgKey}`,
      `FLAGSMITH_ENVIRONMENT_KEY=${dev.api_key}`,
      `DEMO_EMAIL=${EMAIL}`,
      '',
    ].join('\n'),
  );

  console.log(`
Demo ready.

  Dashboard:  ${SERVER}  (log in as ${EMAIL} / ${PASSWORD})
  Project:    ${PROJECT_NAME} (${environments.map((e) => e.name).join(', ')})

Connect FlagLens: run "FlagLens: Connect to Flagsmith" in VS Code and enter
  Server URL: ${SERVER}
  API key:    the FLAGSMITH_ORG_API_KEY value in ${envFile}

Revoke demo keys when you're done (Organisation Settings > API Keys).`);
}

main().catch((err) => {
  console.error(`\nSeeding failed: ${err.message}`);
  process.exit(1);
});

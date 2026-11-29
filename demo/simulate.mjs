// Simulated traffic for the checkout_button_color A/B test, so the experiment has results to
// show within minutes. Flagsmith's hackathon rules allow simulated users.
//
// Usage: node demo/simulate.mjs [visitors=400]
// Each visitor is bucketed by Flagsmith (getExperimentFlag records the exposure) and buys with a
// conversion rate that depends on the colour, so one variation wins clearly.

import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// The SDK is installed by the demo shop (npm install in demo/shop).
const require = createRequire(join(here, 'shop', 'package.json'));
const { Flagsmith } = require('@flagsmith/nodejs');

const env = Object.fromEntries(
  existsSync(join(here, '.flaglens-demo.env'))
    ? readFileSync(join(here, '.flaglens-demo.env'), 'utf8')
        .split(/\r?\n/)
        .map((l) => /^([A-Z_]+)=(.*)$/.exec(l))
        .filter(Boolean)
        .map((m) => [m[1], m[2]])
    : [],
);
const url = (process.env.FLAGSMITH_URL || env.FLAGSMITH_URL || 'http://localhost:8000').replace(/\/+$/, '');
const environmentKey = process.env.FLAGSMITH_ENVIRONMENT_KEY || env.FLAGSMITH_ENVIRONMENT_KEY;
if (!environmentKey) {
  console.error('Missing FLAGSMITH_ENVIRONMENT_KEY. Run "node demo/seed.mjs" first.');
  process.exit(1);
}

const visitors = Number(process.argv[2] || 400);
// Conversion rate per colour: green clearly beats the blue control.
const RATE = { blue: 0.1, green: 0.2, orange: 0.11 };

const flagsmith = new Flagsmith({
  environmentKey,
  apiUrl: `${url}/api/v1/`,
  enableEvents: true,
  eventProcessorConfig: { eventsApiUrl: `${url}/api/`, flushInterval: 1000 },
});

const served = {};
const bought = {};
const run = Date.now().toString(36);
for (let i = 0; i < visitors; i++) {
  const identifier = `sim-${run}-${i}`;
  const flag = await flagsmith.getExperimentFlag('checkout_button_color', identifier);
  const colour = String(flag.value ?? 'blue');
  served[colour] = (served[colour] ?? 0) + 1;
  if (Math.random() < (RATE[colour] ?? 0.1)) {
    flagsmith.trackEvent('purchase', { identifier, value: 49 });
    bought[colour] = (bought[colour] ?? 0) + 1;
  }
  if (i % 50 === 49) process.stdout.write(`  ${i + 1} visitors…\n`);
}
await flagsmith.close();

console.log('\nServed and bought per colour:');
for (const colour of Object.keys(served)) {
  console.log(`  ${colour.padEnd(8)} ${String(served[colour]).padStart(4)} visitors, ${bought[colour] ?? 0} purchases`);
}
console.log('\nIn VS Code, hover checkout_button_color and refresh the experiment results.');

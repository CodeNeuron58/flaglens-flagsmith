// Demo shop: a single page whose checkout, banner and theme come from Flagsmith flags, plus an
// A/B test of the checkout button colour (Flagsmith Experimentation).
// Open http://localhost:3000. The page refreshes every few seconds so flag changes show up.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Flagsmith } = require('@flagsmith/nodejs');

const config = loadDemoEnv();
const PORT = Number(process.env.PORT || 3000);

const flagsmith = new Flagsmith({
  environmentKey: config.FLAGSMITH_ENVIRONMENT_KEY,
  apiUrl: `${config.FLAGSMITH_URL}/api/v1/`,
  // Experiment exposures and conversions go to the self-hosted events endpoint
  // (the "Flagsmith database" warehouse). The SDK appends v1/events.
  enableEvents: true,
  eventProcessorConfig: { eventsApiUrl: `${config.FLAGSMITH_URL}/api/`, flushInterval: 2000 },
});

async function renderShop(visitorId, bought) {
  const flags = await flagsmith.getEnvironmentFlags();

  const showNewCheckout = flags.isFeatureEnabled('new_chekout');
  const banner = flags.isFeatureEnabled('banner_text') ? flags.getFeatureValue('banner_text') : null;
  const darkMode = flags.isFeatureEnabled('dark_mode');
  const freeShipping = flags.isFeatureEnabled('free_shipping');

  // The A/B test: each visitor gets blue or green, and the call records the exposure.
  let buttonColor = 'blue';
  if ((await flagsmith.getExperimentFlag('checkout_button_color', visitorId)).value === 'green') {
    buttonColor = 'green';
  }

  return page({ showNewCheckout, banner, darkMode, freeShipping, buttonColor, bought });
}

function recordPurchase(visitorId) {
  // The conversion the experiment's metric counts.
  flagsmith.trackEvent('Purchase', { identifier: visitorId, value: 49 });
}

function page({ showNewCheckout, banner, darkMode, freeShipping, buttonColor, bought }) {
  const button = (label) =>
    `<form method="post" action="/buy"><button style="background:${escapeHtml(String(buttonColor))}">${label}</button></form>`;
  const checkout = showNewCheckout
    ? `<section class="checkout new">
         <h2>One-page checkout <span class="pill">new</span></h2>
         <p>Pay in one step with saved details.</p>
         ${button('Pay now')}
       </section>`
    : `<section class="checkout old">
         <h2>Checkout</h2>
         <p>Step 1 of 3: shipping address</p>
         ${button('Continue')}
       </section>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="refresh" content="3; url=/">
  <title>Demo Shop</title>
  <style>
    :root { color-scheme: ${darkMode ? 'dark' : 'light'}; }
    body { font-family: system-ui, sans-serif; margin: 0; background: ${darkMode ? '#16181d' : '#f6f7f9'}; color: ${darkMode ? '#e8e8e8' : '#1d1f24'}; }
    .banner { background: #6633ff; color: #fff; padding: .6rem 1rem; text-align: center; font-weight: 600; }
    main { max-width: 640px; margin: 2rem auto; padding: 0 1rem; }
    .item, .checkout { background: ${darkMode ? '#22252c' : '#fff'}; border-radius: 12px; padding: 1.2rem 1.4rem; margin-bottom: 1rem; box-shadow: 0 1px 3px rgba(0,0,0,.12); }
    .checkout.new { outline: 2px solid #22a06b; }
    button { color: #fff; border: 0; border-radius: 8px; padding: .7rem 1.4rem; font-size: 1rem; cursor: pointer; }
    .pill { font-size: .7rem; background: #22a06b; color: #fff; border-radius: 99px; padding: .15rem .5rem; vertical-align: middle; }
    .thanks { background: #22a06b; color: #fff; border-radius: 8px; padding: .6rem 1rem; margin-bottom: 1rem; }
    footer { font-size: .8rem; opacity: .6; text-align: center; margin-top: 2rem; }
  </style>
</head>
<body>
  ${banner ? `<div class="banner">${escapeHtml(String(banner))}</div>` : ''}
  <main>
    <h1>Demo Shop</h1>
    ${bought ? '<div class="thanks">Thanks for your order!</div>' : ''}
    <div class="item">
      <strong>FlagLens hoodie</strong> · $49
      <p>${freeShipping ? 'Free shipping' : 'Shipping: $5'}</p>
    </div>
    ${checkout}
    <footer>Flags served by self-hosted Flagsmith at ${escapeHtml(config.FLAGSMITH_URL)}</footer>
  </main>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  const visitorId = visitorFrom(req) ?? `visitor-${crypto.randomUUID()}`;
  const cookie = `flaglens_visitor=${visitorId}; Path=/; SameSite=Lax; Max-Age=31536000`;
  try {
    if (req.method === 'POST' && req.url === '/buy') {
      recordPurchase(visitorId);
      res.writeHead(303, { Location: '/?bought=1', 'Set-Cookie': cookie }).end();
      return;
    }
    if (req.url !== '/' && !req.url.startsWith('/?')) {
      res.writeHead(404).end('Not found');
      return;
    }
    const html = await renderShop(visitorId, req.url.includes('bought=1'));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': cookie }).end(html);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain' }).end(`Could not load flags from Flagsmith: ${err.message}`);
  }
});

server.listen(PORT, () => {
  console.log(`Demo shop running at http://localhost:${PORT}`);
});

process.on('SIGINT', async () => {
  await flagsmith.close?.(); // flush buffered events
  process.exit(0);
});

function visitorFrom(req) {
  const match = /(?:^|;\s*)flaglens_visitor=([\w-]+)/.exec(req.headers.cookie ?? '');
  return match?.[1];
}

function loadDemoEnv() {
  const values = { ...process.env };
  const file = path.join(__dirname, '..', '.flaglens-demo.env');
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^([A-Z_]+)=(.*)$/);
      if (match && !process.env[match[1]]) values[match[1]] = match[2];
    }
  }
  if (!values.FLAGSMITH_ENVIRONMENT_KEY) {
    console.error('Missing FLAGSMITH_ENVIRONMENT_KEY. Run "node demo/seed.mjs" first (or demo/start.sh).');
    process.exit(1);
  }
  values.FLAGSMITH_URL = (values.FLAGSMITH_URL || 'http://localhost:8000').replace(/\/+$/, '');
  return values;
}

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

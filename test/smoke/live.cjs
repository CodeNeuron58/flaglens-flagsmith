// Runs inside VS Code against a live Flagsmith seeded by demo/seed.mjs.
// Usage: npm run build && npm run test:live   (needs demo/.flaglens-demo.env)

const assert = require('node:assert/strict');
const path = require('node:path');
const vscode = require('vscode');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(what, fn, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(200);
  }
}

function hoverText(hovers) {
  return hovers
    .flatMap((h) => h.contents)
    .map((c) => (typeof c === 'string' ? c : c.value))
    .join('\n');
}

async function run() {
  const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'flaglens-flagsmith');
  const api = await ext.activate();
  assert.ok(api?.session, 'test API is available in test mode');

  const { session } = api;
  await session.useCredentials(process.env.FLAGLENS_LIVE_URL, process.env.FLAGLENS_LIVE_KEY);
  try {
    await checks(session);
  } finally {
    await session.signOut(); // never leave the key in the test profile
  }
  console.log('FlagLens live test passed.');
}

async function checks(session) {
  const cache = session.cache;
  assert.equal(cache.status, 'ready', 'cache loads from the live server');
  assert.equal(cache.project?.name, 'Demo Shop');
  const envNames = cache.environments.map((e) => e.name);
  for (const env of ['Development', 'Staging', 'Production']) assert.ok(envNames.includes(env), `environment ${env}`);
  for (const name of ['new_checkout', 'banner_text', 'dark_mode', 'free_shipping', 'checkout_button_color']) {
    assert.ok(cache.hasFeature(name), `flag ${name} is loaded`);
  }

  const doc = await vscode.workspace.openTextDocument(path.resolve(__dirname, '../../demo/shop/server.js'));
  await vscode.window.showTextDocument(doc);

  // The planted typo gets a warning with a suggestion, and nothing else does.
  const diagnostics = await waitFor('the typo warning', () => {
    const d = vscode.languages.getDiagnostics(doc.uri).filter((x) => x.source === 'FlagLens');
    return d.length ? d : undefined;
  });
  assert.equal(diagnostics.length, 1, 'exactly one unknown flag');
  assert.match(diagnostics[0].message, /"new_chekout".*Did you mean "new_checkout"/);

  // Quick fixes: rename to the suggestion, or create the flag.
  const actions = await vscode.commands.executeCommand(
    'vscode.executeCodeActionProvider',
    doc.uri,
    diagnostics[0].range,
  );
  const titles = actions.map((a) => a.title);
  assert.ok(titles.some((t) => t.includes("Change to 'new_checkout'")), `rename fix offered (${titles})`);
  assert.ok(titles.some((t) => t.includes("Create flag 'new_chekout'")), 'create fix offered');

  // Hover on a real flag shows every environment and the live value.
  const at = (needle) => doc.positionAt(doc.getText().indexOf(needle) + 2);
  const banner = hoverText(await vscode.commands.executeCommand('vscode.executeHoverProvider', doc.uri, at("'banner_text'")));
  for (const env of ['Development', 'Staging', 'Production']) assert.match(banner, new RegExp(env));
  assert.match(banner, /Free shipping on orders over \$50/);

  // Multivariate flags show their split.
  const color = hoverText(
    await vscode.commands.executeCommand('vscode.executeHoverProvider', doc.uri, at("'checkout_button_color'")),
  );
  assert.match(color, /%/, 'hover shows the A/B split');

  // CodeLens summarises each flag; the typo gets a create lens.
  const lenses = await vscode.commands.executeCommand('vscode.executeCodeLensProvider', doc.uri, 20);
  const lensTitles = lenses.map((l) => l.command?.title ?? '');
  assert.ok(lensTitles.some((t) => t.includes('dark_mode:')), `dark_mode lens (${lensTitles})`);
  assert.ok(lensTitles.some((t) => t.includes('new_chekout') && t.includes('not in Flagsmith')), 'typo lens');
}

module.exports = { run };

// Runs inside VS Code against a live Flagsmith seeded by demo/seed.mjs.
// Usage: npm run build && npm run test:live   (needs demo/.flaglens-demo.env)

const assert = require('node:assert/strict');
const path = require('node:path');
const vscode = require('vscode');
const { flows } = require('./liveFlows.cjs');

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
    await checks(session, api.tree);
    await flows(session, path.resolve(__dirname, '../../demo/shop'));
  } finally {
    await session.signOut(); // never leave the key in the test profile
  }
  console.log('FlagLens live test passed.');
}

async function checks(session, tree) {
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
  const all = await waitFor('the typo warnings', () => {
    const d = vscode.languages.getDiagnostics(doc.uri).filter((x) => x.source === 'FlagLens');
    return d.length >= 2 ? d : undefined;
  });
  const diagnostics = all.filter((d) => d.code === 'unknown-flag');
  assert.equal(diagnostics.length, 1, 'exactly one unknown flag');

  // Round 02: the planted event typo, trackEvent('Purchase'), against the metric on "purchase".
  const events = all.filter((d) => String(d.code).startsWith('event-'));
  assert.equal(events.length, 1, `exactly one event problem (${all.map((d) => d.message)})`);
  assert.equal(events[0].code, 'event-case');
  assert.equal(events[0].severity, vscode.DiagnosticSeverity.Error);
  assert.match(events[0].message, /case-sensitive.*"purchase"/);
  const eventFixes = (await vscode.commands.executeCommand('vscode.executeCodeActionProvider', doc.uri, events[0].range)).map(
    (a) => a.title,
  );
  assert.ok(eventFixes.includes("Change to 'purchase'"), `event rename fix (${eventFixes})`);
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

  // Round 04: the experiment card in the same hover, with live results per variant.
  assert.match(color, /Experiment: Checkout button colour/, 'experiment card');
  assert.match(color, /running in Development/);
  assert.match(color, /Chance to beat control/);
  assert.match(color, /green/);
  assert.match(color, /Refresh results/);
  assert.match(color, /95% interval/, 'card shows the credible interval');
  // Markdown escapes brackets as \( \), so allow either.
  assert.match(color, /control \\?\(blue\\?\)/, 'control row shows its value');
  assert.ok(
    color.includes('Development: control "blue" 34% · "green" 33% · "orange" 33% _(experiment)_'),
    `hover shows the experiment's split:\n${color}`,
  );
  assert.match(color, /Open panel/);

  // The experiment panel opens as a tab.
  const dev = session.cache.environments.find((e) => e.name === 'Development');
  const exp = session.cache.experimentsForFeature(session.cache.getFeature('checkout_button_color').id)[0].experiment;
  await vscode.commands.executeCommand('flaglens.openExperiment', exp.id, dev.id);
  await waitFor('the experiment panel', () =>
    vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((tab) => tab.label === `Experiment: ${exp.name}`),
  );

  // Sidebar: an Experiments node, and the beaker on the flag in Development.
  const roots = tree.getChildren();
  const experimentsNode = roots.find((n) => n.kind === 'experiments');
  assert.ok(experimentsNode, 'Experiments node in the sidebar');
  assert.match(String(tree.getTreeItem(experimentsNode).description), /1 running/);
  const devFlags = tree.getChildren({ kind: 'environment', environment: dev });
  const colorItem = tree.getTreeItem(devFlags.find((n) => n.feature?.name === 'checkout_button_color'));
  assert.equal(colorItem.iconPath.id, 'beaker', 'beaker icon on the flag with a running experiment');
  assert.match(String(colorItem.description), /experiment/);

  // Hover on the event shows which metric counts it (and the case problem).
  const eventHover = hoverText(await vscode.commands.executeCommand('vscode.executeHoverProvider', doc.uri, at("'Purchase'")));
  assert.match(eventHover, /case-sensitive/);

  // Lifecycle: references across the workspace, and flag health.
  const refs = await vscode.commands.executeCommand('vscode.executeReferenceProvider', doc.uri, at("'dark_mode'"));
  assert.ok(refs.length >= 1, 'references to dark_mode');
  assert.ok(refs.every((r) => r.uri.fsPath.includes('shop')), 'references are in the demo shop');
  const pyRefs = await vscode.commands.executeCommand('vscode.executeReferenceProvider', doc.uri, at("'free_shipping'"));
  assert.ok(pyRefs.some((r) => r.uri.fsPath.endsWith('.py')), 'references include the Python file');

  // CodeLens summarises each flag; the typo gets a create lens.
  const lenses = await vscode.commands.executeCommand('vscode.executeCodeLensProvider', doc.uri, 20);
  const lensTitles = lenses.map((l) => l.command?.title ?? '');
  assert.ok(lensTitles.some((t) => t.includes('dark_mode:')), `dark_mode lens (${lensTitles})`);
  assert.ok(lensTitles.some((t) => t.includes('new_chekout') && t.includes('not in Flagsmith')), 'typo lens');
  assert.ok(lensTitles.some((t) => t.includes('Purchase: did you mean "purchase"?') && t.includes('case-sensitive')), `event lens (${lensTitles})`);
}

module.exports = { run };

// Runs inside VS Code: the extension activates, registers its commands and
// scans a demo file without a server connection.

const assert = require('node:assert/strict');
const path = require('node:path');
const vscode = require('vscode');

const EXPECTED_COMMANDS = [
  'flaglens.connect',
  'flaglens.signOut',
  'flaglens.refresh',
  'flaglens.selectEnvironment',
  'flaglens.selectProject',
  'flaglens.createFlag',
  'flaglens.toggleFlag',
  'flaglens.wrapSelection',
  'flaglens.openInDashboard',
  'flaglens.copyFlagName',
  'flaglens.showOutput',
  'flaglens.findReferences',
  'flaglens.cleanUpFlag',
  'flaglens.showFlagHealth',
  'flaglens.wrapAsExperiment',
  'flaglens.createMetric',
  'flaglens.startExperiment',
  'flaglens.refreshExperimentResults',
  'flaglens.rollOutWinner',
  'flaglens.showExperiments',
  'flaglens.openExperiment',
];

async function run() {
  const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'flaglens-flagsmith');
  assert.ok(ext, 'extension is installed');
  await ext.activate();
  assert.ok(ext.isActive, 'extension activates');

  const commands = await vscode.commands.getCommands(true);
  for (const id of EXPECTED_COMMANDS) {
    assert.ok(commands.includes(id), `command ${id} is registered`);
  }

  // Opening a file with flag calls must not throw, and no warnings appear while disconnected.
  const file = path.resolve(__dirname, '../../demo/shop/server.js');
  const doc = await vscode.workspace.openTextDocument(file);
  await vscode.window.showTextDocument(doc);
  await new Promise((r) => setTimeout(r, 800));
  const diagnostics = vscode.languages.getDiagnostics(doc.uri).filter((d) => d.source === 'FlagLens');
  assert.equal(diagnostics.length, 0, 'no FlagLens warnings while disconnected');

  // Hovering a flag key while disconnected offers to connect.
  const offset = doc.getText().indexOf("'new_chekout'") + 2;
  const hovers = await vscode.commands.executeCommand('vscode.executeHoverProvider', doc.uri, doc.positionAt(offset));
  const text = hovers
    .flatMap((h) => h.contents)
    .map((c) => (typeof c === 'string' ? c : c.value))
    .join('\n');
  assert.match(text, /Connect to Flagsmith/, 'hover offers to connect');

  console.log('FlagLens smoke test passed.');
}

module.exports = { run };

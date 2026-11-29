// The interactive flows, driven end to end against the live demo server: Wrap as A/B Test,
// Create Metric, Start Experiment, Roll Out the Winner, Clean Up and Archive.
//
// VS Code's dialogs can't be clicked from a test, so this stands in for them: each dialog
// answers from a script, and the test fails if a dialog it didn't expect appears.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Replaces the dialog functions with scripted answers; returns a restore function. */
function scriptDialogs(script) {
  const w = vscode.window;
  const original = {
    showInputBox: w.showInputBox,
    showQuickPick: w.showQuickPick,
    showInformationMessage: w.showInformationMessage,
    showWarningMessage: w.showWarningMessage,
    showErrorMessage: w.showErrorMessage,
    applyEdit: vscode.workspace.applyEdit,
  };
  const seen = [];
  const answer = (kind, text, choices) => {
    seen.push(`${kind}: ${text}`);
    for (const rule of script) {
      if (rule.kind === kind && rule.match.test(text)) return rule.answer(choices);
    }
    return undefined; // like pressing Esc
  };
  w.showInputBox = async (opts = {}) => answer('input', `${opts.title ?? ''} ${opts.prompt ?? ''}`, opts.value);
  w.showQuickPick = async (items, opts = {}) => {
    const list = await items;
    return answer('pick', opts.title ?? '', list);
  };
  const message = (kind) => async (text, ...rest) => {
    const buttons = rest.filter((r) => typeof r === 'string');
    return answer(kind, text, buttons);
  };
  w.showInformationMessage = message('info');
  w.showWarningMessage = message('warning');
  w.showErrorMessage = async (text) => {
    seen.push(`error: ${text}`);
    throw new Error(`Unexpected error dialog: ${text}`);
  };
  // Clean Up asks for confirmation in the Refactor Preview; apply the same edits directly.
  vscode.workspace.applyEdit = async (edit) => {
    const plain = new vscode.WorkspaceEdit();
    for (const [uri, edits] of edit.entries()) for (const e of edits) plain.replace(uri, e.range, e.newText);
    return original.applyEdit.call(vscode.workspace, plain);
  };
  return {
    seen,
    restore() {
      Object.assign(w, {
        showInputBox: original.showInputBox,
        showQuickPick: original.showQuickPick,
        showInformationMessage: original.showInformationMessage,
        showWarningMessage: original.showWarningMessage,
        showErrorMessage: original.showErrorMessage,
      });
      vscode.workspace.applyEdit = original.applyEdit;
    },
  };
}

const value = (v) => () => v;
const keepDefault = (v) => v;
const pickLabel = (re) => (items) => items.find((i) => re.test(i.label));
const button = (re) => (buttons) => buttons.find((b) => re.test(b));

async function flows(session, shopDir) {
  const { cache } = session;
  const flag = `live_ab_${Date.now().toString(36)}`;
  const file = path.join(shopDir, '__flaglens_live_ab.js');
  fs.writeFileSync(file, "// flagsmith: live test scratch file\nfunction label() {\n  return 'Continue';\n}\n");
  const uri = vscode.Uri.file(file);
  const dialogs = scriptDialogs([
    // Wrap as A/B Test
    { kind: 'input', match: /Wrap as A\/B Test \(1\/3\)/, answer: value(flag) },
    { kind: 'input', match: /Wrap as A\/B Test \(2\/3\)/, answer: value('pay_now') },
    { kind: 'pick', match: /which SDK/, answer: pickLabel(/getExperimentFlag\('…'\)\?\.value/) },
    { kind: 'info', match: /created ".*" \(control vs pay_now/, answer: value(undefined) },
    // Create Experiment Metric
    { kind: 'input', match: /Create Metric \(1\/3\)/, answer: value('signup_live') },
    { kind: 'input', match: /Create Metric \(2\/3\)/, answer: keepDefault },
    { kind: 'pick', match: /is more "signup_live" good/, answer: (items) => items[0] },
    { kind: 'pick', match: /in which environments/, answer: (items) => items.filter((i) => i.label === 'Staging') },
    { kind: 'info', match: /now counts "signup_live"/, answer: value(undefined) },
    // Start Experiment
    { kind: 'pick', match: /run ".*" in which environment/, answer: pickLabel(/^Staging$/) },
    { kind: 'pick', match: /which metric decides the winner/, answer: (items) => items.find((i) => i.metric?.definition?.event === 'signup_live') },
    { kind: 'pick', match: /what should ".*" do to/, answer: (items) => items[0] },
    { kind: 'input', match: /Start Experiment: rollout/, answer: keepDefault },
    { kind: 'pick', match: /how should participants be split/, answer: pickLabel(/^Equal split$/) },
    { kind: 'input', match: /Start Experiment: name/, answer: keepDefault },
    { kind: 'input', match: /Start Experiment: hypothesis/, answer: keepDefault },
    { kind: 'warning', match: /^Start ".*" in Staging\?/, answer: button(/^Start in Staging$/) },
    { kind: 'info', match: /is running in Staging/, answer: value(undefined) },
    // Roll out the winner, then the offered clean-up and archive
    { kind: 'pick', match: /^FlagLens: End ".*" in Staging/, answer: pickLabel(/Roll out pay_now/) },
    { kind: 'warning', match: /^End ".*" and serve pay_now in Staging\?/, answer: button(/^End Experiment$/) },
    { kind: 'info', match: /ended\. ".*" now serves pay_now/, answer: button(/^Clean Up the Code/) },
    { kind: 'info', match: /The code no longer checks/, answer: button(/^Archive$/) },
  ]);
  try {
    // Round 01: Wrap as A/B Test
    const doc = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(doc);
    editor.selection = new vscode.Selection(2, 0, 2, doc.lineAt(2).text.length);
    await vscode.commands.executeCommand('flaglens.wrapAsExperiment');
    assert.match(doc.getText(), new RegExp(`getExperimentFlag\\('${flag}'\\)\\?\\.value === 'pay_now'`), 'A/B check written');
    assert.match(doc.getText(), /\} else \{/);
    await doc.save();
    const feature = cache.getFeature(flag);
    assert.ok(feature, 'A/B flag created in Flagsmith');
    assert.equal(feature.type, 'MULTIVARIATE');
    assert.equal(feature.multivariate_options?.[0]?.key, 'pay_now', 'variant key set');

    // Round 02: a metric for the experiment
    await vscode.commands.executeCommand('flaglens.createMetric');
    const staging = cache.environments.find((e) => e.name === 'Staging');
    assert.ok(cache.metricsFor(staging.id).some((m) => m.definition?.event === 'signup_live'), 'metric created');

    // Round 03: start the experiment in Staging
    await vscode.commands.executeCommand('flaglens.startExperiment', flag);
    const started = cache.experimentsForFeature(feature.id).find((f) => f.environment.id === staging.id);
    assert.ok(started, 'experiment created');
    assert.equal(started.experiment.status, 'running', 'experiment running');

    // Round 04: roll out pay_now, clean up the code, archive the flag
    await vscode.commands.executeCommand('flaglens.rollOutWinner', started.experiment.id, staging.id);
    await sleep(500);
    const text = doc.getText();
    assert.doesNotMatch(text, /getExperimentFlag/, `A/B check removed:\n${text}`);
    assert.match(text, /\/\/ Variant "pay_now": edit this copy\r?\n {2}return 'Continue';/, `kept the pay_now branch:\n${text}`);
    assert.ok(!cache.getFeature(flag), 'flag archived (no longer listed)');
  } catch (err) {
    throw new Error(`${err.message}\nDialogs seen:\n  ${dialogs.seen.join('\n  ')}`);
  } finally {
    dialogs.restore();
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    fs.rmSync(file, { force: true });
  }
}

module.exports = { flows };

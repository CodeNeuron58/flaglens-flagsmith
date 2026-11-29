// Plays a full Toggle Wars round in VS Code for the demo video. Runs inside VS Code via
// test/demo/runDemo.cjs, which records the screen. Dialogs are real VS Code input boxes and
// quick picks, filled in automatically (typed letter by letter) so the viewer sees each step.
// Every caption is logged with a timestamp so runDemo can burn it into the video.

const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT = process.env.DEMO_OUT;
const SHOP = path.resolve(__dirname, '../../demo/shop');
const events = [];

function caption(text) {
  events.push({ t: Date.now(), text });
  fs.writeFileSync(path.join(OUT, 'events.json'), JSON.stringify(events, null, 2));
}

// ---- visible, automatic dialogs --------------------------------------------

function driveDialogs(script) {
  const w = vscode.window;
  const original = {
    showInputBox: w.showInputBox,
    showQuickPick: w.showQuickPick,
    showInformationMessage: w.showInformationMessage,
    showWarningMessage: w.showWarningMessage,
  };
  const rule = (kind, text) => script.find((r) => r.kind === kind && r.match.test(text));

  w.showInputBox = (opts = {}) =>
    new Promise(async (resolve) => {
      const r = rule('input', `${opts.title ?? ''} ${opts.prompt ?? ''}`);
      const box = w.createInputBox();
      box.title = opts.title;
      box.prompt = opts.prompt;
      box.placeholder = opts.placeHolder;
      box.password = Boolean(opts.password);
      box.ignoreFocusOut = true;
      const answer = r ? (r.answer === 'keep' ? opts.value ?? '' : r.answer) : undefined;
      box.value = r?.answer === 'keep' ? '' : opts.value && r?.replace === false ? opts.value : '';
      box.show();
      await sleep(700);
      if (answer === undefined) {
        box.hide();
        return resolve(undefined);
      }
      box.value = '';
      for (const ch of answer) {
        box.value += ch;
        await sleep(55);
      }
      await sleep(900);
      box.hide();
      resolve(answer);
    });

  w.showQuickPick = (items, opts = {}) =>
    new Promise(async (resolve) => {
      const list = await items;
      const r = rule('pick', opts.title ?? '');
      const qp = w.createQuickPick();
      qp.title = opts.title;
      qp.placeholder = opts.placeHolder;
      qp.canSelectMany = Boolean(opts.canPickMany);
      qp.matchOnDescription = true;
      qp.ignoreFocusOut = true;
      qp.items = list;
      qp.show();
      await sleep(1100);
      const target = r ? r.answer(list) : undefined;
      if (target) {
        const arr = Array.isArray(target) ? target : [target];
        qp.activeItems = arr;
        if (qp.canSelectMany) qp.selectedItems = arr;
        await sleep(1000);
      }
      qp.hide();
      resolve(target);
    });

  const message = (kind, originalFn) => (text, ...rest) => {
    const opts = rest[0] && typeof rest[0] === 'object' ? rest[0] : {};
    const buttons = rest.filter((x) => typeof x === 'string');
    const r = rule(kind, text);
    if (opts.modal) {
      // A modal can't be clicked from a script; show the same question as a picker instead.
      return new Promise(async (resolve) => {
        const qp = w.createQuickPick();
        qp.title = text;
        qp.placeholder = opts.detail;
        qp.items = [...buttons.map((label) => ({ label })), { label: 'Cancel' }];
        qp.ignoreFocusOut = true;
        qp.show();
        await sleep(2200);
        const choice = r ? r.answer(buttons) : undefined;
        const item = qp.items.find((i) => i.label === choice);
        if (item) {
          qp.activeItems = [item];
          await sleep(1100);
        }
        qp.hide();
        resolve(choice);
      });
    }
    void originalFn.call(w, text, ...rest);
    return new Promise(async (resolve) => {
      await sleep(r?.wait ?? 2200);
      resolve(r ? r.answer(buttons) : undefined);
    });
  };
  w.showInformationMessage = message('info', original.showInformationMessage);
  w.showWarningMessage = message('warning', original.showWarningMessage);
  return () => Object.assign(w, original);
}

const val = (v) => () => v;
const pick = (re) => (items) => items.find((i) => re.test(i.label));
const btn = (re) => (buttons) => buttons.find((b) => re.test(b));

// ---- editor helpers ------------------------------------------------------------

async function open(file, column = vscode.ViewColumn.One) {
  const doc = await vscode.workspace.openTextDocument(path.join(SHOP, file));
  return vscode.window.showTextDocument(doc, { viewColumn: column, preview: false });
}

function at(editor, needle, offset = 2) {
  const i = editor.document.getText().indexOf(needle);
  if (i < 0) throw new Error(`not found: ${needle}`);
  return editor.document.positionAt(i + offset);
}

async function focusOn(editor, pos, linesAbove = 6) {
  editor.selection = new vscode.Selection(pos, pos);
  const top = new vscode.Position(Math.max(0, pos.line - linesAbove), 0);
  editor.revealRange(new vscode.Range(top, top), vscode.TextEditorRevealType.AtTop);
  await sleep(400);
}

async function hover(editor, pos, ms) {
  await focusOn(editor, pos);
  await vscode.commands.executeCommand('editor.action.showHover');
  await sleep(ms);
  await vscode.commands.executeCommand('editor.action.hideHover').then(undefined, () => undefined);
  await vscode.commands.executeCommand('workbench.action.focusActivityBar').then(undefined, () => undefined);
  await sleep(150);
  await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
  await sleep(300);
}

async function quickFix(editor, pos, title) {
  await focusOn(editor, pos);
  await vscode.commands.executeCommand('editor.action.quickFix');
  await sleep(2200);
  await vscode.commands.executeCommand('hideCodeActionWidget').then(undefined, () => undefined);
  const actions = await vscode.commands.executeCommand(
    'vscode.executeCodeActionProvider',
    editor.document.uri,
    new vscode.Range(pos, pos),
  );
  const action = actions.find((a) => a.title === title);
  if (!action) throw new Error(`quick fix not found: ${title} (${actions.map((a) => a.title)})`);
  await vscode.workspace.applyEdit(action.edit);
  await editor.document.save();
  await sleep(1200);
}

// ---- the round --------------------------------------------------------------------

async function run() {
  const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'flaglens-flagsmith');
  const api = await ext.activate();
  const { session } = api;
  const serverJs = path.join(SHOP, 'server.js');
  const originalServer = fs.readFileSync(serverJs, 'utf8');
  const pyFile = path.join(SHOP, 'recommendations.py');
  const originalPy = fs.readFileSync(pyFile, 'utf8');
  const copyFile = path.join(SHOP, 'checkout-copy.js');
  fs.writeFileSync(
    copyFile,
    "// flagsmith: the copy on the checkout button\nfunction checkoutButtonLabel() {\n  return 'Continue to payment';\n}\n\nmodule.exports = { checkoutButtonLabel };\n",
  );
  const commands = await vscode.commands.getCommands(true);
  void commands;
  const canApplyPreview = false;

  await session.useCredentials(process.env.FLAGLENS_LIVE_URL, process.env.FLAGLENS_LIVE_KEY);
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await vscode.commands.executeCommand('workbench.action.closePanel');
  await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar').then(undefined, () => undefined);
  await vscode.commands.executeCommand('workbench.view.extension.flaglens');
  await vscode.commands.executeCommand('workbench.action.toggleFullScreen');
  await sleep(2500);

  const restore = driveDialogs([
    // Round 01: Wrap as A/B Test
    { kind: 'input', match: /Wrap as A\/B Test \(1\/3\)/, answer: 'payment_button_copy' },
    { kind: 'input', match: /Wrap as A\/B Test \(2\/3\)/, answer: 'pay_now' },
    { kind: 'pick', match: /which SDK/, answer: pick(/getExperimentFlag\('…'\)\?\.value/) },
    { kind: 'info', match: /created "payment_button_copy"/, answer: val(undefined), wait: 2600 },
    // Round 02 + 03: Start Experiment
    { kind: 'pick', match: /run ".*" in which environment/, answer: pick(/^Staging$/) },
    { kind: 'pick', match: /which metric decides the winner/, answer: pick(/Create a new metric/) },
    { kind: 'input', match: /Create Metric \(1\/3\)/, answer: 'purchase' },
    { kind: 'input', match: /Create Metric \(2\/3\)/, answer: 'Purchases' },
    { kind: 'pick', match: /is more "purchase" good/, answer: (items) => items[0] },
    { kind: 'pick', match: /in which environments/, answer: (items) => items.filter((i) => i.label === 'Staging') },
    { kind: 'info', match: /now counts "purchase"/, answer: val(undefined), wait: 1500 },
    { kind: 'pick', match: /what should ".*" do to/, answer: (items) => items[0] },
    { kind: 'input', match: /Start Experiment: rollout/, answer: 'keep' },
    { kind: 'pick', match: /how should participants be split/, answer: pick(/^Equal split$/) },
    { kind: 'input', match: /Start Experiment: name/, answer: 'Pay now button test' },
    { kind: 'input', match: /Start Experiment: hypothesis/, answer: '"Pay now" gets more people to buy than "Continue to payment".' },
    { kind: 'warning', match: /^Start ".*" in Staging\?/, answer: btn(/^Start in Staging$/) },
    { kind: 'info', match: /is running in Staging/, answer: val(undefined), wait: 2000 },
    // Round 04: roll out green, clean up, archive
    { kind: 'pick', match: /^FlagLens: End "Checkout button colour"/, answer: pick(/Roll out green/) },
    { kind: 'warning', match: /^End "Checkout button colour" and serve green/, answer: btn(/^End Experiment$/) },
    { kind: 'info', match: /now serves green/, answer: btn(/^Clean Up the Code/), wait: 2600 },
    { kind: 'info', match: /The code no longer checks/, answer: btn(/^Archive$/) },
    { kind: 'warning', match: /check.*need your attention/, answer: val(undefined) },
  ]);
  if (!canApplyPreview) {
    const applyEdit = vscode.workspace.applyEdit;
    vscode.workspace.applyEdit = async (edit) => {
      const plain = new vscode.WorkspaceEdit();
      for (const [uri, edits] of edit.entries()) for (const e of edits) plain.replace(uri, e.range, e.newText);
      return applyEdit.call(vscode.workspace, plain);
    };
  }

  try {
    // ---- The hook: a typo ships nothing ----
    await vscode.commands.executeCommand('workbench.action.closeSidebar');
    let server = await open('server.js');
    await vscode.commands.executeCommand('simpleBrowser.api.open', vscode.Uri.parse('http://localhost:3000'), {
      viewColumn: vscode.ViewColumn.Active,
    });
    await sleep(800);
    await vscode.commands.executeCommand('workbench.action.moveEditorToRightGroup');
    await sleep(500);
    server = await vscode.window.showTextDocument(server.document, { viewColumn: vscode.ViewColumn.One, preview: false });
    caption('The new checkout is ON in Flagsmith… but the shop still shows the old 3-step checkout.');
    await focusOn(server, at(server, "'new_chekout'"), 8);
    await sleep(4500);
    caption('Why? A one-letter typo. The SDK silently returns false. FlagLens catches it as you type.');
    await hover(server, at(server, "'new_chekout'"), 5500);
    caption('One click: "Change to new_checkout".');
    await quickFix(server, at(server, "'new_chekout'"), "Change to 'new_checkout'");
    caption('Saved. The new one-page checkout ships.');
    await sleep(5000);

    // ---- Metric event typo ----
    caption('Experiments fail silently too: metric events are case-sensitive.');
    await hover(server, at(server, "'Purchase'"), 5000);
    caption('"Purchase" would never count for the "purchase" metric. Fixed in one click.');
    await quickFix(server, at(server, "'Purchase'"), "Change to 'purchase'");
    await sleep(1500);

    // ---- Round 01 ----
    await vscode.commands.executeCommand('workbench.action.closeEditorsInOtherGroups');
    await vscode.commands.executeCommand('workbench.view.extension.flaglens');
    caption('Round 01 · Create a flag: select code, run "Wrap as A/B Test".');
    const copy = await open('checkout-copy.js');
    copy.selection = new vscode.Selection(2, 0, 2, copy.document.lineAt(2).text.length);
    await sleep(1800);
    await vscode.commands.executeCommand('flaglens.wrapAsExperiment');
    caption('FlagLens creates a multivariate flag in Flagsmith and writes the experiment check.');
    await sleep(3500);
    await copy.document.save();

    // ---- Round 02 + 03 ----
    caption('Round 02 · Pick a metric and Round 03 · Split the traffic: "Start Experiment".');
    await sleep(1200);
    await vscode.commands.executeCommand('flaglens.startExperiment', 'payment_button_copy');
    caption('The experiment is running in Staging, straight from the editor.');
    await sleep(3000);

    // ---- Round 04 ----
    caption('Round 04 · Ship the winner. The checkout button colour test has been running all week.');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const s2 = await open('server.js');
    await hover(s2, at(s2, "'checkout_button_color'"), 6000);
    const dev = session.cache.environments.find((e) => e.name === 'Development');
    const colour = session.cache.experimentsForFeature(session.cache.getFeature('checkout_button_color').id)[0].experiment;
    caption('The experiment panel: conversions, credible interval and chance to beat control, per variant.');
    await vscode.commands.executeCommand('flaglens.openExperiment', colour.id, dev.id);
    await sleep(4000);
    caption('Refresh results: Flagsmith computes them from the events in its own database.');
    await vscode.commands.executeCommand('flaglens.refreshExperimentResults', colour.id, dev.id);
    await sleep(5500);
    caption('Green wins. Roll out the winner, from VS Code.');
    // Roll out runs on; its Clean Up opens the Refactor Preview and waits for approval.
    let done = false;
    const rollout = Promise.resolve(vscode.commands.executeCommand('flaglens.rollOutWinner', colour.id, dev.id)).finally(() => {
      done = true;
    });
    await sleep(8500);
    caption('Then Clean Up removes the A/B check from the code and keeps the winning branch.');
    if (canApplyPreview) {
      await sleep(4500); // let the viewer read the preview
      for (let i = 0; i < 20 && !done; i++) {
        await vscode.commands.executeCommand('refactorPreview.apply').then(undefined, () => undefined);
        await sleep(1500);
      }
    }
    await rollout;
    await sleep(2500);
    await focusOn(s2, at(s2, "buttonColor = 'green'", 0), 4);
    caption('Create a flag, pick a metric, split the traffic, ship the winner, clean up. One editor.');
    await sleep(5000);
    await vscode.commands.executeCommand('workbench.view.extension.flaglens');
    caption('FlagLens for Flagsmith · self-hosted first · free on the VS Code Marketplace and Open VSX.');
    await sleep(5000);
    caption('END');
  } finally {
    restore();
    fs.writeFileSync(serverJs, originalServer);
    fs.writeFileSync(pyFile, originalPy);
    fs.rmSync(copyFile, { force: true });
    await vscode.commands.executeCommand('workbench.action.toggleFullScreen').then(undefined, () => undefined);
  }
}

module.exports = { run };

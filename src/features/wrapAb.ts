// "Wrap as A/B test" (Toggle Wars round 01): turns the selected code into the control of a new
// multivariate flag, adds a variant, and writes the experiment check around both.

import * as vscode from 'vscode';
import type { Session } from '../session';
import { abTemplatesFor, wrapAb, type AbTemplate } from './abTemplates';
import { createFlag, validateFlagName } from './createFlag';
import { fullLines } from './wrap';

const LAST_TEMPLATE_KEY = 'flaglens.lastAbTemplate';
const VARIANT_RE = /^[A-Za-z0-9_-]+$/;

export async function wrapAsExperiment(session: Session, context: vscode.ExtensionContext): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.selection.isEmpty) {
    vscode.window.showInformationMessage(
      'FlagLens: select the code for version A (the control). Hold Alt and select a second block to use it as version B.',
    );
    return;
  }
  const doc = editor.document;
  const templates = abTemplatesFor(doc.languageId);
  if (!templates.length) {
    vscode.window.showWarningMessage(
      `FlagLens: Wrap as A/B test supports JavaScript, TypeScript, React and Python, not "${doc.languageId}".`,
    );
    return;
  }
  const { cache } = session;
  if (!cache.connected || !cache.project) return session.promptConnect();

  // Version A is the first selection in the document, version B the second (if any).
  const ranges = editor.selections
    .filter((s) => !s.isEmpty)
    .map((s) => fullLines(doc, s))
    .sort((a, b) => a.start.compareTo(b.start));
  const [rangeA, rangeB] = ranges;
  // The dialogs below take a while; the edit only applies if the file is unchanged by then.
  const versionAtStart = doc.version;
  if (rangeB && rangeA.intersection(rangeB)) {
    vscode.window.showWarningMessage('FlagLens: the two selections overlap. Select two separate blocks.');
    return;
  }

  const name = await vscode.window.showInputBox({
    title: 'FlagLens: Wrap as A/B Test (1/3): flag name',
    prompt: 'A new multivariate flag. The selected code becomes version A, the control.',
    placeHolder: 'e.g. checkout_button_test',
    validateInput: (value) => {
      const invalid = validateFlagName(value);
      if (invalid) return invalid;
      if (cache.hasFeature(value.trim())) return `"${value.trim()}" already exists. Pick a new name for the test.`;
      return undefined;
    },
  });
  if (!name) return;
  const flagName = name.trim();

  const variant = await vscode.window.showInputBox({
    title: 'FlagLens: Wrap as A/B Test (2/3): variant',
    prompt: rangeB
      ? 'Value Flagsmith serves for version B (your second selection). Also used as the variant key.'
      : 'Value Flagsmith serves for version B. FlagLens adds B as a copy of A for you to edit.',
    value: 'variant_b',
    validateInput: (v) => {
      if (!VARIANT_RE.test(v.trim())) return 'Use letters, numbers, - and _';
      if (v.trim() === 'control') return '"control" is version A';
      return undefined;
    },
  });
  if (!variant) return;
  const variantValue = variant.trim();

  const template = await pickTemplate(templates, doc.languageId, context);
  if (!template) return;
  if (doc.version !== versionAtStart) {
    vscode.window.showWarningMessage('FlagLens: the file changed while you were answering, so nothing was created. Select the code again.');
    return;
  }

  // Create the flag first, so a failure leaves the code untouched. 0% to the variant means
  // nothing changes for users until an experiment splits the traffic (round 03).
  const feature = await createFlag(session, flagName, {
    quiet: true,
    extra: {
      description: `A/B test created by FlagLens: control vs ${variantValue}.`,
      initial_value: 'control',
      multivariate_options: [
        { type: 'unicode', string_value: variantValue, key: variantValue, default_percentage_allocation: 0 },
      ],
    },
  });
  if (!feature) return;

  if (doc.version !== versionAtStart || doc.isClosed) {
    vscode.window.showWarningMessage(
      `FlagLens: created "${flagName}" in Flagsmith, but the file changed meanwhile, so the code wasn't wrapped. Select it and run Wrap as A/B Test with a new name, or archive "${flagName}".`,
    );
    return;
  }
  const indentUnit = editor.options.insertSpaces ? ' '.repeat(Number(editor.options.tabSize) || 2) : '\t';
  const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  const replacement = wrapAb(
    doc.getText(rangeA),
    rangeB ? doc.getText(rangeB) : undefined,
    flagName,
    variantValue,
    template,
    indentUnit,
    eol,
  );
  const ok = await editor.edit((edit) => {
    edit.replace(rangeA, replacement);
    if (rangeB) {
      // Remove version B's original lines, including their line break.
      const end = rangeB.end.line + 1 < doc.lineCount ? new vscode.Position(rangeB.end.line + 1, 0) : rangeB.end;
      edit.delete(new vscode.Range(rangeB.start, end));
    }
  });
  if (!ok) {
    vscode.window.showErrorMessage('FlagLens: the editor rejected the change. The file may have changed; try again.');
    return;
  }
  editor.selection = new vscode.Selection(rangeA.start, rangeA.start);

  const link = session.dashboardLink(cache.getFeature(flagName) ?? feature);
  const choice = await vscode.window.showInformationMessage(
    `FlagLens: created "${flagName}" (control vs ${variantValue}, everyone on control for now) and wrapped both versions. Next: split the traffic in an experiment.`,
    'Start Experiment…',
    ...(link ? ['Open in Flagsmith'] : []),
  );
  if (choice === 'Start Experiment…') void vscode.commands.executeCommand('flaglens.startExperiment', flagName);
  else if (choice && link) void vscode.env.openExternal(vscode.Uri.parse(link));
}

async function pickTemplate(
  templates: AbTemplate[],
  languageId: string,
  context: vscode.ExtensionContext,
): Promise<AbTemplate | undefined> {
  if (templates.length === 1) return templates[0];
  const last = context.globalState.get<Record<string, string>>(LAST_TEMPLATE_KEY, {});
  const ordered = [...templates].sort((a, b) => Number(b.id === last[languageId]) - Number(a.id === last[languageId]));
  const picked = await vscode.window.showQuickPick(
    ordered.map((t) => ({ label: t.label, detail: t.detail, template: t })),
    { title: 'FlagLens: Wrap as A/B Test (3/3): which SDK?' },
  );
  if (!picked) return undefined;
  await context.globalState.update(LAST_TEMPLATE_KEY, { ...last, [languageId]: picked.template.id });
  return picked.template;
}

// "Wrap selection in flag": creates the flag (off by default) and wraps the selected
// lines in the SDK check for the file's language.

import * as vscode from 'vscode';
import type { Session } from '../session';
import { createFlag, validateFlagName } from './createFlag';
import { templatesFor, wrapLines, type WrapTemplate } from './wrapTemplates';

const LAST_TEMPLATE_KEY = 'flaglens.lastWrapTemplate';

export async function wrapSelectionInFlag(session: Session, context: vscode.ExtensionContext): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showInformationMessage('FlagLens: open a file and select the code to put behind a flag.');
    return;
  }
  const doc = editor.document;
  const templates = templatesFor(doc.languageId);
  if (!templates.length) {
    vscode.window.showWarningMessage(
      `FlagLens: Wrap in flag supports JavaScript, TypeScript, React and Python, not "${doc.languageId}".`,
    );
    return;
  }

  const { cache } = session;
  const name = await vscode.window.showInputBox({
    title: 'FlagLens: Wrap Selection in Flag',
    prompt: 'Flag name. A new flag is created switched off in every environment.',
    placeHolder: 'e.g. new_checkout',
    validateInput: (value) => {
      const invalid = validateFlagName(value);
      if (invalid) return invalid;
      if (cache.hasFeature(value.trim())) {
        return { message: `"${value.trim()}" already exists, so the code will be wrapped in it.`, severity: vscode.InputBoxValidationSeverity.Info };
      }
      return undefined;
    },
  });
  if (!name) return;
  const flagName = name.trim();

  const template = await pickTemplate(templates, doc.languageId, context);
  if (!template) return;

  // Create the flag first, so a failure leaves the code untouched.
  let created = false;
  if (!cache.hasFeature(flagName)) {
    if (!cache.connected || !cache.project) {
      const choice = await vscode.window.showWarningMessage(
        `FlagLens isn't connected, so "${flagName}" can't be created in Flagsmith.`,
        'Connect',
        'Wrap Only',
      );
      if (choice === 'Connect') {
        await session.connect();
        return;
      }
      if (choice !== 'Wrap Only') return;
    } else {
      const feature = await createFlag(session, flagName, { quiet: true });
      if (!feature) return;
      created = true;
    }
  }

  const range = fullLines(doc, editor.selection);
  const indentUnit = editor.options.insertSpaces
    ? ' '.repeat(Number(editor.options.tabSize) || 2)
    : '\t';
  const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  const replacement = wrapLines(doc.getText(range), flagName, template, indentUnit, eol);

  const ok = await editor.edit((edit) => edit.replace(range, replacement));
  if (!ok) {
    vscode.window.showErrorMessage('FlagLens: the editor rejected the change. The file may have changed; try again.');
    return;
  }
  editor.selection = new vscode.Selection(range.start, range.start);

  const link = session.dashboardLink(cache.getFeature(flagName));
  const message = created
    ? `FlagLens: created "${flagName}" (off everywhere) and wrapped the code in it.`
    : `FlagLens: wrapped the code in "${flagName}".`;
  void vscode.window.showInformationMessage(message, ...(link ? ['Open in Flagsmith'] : [])).then((choice) => {
    if (choice && link) void vscode.env.openExternal(vscode.Uri.parse(link));
  });
}

async function pickTemplate(
  templates: WrapTemplate[],
  languageId: string,
  context: vscode.ExtensionContext,
): Promise<WrapTemplate | undefined> {
  if (templates.length === 1) return templates[0];
  const last = context.globalState.get<Record<string, string>>(LAST_TEMPLATE_KEY, {});
  const ordered = [...templates].sort((a, b) => Number(b.id === last[languageId]) - Number(a.id === last[languageId]));
  const picked = await vscode.window.showQuickPick(
    ordered.map((t) => ({ label: t.label, detail: t.detail, template: t })),
    { title: 'FlagLens: How should the code be wrapped?' },
  );
  if (!picked) return undefined;
  await context.globalState.update(LAST_TEMPLATE_KEY, { ...last, [languageId]: picked.template.id });
  return picked.template;
}

/** Expands a selection to whole lines; an empty selection means the current line. */
export function fullLines(doc: vscode.TextDocument, selection: vscode.Selection): vscode.Range {
  let endLine = selection.end.line;
  // A selection ending at column 0 of the next line doesn't include that line.
  if (!selection.isEmpty && selection.end.character === 0 && endLine > selection.start.line) endLine--;
  return new vscode.Range(selection.start.line, 0, endLine, doc.lineAt(endLine).text.length);
}

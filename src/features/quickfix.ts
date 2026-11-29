// Quick fixes for unknown flag keys: "Change to '<closest flag>'" and "Create flag in Flagsmith".

import * as vscode from 'vscode';
import { getSettings } from '../config';
import { suggest } from '../fuzzy';
import type { Session } from '../session';
import { DIAGNOSTIC_SOURCE, UNKNOWN_FLAG_CODE } from './diagnostics';

export class FlagQuickFixProvider implements vscode.CodeActionProvider {
  static readonly metadata: vscode.CodeActionProviderMetadata = {
    providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
  };

  constructor(private readonly session: Session) {}

  provideCodeActions(
    doc: vscode.TextDocument,
    _range: vscode.Range,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    const actions: vscode.CodeAction[] = [];
    for (const diagnostic of context.diagnostics) {
      if (diagnostic.source !== DIAGNOSTIC_SOURCE || diagnostic.code !== UNKNOWN_FLAG_CODE) continue;
      const key = doc.getText(diagnostic.range);
      if (!key) continue;

      suggest(key, this.session.cache.featureNames()).forEach((name, i) => {
        const fix = new vscode.CodeAction(`Change to '${name}'`, vscode.CodeActionKind.QuickFix);
        fix.edit = new vscode.WorkspaceEdit();
        fix.edit.replace(doc.uri, diagnostic.range, name);
        fix.diagnostics = [diagnostic];
        fix.isPreferred = i === 0;
        actions.push(fix);
      });

      if (getSettings().readOnly) continue;
      const create = new vscode.CodeAction(`Create flag '${key}' in Flagsmith`, vscode.CodeActionKind.QuickFix);
      create.command = { command: 'flaglens.createFlag', title: 'Create flag', arguments: [key] };
      create.diagnostics = [diagnostic];
      actions.push(create);
    }
    return actions;
  }
}

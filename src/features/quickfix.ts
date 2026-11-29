// Quick fixes for unknown flag keys: "Change to '<closest flag>'" and "Create flag in Flagsmith".

import * as vscode from 'vscode';
import { getSettings } from '../config';
import { suggest } from '../fuzzy';
import type { Session } from '../session';
import { checkEvent } from '../detect/events';
import {
  DIAGNOSTIC_SOURCE,
  EVENT_CASE_CODE,
  EVENT_TYPO_CODE,
  EVENT_UNKNOWN_CODE,
  UNKNOWN_FLAG_CODE,
} from './diagnostics';

const EVENT_CODES = new Set<unknown>([EVENT_CASE_CODE, EVENT_TYPO_CODE, EVENT_UNKNOWN_CODE]);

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
      if (diagnostic.source === DIAGNOSTIC_SOURCE && EVENT_CODES.has(diagnostic.code)) {
        actions.push(...this.eventFixes(doc, diagnostic));
        continue;
      }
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

  private eventFixes(doc: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction[] {
    const event = doc.getText(diagnostic.range);
    if (!event) return [];
    const out: vscode.CodeAction[] = [];
    const result = checkEvent(event, this.session.cache.metricEvents());
    const target = result.status === 'case' ? result.expected : result.status === 'near' ? result.suggestion : undefined;
    if (target) {
      const fix = new vscode.CodeAction(`Change to '${target}'`, vscode.CodeActionKind.QuickFix);
      fix.edit = new vscode.WorkspaceEdit();
      fix.edit.replace(doc.uri, diagnostic.range, target);
      fix.diagnostics = [diagnostic];
      fix.isPreferred = true;
      out.push(fix);
    }
    if (!getSettings().readOnly) {
      const create = new vscode.CodeAction(`Create a Flagsmith metric for '${event}'`, vscode.CodeActionKind.QuickFix);
      create.command = { command: 'flaglens.createMetric', title: 'Create metric', arguments: [event] };
      create.diagnostics = [diagnostic];
      out.push(create);
    }
    return out;
  }
}

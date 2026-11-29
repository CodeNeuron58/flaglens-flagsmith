// A CodeLens above each flag check, e.g. "new_checkout: on in dev · off in prod".

import * as vscode from 'vscode';
import { getSettings } from '../config';
import { checkEvent } from '../detect/events';
import { flagStaleReason } from './lifecycle';
import { stateSummary } from '../format';
import type { Session } from '../session';
import type { FlagIndex } from './flagIndex';

export class FlagCodeLensProvider implements vscode.CodeLensProvider, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.emitter.event;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly session: Session,
    private readonly index: FlagIndex,
  ) {
    const fire = () => this.emitter.fire();
    this.disposables.push(
      this.emitter,
      session.cache.onDidChange(fire),
      index.onDidChange(fire),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('flaglens.codeLens') ||
          e.affectsConfiguration('flaglens.diagnostics') ||
          e.affectsConfiguration('flaglens.readOnly')) fire();
      }),
    );
  }

  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    const { cache } = this.session;
    const settings = getSettings();
    if (!settings.codeLensEnabled || !cache.hasData || !cache.project) return [];
    const showUnknown = !settings.requireFlagsmithReference || this.index.mentionsFlagsmith(doc);
    const { readOnly } = settings;

    const lenses: vscode.CodeLens[] = [];
    const seen = new Set<string>();
    for (const ref of this.index.references(doc)) {
      const line = ref.range.start.line;
      const dedupeKey = `${line}:${ref.key}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const lensRange = new vscode.Range(line, 0, line, 0);
      const feature = cache.getFeature(ref.key);
      if (!feature) {
        if (!showUnknown || readOnly) continue;
        lenses.push(
          new vscode.CodeLens(lensRange, {
            title: `$(warning) ${ref.key}: not in Flagsmith (create)`,
            tooltip: `Create "${ref.key}" in ${cache.project.name}`,
            command: 'flaglens.createFlag',
            arguments: [ref.key],
          }),
        );
        continue;
      }
      const summary = stateSummary(
        cache.statesForFeature(feature.id).map(({ environment, state }) => ({
          name: environment.name,
          enabled: state?.enabled,
        })),
      );
      lenses.push(
        new vscode.CodeLens(lensRange, {
          title: `$(flag) ${feature.name}: ${summary}`,
          tooltip: readOnly ? 'FlagLens is read-only (flaglens.readOnly)' : 'Click to toggle this flag in an environment',
          command: readOnly ? '' : 'flaglens.toggleFlag',
          arguments: [feature.name],
        }),
      );
      const reason = flagStaleReason(this.session, feature);
      if (reason) {
        lenses.push(
          new vscode.CodeLens(lensRange, {
            title: '$(trash) clean up',
            tooltip: `Ready to clean up: ${reason}. Removes the check and keeps one side (with a preview).`,
            command: 'flaglens.cleanUpFlag',
            arguments: [feature.name],
          }),
        );
      }
    }
    lenses.push(...this.eventLenses(doc));
    return lenses;
  }

  /** Above trackEvent('…'): which metric counts the event, or a way to create one. */
  private eventLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    const { cache } = this.session;
    if (!cache.hasMetrics || !getSettings().eventDiagnosticsEnabled) return [];
    const out: vscode.CodeLens[] = [];
    const seen = new Set<string>();
    for (const ref of this.index.events(doc)) {
      const line = ref.range.start.line;
      if (seen.has(`${line}:${ref.key}`)) continue;
      seen.add(`${line}:${ref.key}`);
      const range = new vscode.Range(line, 0, line, 0);
      const metrics = cache.metricsForEvent(ref.key);
      if (metrics.length) {
        const names = [...new Set(metrics.map((m) => m.metric.name))].join(', ');
        const envs = [...new Set(metrics.map((m) => m.environment.name))].join(', ');
        out.push(new vscode.CodeLens(range, { title: `$(graph) counted by ${names} (${envs})`, command: '' }));
        continue;
      }
      const check = checkEvent(ref.key, cache.metricEvents());
      const suggestion = check.status === 'case' ? check.expected : check.status === 'near' ? check.suggestion : undefined;
      if (suggestion) {
        out.push(
          new vscode.CodeLens(range, {
            title: `$(warning) ${ref.key}: did you mean "${suggestion}"?${check.status === 'case' ? ' (metric events are case-sensitive)' : ''}`,
            tooltip: 'Press Ctrl+. on the event name to change it',
            command: '',
          }),
        );
      } else if (!getSettings().readOnly) {
        out.push(
          new vscode.CodeLens(range, {
            title: `$(graph) ${ref.key}: no metric counts this event (create)`,
            command: 'flaglens.createMetric',
            arguments: [ref.key],
          }),
        );
      }
    }
    return out;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}

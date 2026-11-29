// The experiment panel: a webview beside the editor with bars per variant, the credible
// interval and the chance to beat control. One panel per experiment; it repaints when results
// or flags refresh. No scripts: its buttons are VS Code command links.

import * as vscode from 'vscode';
import type { Environment, Experiment, Feature } from '../api/types';
import { getSettings } from '../config';
import { experimentPanelHtml } from '../lifecycle/panelHtml';
import type { Session } from '../session';
import type { ExperimentResults } from './experimentCard';

const PANEL_COMMANDS = ['flaglens.refreshExperimentResults', 'flaglens.rollOutWinner'];

function commandUri(command: string, args: unknown[]): string {
  return `command:${command}?${encodeURIComponent(JSON.stringify(args))}`;
}

export interface FoundExperiment {
  experiment: Experiment;
  environment: Environment;
  feature: Feature;
}

/** Every experiment in the project, with its flag and environment. */
export function allExperiments(session: Session): FoundExperiment[] {
  const out: FoundExperiment[] = [];
  for (const feature of session.cache.features) {
    for (const found of session.cache.experimentsForFeature(feature.id)) out.push({ ...found, feature });
  }
  return out;
}

export function findExperiment(session: Session, experimentId: unknown, environmentId: unknown): FoundExperiment | undefined {
  return allExperiments(session).find((f) => f.experiment.id === experimentId && f.environment.id === environmentId);
}

export class ExperimentPanels implements vscode.Disposable {
  private readonly panels = new Map<string, { panel: vscode.WebviewPanel; experimentId: number; environmentId: number }>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly session: Session,
    private readonly store: ExperimentResults,
  ) {
    this.disposables.push(
      store.onDidUpdate(() => void this.renderAll()),
      session.cache.onDidChange(() => void this.renderAll()),
    );
  }

  async open(experimentId: unknown, environmentId: unknown): Promise<void> {
    const found = findExperiment(this.session, experimentId, environmentId);
    if (!found) {
      vscode.window.showWarningMessage('FlagLens: that experiment is no longer available. Refresh the flags and try again.');
      return;
    }
    const id = `${found.environment.id}:${found.experiment.id}`;
    const existing = this.panels.get(id);
    if (existing) {
      existing.panel.reveal(vscode.ViewColumn.Beside);
      await this.render(id);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'flaglens.experiment',
      `Experiment: ${found.experiment.name}`,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: false, enableCommandUris: PANEL_COMMANDS, retainContextWhenHidden: false },
    );
    this.panels.set(id, { panel, experimentId: found.experiment.id, environmentId: found.environment.id });
    panel.onDidDispose(() => this.panels.delete(id));
    await this.render(id);
  }

  /** Picks an experiment from the whole project, then opens its panel. */
  async pick(): Promise<void> {
    if (!this.session.cache.connected) return this.session.promptConnect();
    const all = allExperiments(this.session);
    if (!all.length) {
      const choice = await vscode.window.showInformationMessage(
        'FlagLens: no experiments in this project yet.',
        ...(getSettings().readOnly ? [] : ['Start Experiment…']),
      );
      if (choice) void vscode.commands.executeCommand('flaglens.startExperiment');
      return;
    }
    const picked = await vscode.window.showQuickPick(
      all.map((f) => ({
        label: `${f.experiment.status === 'running' ? '$(beaker)' : '$(check)'} ${f.experiment.name}`,
        description: `${f.feature.name} · ${f.experiment.status ?? ''} in ${f.environment.name}`,
        detail: f.experiment.hypothesis ?? undefined,
        found: f,
      })),
      { title: 'FlagLens: Experiments', matchOnDescription: true },
    );
    if (picked) await this.open(picked.found.experiment.id, picked.found.environment.id);
  }

  private async renderAll(): Promise<void> {
    for (const id of this.panels.keys()) await this.render(id);
  }

  private async render(id: string): Promise<void> {
    const entry = this.panels.get(id);
    if (!entry) return;
    const found = findExperiment(this.session, entry.experimentId, entry.environmentId);
    if (!found) return;
    const { experiment, environment, feature } = found;
    const results = experiment.status === 'created' ? undefined : await this.store.get(environment, experiment);
    const info = experiment.metrics?.[0] as { metric_name?: string; aggregation?: string } | undefined;
    const ended = experiment.status === 'completed';
    const args = [experiment.id, environment.id];
    const control = (experiment as { experiment_rollout?: { feature_state_value?: { value?: string } } }).experiment_rollout
      ?.feature_state_value?.value;
    const labels: Record<string, string> = { control: control ? `control (${control})` : 'control' };
    const options = (experiment.feature as { multivariate_options?: { key?: string | null; string_value?: string | null }[] })
      .multivariate_options ?? feature.multivariate_options ?? [];
    for (const o of options) {
      if (o.key) labels[o.key] = o.string_value && o.string_value !== o.key ? `${o.key} (${o.string_value})` : o.key;
    }
    entry.panel.webview.html = experimentPanelHtml({
      experimentName: experiment.name,
      flagName: feature.name,
      environmentName: environment.name,
      status: experiment.status ?? 'unknown',
      hypothesis: experiment.hypothesis ?? undefined,
      metricName: info?.metric_name ?? 'metric',
      occurrence: (info?.aggregation ?? 'occurrence') === 'occurrence',
      labels,
      results,
      refreshLink: ended || getSettings().readOnly ? undefined : commandUri('flaglens.refreshExperimentResults', args),
      rollOutLink: ended || getSettings().readOnly ? undefined : commandUri('flaglens.rollOutWinner', args),
      cspSource: entry.panel.webview.cspSource,
    });
  }

  dispose(): void {
    for (const { panel } of this.panels.values()) panel.dispose();
    for (const d of this.disposables) d.dispose();
  }
}

// Status bar item: server and active environment, or a warning when the server is unreachable.

import * as vscode from 'vscode';
import { allExperiments } from '../features/experimentPanel';
import type { Session } from '../session';

export class StatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  /** "$(beaker) 1 experiment running": shown only while experiments run. */
  private readonly experiments: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly session: Session) {
    this.item = vscode.window.createStatusBarItem('flaglens.status', vscode.StatusBarAlignment.Left, 50);
    this.item.name = 'FlagLens';
    this.experiments = vscode.window.createStatusBarItem('flaglens.experiments', vscode.StatusBarAlignment.Left, 49);
    this.experiments.name = 'FlagLens Experiments';
    this.experiments.command = 'flaglens.showExperiments';
    this.disposables.push(
      this.item,
      this.experiments,
      session.cache.onDidChange(() => this.render()),
      session.onDidChangeEnvironment(() => this.render()),
    );
    this.render();
    this.item.show();
  }

  private render(): void {
    this.renderExperiments();
    const { cache } = this.session;
    const server = this.session.serverDisplayName;
    const env = this.session.activeEnvironment;
    const item = this.item;
    item.backgroundColor = undefined;

    if (!cache.connected || !server) {
      item.text = '$(flag) FlagLens';
      item.tooltip = 'FlagLens: not connected. Click to connect to a Flagsmith server.';
      item.command = 'flaglens.connect';
      return;
    }

    const where = env ? `${server} · ${env.name}` : server;
    switch (cache.status) {
      case 'loading':
        item.text = `$(sync~spin) ${where}`;
        item.tooltip = `FlagLens: loading flags from ${server}…`;
        item.command = 'flaglens.showOutput';
        break;
      case 'error': {
        item.text = `$(warning) ${where}`;
        item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
        const md = new vscode.MarkdownString(undefined, true);
        md.appendMarkdown(`**FlagLens can't refresh from ${server}**\n\n`);
        md.appendText(cache.lastError?.message ?? 'Unknown error');
        if (cache.hasData) {
          md.appendMarkdown(`\n\nShowing cached data from ${cache.lastUpdated?.toLocaleTimeString()}.`);
        }
        md.appendMarkdown('\n\nClick to retry.');
        item.tooltip = md;
        item.command = 'flaglens.refresh';
        break;
      }
      default: {
        item.text = `$(flag) ${where}`;
        const project = cache.project?.name ?? 'no project';
        item.tooltip = new vscode.MarkdownString(
          `**FlagLens** · ${server}\n\nProject: ${project}\n\nEnvironment: ${env?.name ?? '—'}\n\n` +
            `${cache.features.length} flag(s) · updated ${cache.lastUpdated?.toLocaleTimeString() ?? '—'}\n\n` +
            'Click to switch environment.',
        );
        item.command = 'flaglens.selectEnvironment';
      }
    }
  }

  private renderExperiments(): void {
    const running = this.session.cache.connected
      ? allExperiments(this.session).filter((f) => f.experiment.status === 'running')
      : [];
    if (!running.length) {
      this.experiments.hide();
      return;
    }
    this.experiments.text = `$(beaker) ${running.length} experiment${running.length === 1 ? '' : 's'} running`;
    this.experiments.tooltip = running.map((f) => `${f.experiment.name} (${f.feature.name}, ${f.environment.name})`).join('\n');
    this.experiments.show();
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}

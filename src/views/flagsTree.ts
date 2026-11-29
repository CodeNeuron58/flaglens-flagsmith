// Sidebar: project → environments → flags, each flag with an on/off icon and its value.

import * as vscode from 'vscode';
import type { Environment, Feature, FeatureState, Project } from '../api/types';
import { getSettings } from '../config';
import { formatValue } from '../format';
import type { WorkspaceReferences } from '../features/workspaceRefs';
import { workspaceHealth } from '../features/lifecycle';
import { healthSummary, type FlagHealth } from '../lifecycle/health';
import type { Session } from '../session';

export type FlagNode =
  | { kind: 'message'; label: string; icon?: string; command?: vscode.Command; tooltip?: string }
  | { kind: 'project'; project: Project }
  | { kind: 'environment'; environment: Environment }
  | { kind: 'flag'; feature: Feature; environment: Environment; state: FeatureState | undefined };

export class FlagsTreeProvider implements vscode.TreeDataProvider<FlagNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<FlagNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private readonly disposables: vscode.Disposable[] = [];
  /** Computed once per refresh, when the root is rebuilt, and reused by every flag row. */
  private healthSnapshot: FlagHealth | undefined;

  constructor(
    private readonly session: Session,
    private readonly refs?: WorkspaceReferences,
  ) {
    this.disposables.push(
      this.emitter,
      ...(refs ? [refs.onDidChange(() => this.emitter.fire(undefined))] : []),
      session.cache.onDidChange(() => this.emitter.fire(undefined)),
      session.onDidChangeEnvironment(() => this.emitter.fire(undefined)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('flaglens.readOnly')) this.emitter.fire(undefined);
      }),
    );
  }

  getChildren(node?: FlagNode): FlagNode[] {
    const { cache } = this.session;
    if (!node) {
      if (!cache.connected) return []; // the welcome view takes over
      if (!cache.hasData) {
        if (cache.status === 'error') {
          return [
            {
              kind: 'message',
              label: cache.lastError?.message ?? 'Could not load flags',
              icon: 'error',
              tooltip: 'Click to retry',
              command: { command: 'flaglens.refresh', title: 'Retry' },
            },
          ];
        }
        return [{ kind: 'message', label: 'Loading flags…', icon: 'sync~spin' }];
      }
      const nodes: FlagNode[] = [];
      if (cache.status === 'error') {
        nodes.push({
          kind: 'message',
          label: 'Offline: showing cached flags',
          icon: 'warning',
          tooltip: cache.lastError?.message,
          command: { command: 'flaglens.refresh', title: 'Retry' },
        });
      }
      if (!cache.project) {
        nodes.push({ kind: 'message', label: 'No projects in this organisation yet', icon: 'info' });
        return nodes;
      }
      nodes.push({ kind: 'project', project: cache.project });
      this.healthSnapshot = this.refs ? workspaceHealth(this.session, this.refs) : undefined;
      const health = this.healthSnapshot;
      if (health) {
        const problems = health.unused.length + health.missing.length;
        nodes.push({
          kind: 'message',
          label: `Flag health: ${healthSummary(health)}`,
          icon: problems ? 'pulse' : 'pass',
          tooltip: problems
            ? 'Unused: in Flagsmith but not referenced in this workspace. Missing: in code but not in Flagsmith. Click for details.'
            : 'Every flag in Flagsmith is used, and every key in your code exists.',
          command: { command: 'flaglens.showFlagHealth', title: 'Flag Health' },
        });
      }
      return nodes;
    }

    switch (node.kind) {
      case 'project':
        if (!cache.environments.length) {
          return [{ kind: 'message', label: 'No environments in this project', icon: 'info' }];
        }
        return cache.environments.map((environment) => ({ kind: 'environment', environment }));
      case 'environment':
        if (!cache.features.length) {
          return [
            {
              kind: 'message',
              label: getSettings().readOnly ? 'No flags yet' : 'No flags yet: create one',
              icon: getSettings().readOnly ? 'info' : 'add',
              command: getSettings().readOnly ? undefined : { command: 'flaglens.createFlag', title: 'Create Flag' },
            },
          ];
        }
        return cache.features.map((feature) => ({
          kind: 'flag',
          feature,
          environment: node.environment,
          state: cache.getState(feature.id, node.environment.id),
        }));
      default:
        return [];
    }
  }

  getTreeItem(node: FlagNode): vscode.TreeItem {
    switch (node.kind) {
      case 'message': {
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
        if (node.icon) item.iconPath = new vscode.ThemeIcon(node.icon);
        item.command = node.command;
        item.tooltip = node.tooltip;
        return item;
      }
      case 'project': {
        const item = new vscode.TreeItem(node.project.name, vscode.TreeItemCollapsibleState.Expanded);
        item.id = `project:${node.project.id}`;
        item.iconPath = new vscode.ThemeIcon('project');
        item.description = `${this.session.cache.features.length} flags`;
        item.contextValue = 'project';
        return item;
      }
      case 'environment': {
        const active = this.session.activeEnvironment?.id === node.environment.id;
        const item = new vscode.TreeItem(
          node.environment.name,
          active ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed,
        );
        item.id = `env:${node.environment.id}`;
        item.iconPath = new vscode.ThemeIcon('server-environment');
        const onCount = this.session.cache.features.filter(
          (f) => this.session.cache.getState(f.id, node.environment.id)?.enabled,
        ).length;
        item.description = `${onCount}/${this.session.cache.features.length} on${active ? ' · active' : ''}`;
        item.contextValue = 'environment';
        return item;
      }
      case 'flag':
        return this.flagItem(node);
    }
  }

  private flagItem(node: Extract<FlagNode, { kind: 'flag' }>): vscode.TreeItem {
    const { feature, environment, state } = node;
    const item = new vscode.TreeItem(feature.name, vscode.TreeItemCollapsibleState.None);
    item.id = `flag:${environment.id}:${feature.id}`;
    const on = state?.enabled === true;
    item.iconPath = state
      ? new vscode.ThemeIcon(
          on ? 'pass-filled' : 'circle-large-outline',
          new vscode.ThemeColor(on ? 'testing.iconPassed' : 'disabledForeground'),
        )
      : new vscode.ThemeIcon('question');
    const value = formatValue(state?.feature_state_value);
    const unused = this.healthSnapshot?.unused.includes(feature.name);
    item.description = [on ? 'on' : state ? 'off' : 'no state', value, unused ? 'unused' : '']
      .filter(Boolean)
      .join(' · ');
    item.contextValue = on ? 'flag.on' : 'flag.off';

    const md = new vscode.MarkdownString(undefined, true);
    md.appendMarkdown(`**${escapeMd(feature.name)}** in ${escapeMd(environment.name)}: `);
    md.appendMarkdown(on ? '$(pass-filled) on' : '$(circle-large-outline) off');
    if (value) md.appendMarkdown(`\n\nValue: \`${value.replace(/`/g, "'")}\``);
    if (feature.description) md.appendMarkdown(`\n\n${escapeMd(feature.description)}`);
    item.tooltip = md;
    return item;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}

export function escapeMd(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&');
}

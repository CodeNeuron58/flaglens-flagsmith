// Entry point: builds the session and registers every view, provider and command.

import * as vscode from 'vscode';
import { Credentials } from './config';
import { createFlag } from './features/createFlag';
import { FlagDiagnostics } from './features/diagnostics';
import { ALL_DOCUMENTS, FlagIndex } from './features/flagIndex';
import { FlagHoverProvider } from './features/hover';
import { FlagQuickFixProvider } from './features/quickfix';
import { Session } from './session';
import { FlagsTreeProvider, type FlagNode } from './views/flagsTree';
import { StatusBar } from './views/statusBar';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const log = vscode.window.createOutputChannel('FlagLens');
  const session = new Session(new Credentials(context), log);
  const tree = new FlagsTreeProvider(session);
  const treeView = vscode.window.createTreeView('flaglens.flags', {
    treeDataProvider: tree,
    showCollapseAll: true,
  });

  const index = new FlagIndex(log);

  const updateTreeDescription = () => {
    treeView.description = session.serverDisplayName;
  };

  context.subscriptions.push(
    log,
    session,
    tree,
    treeView,
    index,
    new StatusBar(session),
    new FlagDiagnostics(session, index),
    vscode.languages.registerHoverProvider(ALL_DOCUMENTS, new FlagHoverProvider(session, index)),
    vscode.languages.registerCodeActionsProvider(
      ALL_DOCUMENTS,
      new FlagQuickFixProvider(session),
      FlagQuickFixProvider.metadata,
    ),
    session.cache.onDidChange(updateTreeDescription),

    vscode.commands.registerCommand('flaglens.connect', () => session.connect()),
    vscode.commands.registerCommand('flaglens.signOut', () => session.signOut()),
    vscode.commands.registerCommand('flaglens.refresh', () => session.refresh()),
    vscode.commands.registerCommand('flaglens.selectEnvironment', () => session.selectEnvironment()),
    vscode.commands.registerCommand('flaglens.selectProject', () => session.selectProject()),
    vscode.commands.registerCommand('flaglens.showOutput', () => log.show()),
    vscode.commands.registerCommand('flaglens.createFlag', (name?: unknown) =>
      createFlag(session, typeof name === 'string' ? name : undefined),
    ),
    vscode.commands.registerCommand('flaglens.copyFlagName', async (node?: FlagNode) => {
      if (node?.kind !== 'flag') return;
      await vscode.env.clipboard.writeText(node.feature.name);
      vscode.window.setStatusBarMessage(`Copied "${node.feature.name}"`, 2000);
    }),
    vscode.commands.registerCommand('flaglens.openInDashboard', async (arg?: FlagNode | string) => {
      const feature =
        typeof arg === 'string' ? session.cache.getFeature(arg) : arg?.kind === 'flag' ? arg.feature : undefined;
      const env = typeof arg === 'object' && arg?.kind === 'flag' ? arg.environment : undefined;
      const link = session.dashboardLink(feature, env);
      if (!link) return session.promptConnect();
      await vscode.env.openExternal(vscode.Uri.parse(link));
    }),
  );

  log.appendLine('FlagLens activated.');
  await session.restore();
  updateTreeDescription();
}

export function deactivate(): void {}

// Entry point: builds the session and registers every view, provider and command.

import * as vscode from 'vscode';
import { Credentials, getSettings } from './config';
import { createFlag } from './features/createFlag';
import { FlagDiagnostics } from './features/diagnostics';
import { ALL_DOCUMENTS, FlagIndex } from './features/flagIndex';
import { FlagHoverProvider } from './features/hover';
import { cleanUpFlag, findReferences, FlagReferenceProvider, showFlagHealth } from './features/lifecycle';
import { WorkspaceReferences } from './features/workspaceRefs';
import { FlagCodeLensProvider } from './features/codeLens';
import { FlagQuickFixProvider } from './features/quickfix';
import { toggleFlag } from './features/toggle';
import { wrapSelectionInFlag } from './features/wrap';
import { wrapAsExperiment } from './features/wrapAb';
import { createMetric } from './features/metrics';
import { startExperiment } from './features/experiments';
import { ExperimentResults, refreshExperimentResults, rollOutWinner } from './features/experimentCard';
import { ExperimentPanels } from './features/experimentPanel';
import { Session } from './session';
import { FlagsTreeProvider, type FlagNode } from './views/flagsTree';
import { StatusBar } from './views/statusBar';

/** Only returned when VS Code runs the extension under test. */
export interface FlagLensTestApi {
  session: Session;
  tree: FlagsTreeProvider;
}

export async function activate(context: vscode.ExtensionContext): Promise<FlagLensTestApi | undefined> {
  const log = vscode.window.createOutputChannel('FlagLens');
  const session = new Session(new Credentials(context), log);
  const index = new FlagIndex(log);
  const refs = new WorkspaceReferences(index, log);
  const experimentResults = new ExperimentResults(session);
  const experimentPanels = new ExperimentPanels(session, experimentResults);
  const tree = new FlagsTreeProvider(session, refs);
  const treeView = vscode.window.createTreeView('flaglens.flags', {
    treeDataProvider: tree,
    showCollapseAll: true,
  });

  const codeLens = new FlagCodeLensProvider(session, index);

  const updateTreeDescription = () => {
    treeView.description = session.serverDisplayName;
  };

  context.subscriptions.push(
    log,
    session,
    tree,
    treeView,
    index,
    refs,
    new StatusBar(session),
    vscode.languages.registerReferenceProvider(ALL_DOCUMENTS, new FlagReferenceProvider(index, refs)),
    // Scan the workspace once flags have loaded, so the sidebar can show unused / missing flags.
    session.cache.onDidChange(() => {
      if (session.cache.hasData && !refs.ready) void refs.ensureScanned();
    }),
    new FlagDiagnostics(session, index),
    vscode.languages.registerHoverProvider(ALL_DOCUMENTS, new FlagHoverProvider(session, index, experimentResults)),
    vscode.languages.registerCodeActionsProvider(
      ALL_DOCUMENTS,
      new FlagQuickFixProvider(session),
      FlagQuickFixProvider.metadata,
    ),
    codeLens,
    vscode.languages.registerCodeLensProvider(ALL_DOCUMENTS, codeLens),
    session.cache.onDidChange(updateTreeDescription),

    vscode.commands.registerCommand('flaglens.toggleFlag', writeAction((arg?: unknown, env?: unknown) =>
      toggleFlag(session, index, arg, env),
    )),
    vscode.commands.registerCommand('flaglens.wrapSelection', writeAction(() => wrapSelectionInFlag(session, context))),
    vscode.commands.registerCommand('flaglens.createMetric', writeAction((event?: unknown) => createMetric(session, index, event))),
    experimentResults,
    experimentPanels,
    vscode.commands.registerCommand('flaglens.openExperiment', (id?: unknown, env?: unknown) => experimentPanels.open(id, env)),
    vscode.commands.registerCommand('flaglens.showExperiments', () => experimentPanels.pick()),
    vscode.commands.registerCommand('flaglens.refreshExperimentResults', writeAction((id?: unknown, env?: unknown) =>
      refreshExperimentResults(session, experimentResults, id, env),
    )),
    vscode.commands.registerCommand('flaglens.rollOutWinner', writeAction((id?: unknown, env?: unknown) =>
      rollOutWinner(session, experimentResults, id, env),
    )),
    vscode.commands.registerCommand('flaglens.startExperiment', writeAction((arg?: unknown) => startExperiment(session, index, arg))),
    vscode.commands.registerCommand('flaglens.wrapAsExperiment', writeAction(() => wrapAsExperiment(session, context))),

    vscode.commands.registerCommand('flaglens.findReferences', (arg?: unknown) => findReferences(session, index, refs, arg)),
    vscode.commands.registerCommand('flaglens.cleanUpFlag', (arg?: unknown, keep?: unknown) =>
      cleanUpFlag(session, index, refs, arg, keep),
    ),
    vscode.commands.registerCommand('flaglens.showFlagHealth', () => showFlagHealth(session, refs)),
    vscode.commands.registerCommand('flaglens.connect', () => session.connect()),
    vscode.commands.registerCommand('flaglens.signOut', () => session.signOut()),
    vscode.commands.registerCommand('flaglens.refresh', () => session.refresh()),
    vscode.commands.registerCommand('flaglens.selectEnvironment', () => session.selectEnvironment()),
    vscode.commands.registerCommand('flaglens.selectProject', () => session.selectProject()),
    vscode.commands.registerCommand('flaglens.showOutput', () => log.show()),
    vscode.commands.registerCommand('flaglens.createFlag', writeAction((name?: unknown) =>
      createFlag(session, typeof name === 'string' ? name : undefined),
    )),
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

  return context.extensionMode === vscode.ExtensionMode.Test ? { session, tree } : undefined;
}

/** Blocks a command that changes Flagsmith while `flaglens.readOnly` is on. */
function writeAction<A extends unknown[]>(run: (...args: A) => unknown): (...args: A) => unknown {
  return (...args: A) => {
    if (!getSettings().readOnly) return run(...args);
    void vscode.window
      .showInformationMessage(
        'FlagLens is read-only, so it won\'t change Flagsmith. Turn off "flaglens.readOnly" to allow it.',
        'Open Setting',
      )
      .then((choice) => {
        if (choice) void vscode.commands.executeCommand('workbench.action.openSettings', 'flaglens.readOnly');
      });
    return undefined;
  };
}

export function deactivate(): void {}

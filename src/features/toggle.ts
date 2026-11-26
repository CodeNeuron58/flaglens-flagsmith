// Toggle a flag in one environment from the editor. Always asks first; production-like
// environments ask twice.

import * as vscode from 'vscode';
import type { Environment, Feature } from '../api/types';
import { getSettings, isProductionName } from '../config';
import type { Session } from '../session';
import { errorMessage } from '../session';
import type { FlagNode } from '../views/flagsTree';
import type { FlagIndex } from './flagIndex';

/**
 * Arguments accepted:
 * - a sidebar flag node
 * - (flagName, environmentId?) from hovers and CodeLens
 * - nothing: uses the flag under the cursor, or asks
 */
export async function toggleFlag(session: Session, index: FlagIndex, arg?: unknown, envArg?: unknown): Promise<void> {
  const { cache } = session;
  const client = cache.currentClient;
  if (!client) return session.promptConnect();
  if (!cache.hasData) {
    vscode.window.showWarningMessage('FlagLens: flags are still loading. Try again in a moment.');
    return;
  }

  let feature: Feature | undefined;
  let environment: Environment | undefined;

  if (isFlagNode(arg)) {
    feature = cache.getFeature(arg.feature.name);
    environment = cache.getEnvironment(arg.environment.id);
  } else {
    const name = typeof arg === 'string' ? arg : flagUnderCursor(index);
    feature = name ? cache.getFeature(name) : undefined;
    if (name && !feature) {
      vscode.window.showWarningMessage(`FlagLens: "${name}" isn't a flag in ${cache.project?.name ?? 'this project'}.`);
      return;
    }
    feature ??= await pickFeature(session);
    if (typeof envArg === 'number') environment = cache.getEnvironment(envArg);
  }
  if (!feature) return;
  environment ??= await pickEnvironment(session, feature);
  if (!environment) return;

  const state = cache.getState(feature.id, environment.id);
  if (!state) {
    vscode.window.showWarningMessage(`FlagLens: "${feature.name}" has no state in ${environment.name} yet. Refresh and try again.`);
    return;
  }
  const enable = !state.enabled;
  const verb = enable ? 'Turn on' : 'Turn off';

  const first = await vscode.window.showWarningMessage(
    `${verb} "${feature.name}" in ${environment.name}?`,
    { modal: true, detail: `Everyone using the ${environment.name} environment gets this change straight away.` },
    verb,
  );
  if (first !== verb) return;

  if (isProductionName(environment.name, getSettings().productionPattern)) {
    const confirmLabel = `Yes, ${verb.toLowerCase()} in ${environment.name}`;
    const second = await vscode.window.showWarningMessage(
      `"${environment.name}" looks like a production environment.`,
      {
        modal: true,
        detail: `You're about to ${verb.toLowerCase()} "${feature.name}" for real users. Are you sure?`,
      },
      confirmLabel,
    );
    if (second !== confirmLabel) return;
  }

  // The dialogs above wait for the user; the connection may have changed meanwhile.
  if (cache.currentClient !== client) {
    vscode.window.showWarningMessage(`FlagLens: the Flagsmith connection changed, so "${feature.name}" was not changed.`);
    return;
  }

  try {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `${verb === 'Turn on' ? 'Turning on' : 'Turning off'} "${feature.name}" in ${environment.name}…` },
      () => client.setFeatureEnabled(environment, state, enable),
    );
  } catch (err) {
    session.log.appendLine(`Toggle "${feature.name}" in ${environment.name} failed: ${errorMessage(err)}`);
    vscode.window.showErrorMessage(`FlagLens: couldn't change "${feature.name}". ${errorMessage(err)}`);
    return;
  }

  session.log.appendLine(`"${feature.name}" turned ${enable ? 'on' : 'off'} in ${environment.name}.`);
  cache.applyEnabled(feature.id, environment.id, enable);
  vscode.window.setStatusBarMessage(`$(check) "${feature.name}" is now ${enable ? 'on' : 'off'} in ${environment.name}`, 4000);
  void session.refresh({ silent: true });
}

function isFlagNode(value: unknown): value is Extract<FlagNode, { kind: 'flag' }> {
  return typeof value === 'object' && value !== null && (value as FlagNode).kind === 'flag';
}

function flagUnderCursor(index: FlagIndex): string | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return undefined;
  return index.referenceAt(editor.document, editor.selection.active)?.key;
}

async function pickFeature(session: Session): Promise<Feature | undefined> {
  const picked = await vscode.window.showQuickPick(
    session.cache.features.map((f) => ({ label: f.name, description: f.description ?? undefined, feature: f })),
    { title: 'FlagLens: Toggle which flag?', matchOnDescription: true },
  );
  return picked?.feature;
}

async function pickEnvironment(session: Session, feature: Feature): Promise<Environment | undefined> {
  const { cache } = session;
  const active = session.activeEnvironment;
  const items = cache.statesForFeature(feature.id).map(({ environment, state }) => ({
    label: `${state?.enabled ? '$(pass-filled)' : '$(circle-large-outline)'} ${environment.name}`,
    description: state ? `currently ${state.enabled ? 'on' : 'off'}${environment.id === active?.id ? ' · active' : ''}` : 'no state',
    environment,
  }));
  const picked = await vscode.window.showQuickPick(items, { title: `FlagLens: Toggle "${feature.name}" in which environment?` });
  return picked?.environment;
}

// "Create flag" — used by the sidebar, the quick fix and wrap-in-flag.

import * as vscode from 'vscode';
import type { CreateFeatureInput, Feature } from '../api/types';
import type { Session } from '../session';
import { errorMessage } from '../session';

/** Flag names FlagLens can detect in code; also a sensible naming rule. */
export const FLAG_NAME_RE = /^[A-Za-z0-9_.-]+$/;

export function validateFlagName(name: string): string | undefined {
  const trimmed = name.trim();
  if (!trimmed) return 'Enter a flag name';
  if (trimmed.length > 150) return 'Keep flag names under 150 characters';
  if (!FLAG_NAME_RE.test(trimmed)) return 'Use letters, numbers, underscores, dots and hyphens only';
  return undefined;
}

export async function promptFlagName(session: Session, initial = '', title = 'FlagLens: New Flag'): Promise<string | undefined> {
  const name = await vscode.window.showInputBox({
    title,
    prompt: 'Flag name. It is created switched off in every environment.',
    value: initial,
    validateInput: (v) =>
      validateFlagName(v) ?? (session.cache.hasFeature(v.trim()) ? `"${v.trim()}" already exists` : undefined),
  });
  return name?.trim();
}

/**
 * Creates a flag (off by default) in the current project and refreshes the cache.
 * Returns the new feature, or undefined if cancelled or failed (errors are shown).
 */
export async function createFlag(
  session: Session,
  name?: string,
  options: { quiet?: boolean; extra?: Omit<CreateFeatureInput, 'name'> } = {},
): Promise<Feature | undefined> {
  const { cache } = session;
  const client = cache.currentClient;
  if (!client) {
    await session.promptConnect();
    return undefined;
  }
  const project = cache.project;
  if (!project) {
    vscode.window.showWarningMessage('FlagLens: there is no project to create the flag in.');
    return undefined;
  }
  const flagName = name?.trim() || (await promptFlagName(session));
  if (!flagName) return undefined;
  const invalid = validateFlagName(flagName);
  if (invalid) {
    vscode.window.showErrorMessage(`FlagLens: can't create "${flagName}": ${invalid}.`);
    return undefined;
  }
  if (cache.hasFeature(flagName)) {
    vscode.window.showInformationMessage(`FlagLens: "${flagName}" already exists in ${project.name}.`);
    return cache.getFeature(flagName);
  }

  // The name prompt waits for the user; the connection or project may have changed meanwhile.
  if (cache.currentClient !== client || cache.project?.id !== project.id) {
    vscode.window.showWarningMessage(`FlagLens: the Flagsmith connection changed, so "${flagName}" was not created.`);
    return undefined;
  }

  let feature: Feature;
  try {
    feature = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Creating flag "${flagName}"…` },
      () => client.createFeature(project.id, { default_enabled: false, ...options.extra, name: flagName }),
    );
  } catch (err) {
    session.log.appendLine(`Create flag "${flagName}" failed: ${errorMessage(err)}`);
    vscode.window.showErrorMessage(`FlagLens: couldn't create "${flagName}". ${errorMessage(err)}`);
    return undefined;
  }
  session.log.appendLine(`Created flag "${flagName}" (id ${feature.id}) in project ${project.name}.`);
  await session.refresh({ silent: true });

  if (!options.quiet) {
    const link = session.dashboardLink(feature);
    void vscode.window
      .showInformationMessage(
        `FlagLens: created "${flagName}" in ${project.name}, off in every environment.`,
        ...(link ? ['Open in Flagsmith'] : []),
      )
      .then((choice) => {
        if (choice && link) void vscode.env.openExternal(vscode.Uri.parse(link));
      });
  }
  return cache.getFeature(flagName) ?? feature;
}

// Toggle Wars round 02, "Pick a metric": create a Flagsmith experiment metric straight from a
// trackEvent('…') call in the code, so the event and the metric can't drift apart.

import * as vscode from 'vscode';
import type { Environment } from '../api/types';
import { errorMessage, type Session } from '../session';
import type { FlagIndex } from './flagIndex';

export async function createMetric(session: Session, index: FlagIndex, arg?: unknown): Promise<void> {
  const { cache } = session;
  const client = cache.currentClient;
  if (!client) return session.promptConnect();
  if (!cache.environments.length) {
    vscode.window.showWarningMessage('FlagLens: this project has no environments to add a metric to.');
    return;
  }

  const editor = vscode.window.activeTextEditor;
  const underCursor = editor ? index.eventAt(editor.document, editor.selection.active)?.key : undefined;
  const event = await vscode.window.showInputBox({
    title: 'FlagLens: Create Metric (1/3): event',
    prompt: 'The event your code sends with trackEvent. Flagsmith matches it exactly, including letter case.',
    value: typeof arg === 'string' ? arg : underCursor ?? '',
    validateInput: (v) => (/^[A-Za-z0-9_.:-]+$/.test(v.trim()) && !v.trim().startsWith('$') ? undefined : 'Use letters, numbers and _ . : -'),
  });
  if (!event) return;
  const eventName = event.trim();

  const name = await vscode.window.showInputBox({
    title: 'FlagLens: Create Metric (2/3): name',
    prompt: 'How the metric appears in Flagsmith experiments',
    value: humanise(eventName),
    validateInput: (v) => (v.trim() ? undefined : 'A name is required'),
  });
  if (!name) return;

  const direction = await vscode.window.showQuickPick(
    [
      { label: '$(arrow-up) More is better', description: 'e.g. purchases, sign-ups', value: 'up' as const },
      { label: '$(arrow-down) Less is better', description: 'e.g. errors, cancellations', value: 'down' as const },
    ],
    { title: `FlagLens: Create Metric (3/3): is more "${eventName}" good?` },
  );
  if (!direction) return;

  // Metrics belong to an environment; default to the active one.
  const active = session.activeEnvironment;
  const picked = await vscode.window.showQuickPick(
    cache.environments.map((environment) => ({
      label: environment.name,
      description: cache.metricsFor(environment.id).some((m) => m.definition?.event === eventName)
        ? 'already has a metric for this event'
        : undefined,
      picked: environment.id === active?.id,
      environment,
    })),
    { title: `FlagLens: Create "${name.trim()}" in which environments?`, canPickMany: true },
  );
  if (!picked?.length) return;
  if (cache.currentClient !== client) {
    vscode.window.showWarningMessage('FlagLens: the Flagsmith connection changed, so no metric was created.');
    return;
  }

  const created: Environment[] = [];
  for (const { environment } of picked) {
    try {
      const metric = await client.createMetric(environment.api_key, {
        name: name.trim(),
        event: eventName,
        aggregation: 'occurrence',
        direction: direction.value,
      });
      cache.addMetric(environment.id, metric);
      created.push(environment);
    } catch (err) {
      session.log.appendLine(`Create metric "${name.trim()}" in ${environment.name} failed: ${errorMessage(err)}`);
      const hint =
        (err as { kind?: string }).kind === 'notFound'
          ? ' Experimentation may not be enabled on this server (EXPERIMENTATION_ENABLED=true).'
          : '';
      vscode.window.showErrorMessage(
        `FlagLens: couldn't create the metric in ${environment.name}. ${errorMessage(err)}${hint}`,
      );
    }
  }
  if (created.length) {
    session.log.appendLine(`Created metric "${name.trim()}" for event "${eventName}" in ${created.map((e) => e.name).join(', ')}.`);
    vscode.window.showInformationMessage(
      `FlagLens: metric "${name.trim()}" now counts "${eventName}" in ${created.map((e) => e.name).join(', ')}.`,
    );
  }
}

/** "add_to_cart" -> "Add to cart" */
export function humanise(event: string): string {
  const words = event.replace(/[_.:-]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : event;
}

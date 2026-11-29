// Toggle Wars round 04, "Ship the winner": the experiment card in a flag's hover (results per
// variant, chance to beat control, lift) plus Refresh Results and Roll Out Winner.

import * as vscode from 'vscode';
import type { Environment, Experiment, Feature } from '../api/types';
import { getSettings, isProductionName } from '../config';
import { parseResults, percent, signedPercent, verdict, type ParsedResults, type VariantResult } from '../lifecycle/results';
import { errorMessage, type Session } from '../session';
import { escapeMd } from '../views/flagsTree';

const RESULTS_TTL_MS = 30_000;

/** Results fetched on demand when a hover opens, cached briefly per experiment. */
export class ExperimentResults implements vscode.Disposable {
  private readonly cache = new Map<number, { at: number; results: ParsedResults | undefined }>();
  private readonly emitter = new vscode.EventEmitter<void>();
  /** One request per experiment at a time, shared by every hover and panel asking. */
  private readonly inflight = new Map<number, Promise<ParsedResults | undefined>>();
  /** Fires when fresh results arrive. */
  readonly onDidUpdate = this.emitter.event;

  constructor(private readonly session: Session) {}

  async get(environment: Environment, experiment: Experiment, force = false): Promise<ParsedResults | undefined> {
    const hit = this.cache.get(experiment.id);
    if (!force && hit && Date.now() - hit.at < RESULTS_TTL_MS) return hit.results;
    const client = this.session.cache.currentClient;
    if (!client) return undefined;
    const pending = this.inflight.get(experiment.id);
    if (pending) return pending;
    const run = (async () => {
      try {
        const results = parseResults(await client.getExperimentResults(environment.api_key, experiment.id));
        const changed = JSON.stringify(hit?.results) !== JSON.stringify(results);
        this.cache.set(experiment.id, { at: Date.now(), results });
        if (changed) this.emitter.fire();
        return results;
      } catch (err) {
        this.session.log.appendLine(`Experiment results for "${experiment.name}" failed: ${errorMessage(err)}`);
        return hit?.results;
      } finally {
        this.inflight.delete(experiment.id);
      }
    })();
    this.inflight.set(experiment.id, run);
    return run;
  }

  forget(experimentId: number): void {
    this.cache.delete(experimentId);
  }

  dispose(): void {
    this.emitter.dispose();
  }
}

interface ExperimentMetricInfo {
  metric_name?: string;
  aggregation?: string;
  expected_direction?: string;
}

function metricInfo(experiment: Experiment): ExperimentMetricInfo | undefined {
  return (experiment.metrics?.[0] as ExperimentMetricInfo | undefined) ?? undefined;
}

type ExperimentFeature = { multivariate_options?: { id: number; key?: string | null; string_value?: string | null }[] };

function optionLabel(experiment: Experiment, feature: Feature, key: string): string {
  if (key === 'control') {
    const control = (experiment as { experiment_rollout?: { feature_state_value?: { value?: string } } }).experiment_rollout
      ?.feature_state_value?.value;
    return control ? `control (${control})` : 'control';
  }
  const options = (experiment.feature as ExperimentFeature).multivariate_options ?? feature.multivariate_options ?? [];
  const option = options.find((o) => o.key === key);
  return option?.string_value && option.string_value !== key ? `${key} (${option.string_value})` : key;
}

/** Appends the experiment section to a flag hover. Returns the commands it links to. */
export async function appendExperimentCard(
  md: vscode.MarkdownString,
  session: Session,
  feature: Feature,
  store: ExperimentResults,
  commandLink: (command: string, args?: unknown[]) => string,
): Promise<void> {
  const { cache } = session;
  const found = cache.experimentsForFeature(feature.id);
  if (!found.length) return;
  const active = session.activeEnvironment;
  // Prefer a running experiment in the active environment, then any running one, then the latest.
  const pick =
    found.find((f) => f.environment.id === active?.id && f.experiment.status === 'running') ??
    found.find((f) => f.experiment.status === 'running') ??
    found[0];
  const { experiment, environment } = pick;
  const info = metricInfo(experiment);
  const status = experiment.status ?? 'unknown';

  md.appendMarkdown('\n\n---\n\n');
  md.appendMarkdown(`$(beaker) **Experiment: ${escapeMd(experiment.name)}** · ${escapeMd(status)} in ${escapeMd(environment.name)}\n\n`);
  if (experiment.hypothesis) md.appendMarkdown(`_${escapeMd(experiment.hypothesis)}_\n\n`);

  if (status === 'created') {
    md.appendMarkdown('Not started yet.\n\n');
    return;
  }

  const results = await store.get(environment, experiment);
  const metric = results?.metrics[0];
  const occurrence = (info?.aggregation ?? 'occurrence') === 'occurrence';
  const metricName = info?.metric_name ?? 'metric';
  const asOf = results?.asOf ? ` · as of ${new Date(results.asOf).toLocaleTimeString()}` : '';
  md.appendMarkdown(
    `Metric: **${escapeMd(metricName)}**${info?.expected_direction ? ` (should ${escapeMd(info.expected_direction.replace('_', ' '))})` : ''}${asOf}\n\n`,
  );

  if (metric?.control) {
    const rateHeader = occurrence ? 'Converted' : 'Mean';
    md.appendMarkdown(`| Variant | Users | ${rateHeader} | Lift | 95% interval | Chance to beat control |\n|---|---|---|---|---|---|\n`);
    const row = (v: VariantResult, isControl: boolean) => {
      const value = occurrence ? `${v.total} (${percent(v.mean, 1)})` : v.mean.toFixed(2);
      const lift = isControl ? '' : signedPercent(v.lift);
      const chance = isControl ? '' : percent(v.chanceToWin);
      const ci = isControl || v.ciLow === undefined ? '' : `${signedPercent(v.ciLow)} to ${signedPercent(v.ciHigh)}`;
      md.appendMarkdown(`| ${escapeMd(optionLabel(experiment, feature, v.key))} | ${v.users} | ${value} | ${lift} | ${ci} | ${chance} |\n`);
    };
    row(metric.control, true);
    for (const v of metric.variants) row(v, false);
    md.appendMarkdown('\n');
  }

  const v = verdict(results, metric, occurrence);
  const ended = status === 'completed';
  switch (v.kind) {
    case 'none':
      md.appendMarkdown('No results yet. Refresh to compute them.\n\n');
      break;
    case 'error':
      md.appendMarkdown('$(error) Flagsmith couldn\'t compute results. Check the warehouse connection in the dashboard.\n\n');
      break;
    case 'collecting':
      md.appendMarkdown(
        `$(watch) **Collecting data**: ${v.users} of ${v.needed} users in the smallest group` +
          (occurrence ? ', and at least 5 conversions each' : '') +
          '. Too early to call.\n\n',
      );
      break;
    case 'mismatch':
      md.appendMarkdown('$(warning) **Sample ratio mismatch**: the traffic split doesn\'t match the configured one. Don\'t act on these results.\n\n');
      break;
    case 'winner':
      md.appendMarkdown(
        `$(pass-filled) **${escapeMd(optionLabel(experiment, feature, v.variant.key))} wins**: ${percent(v.variant.chanceToWin)} chance to beat control, ${signedPercent(v.variant.lift)} lift.\n\n`,
      );
      break;
    case 'no-winner':
      md.appendMarkdown(
        v.best
          ? `No clear winner yet: best is ${escapeMd(optionLabel(experiment, feature, v.best.key))} at ${percent(v.best.chanceToWin)} (needs 95%).\n\n`
          : 'No clear winner yet.\n\n',
      );
      break;
  }

  const args = [experiment.id, environment.id];
  const links: string[] = [`[$(graph) Open panel](${commandLink('flaglens.openExperiment', args)})`];
  if (!ended && !getSettings().readOnly) {
    links.push(`[$(refresh) Refresh results](${commandLink('flaglens.refreshExperimentResults', args)})`);
  }
  if (!ended && !getSettings().readOnly) {
    links.push(`[$(rocket) ${v.kind === 'winner' ? 'Roll out the winner…' : 'End experiment…'}](${commandLink('flaglens.rollOutWinner', args)})`);
  }
  if (ended) md.appendMarkdown('_Completed: results are final._\n\n');
  if (links.length) md.appendMarkdown(links.join(' · '));
}

function findExperiment(session: Session, experimentId: unknown, environmentId: unknown) {
  const env = session.cache.environments.find((e) => e.id === environmentId);
  if (!env) return undefined;
  for (const feature of session.cache.features) {
    const hit = session.cache
      .experimentsForFeature(feature.id)
      .find((f) => f.experiment.id === experimentId && f.environment.id === env.id);
    if (hit) return { ...hit, feature };
  }
  return undefined;
}

export async function refreshExperimentResults(
  session: Session,
  store: ExperimentResults,
  experimentId?: unknown,
  environmentId?: unknown,
): Promise<void> {
  const found = findExperiment(session, experimentId, environmentId);
  const client = session.cache.currentClient;
  if (!found || !client) {
    vscode.window.showWarningMessage('FlagLens: that experiment is no longer available. Refresh the flags and try again.');
    return;
  }
  const { experiment, environment } = found;
  try {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Refreshing results for "${experiment.name}"…` },
      async () => {
        await client.refreshExperimentResults(environment.api_key, experiment.id);
        // Flagsmith computes in the background; give it a moment before reading.
        await new Promise((r) => setTimeout(r, 2500));
        await store.get(environment, experiment, true);
      },
    );
  } catch (err) {
    const throttled = (err as { status?: number }).status === 429;
    vscode.window.showWarningMessage(
      throttled
        ? 'FlagLens: Flagsmith refreshes results at most once every 5 minutes. Showing the latest results.'
        : `FlagLens: couldn't refresh the results. ${errorMessage(err)}`,
    );
    // Throttled: the cached results are still the latest, so keep them.
    if (!throttled) store.forget(experiment.id);
    return;
  }
  vscode.window.setStatusBarMessage(`$(beaker) Results for "${experiment.name}" refreshed. Hover the flag to see them.`, 5000);
}

export async function rollOutWinner(
  session: Session,
  store: ExperimentResults,
  experimentId?: unknown,
  environmentId?: unknown,
): Promise<void> {
  const found = findExperiment(session, experimentId, environmentId);
  const client = session.cache.currentClient;
  if (!found || !client) {
    vscode.window.showWarningMessage('FlagLens: that experiment is no longer available. Refresh the flags and try again.');
    return;
  }
  const { experiment, environment, feature } = found;
  const results = await store.get(environment, experiment);
  const metric = results?.metrics[0];
  const v = verdict(results, metric, (metricInfo(experiment)?.aggregation ?? 'occurrence') === 'occurrence');
  const winnerKey = v.kind === 'winner' ? v.variant.key : undefined;
  const options = (experiment.feature as ExperimentFeature).multivariate_options ?? feature.multivariate_options ?? [];

  type Choice = vscode.QuickPickItem & { decision: 'control' | 'variant' | 'disable'; optionId?: number; label: string };
  const variantItems: Choice[] = options
    .filter((o) => o.key)
    .map((o) => {
      const stats = metric?.variants.find((x) => x.key === o.key);
      return {
        label: `${o.key === winnerKey ? '$(star-full) ' : ''}Roll out ${o.key}`,
        description: stats ? `${percent(stats.chanceToWin)} chance to beat control · ${signedPercent(stats.lift)} lift` : undefined,
        decision: 'variant' as const,
        optionId: o.id,
      };
    });
  const items: Choice[] = [
    ...variantItems.sort((a, b) => Number(b.label.includes('star-full')) - Number(a.label.includes('star-full'))),
    { label: 'Keep the control', description: 'everyone gets the original version', decision: 'control' },
    { label: 'Turn the flag off', description: 'end the experiment and disable the flag', decision: 'disable' },
  ];
  const picked = await vscode.window.showQuickPick(items, {
    title: `FlagLens: End "${experiment.name}" in ${environment.name}: what should "${feature.name}" serve now?`,
    placeHolder:
      v.kind === 'winner'
        ? 'The starred variation reached 95% chance to beat control'
        : v.kind === 'mismatch'
          ? 'Warning: the traffic split looks wrong, so these results may be misleading'
          : 'No variation has reached 95% chance to beat control yet',
  });
  if (!picked) return;

  const what = picked.decision === 'variant' ? picked.label.replace('$(star-full) ', '').replace('Roll out ', '') : picked.decision === 'control' ? 'the control' : 'nothing (flag off)';
  const confirm = 'End Experiment';
  const answer = await vscode.window.showWarningMessage(
    `End "${experiment.name}" and serve ${what} in ${environment.name}?`,
    {
      modal: true,
      detail:
        'Your choice becomes the flag\'s value in this environment, the results freeze as final and the flag unlocks. ' +
        'An ended experiment can\'t be restarted.',
    },
    confirm,
  );
  if (answer !== confirm) return;
  if (isProductionName(environment.name, getSettings().productionPattern)) {
    const sure = `Yes, end it in ${environment.name}`;
    const again = await vscode.window.showWarningMessage(
      `"${environment.name}" looks like a production environment.`,
      { modal: true, detail: `Every user will get ${what} for "${feature.name}". Are you sure?` },
      sure,
    );
    if (again !== sure) return;
  }
  if (session.cache.currentClient !== client) {
    vscode.window.showWarningMessage('FlagLens: the Flagsmith connection changed, so the experiment was not ended.');
    return;
  }
  try {
    await client.completeExperiment(environment.api_key, experiment.id, picked.decision, picked.optionId);
  } catch (err) {
    session.log.appendLine(`End experiment "${experiment.name}" failed: ${errorMessage(err)}`);
    vscode.window.showErrorMessage(`FlagLens: couldn't end the experiment. ${errorMessage(err)}`);
    return;
  }
  store.forget(experiment.id);
  session.log.appendLine(`Ended experiment "${experiment.name}" in ${environment.name}: serving ${what}.`);
  await session.refresh({ silent: true });
  // The experiment is over, so its A/B checks can go: keep the code for what's now served.
  const servedValue =
    picked.decision === 'variant'
      ? String(options.find((o) => o.id === picked.optionId)?.string_value ?? '')
      : picked.decision === 'control'
        ? String((experiment as { experiment_rollout?: { feature_state_value?: { value?: string } } }).experiment_rollout?.feature_state_value?.value ?? 'control')
        : undefined;
  // The code is shared by every environment, so only offer to remove the A/B checks once no
  // other environment is still running an experiment on this flag.
  const stillRunning = session.cache
    .experimentsForFeature(feature.id)
    .filter((f) => f.experiment.status === 'running' && f.environment.id !== environment.id)
    .map((f) => f.environment.name);
  const choice = await vscode.window.showInformationMessage(
    `FlagLens: "${experiment.name}" ended. "${feature.name}" now serves ${what} in ${environment.name}.` +
      (stillRunning.length ? ` Its code stays, because experiments still run in ${stillRunning.join(', ')}.` : ''),
    ...(servedValue && !stillRunning.length ? ['Clean Up the Code…'] : []),
  );
  if (choice && servedValue) {
    await vscode.commands.executeCommand('flaglens.cleanUpFlag', feature.name, { value: servedValue });
  }
}

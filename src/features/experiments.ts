// Toggle Wars rounds 02 and 03 in one wizard: "Start Experiment" picks the flag, the metric
// (round 02) and how the traffic is split (round 03), then creates and starts the experiment.

import * as vscode from 'vscode';
import type { Environment, Feature } from '../api/types';
import { getSettings, isProductionName } from '../config';
import { equalSplit } from '../lifecycle/split';
import { errorMessage, type Session } from '../session';
import type { FlagIndex } from './flagIndex';

export async function startExperiment(session: Session, index: FlagIndex, arg?: unknown): Promise<void> {
  const { cache } = session;
  const client = cache.currentClient;
  if (!client) return session.promptConnect();
  if (!cache.hasData) {
    vscode.window.showWarningMessage('FlagLens: flags are still loading. Try again in a moment.');
    return;
  }

  // 1. The flag: must be multivariate (the versions to compare).
  const feature = await pickFeature(session, index, arg);
  if (!feature) return;
  const options = feature.multivariate_options ?? [];
  if (!options.length) {
    const choice = await vscode.window.showWarningMessage(
      `FlagLens: "${feature.name}" has no variations. An experiment compares versions of a multivariate flag.`,
      'Wrap as A/B Test…',
    );
    if (choice) void vscode.commands.executeCommand('flaglens.wrapAsExperiment');
    return;
  }

  // 2. The environment.
  const environment = await pickEnvironment(session, feature);
  if (!environment) return;

  // 3. Round 02: pick a metric.
  const metric = await pickMetric(session, environment);
  if (!metric) return;

  const direction = await vscode.window.showQuickPick(
    [
      { label: '$(arrow-up) Increase', description: `the variation should raise "${metric.name}"`, value: 'increase' as const },
      { label: '$(arrow-down) Decrease', description: `the variation should lower "${metric.name}"`, value: 'decrease' as const },
    ],
    { title: `FlagLens: Start Experiment: what should "${feature.name}" do to "${metric.name}"?` },
  );
  if (!direction) return;

  // 4. Round 03: split the traffic.
  const rolloutText = await vscode.window.showInputBox({
    title: 'FlagLens: Start Experiment: rollout',
    prompt: 'How many users join the experiment, in percent. The rest keep the control.',
    value: '100',
    validateInput: (v) => (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 100 ? undefined : 'A whole number from 1 to 100'),
  });
  if (!rolloutText) return;

  const { control, each } = equalSplit(options.length);
  const optionLabel = (o: (typeof options)[number]) => String(o.key ?? o.string_value ?? o.integer_value ?? o.boolean_value ?? `option ${o.id}`);
  const splitChoice = await vscode.window.showQuickPick(
    [
      {
        label: 'Equal split',
        description: `control ${control}% · ${options.map((o) => `${optionLabel(o)} ${each}%`).join(' · ')}`,
        custom: false,
      },
      { label: 'Custom split…', description: 'set each variation\'s share; the control gets the rest', custom: true },
    ],
    { title: 'FlagLens: Start Experiment: how should participants be split?' },
  );
  if (!splitChoice) return;
  let allocations = options.map((o) => ({ optionId: o.id, percentage: each, label: optionLabel(o) }));
  if (splitChoice.custom) {
    const custom: typeof allocations = [];
    let remaining = 100;
    for (const o of options) {
      const text = await vscode.window.showInputBox({
        title: `FlagLens: Start Experiment: share for "${optionLabel(o)}"`,
        prompt: `Percent of participants who get "${optionLabel(o)}". ${remaining}% left; the control gets whatever remains.`,
        value: String(Math.min(each, remaining)),
        validateInput: (v) => (/^\d+$/.test(v) && Number(v) <= remaining ? undefined : `A whole number from 0 to ${remaining}`),
      });
      if (text === undefined) return;
      remaining -= Number(text);
      custom.push({ optionId: o.id, percentage: Number(text), label: optionLabel(o) });
    }
    allocations = custom;
  }
  const controlShare = 100 - allocations.reduce((sum, a) => sum + a.percentage, 0);

  // 5. Name and hypothesis.
  const name = await vscode.window.showInputBox({
    title: 'FlagLens: Start Experiment: name',
    value: `${feature.name} test`,
    validateInput: (v) => (v.trim() ? undefined : 'A name is required'),
  });
  if (!name) return;
  const hypothesis = await vscode.window.showInputBox({
    title: 'FlagLens: Start Experiment: hypothesis',
    prompt: 'What you expect to happen, and why',
    value: `Changing "${feature.name}" will ${direction.value} ${metric.name}.`,
  });
  if (hypothesis === undefined) return;

  // 6. Review: starting locks the flag, so be explicit.
  const splitText = [`control ${controlShare}%`, ...allocations.map((a) => `${a.label} ${a.percentage}%`)].join(', ');
  const confirm = `Start in ${environment.name}`;
  const answer = await vscode.window.showWarningMessage(
    `Start "${name.trim()}" in ${environment.name}?`,
    {
      modal: true,
      detail:
        `Flag: ${feature.name}\nMetric: ${metric.name} (should ${direction.value})\n` +
        `Rollout: ${rolloutText}% of users\nSplit: ${splitText}\n\n` +
        'Starting locks the flag\'s configuration and variations until the experiment ends.',
    },
    confirm,
  );
  if (answer !== confirm) return;
  if (isProductionName(environment.name, getSettings().productionPattern)) {
    const sure = `Yes, start in ${environment.name}`;
    const again = await vscode.window.showWarningMessage(
      `"${environment.name}" looks like a production environment.`,
      { modal: true, detail: `Real users will start seeing the variations of "${feature.name}". Are you sure?` },
      sure,
    );
    if (again !== sure) return;
  }
  if (cache.currentClient !== client) {
    vscode.window.showWarningMessage('FlagLens: the Flagsmith connection changed, so no experiment was started.');
    return;
  }

  const state = cache.getState(feature.id, environment.id);
  try {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Starting "${name.trim()}" in ${environment.name}…` },
      async () => {
        const experiment = await client.createExperiment(environment.api_key, {
          feature: feature.id,
          name: name.trim(),
          hypothesis: hypothesis.trim(),
          metric: metric.id,
          expectedDirection: direction.value,
          rolloutPercentage: Number(rolloutText),
          controlValue: state?.feature_state_value ?? 'control',
          allocations,
        });
        await client.startExperiment(environment.api_key, experiment.id);
      },
    );
  } catch (err) {
    session.log.appendLine(`Start experiment on "${feature.name}" in ${environment.name} failed: ${errorMessage(err)}`);
    vscode.window.showErrorMessage(`FlagLens: couldn't start the experiment. ${errorMessage(err)}`);
    return;
  }
  session.log.appendLine(`Started experiment "${name.trim()}" on "${feature.name}" in ${environment.name} (${splitText}).`);
  vscode.window.showInformationMessage(
    `FlagLens: "${name.trim()}" is running in ${environment.name}. Hover "${feature.name}" to follow the results.`,
  );
  await session.refresh({ silent: true });
}

async function pickFeature(session: Session, index: FlagIndex, arg: unknown): Promise<Feature | undefined> {
  const { cache } = session;
  if (typeof arg === 'string') return cache.getFeature(arg);
  const editor = vscode.window.activeTextEditor;
  const key = editor ? index.referenceAt(editor.document, editor.selection.active)?.key : undefined;
  const underCursor = key ? cache.getFeature(key) : undefined;
  if (underCursor) return underCursor;
  const multivariate = cache.features.filter((f) => (f.multivariate_options?.length ?? 0) > 0);
  const picked = await vscode.window.showQuickPick(
    multivariate.map((f) => ({
      label: f.name,
      description: `${f.multivariate_options!.length} variation(s)`,
      detail: f.description ?? undefined,
      feature: f,
    })),
    {
      title: 'FlagLens: Start Experiment: which flag?',
      placeHolder: multivariate.length ? 'Multivariate flags hold the versions to compare' : 'No multivariate flags yet: use Wrap as A/B Test first',
    },
  );
  return picked?.feature;
}

async function pickEnvironment(session: Session, feature: Feature): Promise<Environment | undefined> {
  const { cache } = session;
  const active = session.activeEnvironment;
  const running = new Set(
    cache
      .experimentsForFeature(feature.id)
      .filter(({ experiment }) => /run/i.test(experiment.status ?? ''))
      .map(({ environment }) => environment.id),
  );
  const items = [...cache.environments]
    .sort((a, b) => Number(b.id === active?.id) - Number(a.id === active?.id))
    .map((environment) => ({
      label: environment.name,
      description: running.has(environment.id)
        ? 'already running an experiment on this flag'
        : environment.id === active?.id
          ? 'active'
          : undefined,
      environment,
    }));
  const picked = await vscode.window.showQuickPick(items, { title: `FlagLens: Start Experiment: run "${feature.name}" in which environment?` });
  return picked?.environment;
}

async function pickMetric(session: Session, environment: Environment): Promise<{ id: number; name: string } | undefined> {
  const { cache } = session;
  const metrics = cache.metricsFor(environment.id);
  const NEW = '$(add) Create a new metric…';
  const picked = await vscode.window.showQuickPick(
    [
      ...metrics.map((m) => ({
        label: m.name,
        description: m.definition?.event ? `counts "${m.definition.event}"` : undefined,
        detail: [m.aggregation, m.direction === 'down' ? 'lower is better' : 'higher is better'].filter(Boolean).join(' · '),
        metric: m,
      })),
      { label: NEW, description: 'from an event your code sends', metric: undefined },
    ],
    { title: `FlagLens: Start Experiment: which metric decides the winner in ${environment.name}?` },
  );
  if (!picked) return undefined;
  if (picked.metric) return picked.metric;
  const before = new Set(cache.metricsFor(environment.id).map((m) => m.id));
  await vscode.commands.executeCommand('flaglens.createMetric');
  return cache.metricsFor(environment.id).find((m) => !before.has(m.id));
}

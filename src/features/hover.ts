// Hover card for a flag key: state and value in every environment, description,
// dashboard link. Reads only from the cache; never calls the API.

import * as vscode from 'vscode';
import type { Feature } from '../api/types';
import { getSettings } from '../config';
import { checkEvent } from '../detect/events';
import { formatSplit, formatValue, multivariateSplit, servedValue } from '../format';
import { suggest } from '../fuzzy';
import type { Session } from '../session';
import { escapeMd } from '../views/flagsTree';
import { appendExperimentCard, type ExperimentResults } from './experimentCard';
import type { FlagIndex } from './flagIndex';

export const HOVER_COMMANDS = [
  'flaglens.connect',
  'flaglens.refresh',
  'flaglens.createFlag',
  'flaglens.toggleFlag',
  'flaglens.openInDashboard',
  'flaglens.findReferences',
  'flaglens.cleanUpFlag',
  'flaglens.createMetric',
  'flaglens.refreshExperimentResults',
  'flaglens.rollOutWinner',
  'flaglens.openExperiment',
];

export class FlagHoverProvider implements vscode.HoverProvider {
  constructor(
    private readonly session: Session,
    private readonly index: FlagIndex,
    private readonly experiments?: ExperimentResults,
  ) {}

  async provideHover(doc: vscode.TextDocument, position: vscode.Position): Promise<vscode.Hover | undefined> {
    const ref = this.index.referenceAt(doc, position);
    const event = ref ? undefined : this.index.eventAt(doc, position);
    if (!ref && !event) return undefined;
    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = { enabledCommands: HOVER_COMMANDS };
    md.supportHtml = false;
    if (ref) {
      buildHover(md, this.session, ref.key);
      const feature = this.session.cache.getFeature(ref.key);
      if (feature && this.experiments) {
        await appendExperimentCard(md, this.session, feature, this.experiments, commandLink);
      }
      return new vscode.Hover(md, ref.range);
    }
    if (!eventHover(md, this.session, event!.key)) return undefined;
    return new vscode.Hover(md, event!.range);
  }
}

export function commandLink(command: string, args: unknown[] = []): string {
  return `command:${command}?${encodeURIComponent(JSON.stringify(args))}`;
}

function buildHover(md: vscode.MarkdownString, session: Session, key: string): void {
  const { cache } = session;
  const name = `\`${key}\``;

  if (!cache.connected) {
    md.appendMarkdown(`$(flag) **${name}** · Flagsmith flag\n\n`);
    md.appendMarkdown(`FlagLens isn't connected. [Connect to Flagsmith](${commandLink('flaglens.connect')})`);
    return;
  }
  if (!cache.hasData) {
    md.appendMarkdown(`$(flag) **${name}**\n\n`);
    md.appendMarkdown(
      cache.status === 'error'
        ? `$(warning) Couldn't load flags: ${escapeMd(cache.lastError?.message ?? '')} [Retry](${commandLink('flaglens.refresh')})`
        : '$(sync~spin) Loading flags…',
    );
    return;
  }

  const feature = cache.getFeature(key);
  if (!feature) {
    unknownFlag(md, session, key);
    return;
  }
  knownFlag(md, session, feature);
}

function unknownFlag(md: vscode.MarkdownString, session: Session, key: string): void {
  const { cache } = session;
  md.appendMarkdown(`$(warning) **\`${key}\`** isn't a flag in **${escapeMd(cache.project?.name ?? 'this project')}**\n\n`);
  md.appendMarkdown('This check will always be off (or return its default) until the flag exists.\n\n');
  const suggestions = suggest(key, cache.featureNames());
  if (suggestions.length) {
    md.appendMarkdown(`Did you mean ${suggestions.map((s) => `\`${s}\``).join(', ')}?\n\n`);
  }
  if (cache.project && !getSettings().readOnly) {
    md.appendMarkdown(`[$(add) Create \`${key}\` in Flagsmith](${commandLink('flaglens.createFlag', [key])})`);
  }
}

function knownFlag(md: vscode.MarkdownString, session: Session, feature: Feature): void {
  const { cache } = session;
  const rows = cache.statesForFeature(feature.id);
  const isMultivariate = (feature.multivariate_options?.length ?? 0) > 0;
  const { readOnly } = getSettings();

  md.appendMarkdown(`$(flag) **\`${feature.name}\`**`);
  md.appendMarkdown(` · ${escapeMd(cache.project?.name ?? '')}${isMultivariate ? ' · multivariate' : ''}\n\n`);
  if (feature.description) md.appendMarkdown(`${escapeMd(feature.description)}\n\n`);

  if (!rows.length) {
    md.appendMarkdown('_No environments in this project._\n\n');
  } else {
    md.appendMarkdown('| Environment | State | Value | |\n|---|---|---|---|\n');
    for (const { environment, state } of rows) {
      const stateCell = !state ? '—' : state.enabled ? '$(pass-filled) **on**' : '$(circle-large-outline) off';
      const served = servedValue(feature, state);
      const value = formatValue(served.value, 48) + (served.viaVariant ? ' (100% variant)' : '');
      const valueCell = value ? `\`${tableSafe(value)}\`` : '';
      const toggle = state && !readOnly
        ? `[${state.enabled ? 'Turn off' : 'Turn on'}](${commandLink('flaglens.toggleFlag', [feature.name, environment.id])})`
        : '';
      md.appendMarkdown(`| ${tableSafe(escapeMd(environment.name))} | ${stateCell} | ${valueCell} | ${toggle} |\n`);
    }
    md.appendMarkdown('\n');
  }

  if (isMultivariate) {
    md.appendMarkdown('**A/B split**\n\n');
    for (const { environment, state } of rows) {
      // While an experiment runs, it serves its own split, not the environment's.
      const running = cache
        .experimentsForFeature(feature.id)
        .find((f) => f.environment.id === environment.id && f.experiment.status === 'running')?.experiment.experiment_rollout;
      const split = multivariateSplit(feature, state, running ?? undefined);
      if (split) {
        md.appendMarkdown(`- ${escapeMd(environment.name)}: ${tableSafe(formatSplit(split))}${running ? ' _(experiment)_' : ''}\n`);
      }
    }
    md.appendMarkdown('\n');
  }

  const links: string[] = [];
  if (session.dashboardLink(feature)) {
    links.push(`[$(link-external) Open in Flagsmith](${commandLink('flaglens.openInDashboard', [feature.name])})`);
  }
  links.push(`[$(references) Find references](${commandLink('flaglens.findReferences', [feature.name])})`);
  links.push(`[$(trash) Clean up](${commandLink('flaglens.cleanUpFlag', [feature.name])})`);
  links.push(`[$(refresh) Refresh](${commandLink('flaglens.refresh')})`);
  md.appendMarkdown(links.join(' · '));
  if (cache.status === 'error') {
    md.appendMarkdown(`\n\n$(warning) _Offline: showing data from ${cache.lastUpdated?.toLocaleTimeString()}._`);
  }
}

/** Hover on trackEvent('…'): which metrics count the event. False when there's nothing to say. */
function eventHover(md: vscode.MarkdownString, session: Session, event: string): boolean {
  const { cache } = session;
  if (!cache.hasData || !cache.hasMetrics) return false;
  md.appendMarkdown(`$(graph) Event **\`${event}\`**\n\n`);
  const counted = cache.metricsForEvent(event);
  if (counted.length) {
    md.appendMarkdown('| Metric | Environment | Better when |\n|---|---|---|\n');
    for (const { metric, environment } of counted) {
      const better = metric.direction === 'down' ? 'lower' : 'higher';
      md.appendMarkdown(`| ${tableSafe(escapeMd(metric.name))} | ${tableSafe(escapeMd(environment.name))} | ${better} |\n`);
    }
    md.appendMarkdown('\n');
    return true;
  }
  const check = checkEvent(event, cache.metricEvents());
  if (check.status === 'case') {
    md.appendMarkdown(
      `$(error) No metric counts this event. Metric events are **case-sensitive**: the metric counts \`${check.expected}\`.\n\n`,
    );
  } else if (check.status === 'near') {
    md.appendMarkdown(`$(warning) No metric counts this event. Did you mean \`${check.suggestion}\`?\n\n`);
  } else {
    md.appendMarkdown('No Flagsmith metric counts this event yet, so experiments ignore it.\n\n');
  }
  if (!getSettings().readOnly) {
    md.appendMarkdown(`[$(add) Create a metric for \`${event}\`](${commandLink('flaglens.createMetric', [event])})`);
  }
  return true;
}

function tableSafe(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

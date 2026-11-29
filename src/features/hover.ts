// Hover card for a flag key: state and value in every environment, description,
// dashboard link. Reads only from the cache; never calls the API.

import * as vscode from 'vscode';
import type { Feature } from '../api/types';
import { getSettings } from '../config';
import { formatSplit, formatValue, multivariateSplit } from '../format';
import { suggest } from '../fuzzy';
import type { Session } from '../session';
import { escapeMd } from '../views/flagsTree';
import type { FlagIndex } from './flagIndex';

export const HOVER_COMMANDS = [
  'flaglens.connect',
  'flaglens.refresh',
  'flaglens.createFlag',
  'flaglens.toggleFlag',
  'flaglens.openInDashboard',
  'flaglens.findReferences',
  'flaglens.cleanUpFlag',
];

export class FlagHoverProvider implements vscode.HoverProvider {
  constructor(
    private readonly session: Session,
    private readonly index: FlagIndex,
  ) {}

  provideHover(doc: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const ref = this.index.referenceAt(doc, position);
    if (!ref) return undefined;
    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = { enabledCommands: HOVER_COMMANDS };
    md.supportHtml = false;
    buildHover(md, this.session, ref.key);
    return new vscode.Hover(md, ref.range);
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
      const value = formatValue(state?.feature_state_value, 48);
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
      const split = multivariateSplit(feature, state);
      if (split) md.appendMarkdown(`- ${escapeMd(environment.name)}: ${tableSafe(formatSplit(split))}\n`);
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

function tableSafe(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

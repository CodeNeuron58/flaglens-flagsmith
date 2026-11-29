// Flag lifecycle commands: find every reference, show workspace flag health, clean up a flag
// (remove its checks, keep one side) and archive it in Flagsmith afterwards.

import * as vscode from 'vscode';
import type { Feature } from '../api/types';
import { getSettings } from '../config';
import { cleanUpAt, cleanupLanguageFor, type KeepSide } from '../lifecycle/cleanup';
import { computeHealth, staleReason, type FlagHealth } from '../lifecycle/health';
import { errorMessage, type Session } from '../session';
import type { FlagNode } from '../views/flagsTree';
import type { FlagIndex } from './flagIndex';
import type { WorkspaceReferences } from './workspaceRefs';

/** Flag name from a tree node, a string argument, the key under the cursor, or a pick. */
async function resolveFlagName(
  session: Session,
  index: FlagIndex,
  arg: unknown,
  title: string,
): Promise<string | undefined> {
  if (typeof arg === 'string') return arg;
  if (typeof arg === 'object' && arg !== null && (arg as FlagNode).kind === 'flag') {
    return (arg as Extract<FlagNode, { kind: 'flag' }>).feature.name;
  }
  const editor = vscode.window.activeTextEditor;
  const underCursor = editor ? index.referenceAt(editor.document, editor.selection.active)?.key : undefined;
  if (underCursor) return underCursor;
  const picked = await vscode.window.showQuickPick(
    session.cache.features.map((f) => ({ label: f.name, description: f.description ?? undefined })),
    { title, matchOnDescription: true },
  );
  return picked?.label;
}

async function scanned(refs: WorkspaceReferences): Promise<void> {
  if (refs.ready) return;
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Window, title: 'FlagLens: scanning the workspace for flags…' },
    () => refs.ensureScanned(),
  );
}

// ---- references ------------------------------------------------------------

export async function findReferences(
  session: Session,
  index: FlagIndex,
  refs: WorkspaceReferences,
  arg?: unknown,
): Promise<void> {
  const name = await resolveFlagName(session, index, arg, 'FlagLens: Find references to which flag?');
  if (!name) return;
  await scanned(refs);
  const locations = refs.locationsFor(name);
  if (!locations.length) {
    vscode.window.showInformationMessage(`FlagLens: "${name}" isn't used anywhere in this workspace.`);
    return;
  }
  const first = locations[0];
  await vscode.commands.executeCommand('editor.action.showReferences', first.uri, first.range.start, locations);
}

/** Shift+F12 / "Find All References" on a flag key lists every use in the workspace. */
export class FlagReferenceProvider implements vscode.ReferenceProvider {
  constructor(
    private readonly index: FlagIndex,
    private readonly refs: WorkspaceReferences,
  ) {}

  async provideReferences(doc: vscode.TextDocument, position: vscode.Position): Promise<vscode.Location[] | undefined> {
    const ref = this.index.referenceAt(doc, position);
    if (!ref) return undefined;
    await this.refs.ensureScanned();
    return this.refs.locationsFor(ref.key);
  }
}

// ---- health ------------------------------------------------------------------

/** Why a flag looks ready to clean up (experiment ended, or unchanged on/off everywhere), if it does. */
export function flagStaleReason(session: Session, feature: Feature): string | undefined {
  const { cache } = session;
  const rows = cache.statesForFeature(feature.id);
  const dates = rows.map((r) => r.state?.updated_at).filter((d): d is string => Boolean(d)).sort();
  return staleReason(
    {
      enabled: rows.map((r) => r.state?.enabled),
      lastChanged: dates[dates.length - 1],
      created: feature.created_date,
      // Ended only when every experiment on the flag is finished (one environment completing
      // while another still runs doesn't make the code removable).
      experimentEnded: (() => {
        const exps = cache.experimentsForFeature(feature.id).map(({ experiment }) => experiment.status);
        return exps.includes('completed') && !exps.some((s) => s === 'running' || s === 'paused' || s === 'created');
      })(),
    },
    new Date(),
    getSettings().staleAfterDays,
  );
}

export function workspaceHealth(session: Session, refs: WorkspaceReferences): FlagHealth | undefined {
  if (!refs.ready || !session.cache.hasData || !session.cache.project) return undefined;
  const flags = session.cache.featureNames();
  const health = computeHealth(flags, refs.referencedKeys());
  // "Unused" ignores the Flagsmith-mention rule: any reference at all means it's used.
  const anywhere = refs.allKeys();
  health.unused = health.unused.filter((name) => !anywhere.has(name));
  // Stale only matters for flags code still uses; unused ones are already listed.
  health.stale = session.cache.features
    .filter((f) => anywhere.has(f.name) && flagStaleReason(session, f))
    .map((f) => f.name)
    .sort();
  return health;
}

export async function showFlagHealth(session: Session, refs: WorkspaceReferences): Promise<void> {
  if (!session.cache.connected) return session.promptConnect();
  await scanned(refs);
  const health = workspaceHealth(session, refs);
  if (!health) return;
  type Item = vscode.QuickPickItem & { action?: () => unknown };
  const items: Item[] = [];
  if (health.missing.length) {
    items.push({ label: 'In your code but not in Flagsmith', kind: vscode.QuickPickItemKind.Separator });
    for (const key of health.missing) {
      const where = refs.locationsFor(key);
      items.push({
        label: `$(warning) ${key}`,
        description: `${where.length} reference${where.length === 1 ? '' : 's'} · always off until it exists`,
        action: () => vscode.window.showTextDocument(where[0].uri, { selection: where[0].range }),
      });
    }
  }
  if (health.stale?.length) {
    items.push({ label: 'Ready to clean up', kind: vscode.QuickPickItemKind.Separator });
    for (const name of health.stale) {
      const feature = session.cache.getFeature(name);
      items.push({
        label: `$(trash) ${name}`,
        description: feature ? flagStaleReason(session, feature) : undefined,
        action: () => vscode.commands.executeCommand('flaglens.cleanUpFlag', name),
      });
    }
  }
  if (health.unused.length) {
    items.push({ label: 'In Flagsmith but not used in this workspace', kind: vscode.QuickPickItemKind.Separator });
    for (const name of health.unused) {
      const feature = session.cache.getFeature(name);
      items.push({
        label: `$(circle-slash) ${name}`,
        description: feature?.description ?? 'no references: a candidate to archive',
        action: () => (feature ? offerArchive(session, feature, { unused: true }) : undefined),
      });
    }
  }
  if (!items.length) {
    vscode.window.showInformationMessage('FlagLens: every flag in Flagsmith is used, and every key in your code exists.');
    return;
  }
  const picked = await vscode.window.showQuickPick(items, {
    title: `FlagLens: flag health in ${session.cache.project?.name ?? 'this project'}`,
    placeHolder: refs.truncated ? 'Large workspace: only the first 5,000 files were scanned' : 'Pick a flag to act on it',
    matchOnDescription: true,
  });
  await picked?.action?.();
}

// ---- clean up ----------------------------------------------------------------

interface PlannedEdit {
  uri: vscode.Uri;
  range: vscode.Range;
  replacement: string;
}

interface Skipped {
  location: vscode.Location;
  reason: string;
}

export async function cleanUpFlag(
  session: Session,
  index: FlagIndex,
  refs: WorkspaceReferences,
  arg?: unknown,
  preset?: unknown,
): Promise<void> {
  const name = await resolveFlagName(session, index, arg, 'FlagLens: Clean up which flag?');
  if (!name) return;
  const feature = session.cache.getFeature(name);
  const keep = isKeepSide(preset) ? preset : await pickSide(session, name, feature);
  if (!keep) return;

  await scanned(refs);
  const locations = refs.locationsFor(name);
  if (!locations.length) {
    vscode.window.showInformationMessage(`FlagLens: "${name}" isn't used anywhere in this workspace.`);
    if (feature) await offerArchive(session, feature, { unused: true });
    return;
  }

  const { edits, skipped } = await planCleanup(name, keep, locations);
  for (const s of skipped) {
    session.log.appendLine(
      `Clean up "${name}": skipped ${vscode.workspace.asRelativePath(s.location.uri)}:${s.location.range.start.line + 1}: ${s.reason}`,
    );
  }
  if (!edits.length) {
    const choice = await vscode.window.showWarningMessage(
      `FlagLens left the ${locations.length === 1 ? 'check' : `${locations.length} checks`} for "${name}" untouched. ${skipped[0]?.reason ?? ''}`,
      'Show First',
      'Show Log',
    );
    if (choice === 'Show First') await reveal(locations[0]);
    else if (choice === 'Show Log') session.log.show();
    return;
  }

  const workspaceEdit = new vscode.WorkspaceEdit();
  const label = `Clean up flag "${name}" (keep ${describeKeep(keep)})`;
  for (const e of edits) {
    workspaceEdit.replace(e.uri, e.range, e.replacement, { label, needsConfirmation: true });
  }
  // needsConfirmation opens VS Code's Refactor Preview, so the user sees every diff first.
  const applied = await vscode.workspace.applyEdit(workspaceEdit, { isRefactoring: true });
  if (!applied) return;

  const files = new Set(edits.map((e) => e.uri.toString())).size;
  session.log.appendLine(`Clean up "${name}": removed ${edits.length} check(s) in ${files} file(s).`);
  const summary = `FlagLens removed ${edits.length} check(s) for "${name}" in ${files} file(s). Save the files to keep it, or undo with Ctrl+Z.`;
  if (skipped.length) {
    const choice = await vscode.window.showWarningMessage(
      `${summary} ${skipped.length} check(s) need your attention.`,
      'Show Next',
      'Show Log',
    );
    if (choice === 'Show Next') await reveal(skipped[0].location);
    else if (choice === 'Show Log') session.log.show();
    return;
  }
  vscode.window.setStatusBarMessage(`$(check) ${summary}`, 6000);
  if (feature) await offerArchive(session, feature, { unused: false });
}

function isKeepSide(value: unknown): value is KeepSide {
  return value === 'on' || value === 'off' || (typeof value === 'object' && value !== null && typeof (value as { value?: unknown }).value === 'string');
}

function describeKeep(keep: KeepSide): string {
  return typeof keep === 'object' ? `the code for "${keep.value}"` : `the ${keep} code`;
}

/** The value FlagLens' A/B checks compare against for the control (the flag's own value). */
function controlValue(session: Session, feature: Feature): string {
  const active = session.activeEnvironment;
  const state = active ? session.cache.getState(feature.id, active.id) : undefined;
  const value = state?.feature_state_value ?? feature.initial_value;
  return value === null || value === undefined ? 'control' : String(value);
}

async function pickSide(session: Session, name: string, feature: Feature | undefined): Promise<KeepSide | undefined> {
  const options = feature?.multivariate_options ?? [];
  if (feature && options.length) return pickVariant(session, name, feature);
  return pickOnOff(session, name, feature);
}

/** Multivariate flags: keep the control's code or one variation's (preselecting a rolled-out winner). */
async function pickVariant(session: Session, name: string, feature: Feature): Promise<KeepSide | undefined> {
  const { cache } = session;
  const ended = cache
    .experimentsForFeature(feature.id)
    .find(({ experiment }) => experiment.status === 'completed') as
    | { experiment: { rollout_decision?: string; rollout_variant?: number | null; name: string } }
    | undefined;
  const rolledOut = ended?.experiment.rollout_decision === 'variant' ? ended.experiment.rollout_variant : undefined;
  type Item = vscode.QuickPickItem & { keep: KeepSide; first?: boolean };
  const control = controlValue(session, feature);
  const items: Item[] = [
    ...(feature.multivariate_options ?? []).map((o) => {
      const value = String(o.string_value ?? o.integer_value ?? o.boolean_value ?? o.key ?? '');
      const winner = o.id === rolledOut;
      return {
        label: `${winner ? '$(star-full) ' : ''}Keep the code for "${value}"`,
        description: winner ? `rolled out by "${ended!.experiment.name}"` : o.key ? `variation ${o.key}` : 'variation',
        detail: 'A/B checks keep this variation\'s branch; the other branch and the check go.',
        keep: { value },
        first: winner,
      };
    }),
    {
      label: `Keep the code for the control ("${control}")`,
      description: ended?.experiment.rollout_decision === 'control' ? `kept by "${ended.experiment.name}"` : 'version A',
      detail: 'A/B checks keep the control branch.',
      keep: { value: control },
      first: ended?.experiment.rollout_decision === 'control',
    },
    { label: '$(pass-filled) Keep the code for ON', detail: 'For plain on/off checks of this flag.', keep: 'on' },
    { label: '$(circle-large-outline) Keep the code for OFF', detail: 'For plain on/off checks of this flag.', keep: 'off' },
  ];
  items.sort((a, b) => Number(Boolean(b.first)) - Number(Boolean(a.first)));
  const picked = await vscode.window.showQuickPick(items, {
    title: `FlagLens: Clean up "${name}": which code should stay?`,
    placeHolder: 'You will see a preview of every change before anything is applied',
  });
  return picked?.keep;
}

async function pickOnOff(session: Session, name: string, feature: Feature | undefined): Promise<KeepSide | undefined> {
  const states = feature ? session.cache.statesForFeature(feature.id) : [];
  const allOn = states.length > 0 && states.every((s) => s.state?.enabled);
  const allOff = states.every((s) => !s.state?.enabled);
  const where = (on: boolean) =>
    states
      .filter((s) => Boolean(s.state?.enabled) === on)
      .map((s) => s.environment.name)
      .join(', ');
  const onItem = {
    label: '$(pass-filled) Keep the code for ON',
    description: allOn ? 'on in every environment' : where(true) ? `on in ${where(true)}` : '',
    detail: 'The feature ships: the flag check goes, the "on" code stays.',
    side: 'on' as const,
  };
  const offItem = {
    label: '$(circle-large-outline) Keep the code for OFF',
    description: allOff ? (feature ? 'off in every environment' : 'not a flag in Flagsmith, so always off') : where(false) ? `off in ${where(false)}` : '',
    detail: 'The feature is dropped: the flag check and its "on" code go.',
    side: 'off' as const,
  };
  const picked = await vscode.window.showQuickPick(allOff && !allOn ? [offItem, onItem] : [onItem, offItem], {
    title: `FlagLens: Clean up "${name}": which code should stay?`,
    placeHolder: 'You will see a preview of every change before anything is applied',
  });
  return picked?.side;
}

async function planCleanup(
  name: string,
  keep: KeepSide,
  locations: vscode.Location[],
): Promise<{ edits: PlannedEdit[]; skipped: Skipped[] }> {
  const edits: PlannedEdit[] = [];
  const skipped: Skipped[] = [];
  const byFile = new Map<string, vscode.Location[]>();
  for (const loc of locations) {
    const list = byFile.get(loc.uri.toString()) ?? [];
    list.push(loc);
    byFile.set(loc.uri.toString(), list);
  }
  for (const list of byFile.values()) {
    const doc = await vscode.workspace.openTextDocument(list[0].uri);
    const language = cleanupLanguageFor(doc.languageId);
    const text = doc.getText();
    const taken: { start: number; end: number }[] = [];
    for (const loc of list) {
      if (!language) {
        skipped.push({ location: loc, reason: `Clean up doesn't support ${doc.languageId} files yet.` });
        continue;
      }
      const result = cleanUpAt(text, doc.offsetAt(loc.range.start) + 1, name, keep, language);
      if (!result.ok) {
        skipped.push({ location: loc, reason: result.reason });
        continue;
      }
      if (taken.some((t) => result.start < t.end && t.start < result.end)) {
        skipped.push({ location: loc, reason: 'This check overlaps another one being removed.' });
        continue;
      }
      taken.push({ start: result.start, end: result.end });
      edits.push({
        uri: doc.uri,
        range: new vscode.Range(doc.positionAt(result.start), doc.positionAt(result.end)),
        replacement: result.replacement,
      });
    }
  }
  return { edits, skipped };
}

async function reveal(location: vscode.Location): Promise<void> {
  await vscode.window.showTextDocument(location.uri, { selection: location.range });
}

// ---- archive -----------------------------------------------------------------

async function offerArchive(session: Session, feature: Feature, opts: { unused: boolean }): Promise<void> {
  if (getSettings().readOnly) return;
  const { cache } = session;
  const client = cache.currentClient;
  const project = cache.project;
  if (!client || !project) return;
  const prompt = opts.unused
    ? `"${feature.name}" isn't used anywhere in this workspace. Archive it in Flagsmith?`
    : `The code no longer checks "${feature.name}". Archive the flag in Flagsmith too?`;
  const choice = await vscode.window.showInformationMessage(
    prompt,
    {
      modal: true,
      detail: `Archiving hides the flag in ${project.name} but keeps its history, and you can unarchive it in the dashboard. Other repositories that still use it would get it as off, so only archive flags no code uses.`,
    },
    'Archive',
  );
  if (choice !== 'Archive') return;
  if (cache.currentClient !== client) {
    vscode.window.showWarningMessage(`FlagLens: the Flagsmith connection changed, so "${feature.name}" was not archived.`);
    return;
  }
  try {
    await client.archiveFeature(project.id, feature.id);
  } catch (err) {
    session.log.appendLine(`Archive "${feature.name}" failed: ${errorMessage(err)}`);
    vscode.window.showErrorMessage(`FlagLens: couldn't archive "${feature.name}". ${errorMessage(err)}`);
    return;
  }
  session.log.appendLine(`Archived flag "${feature.name}" in ${project.name}.`);
  vscode.window.setStatusBarMessage(`$(archive) "${feature.name}" archived in ${project.name}`, 5000);
  await session.refresh({ silent: true });
}

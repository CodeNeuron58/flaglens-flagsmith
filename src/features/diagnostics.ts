// Yellow squiggles on flag keys that don't exist in Flagsmith. Re-runs 300 ms after
// typing stops, and whenever the cache or settings change.

import * as vscode from 'vscode';
import { getSettings } from '../config';
import { suggest } from '../fuzzy';
import type { Session } from '../session';
import type { FlagIndex } from './flagIndex';

export const DIAGNOSTIC_SOURCE = 'FlagLens';
export const UNKNOWN_FLAG_CODE = 'unknown-flag';
const DEBOUNCE_MS = 300;

export class FlagDiagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('flaglens');
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly session: Session,
    private readonly index: FlagIndex,
  ) {
    this.disposables.push(
      this.collection,
      vscode.workspace.onDidOpenTextDocument((doc) => this.update(doc)),
      vscode.workspace.onDidChangeTextDocument((e) => this.schedule(e.document)),
      vscode.workspace.onDidCloseTextDocument((doc) => {
        this.cancel(doc);
        this.collection.delete(doc.uri);
      }),
      session.cache.onDidChange(() => this.updateAll()),
      index.onDidChange(() => this.updateAll()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('flaglens.diagnostics')) this.updateAll();
      }),
    );
    this.updateAll();
  }

  private schedule(doc: vscode.TextDocument): void {
    this.cancel(doc);
    const key = doc.uri.toString();
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        this.update(doc);
      }, DEBOUNCE_MS),
    );
  }

  private cancel(doc: vscode.TextDocument): void {
    const key = doc.uri.toString();
    const timer = this.timers.get(key);
    if (timer) clearTimeout(timer);
    this.timers.delete(key);
  }

  updateAll(): void {
    for (const doc of vscode.workspace.textDocuments) this.update(doc);
  }

  update(doc: vscode.TextDocument): void {
    if (doc.isClosed) return;
    const diagnostics = this.compute(doc);
    if (diagnostics.length) this.collection.set(doc.uri, diagnostics);
    else this.collection.delete(doc.uri);
  }

  private compute(doc: vscode.TextDocument): vscode.Diagnostic[] {
    const { cache } = this.session;
    const settings = getSettings();
    if (!settings.diagnosticsEnabled || !this.index.isSupported(doc)) return [];
    // Without a loaded project we can't know which flags exist; never guess.
    if (!cache.hasData || !cache.project) return [];
    if (settings.requireFlagsmithReference && !this.index.mentionsFlagsmith(doc)) return [];

    const names = cache.featureNames();
    const out: vscode.Diagnostic[] = [];
    for (const ref of this.index.references(doc)) {
      if (cache.hasFeature(ref.key)) continue;
      const [best] = suggest(ref.key, names, 1);
      const message =
        `Unknown Flagsmith flag "${ref.key}" in project "${cache.project.name}".` +
        (best ? ` Did you mean "${best}"?` : ' Create it in Flagsmith or fix the name.');
      const diagnostic = new vscode.Diagnostic(ref.range, message, vscode.DiagnosticSeverity.Warning);
      diagnostic.source = DIAGNOSTIC_SOURCE;
      diagnostic.code = UNKNOWN_FLAG_CODE;
      out.push(diagnostic);
    }
    return out;
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    for (const d of this.disposables) d.dispose();
  }
}

// Scans open documents for flag references and caches the result per document version,
// so hover, diagnostics, quick fixes and CodeLens share one scan.

import * as vscode from 'vscode';
import { getSettings } from '../config';
import { compilePatterns, type DetectionPattern } from '../detect/patterns';
import { scanEvents } from '../detect/events';
import { mentionsFlagsmith, referenceAt, scanText, type FlagReference } from '../detect/scan';

interface Entry {
  version: number;
  refs: FlagReference[];
  /** trackEvent('…') conversion events. */
  events: FlagReference[];
  mentionsFlagsmith: boolean;
}

export interface LocatedReference extends FlagReference {
  range: vscode.Range;
}

export class FlagIndex implements vscode.Disposable {
  private patterns: DetectionPattern[] = [];
  private languages = new Set<string>();
  private readonly entries = new Map<string, Entry>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly emitter = new vscode.EventEmitter<void>();
  /** Fires when detection settings change and every document must be re-read. */
  readonly onDidChange = this.emitter.event;

  constructor(private readonly log: vscode.OutputChannel) {
    this.reload();
    this.disposables.push(
      this.emitter,
      vscode.workspace.onDidCloseTextDocument((doc) => this.entries.delete(doc.uri.toString())),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('flaglens.detection') || e.affectsConfiguration('flaglens.languages')) {
          this.reload();
          this.emitter.fire();
        }
      }),
    );
  }

  private reload(): void {
    const settings = getSettings();
    const { patterns, errors } = compilePatterns(settings.useDefaultPatterns, settings.customPatterns);
    this.patterns = patterns;
    this.languages = new Set(settings.languages);
    this.entries.clear();
    if (errors.length) {
      for (const e of errors) this.log.appendLine(`Detection: ${e}`);
      void vscode.window
        .showWarningMessage(`FlagLens: ${errors.length} detection pattern(s) were ignored.`, 'Show Log')
        .then((c) => c && this.log.show());
    }
  }

  isSupported(doc: vscode.TextDocument): boolean {
    return (
      this.languages.has(doc.languageId) &&
      (doc.uri.scheme === 'file' || doc.uri.scheme === 'untitled' || doc.uri.scheme === 'vscode-notebook-cell')
    );
  }

  private entry(doc: vscode.TextDocument): Entry {
    const key = doc.uri.toString();
    const cached = this.entries.get(key);
    if (cached && cached.version === doc.version) return cached;
    const text = doc.getText();
    const entry: Entry = {
      version: doc.version,
      refs: scanText(text, this.patterns),
      events: scanEvents(text),
      mentionsFlagsmith: mentionsFlagsmith(text),
    };
    this.entries.set(key, entry);
    return entry;
  }

  /** Scans text that isn't open in an editor (workspace-wide search). */
  scanRaw(text: string): { refs: FlagReference[]; mentionsFlagsmith: boolean } {
    return { refs: scanText(text, this.patterns), mentionsFlagsmith: mentionsFlagsmith(text) };
  }

  /** Language IDs FlagLens scans (from `flaglens.languages`). */
  get scannedLanguages(): ReadonlySet<string> {
    return this.languages;
  }

  references(doc: vscode.TextDocument): LocatedReference[] {
    if (!this.isSupported(doc)) return [];
    return this.entry(doc).refs.map((ref) => ({ ...ref, range: toRange(doc, ref) }));
  }

  referenceAt(doc: vscode.TextDocument, position: vscode.Position): LocatedReference | undefined {
    if (!this.isSupported(doc)) return undefined;
    const ref = referenceAt(this.entry(doc).refs, doc.offsetAt(position));
    return ref ? { ...ref, range: toRange(doc, ref) } : undefined;
  }

  /** Experiment conversion events (trackEvent / track_event / TrackEvent) in the document. */
  events(doc: vscode.TextDocument): LocatedReference[] {
    if (!this.isSupported(doc)) return [];
    return this.entry(doc).events.map((ref) => ({ ...ref, range: toRange(doc, ref) }));
  }

  eventAt(doc: vscode.TextDocument, position: vscode.Position): LocatedReference | undefined {
    if (!this.isSupported(doc)) return undefined;
    const ref = referenceAt(this.entry(doc).events, doc.offsetAt(position));
    return ref ? { ...ref, range: toRange(doc, ref) } : undefined;
  }

  mentionsFlagsmith(doc: vscode.TextDocument): boolean {
    return this.isSupported(doc) && this.entry(doc).mentionsFlagsmith;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}

function toRange(doc: vscode.TextDocument, ref: FlagReference): vscode.Range {
  return new vscode.Range(doc.positionAt(ref.start), doc.positionAt(ref.end));
}

/** Selector covering every language; providers filter with FlagIndex.isSupported. */
export const ALL_DOCUMENTS: vscode.DocumentSelector = [
  { scheme: 'file' },
  { scheme: 'untitled' },
  { scheme: 'vscode-notebook-cell' },
];

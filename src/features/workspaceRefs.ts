// Flag references across the whole workspace, not just open files. Feeds Find All References,
// the sidebar's unused / missing badges, and Clean Up Flag.
//
// Closed files are read from disk once and rescanned when they change; open files always use
// the live editor text from FlagIndex, so unsaved edits count.

import * as vscode from 'vscode';
import { getSettings } from '../config';
import type { FlagReference } from '../detect/scan';
import { EXCLUDE_GLOB, globForLanguages, languageForPath } from '../lifecycle/health';
import type { FlagIndex } from './flagIndex';

const MAX_FILES = 5000;
const MAX_FILE_BYTES = 1_500_000;

interface FileEntry {
  uri: vscode.Uri;
  refs: { key: string; range: vscode.Range }[];
  mentionsFlagsmith: boolean;
}

export class WorkspaceReferences implements vscode.Disposable {
  private readonly files = new Map<string, FileEntry>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly emitter = new vscode.EventEmitter<void>();
  private watcher: vscode.FileSystemWatcher | undefined;
  private scanning: Promise<void> | undefined;
  private rescanTimer: ReturnType<typeof setTimeout> | undefined;
  private _ready = false;
  /** Bumped when a full rescan is needed; a scan started for an older generation reruns. */
  private generation = 0;
  private _truncated = false;

  /** Fires after a scan or a file change updates the references. */
  readonly onDidChange = this.emitter.event;

  constructor(
    private readonly index: FlagIndex,
    private readonly log: vscode.OutputChannel,
  ) {
    this.disposables.push(
      this.emitter,
      index.onDidChange(() => this.scheduleFullScan()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.scheduleFullScan()),
      vscode.workspace.onDidSaveTextDocument((doc) => void this.rescanFile(doc.uri)),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (this.files.has(e.document.uri.toString())) this.emitSoon();
      }),
    );
  }

  get ready(): boolean {
    return this._ready;
  }

  /** True when the workspace had more files than FlagLens scans. */
  get truncated(): boolean {
    return this._truncated;
  }

  /** Scans the workspace once (later calls share the running scan). */
  ensureScanned(): Promise<void> {
    if (this._ready) return Promise.resolve();
    return this.scan();
  }

  scan(): Promise<void> {
    this.scanning ??= (async () => {
      // Settings or folders can change mid-scan; scan again until a whole pass is current.
      for (;;) {
        const generation = this.generation;
        await this.doScan();
        if (generation === this.generation) return;
        this.files.clear();
      }
    })().finally(() => {
      this.scanning = undefined;
    });
    return this.scanning;
  }

  private scheduleFullScan(): void {
    this.generation++;
    this.files.clear();
    this._ready = false;
    this.resetWatcher();
    void this.scan();
  }

  private resetWatcher(): void {
    this.watcher?.dispose();
    const glob = globForLanguages(this.index.scannedLanguages);
    if (!glob) return;
    this.watcher = vscode.workspace.createFileSystemWatcher(glob);
    this.watcher.onDidCreate((uri) => void this.rescanFile(uri));
    this.watcher.onDidChange((uri) => void this.rescanFile(uri));
    this.watcher.onDidDelete((uri) => {
      if (this.files.delete(uri.toString())) this.emitSoon();
    });
  }

  private async doScan(): Promise<void> {
    if (!this.watcher) this.resetWatcher();
    const glob = globForLanguages(this.index.scannedLanguages);
    if (!glob || !vscode.workspace.workspaceFolders?.length) {
      this._ready = true;
      this.emitter.fire();
      return;
    }
    const started = Date.now();
    const uris = await vscode.workspace.findFiles(glob, EXCLUDE_GLOB, MAX_FILES + 1);
    this._truncated = uris.length > MAX_FILES;
    const batch = uris.slice(0, MAX_FILES);
    for (let i = 0; i < batch.length; i += 50) {
      await Promise.all(batch.slice(i, i + 50).map((uri) => this.scanFile(uri)));
    }
    this._ready = true;
    this.log.appendLine(
      `Scanned ${batch.length} file(s) for flag references in ${Date.now() - started} ms` +
        (this._truncated ? ` (stopped at ${MAX_FILES} files).` : '.'),
    );
    this.emitter.fire();
  }

  private async rescanFile(uri: vscode.Uri): Promise<void> {
    if (!this._ready) return;
    await this.scanFile(uri);
    this.emitSoon();
  }

  private async scanFile(uri: vscode.Uri): Promise<void> {
    const language = languageForPath(uri.path);
    if (!language || !this.index.scannedLanguages.has(language)) return;
    try {
      const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
      if (open) {
        this.store(uri, open.getText(), this.index.mentionsFlagsmith(open));
        return;
      }
      const stat = await vscode.workspace.fs.stat(uri);
      if (stat.size > MAX_FILE_BYTES) return;
      const text = new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
      this.store(uri, text, undefined);
    } catch {
      this.files.delete(uri.toString());
    }
  }

  private store(uri: vscode.Uri, text: string, mentions: boolean | undefined): void {
    const { refs, mentionsFlagsmith } = this.index.scanRaw(text);
    if (!refs.length) {
      this.files.delete(uri.toString());
      return;
    }
    const lines = lineStarts(text);
    this.files.set(uri.toString(), {
      uri,
      refs: refs.map((r) => ({ key: r.key, range: toRange(lines, r) })),
      mentionsFlagsmith: mentions ?? mentionsFlagsmith,
    });
  }

  private emitSoon(): void {
    if (this.rescanTimer) clearTimeout(this.rescanTimer);
    this.rescanTimer = setTimeout(() => this.emitter.fire(), 300);
  }

  /** Every reference, preferring live editor text for open files. */
  private *allReferences(): Generator<{ uri: vscode.Uri; key: string; range: vscode.Range; mentions: boolean }> {
    const openDocs = new Map(vscode.workspace.textDocuments.map((d) => [d.uri.toString(), d]));
    const seen = new Set<string>();
    for (const [uriKey, entry] of this.files) {
      const doc = openDocs.get(uriKey);
      if (doc) continue; // handled below with live text
      for (const ref of entry.refs) yield { uri: entry.uri, key: ref.key, range: ref.range, mentions: entry.mentionsFlagsmith };
      seen.add(uriKey);
    }
    for (const [uriKey, doc] of openDocs) {
      if (seen.has(uriKey) || doc.uri.scheme !== 'file') continue;
      if (vscode.workspace.getWorkspaceFolder(doc.uri) === undefined) continue;
      const mentions = this.index.mentionsFlagsmith(doc);
      for (const ref of this.index.references(doc)) yield { uri: doc.uri, key: ref.key, range: ref.range, mentions };
    }
  }

  locationsFor(key: string): vscode.Location[] {
    const out: vscode.Location[] = [];
    for (const ref of this.allReferences()) if (ref.key === key) out.push(new vscode.Location(ref.uri, ref.range));
    return out.sort((a, b) => a.uri.toString().localeCompare(b.uri.toString()) || a.range.start.compareTo(b.range.start));
  }

  /**
   * Keys referenced in code. With `flaglens.diagnostics.requireFlagsmithReference` on, only
   * files that mention Flagsmith count, the same rule the typo warnings use.
   */
  referencedKeys(): Set<string> {
    const requireMention = getSettings().requireFlagsmithReference;
    const keys = new Set<string>();
    for (const ref of this.allReferences()) if (!requireMention || ref.mentions) keys.add(ref.key);
    return keys;
  }

  /** Every key referenced anywhere, regardless of the mention rule (for "is it unused?"). */
  allKeys(): Set<string> {
    const keys = new Set<string>();
    for (const ref of this.allReferences()) keys.add(ref.key);
    return keys;
  }

  dispose(): void {
    if (this.rescanTimer) clearTimeout(this.rescanTimer);
    this.watcher?.dispose();
    for (const d of this.disposables) d.dispose();
  }
}

function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) out.push(i + 1);
  return out;
}

function positionAt(lines: number[], offset: number): vscode.Position {
  let lo = 0;
  let hi = lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lines[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return new vscode.Position(lo, offset - lines[lo]);
}

function toRange(lines: number[], ref: FlagReference): vscode.Range {
  return new vscode.Range(positionAt(lines, ref.start), positionAt(lines, ref.end));
}

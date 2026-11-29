// Settings (server URL, detection patterns, ...) and the API key in SecretStorage.
// The key is stored per server URL and never written to settings.json or logs.

import * as vscode from 'vscode';
import { guessDashboardUrl, normaliseServerUrl } from './api/url';

export const SECTION = 'flaglens';

export interface FlagLensSettings {
  serverUrl: string | undefined;
  dashboardUrl: string | undefined;
  refreshIntervalSeconds: number;
  productionPattern: string;
  useDefaultPatterns: boolean;
  customPatterns: string[];
  languages: string[];
  diagnosticsEnabled: boolean;
  requireFlagsmithReference: boolean;
  codeLensEnabled: boolean;
  /** Hides and blocks every action that changes Flagsmith. */
  readOnly: boolean;
  /** Check trackEvent names against experiment metrics. */
  eventDiagnosticsEnabled: boolean;
  /** Days unchanged (on or off everywhere) before a flag counts as stale; 0 turns it off. */
  staleAfterDays: number;
}

export const DEFAULT_LANGUAGES = [
  'javascript',
  'javascriptreact',
  'typescript',
  'typescriptreact',
  'python',
  'go',
  'java',
];

export function getSettings(): FlagLensSettings {
  const c = vscode.workspace.getConfiguration(SECTION);
  const rawUrl = c.get<string>('serverUrl', '').trim();
  return {
    serverUrl: rawUrl ? normaliseServerUrl(rawUrl) : undefined,
    dashboardUrl: c.get<string>('dashboardUrl', '').trim() || undefined,
    refreshIntervalSeconds: Math.max(0, c.get<number>('refreshIntervalSeconds', 60)),
    productionPattern: c.get<string>('productionEnvironmentPattern', 'prod|live'),
    useDefaultPatterns: c.get<boolean>('detection.useDefaultPatterns', true),
    customPatterns: c.get<string[]>('detection.customPatterns', []),
    languages: c.get<string[]>('languages', DEFAULT_LANGUAGES),
    diagnosticsEnabled: c.get<boolean>('diagnostics.enabled', true),
    requireFlagsmithReference: c.get<boolean>('diagnostics.requireFlagsmithReference', true),
    codeLensEnabled: c.get<boolean>('codeLens.enabled', true),
    readOnly: c.get<boolean>('readOnly', false),
    eventDiagnosticsEnabled: c.get<boolean>('events.diagnostics', true),
    staleAfterDays: Math.max(0, c.get<number>('staleAfterDays', 30)),
  };
}

export function dashboardUrlFor(settings: FlagLensSettings, serverUrl: string): string {
  return (settings.dashboardUrl ?? guessDashboardUrl(serverUrl)).replace(/\/+$/, '');
}

export async function saveServerUrl(serverUrl: string): Promise<void> {
  await vscode.workspace
    .getConfiguration(SECTION)
    .update('serverUrl', serverUrl, vscode.ConfigurationTarget.Global);
}

export function isProductionName(name: string, pattern: string): boolean {
  try {
    return new RegExp(pattern, 'i').test(name);
  } catch {
    return /prod|live/i.test(name);
  }
}

/** Secret and per-server state storage. */
export class Credentials {
  constructor(private readonly context: vscode.ExtensionContext) {}

  private keyName(serverUrl: string): string {
    return `flaglens.apiKey::${serverUrl}`;
  }

  getApiKey(serverUrl: string): Thenable<string | undefined> {
    return this.context.secrets.get(this.keyName(serverUrl));
  }

  storeApiKey(serverUrl: string, apiKey: string): Thenable<void> {
    return this.context.secrets.store(this.keyName(serverUrl), apiKey);
  }

  deleteApiKey(serverUrl: string): Thenable<void> {
    return this.context.secrets.delete(this.keyName(serverUrl));
  }

  getProjectId(serverUrl: string): number | undefined {
    return this.context.globalState.get<number>(`flaglens.projectId::${serverUrl}`);
  }

  setProjectId(serverUrl: string, projectId: number | undefined): Thenable<void> {
    return this.context.globalState.update(`flaglens.projectId::${serverUrl}`, projectId);
  }

  getEnvironmentKey(serverUrl: string): string | undefined {
    return this.context.globalState.get<string>(`flaglens.environmentKey::${serverUrl}`);
  }

  setEnvironmentKey(serverUrl: string, key: string | undefined): Thenable<void> {
    return this.context.globalState.update(`flaglens.environmentKey::${serverUrl}`, key);
  }
}

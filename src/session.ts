// Owns the connection: connect / sign out, the periodic refresh, and the active
// project and environment. Everything else reads data through `session.cache`.

import * as vscode from 'vscode';
import { FlagsmithApiError, FlagsmithClient } from './api/client';
import type { Environment, Feature } from './api/types';
import { featureDashboardLink, normaliseServerUrl, serverLabel } from './api/url';
import { FlagCache } from './cache';
import { Credentials, dashboardUrlFor, getSettings, saveServerUrl } from './config';

export class Session implements vscode.Disposable {
  readonly cache = new FlagCache();
  private serverUrl: string | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly envEmitter = new vscode.EventEmitter<void>();
  /** Fires when the active environment changes. */
  readonly onDidChangeEnvironment = this.envEmitter.event;

  constructor(
    private readonly credentials: Credentials,
    readonly log: vscode.OutputChannel,
  ) {
    this.disposables.push(
      this.envEmitter,
      this.cache.onDidChange(() => {
        void vscode.commands.executeCommand('setContext', 'flaglens.connected', this.cache.connected);
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('flaglens.refreshIntervalSeconds')) this.restartTimer();
        if (e.affectsConfiguration('flaglens.serverUrl')) void this.onServerUrlSettingChanged();
      }),
    );
  }

  get server(): string | undefined {
    return this.serverUrl;
  }

  get serverDisplayName(): string | undefined {
    return this.serverUrl ? serverLabel(this.serverUrl) : undefined;
  }

  // ---- connection lifecycle ---------------------------------------------

  /** Reconnects silently on startup if a URL and key are already stored. */
  async restore(): Promise<void> {
    const { serverUrl } = getSettings();
    if (!serverUrl) {
      await vscode.commands.executeCommand('setContext', 'flaglens.connected', false);
      return;
    }
    const apiKey = await this.credentials.getApiKey(serverUrl);
    if (!apiKey) {
      await vscode.commands.executeCommand('setContext', 'flaglens.connected', false);
      return;
    }
    this.useClient(serverUrl, apiKey);
    await this.refresh({ silent: true });
  }

  /** Interactive "FlagLens: Connect" flow. */
  async connect(): Promise<boolean> {
    const current = getSettings().serverUrl;
    const rawUrl = await vscode.window.showInputBox({
      title: 'FlagLens: Connect to Flagsmith (1/2)',
      prompt: 'Flagsmith server URL: your self-hosted server, or https://api.flagsmith.com for Flagsmith Cloud',
      value: current ?? 'http://localhost:8000',
      ignoreFocusOut: true,
      validateInput: (v) => (normaliseServerUrl(v) ? undefined : 'Enter an http(s) URL, e.g. http://localhost:8000'),
    });
    if (rawUrl === undefined) return false;
    const serverUrl = normaliseServerUrl(rawUrl)!;

    const apiKey = await vscode.window.showInputBox({
      title: 'FlagLens: Connect to Flagsmith (2/2)',
      prompt: 'Organisation API key (Organisation Settings → API Keys). Stored in VS Code secret storage.',
      password: true,
      ignoreFocusOut: true,
      validateInput: (v) => (v.trim() ? undefined : 'The API key is required'),
    });
    if (apiKey === undefined) return false;

    const client = new FlagsmithClient(serverUrl, apiKey.trim());
    try {
      const projects = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Connecting to ${serverLabel(serverUrl)}…` },
        () => client.listProjects(),
      );
      this.log.appendLine(`Connected to ${serverUrl} (${projects.length} project(s)).`);
    } catch (err) {
      this.log.appendLine(`Connect to ${serverUrl} failed: ${errorMessage(err)}`);
      const choice = await vscode.window.showErrorMessage(errorMessage(err), 'Try Again');
      if (choice === 'Try Again') return this.connect();
      return false;
    }

    await this.useCredentials(serverUrl, apiKey.trim());

    if (this.cache.projects.length > 1) await this.selectProject();
    const project = this.cache.project;
    vscode.window.showInformationMessage(
      project
        ? `FlagLens connected to ${serverLabel(serverUrl)}: ${this.cache.features.length} flag(s) in "${project.name}".`
        : `FlagLens connected to ${serverLabel(serverUrl)}, but the organisation has no projects yet.`,
    );
    return true;
  }

  /** Stores a verified URL and key, then loads the flags. */
  async useCredentials(serverUrl: string, apiKey: string): Promise<void> {
    await this.credentials.storeApiKey(serverUrl, apiKey);
    this.serverUrl = serverUrl; // set before saving so the settings listener sees no change
    await saveServerUrl(serverUrl);
    this.useClient(serverUrl, apiKey);
    await this.refresh({ silent: true });
  }

  async signOut(): Promise<void> {
    if (this.serverUrl) await this.credentials.deleteApiKey(this.serverUrl);
    this.log.appendLine(`Signed out of ${this.serverUrl ?? 'Flagsmith'}.`);
    this.serverUrl = undefined;
    this.stopTimer();
    this.cache.setClient(undefined);
    vscode.window.showInformationMessage('FlagLens signed out. The API key was removed from secret storage.');
  }

  /**
   * Reloads from the server. `silent` skips the error popup (used by the timer and startup);
   * the status bar still shows the failure.
   */
  async refresh(options: { silent?: boolean } = {}): Promise<void> {
    if (!this.cache.connected) {
      if (!options.silent) await this.promptConnect();
      return;
    }
    try {
      await this.cache.refresh();
    } catch (err) {
      this.log.appendLine(`Refresh failed: ${errorMessage(err)}`);
      if (!options.silent) await this.showError(err);
      return;
    }
    await this.checkActiveEnvironment();
  }

  /**
   * If the saved environment was deleted (or never existed in this project), say so once
   * and forget it, instead of silently showing the first environment.
   */
  private async checkActiveEnvironment(): Promise<void> {
    const envs = this.cache.environments;
    if (!this.serverUrl || !envs.length) return;
    const key = this.credentials.getEnvironmentKey(this.serverUrl);
    if (!key || envs.some((e) => e.api_key === key)) return;
    await this.credentials.setEnvironmentKey(this.serverUrl, undefined);
    this.envEmitter.fire();
    this.log.appendLine(`Saved environment no longer exists; using "${envs[0].name}".`);
    void vscode.window
      .showWarningMessage(
        `FlagLens: your selected environment no longer exists in "${this.cache.project?.name ?? 'this project'}". Showing "${envs[0].name}" instead.`,
        'Select Environment',
      )
      .then((choice) => {
        if (choice) void this.selectEnvironment();
      });
  }

  async showError(err: unknown): Promise<void> {
    const actions: string[] = [];
    if (err instanceof FlagsmithApiError && err.isAuthError) actions.push('Reconnect');
    else actions.push('Retry');
    actions.push('Show Log');
    const choice = await vscode.window.showErrorMessage(errorMessage(err), ...actions);
    if (choice === 'Reconnect') await this.connect();
    else if (choice === 'Retry') await this.refresh();
    else if (choice === 'Show Log') this.log.show();
  }

  async promptConnect(): Promise<void> {
    const choice = await vscode.window.showInformationMessage(
      'FlagLens is not connected to a Flagsmith server.',
      'Connect',
    );
    if (choice === 'Connect') await this.connect();
  }

  private useClient(serverUrl: string, apiKey: string): void {
    this.serverUrl = serverUrl;
    this.cache.setClient(new FlagsmithClient(serverUrl, apiKey));
    this.cache.preferredProjectId = this.credentials.getProjectId(serverUrl);
    this.restartTimer();
  }

  private async onServerUrlSettingChanged(): Promise<void> {
    const { serverUrl } = getSettings();
    if (serverUrl === this.serverUrl) return;
    this.stopTimer();
    this.serverUrl = undefined;
    this.cache.setClient(undefined);
    await this.restore();
  }

  private restartTimer(): void {
    this.stopTimer();
    const seconds = getSettings().refreshIntervalSeconds;
    if (!this.cache.connected || seconds <= 0) return;
    this.timer = setInterval(() => void this.refresh({ silent: true }), Math.max(10, seconds) * 1000);
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  // ---- project / environment selection ----------------------------------

  get activeEnvironment(): Environment | undefined {
    const envs = this.cache.environments;
    if (!envs.length || !this.serverUrl) return undefined;
    const key = this.credentials.getEnvironmentKey(this.serverUrl);
    return envs.find((e) => e.api_key === key) ?? envs[0];
  }

  async setActiveEnvironment(env: Environment): Promise<void> {
    if (!this.serverUrl) return;
    await this.credentials.setEnvironmentKey(this.serverUrl, env.api_key);
    this.envEmitter.fire();
  }

  async selectEnvironment(): Promise<void> {
    if (!this.cache.connected) return this.promptConnect();
    const active = this.activeEnvironment;
    const picked = await vscode.window.showQuickPick(
      this.cache.environments.map((env) => ({
        label: env.name,
        description: env.api_key === active?.api_key ? 'active' : undefined,
        env,
      })),
      { title: 'FlagLens: Select Environment', placeHolder: 'Environment shown in the status bar and used by default' },
    );
    if (picked) await this.setActiveEnvironment(picked.env);
  }

  async selectProject(): Promise<void> {
    if (!this.cache.connected) return this.promptConnect();
    const projects = this.cache.projects;
    if (!projects.length) {
      vscode.window.showInformationMessage('This organisation has no projects yet.');
      return;
    }
    const picked = await vscode.window.showQuickPick(
      projects.map((p) => ({
        label: p.name,
        description: p.id === this.cache.project?.id ? 'current' : `id ${p.id}`,
        project: p,
      })),
      { title: 'FlagLens: Select Project' },
    );
    if (!picked || !this.serverUrl) return;
    await this.credentials.setProjectId(this.serverUrl, picked.project.id);
    // Environments belong to a project, so the saved one no longer applies.
    if (picked.project.id !== this.cache.project?.id) await this.credentials.setEnvironmentKey(this.serverUrl, undefined);
    this.cache.preferredProjectId = picked.project.id;
    await this.refresh();
    this.envEmitter.fire();
  }

  // ---- helpers -----------------------------------------------------------

  dashboardLink(feature?: Feature, env?: Environment): string | undefined {
    const project = this.cache.project;
    const environment = env ?? this.activeEnvironment;
    if (!this.serverUrl || !project || !environment) return undefined;
    return featureDashboardLink(
      dashboardUrlFor(getSettings(), this.serverUrl),
      project.id,
      environment.api_key,
      feature?.id,
    );
  }

  dispose(): void {
    this.stopTimer();
    for (const d of this.disposables) d.dispose();
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

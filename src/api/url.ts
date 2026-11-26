// Helpers for the server and dashboard URLs. Pure: no VS Code imports.

/**
 * Normalises what a user types as the server URL:
 * trims, adds https:// if no scheme, drops trailing slashes and a trailing /api/v1.
 * Returns undefined if the result is not a valid http(s) URL.
 */
export function normaliseServerUrl(input: string): string | undefined {
  let value = input.trim();
  if (!value) return undefined;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(value);
    value = `${isLocal ? 'http' : 'https'}://${value}`;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  let path = url.pathname.replace(/\/+$/, '');
  path = path.replace(/\/api\/v1$/i, '');
  return `${url.protocol}//${url.host}${path}`;
}

/** The Admin API base, e.g. http://localhost:8000/api/v1 */
export function apiBase(serverUrl: string): string {
  return `${serverUrl}/api/v1`;
}

/**
 * Best guess at the dashboard URL for a server.
 * Flagsmith Cloud serves the API at api.flagsmith.com and the dashboard at app.flagsmith.com;
 * self-hosted Docker serves both from the same origin.
 */
export function guessDashboardUrl(serverUrl: string): string {
  try {
    const url = new URL(serverUrl);
    if (url.hostname === 'api.flagsmith.com' || url.hostname === 'edge.api.flagsmith.com') {
      return 'https://app.flagsmith.com';
    }
  } catch {
    // fall through
  }
  return serverUrl;
}

export function featureDashboardLink(
  dashboardUrl: string,
  projectId: number,
  environmentKey: string,
  featureId?: number,
): string {
  const base = `${dashboardUrl.replace(/\/+$/, '')}/project/${projectId}/environment/${environmentKey}/features`;
  return featureId === undefined ? base : `${base}?feature=${featureId}`;
}

/** Short label for the status bar, e.g. "localhost:8000". */
export function serverLabel(serverUrl: string): string {
  try {
    const url = new URL(serverUrl);
    return url.host + (url.pathname !== '/' ? url.pathname : '');
  } catch {
    return serverUrl;
  }
}

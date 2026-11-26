import type { FetchLike } from '../../src/api/client';

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

type Route = (call: RecordedCall) => Response | Promise<Response>;

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * A fake fetch that matches "METHOD path" (path relative to /api/v1, query ignored
 * unless the key contains '?') and records every call.
 */
export function fakeFetch(routes: Record<string, Route | unknown>): {
  fetch: FetchLike;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input);
    const rel = url.pathname.replace(/^.*\/api\/v1/, '');
    const call: RecordedCall = {
      url: input,
      method: (init.method ?? 'GET').toUpperCase(),
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const candidates = [
      `${call.method} ${rel}${url.search}`,
      `${call.method} ${rel}?${url.searchParams.get('page') ? `page=${url.searchParams.get('page')}` : ''}`,
      `${call.method} ${rel}`,
    ];
    for (const key of candidates) {
      if (key in routes) {
        const route = routes[key];
        return typeof route === 'function' ? (route as Route)(call) : json(route);
      }
    }
    return json({ detail: 'Not found.' }, 404);
  };
  return { fetch, calls };
}

export function page<T>(results: T[], next: string | null = null) {
  return { count: results.length, next, previous: null, results };
}

import { useEffect, useState } from 'react';

import { IdentityApiError } from './identityApi';
import { decodeRouteGeometry, scopedPath, type RouteGeometry } from './workspaceApi';

type Read = (path: string, signal: AbortSignal) => Promise<unknown>;
type Failure = 'workspaceReadDenied' | 'workspaceReadUnavailable';
type Result = { route: RouteGeometry; failure?: never } | { route?: never; failure: Failure };
export const systemRouteLimit = 51;

export function useScopedSystemGeometry(read: Read | undefined, scopeId: string | undefined, ids: string[] | undefined) {
  const key = ids && scopeId ? JSON.stringify([scopeId, ids]) : undefined;
  const [attempt, setAttempt] = useState(0);
  const [batch, setBatch] = useState<{ key: string; attempt: number; routes: Map<string, Result>; loading: boolean }>();
  const current = batch?.key === key && batch?.attempt === attempt ? batch : undefined;

  useEffect(() => {
    if (!key || !read) return;
    const fetchGeometry = read;
    const [scope, pipelines]: [string, string[]] = JSON.parse(key);
    const request = new AbortController();
    const routes = new Map<string, Result>();
    const update = (loading: boolean) => {
      if (!request.signal.aborted) setBatch({ key, attempt, routes: new Map(routes), loading });
    };

    let next = 0;
    async function worker() {
      while (!request.signal.aborted && next < pipelines.length) {
        const id = pipelines[next++];
        const path = scopedPath('/network/pipelines/' + encodeURIComponent(id) + '/geometry', scope)!;
        try {
          const raw = await fetchGeometry(path, request.signal);
          routes.set(id, { route: decodeRouteGeometry(raw, scope, id) });
        } catch (error) {
          if (request.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
          const denied = error instanceof IdentityApiError && [401, 403].includes(error.status);
          routes.set(id, { failure: denied ? 'workspaceReadDenied' : 'workspaceReadUnavailable' });
        }
        update(true);
      }
    }

    void Promise.all(Array.from({ length: Math.min(4, pipelines.length) }, worker)).then(() => update(false));
    return () => request.abort();
  }, [key, read, attempt]);

  return {
    routes: current?.routes,
    loading: !!key && (current?.loading ?? true),
    retry: () => setAttempt((value) => value + 1),
  };
}

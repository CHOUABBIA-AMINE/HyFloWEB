import { useEffect, useRef, useState } from 'react';

import { IdentityApiError } from './identityApi';
import { decodeRouteGeometry, scopedPath, type RouteGeometry } from './workspaceApi';

type Read = (path: string, signal: AbortSignal) => Promise<unknown>;
type Failure = 'workspaceReadDenied' | 'workspaceReadUnavailable';
type Result = { route: RouteGeometry; failure?: never } | { route?: never; failure: Failure };
type Batch = { scope: string; read: Read; routes: Map<string, Result>; loading: boolean };

export function useScopedSystemGeometry(read: Read | undefined, scopeId: string | undefined, ids: string[] | undefined, membership?: Record<string, string>) {
  const key = ids && scopeId ? JSON.stringify([...new Set(ids)].map(id => [id, membership?.[id] ?? null])) : undefined;
  const [attempt, setAttempt] = useState(0);
  const [batch, setBatch] = useState<Batch>();
  const cache = useRef<Batch | undefined>(undefined);
  const current = key && batch?.scope === scopeId && batch?.read === read ? batch : undefined;

  useEffect(() => {
    if (!key || !read || !scopeId) {
      cache.current = undefined;
      setBatch(undefined);
      return;
    }
    const scope = scopeId;
    const fetchGeometry = read;
    const entries: [string, string | null][] = JSON.parse(key);
    const pipelines = entries.map(([id]) => id);
    const expected = new Map(entries);
    const request = new AbortController();
    const prior = cache.current;
    const routes = new Map<string, Result>();
    if (prior?.scope === scopeId && prior.read === read) {
      for (const id of pipelines) {
        const existing = prior.routes.get(id);
        if (existing?.route && (existing.route.pipeline.systemScopeId ?? null) === expected.get(id)) routes.set(id, existing);
      }
    }
    const pending = pipelines.filter(id => !routes.has(id));
    const update = (loading: boolean) => {
      if (request.signal.aborted) return;
      const next = { scope, read: fetchGeometry, routes: new Map(routes), loading };
      cache.current = next;
      setBatch(next);
    };
    update(pending.length > 0);
    let next = 0;
    async function worker() {
      while (!request.signal.aborted && next < pending.length) {
        const id = pending[next++];
        const path = scopedPath('/network/pipelines/' + encodeURIComponent(id) + '/geometry', scope)!;
        try {
          const raw = await fetchGeometry(path, request.signal);
          if (request.signal.aborted) return;
          const route = decodeRouteGeometry(raw, scope, id);
          if (scope.startsWith('company:') && route.pipeline.systemScopeId !== expected.get(id)) throw new Error('Changed pipeline membership');
          routes.set(id, { route });
        } catch (error) {
          if (request.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
          const denied = error instanceof IdentityApiError && [401, 403].includes(error.status);
          if (denied && scope.startsWith('company:')) {
            request.abort(); cache.current = undefined; setBatch(undefined); return;
          }
          routes.set(id, { failure: denied ? 'workspaceReadDenied' : 'workspaceReadUnavailable' });
        }
        update(true);
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker)).then(() => update(false));
    return () => request.abort();
  }, [key, scopeId, read, attempt]);

  return {
    routes: current?.routes,
    loading: !!key && (current?.loading ?? true),
    retry: () => setAttempt(value => value + 1),
  };
}

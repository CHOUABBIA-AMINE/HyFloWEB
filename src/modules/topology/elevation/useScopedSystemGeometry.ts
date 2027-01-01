import { useLayoutEffect, useRef, useState } from 'react';

import { IdentityApiError } from '../../../api/client/identityApi';
import { decodeRouteGeometry, decodeWorkspaceGeometry, workspaceGeometryPath, scopedPath, type RouteGeometry, type WorkspaceSegmentDetail, type WorkspaceRouteGeometry } from '../../../processes/workspace/workspaceApi';

type Read = (path: string, signal: AbortSignal) => Promise<unknown>;
type Failure = 'workspaceReadDenied' | 'workspaceReadUnavailable';
type Result = { route: RouteGeometry & {segmentDetails?:WorkspaceSegmentDetail[]}; workspaceRoute?:WorkspaceRouteGeometry; failure?: never } | { route?: never; workspaceRoute?:never; failure: Failure };
type Batch = { key: string; scope: string; read: Read; detailLanguage?: 'en'|'fr'|'ar'; routes: Map<string, Result>; loading: boolean };

export function useScopedSystemGeometry(read: Read | undefined, scopeId: string | undefined, ids: string[] | undefined, membership?: Record<string, string>, protectBatch = false, detailLanguage?: 'en'|'fr'|'ar') {
  const key = ids && scopeId ? JSON.stringify([...new Set(ids)].map(id => [id, membership?.[id] ?? (detailLanguage ? scopeId : null)])) : undefined;
  const [attempt, setAttempt] = useState(0);
  const [batch, setBatch] = useState<Batch>();
  const cache = useRef<Batch | undefined>(undefined);
  const [deniedRead, setDeniedRead] = useState<Read>();
  const denied = !!read && deniedRead === read;
  const current = key && batch?.key === key && batch.scope === scopeId && batch?.read === read && batch.detailLanguage===detailLanguage ? batch : undefined;

  useLayoutEffect(() => {
    if (denied || !read || !scopeId) {
      cache.current = undefined;
      setBatch(undefined);
      return;
    }
    if (!key) return;
    const scope = scopeId;
    const fetchGeometry = read;
    const entries: [string, string | null][] = JSON.parse(key);
    const pipelines = entries.map(([id]) => id);
    const expected = new Map(entries);
    const request = new AbortController();
    const prior = cache.current;
    const routes = new Map<string, Result>();
    if (prior?.scope === scopeId && prior.read === read && prior.detailLanguage===detailLanguage) {
      for (const id of pipelines) {
        const existing = prior.routes.get(id);
        if (existing?.route && (existing.route.pipeline.systemScopeId ?? null) === expected.get(id)) routes.set(id, existing);
      }
    }
    const saved = prior?.scope === scope && prior.read === read && prior.detailLanguage===detailLanguage
      ? new Map(prior.routes) : new Map<string, Result>();
    const pending = pipelines.filter(id => !routes.has(id));
    const update = (loading: boolean) => {
      if (request.signal.aborted) return;
      const next = { key, scope, read: fetchGeometry, detailLanguage, routes: new Map(routes), loading };
      for (const [id, result] of routes) if (result.route) saved.set(id, result);
      cache.current = { ...next, routes: saved };
      setBatch(next);
    };
    update(pending.length > 0);
    let next = 0;
    async function worker() {
      while (!request.signal.aborted && next < pending.length) {
        const id = pending[next++];
        const path = detailLanguage ? workspaceGeometryPath(id,detailLanguage) : scopedPath('/network/pipelines/' + encodeURIComponent(id) + '/geometry', scope)!;
        try {
          const raw = await fetchGeometry(path, request.signal);
          if (request.signal.aborted) return;
          const workspaceRoute = detailLanguage ? decodeWorkspaceGeometry(raw,id) : undefined;
          const route = workspaceRoute ?? decodeRouteGeometry(raw, scope, id);
          if(detailLanguage && route.pipeline.systemScopeId !== scope) throw new Error('Changed pipeline membership');
          if (scope.startsWith('company:') && route.pipeline.systemScopeId !== expected.get(id)) throw new Error('Changed pipeline membership');
          routes.set(id, { route, workspaceRoute });
        } catch (error) {
          if (request.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
          const denied = error instanceof IdentityApiError && [401, 403].includes(error.status);
          if (denied && (protectBatch || scope.startsWith('company:'))) {
            request.abort();
            cache.current = undefined;
            setBatch(undefined);
            setDeniedRead(() => fetchGeometry);
            return;
          }
          routes.set(id, { failure: denied ? 'workspaceReadDenied' : 'workspaceReadUnavailable' });
        }
        update(true);
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker)).then(() => update(false));
    return () => request.abort();
  }, [key, scopeId, read, attempt, protectBatch, denied, detailLanguage]);

  return {
    routes: denied ? undefined : current?.routes,
    denied,
    loading: !!key && (current?.loading ?? true),
    retry: () => { setDeniedRead(undefined); setAttempt(value => value + 1); },
  };
}

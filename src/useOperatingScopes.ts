import { useCallback, useEffect, useRef, useState } from 'react';

import { IdentityApiError, type AccountProfile, type OperatingScope, type OperatingScopePage } from './identityApi';

type ReadScopes = (afterId: string | null, signal: AbortSignal) => Promise<OperatingScopePage>;
type ScopeState = {
  items: OperatingScope[];
  nextAfterId: string | null;
  selectedId?: string;
  loading: boolean;
  error?: 'scopeDenied' | 'scopeUnavailable';
  retryPage?: string;
};

const initial: ScopeState = { items: [], nextAfterId: null, loading: true };

export function useOperatingScopes(profile: AccountProfile | undefined, read: ReadScopes) {
  const [result, setResult] = useState<{ profile: AccountProfile; scopes: ScopeState }>();
  const request = useRef<AbortController | null>(null);
  const seenCursors = useRef(new Set<string>());
  const state = result && result.profile === profile ? result.scopes : initial;

  const load = useCallback(async (
    account: AccountProfile,
    afterId: string | null = null,
    selectedId?: string,
  ) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const firstPage = afterId === null;
    if (firstPage) seenCursors.current.clear();
    const update = (change: (previous: ScopeState) => ScopeState) => {
      setResult((previous) => ({
        profile: account,
        scopes: change(previous?.profile === account ? previous.scopes : initial),
      }));
    };
    update((previous) => firstPage ? initial : { ...previous, loading: true, error: undefined });
    try {
      const page = await read(afterId, controller.signal);
      if (controller.signal.aborted) return;
      if (page.nextAfterId !== null && seenCursors.current.has(page.nextAfterId)) {
        throw new Error('Repeated operating scope cursor');
      }

      if (page.nextAfterId !== null) seenCursors.current.add(page.nextAfterId);
      update((previous) => {
        const items = firstPage ? [] : [...previous.items];
        const seen = new Set(items.map((item) => item.scopeId));
        for (const item of page.items) {
          if (seen.has(item.scopeId)) continue;
          seen.add(item.scopeId);
          items.push(item);
        }
        const preferred = firstPage ? selectedId : previous.selectedId;
        return {
          items,
          nextAfterId: page.nextAfterId,
          loading: false,
          selectedId: preferred && seen.has(preferred) ? preferred :
            (items.length === 1 && page.nextAfterId === null ? items[0].scopeId : undefined),
        };
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const denied = error instanceof IdentityApiError && [401, 403].includes(error.status);
      update((previous) => ({
        ...(denied ? initial : previous),
        loading: false,
        error: denied ? 'scopeDenied' : 'scopeUnavailable',
        retryPage: denied ? undefined : afterId ?? undefined,
      }));
    }
  }, [read]);

  useEffect(() => {
    if (profile) void load(profile);
    else setResult(undefined);
    return () => request.current?.abort();
  }, [profile, load]);

  function select(id: string) {
    if (!profile) return;
    setResult((previous) => {
      if (previous?.profile !== profile || !previous.scopes.items.some((item) => item.scopeId === id)) return previous;
      return { profile, scopes: { ...previous.scopes, selectedId: id } };
    });
  }

  return {
    ...state,
    selected: state.items.find((item) => item.scopeId === state.selectedId),
    select,
    reload: () => { if (profile) void load(profile, null, state.selectedId); },
    retry: () => { if (profile) void load(profile, state.retryPage ?? null, state.selectedId); },
    loadMore: () => {
      if (profile && state.nextAfterId !== null && !state.loading) void load(profile, state.nextAfterId);
    },
  };
}

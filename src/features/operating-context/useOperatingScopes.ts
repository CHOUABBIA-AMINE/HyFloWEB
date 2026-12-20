import { useCallback, useEffect, useRef, useState } from 'react';

import { IdentityApiError, type AccountProfile, type OperatingScope, type OperatingScopePage } from '../../api/client/identityApi';

export type ReadScopes = (afterId: string | null, signal: AbortSignal) => Promise<OperatingScopePage>;
type ScopeState = {
  items: OperatingScope[];
  nextAfterId: string | null;
  loading: boolean;
  error?: 'scopeDenied' | 'scopeUnavailable';
  retryPage?: string;
};
const initial: ScopeState = { items: [], nextAfterId: null, loading: true };

function useScopeSource(profile: AccountProfile | undefined, read: ReadScopes) {
  const [result, setResult] = useState<{ profile: AccountProfile; scopes: ScopeState }>();
  const pending = useRef<AbortController | null>(null);
  const state = result && result.profile === profile ? result.scopes : initial;
  const load = useCallback(async (account: AccountProfile, afterId: string | null = null) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const first = afterId === null;
    const update = (change: (previous: ScopeState) => ScopeState) => {
      setResult(previous => ({
        profile: account,
        scopes: change(previous?.profile === account ? previous.scopes : initial),
      }));
    };
    update(previous => first ? initial : { ...previous, loading: true, error: undefined });
    try {
      const page = await read(afterId, controller.signal);
      if (controller.signal.aborted || pending.current !== controller) return;
      update(previous => ({
        items: first ? page.items : [...previous.items, ...page.items],
        nextAfterId: page.nextAfterId, loading: false,
      }));
    } catch (error) {
      if (controller.signal.aborted || pending.current !== controller) return;
      const denied = error instanceof IdentityApiError && [401, 403].includes(error.status);
      update(previous => ({
        ...(denied || first ? initial : previous), loading: false,
        error: denied ? 'scopeDenied' : 'scopeUnavailable',
        retryPage: denied ? undefined : afterId ?? undefined,
      }));
    }
  }, [read]);
  useEffect(() => {
    if (profile) void load(profile);
    else setResult(undefined);
    return () => pending.current?.abort();
  }, [profile, load]);
  return {
    ...state,
    reload: () => { if (profile) void load(profile); },
    retry: () => { if (profile) void load(profile, state.retryPage ?? null); },
    loadMore: () => { if (profile && state.nextAfterId !== null && !state.loading && !state.error) void load(profile, state.nextAfterId); },
  };
}

export function useOperatingScopes(profile: AccountProfile | undefined, read: ReadScopes, readCompanies: ReadScopes) {
  const systems = useScopeSource(profile, read);
  const companies = useScopeSource(profile, readCompanies);
  const items = [...systems.items, ...companies.items];
  return { items, systems, companies, error: systems.error ?? companies.error };
}

export function useSystemOperatingScopes(profile: AccountProfile | undefined, read: ReadScopes) {
  return useScopeSource(profile, read);
}

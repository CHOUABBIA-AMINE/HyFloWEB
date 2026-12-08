import { useCallback, useEffect, useRef, useState } from 'react';

import { IdentityApiError, type AccountProfile, type OperatingScope, type OperatingScopePage } from './identityApi';

type ReadScopes = (afterId: string | null, signal: AbortSignal) => Promise<OperatingScopePage>;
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
  const invalidate = useCallback((account: AccountProfile) => {
    pending.current?.abort();
    setResult({ profile: account, scopes: { ...initial, loading: false, error: 'scopeDenied' } });
  }, []);
  return {
    ...state,
    reload: () => { if (profile) void load(profile); },
    retry: () => { if (profile) void load(profile, state.retryPage ?? null); },
    loadMore: () => { if (profile && state.nextAfterId !== null && !state.loading && !state.error) void load(profile, state.nextAfterId); },
    invalidate,
  };
}

export function useOperatingScopes(profile: AccountProfile | undefined, read: ReadScopes, readCompanies: ReadScopes) {
  const systems = useScopeSource(profile, read);
  const companies = useScopeSource(profile, readCompanies);
  const [preference, setPreference] = useState<{ profile: AccountProfile; id: string }>();
  const items = [...systems.items, ...companies.items];
  const loading = systems.loading || companies.loading;
  const error = systems.error ?? companies.error;
  const preferred = preference?.profile === profile ? preference?.id : undefined;
  const selected = items.find(item => item.scopeId === preferred) ??
    (preferred === undefined && !loading && !error && systems.nextAfterId === null && companies.nextAfterId === null && items.length === 1 ? items[0] : undefined);
  const invalidateCompany = useCallback((scopeId: string) => {
    if (!profile || !scopeId.startsWith('company:')) return;
    companies.invalidate(profile);
    setPreference({ profile, id: '' });
  }, [profile, companies.invalidate]);
  return {
    items, loading, error, selected, selectedId: selected?.scopeId, systems, companies, invalidateCompany,
    select: (id: string) => {
      if (profile && items.some(item => item.scopeId === id)) setPreference({ profile, id });
    },
    reload: () => {
      if (profile && selected) setPreference({ profile, id: selected.scopeId });
      systems.reload(); companies.reload();
    },
    retry: () => { if (systems.error) systems.retry(); if (companies.error) companies.retry(); },
  };
}

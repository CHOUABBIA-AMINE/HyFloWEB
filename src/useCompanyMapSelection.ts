import { useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { IdentityApiError, type AccountProfile } from './identityApi';
import type { WorkspaceContext } from './Shell';
import { decodeAssetDetail, decodeRouteGeometry, scopedPath } from './workspaceApi';

export type MapCandidate = {
  key: string;
  kind: 'pipeline' | 'facility';
  id: string;
  code: string;
  label: string;
  filtered: boolean;
  mapped: boolean;
  unlocated: boolean;
};

type Scopes = WorkspaceContext['operatingScopes'];
type Status = 'mapAdmissionPending' | 'mapAdmissionScope' | 'mapAdmissionDenied' | 'mapAdmissionUnavailable';
type Context = {
  profile: AccountProfile;
  data: object | undefined;
  candidates: readonly MapCandidate[];
  read: WorkspaceContext['readWorkspace'];
  scopes: Scopes;
  discovery: string;
  selectedId: string | undefined;
};
type Admission = {
  sequence: number;
  controller: AbortController;
  context: Context;
  candidate: MapCandidate;
  scopeId: string;
  committing: boolean;
};

function discoveryKey(scopes: Scopes) {
  return JSON.stringify(scopes ? [scopes.systems.items, scopes.systems.loading, scopes.systems.error,
    scopes.systems.nextAfterId, scopes.companies.items, scopes.companies.loading,
    scopes.companies.error, scopes.companies.nextAfterId] : null);
}

function scopeFor(scopes: Scopes) {
  if (!scopes) return undefined;
  const selected = scopes.selected;
  if (selected) return selected.kind === 'system' || selected.network ? selected.scopeId : undefined;
  const companies = scopes.companies;
  if (companies.loading || companies.error || companies.nextAfterId !== null) return undefined;
  const eligible = companies.items.filter(item => item.kind === 'company' && item.network);
  return eligible.length === 1 ? eligible[0].scopeId : undefined;
}

function destination(candidate: MapCandidate) {
  return (candidate.kind === 'pipeline' ? '/network/pipelines/' : '/network/assets/') + encodeURIComponent(candidate.id);
}

export function useCompanyMapSelection(profile: AccountProfile, data: object | undefined,
  candidates: readonly MapCandidate[], read: Context['read'], scopes: Scopes) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status>();
  const pending = useRef<Admission | null>(null);
  const sequence = useRef(0);
  const context: Context = { profile, data, candidates, read, scopes,
    discovery: discoveryKey(scopes), selectedId: scopes?.selectedId };
  const latest = useRef(context);

  function cancel() {
    sequence.current++;
    pending.current?.controller.abort();
    pending.current = null;
    setStatus(undefined);
  }

  function valid(request: Admission, current: Context) {
    return window.location.pathname === '/network/map' && pending.current === request && sequence.current === request.sequence && !request.controller.signal.aborted &&
      current.profile === request.context.profile && current.data === request.context.data &&
      current.read === request.context.read && current.discovery === request.context.discovery &&
      current.candidates.some(item => item.key === request.candidate.key && !item.filtered) &&
      (current.selectedId === request.context.selectedId ||
        (request.committing && current.selectedId === request.scopeId));
  }

  function finish(request: Admission) {
    if (!valid(request, latest.current) || latest.current.selectedId !== request.scopeId) return;
    pending.current = null;
    setStatus(undefined);
    const candidate = request.candidate;
    void navigate(destination(candidate), { state: candidate.kind === 'pipeline'
      ? { scopeId: request.scopeId, pipelineId: candidate.id }
      : { scopeId: request.scopeId, facility: candidate.id } });
  }

  useLayoutEffect(() => {
    latest.current = context;
    const request = pending.current;
    if (!request) return;
    if (!valid(request, context)) cancel();
    else if (request.committing && context.selectedId === request.scopeId) finish(request);
  });
  useLayoutEffect(() => () => {
    pending.current?.controller.abort();
    pending.current = null;
  }, []);

  async function open(key: string) {
    cancel();
    const current = latest.current;
    const candidate = current.candidates.find(item => item.key === key && !item.filtered);
    if (!current.data || !candidate || !current.read) return;
    const scopeId = scopeFor(current.scopes);
    if (!scopeId) { setStatus('mapAdmissionScope'); return; }
    const request: Admission = { sequence: sequence.current, controller: new AbortController(), context: current, candidate, scopeId, committing: false };
    pending.current = request;
    setStatus('mapAdmissionPending');
    try {
      const path = scopedPath(destination(candidate) + (candidate.kind === 'pipeline' ? '/geometry' : ''), scopeId)!;
      const value = await current.read(path, request.controller.signal);
      if (candidate.kind === 'pipeline') decodeRouteGeometry(value, scopeId, candidate.id);
      else if (decodeAssetDetail(value, scopeId).asset.assetId !== candidate.id) throw new Error('Invalid facility identity');
      if (!valid(request, latest.current)) return;
      if (latest.current.selectedId === scopeId) finish(request);
      else {
        request.committing = true;
        latest.current.scopes?.select(scopeId);
      }
    } catch (error) {
      if (!valid(request, latest.current)) return;
      pending.current = null;
      setStatus(error instanceof IdentityApiError && [401, 403].includes(error.status)
        ? 'mapAdmissionDenied' : 'mapAdmissionUnavailable');
    }
  }

  return { open, cancel, status };
}

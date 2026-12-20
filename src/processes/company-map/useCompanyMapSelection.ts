import { useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { IdentityApiError, type AccountProfile } from '../../api/client/identityApi';
import type { Language } from '../../shared/i18n/i18n';
import type { WorkspaceContext } from '../../shell/Shell';
import { decodeWorkspaceAsset, decodeWorkspaceGeometry, workspaceAssetPath, workspaceGeometryPath } from '../workspace/workspaceApi';

export type MapCandidate = {
  key: string;
  kind: 'pipeline' | 'facility';
  id: string;
  code: string;
  label: string;
  filtered: boolean;
  mapped: boolean;
  zoomHidden?: boolean;
  unlocated: boolean;
};

type Status = 'mapAdmissionPending' | 'mapAdmissionDenied' | 'mapAdmissionUnavailable';
type Context = {
  profile: AccountProfile;
  data: object | undefined;
  candidates: readonly MapCandidate[];
  read: WorkspaceContext['readWorkspace'];
  language: Language;
};
type Admission = { controller: AbortController; context: Context; candidate: MapCandidate };

function destination(candidate: MapCandidate) {
  return (candidate.kind === 'pipeline' ? '/network/pipelines/' : '/network/assets/') + encodeURIComponent(candidate.id);
}

export function useCompanyMapSelection(profile: AccountProfile, data: object | undefined,
  candidates: readonly MapCandidate[], read: Context['read'], language: Language,
  savePresentation: () => void, clearPresentation: () => void) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status>();
  const pending = useRef<Admission | null>(null);
  const context: Context = { profile, data, candidates, read, language };
  const latest = useRef(context);

  function cancel() {
    pending.current?.controller.abort();
    pending.current = null;
    setStatus(undefined);
  }

  function valid(request: Admission, current: Context) {
    return window.location.pathname === '/network/map' && pending.current === request && !request.controller.signal.aborted &&
      current.profile === request.context.profile && current.data === request.context.data &&
      current.read === request.context.read && current.language === request.context.language &&
      current.candidates.some(item => item.key === request.candidate.key && !item.filtered);
  }

  useLayoutEffect(() => {
    latest.current = context;
    const request = pending.current;
    if (!request) return;
    if (!valid(request, context)) cancel();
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
    const request: Admission = { controller: new AbortController(), context: current, candidate };
    pending.current = request;
    setStatus('mapAdmissionPending');
    try {
      const path = candidate.kind === 'pipeline' ? workspaceGeometryPath(candidate.id, current.language) : workspaceAssetPath(candidate.id, current.language);
      const value = await current.read(path, request.controller.signal);
      if (candidate.kind === 'pipeline') decodeWorkspaceGeometry(value, candidate.id);
      else decodeWorkspaceAsset(value, candidate.id);
      if (!valid(request, latest.current)) return;
      pending.current = null;
      setStatus(undefined);
      savePresentation();
      void navigate(destination(candidate));
    } catch (error) {
      if (!valid(request, latest.current)) return;
      pending.current = null;
      const denied = error instanceof IdentityApiError && [401, 403].includes(error.status);
      if (denied) clearPresentation();
      setStatus(denied ? 'mapAdmissionDenied' : 'mapAdmissionUnavailable');
    }
  }

  return { open, cancel, status };
}

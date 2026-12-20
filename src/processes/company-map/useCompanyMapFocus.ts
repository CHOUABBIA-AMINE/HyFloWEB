import { useLayoutEffect, useRef, useState } from 'react';

import { IdentityApiError, type AccountProfile } from '../../api/client/identityApi';
import type { Language } from '../../shared/i18n/i18n';
import type { WorkspaceContext } from '../../shell/Shell';
import { decodeMapFocus, mapFocusPath } from '../workspace/workspaceApi';

type Context = {
  profile: AccountProfile;
  data: object | undefined;
  read: WorkspaceContext['readWorkspace'];
  language: Language;
};
type Result = ReturnType<typeof decodeMapFocus>;
type Status = 'mapFocusPending' | 'mapFocusDenied' | 'mapFocusUnavailable';
type State = { context: Context; result?: Result; pendingKey?: string; status?: Status };
type Request = { context: Context; key: string; controller: AbortController };

// Only the latest explicit selection in the currently admitted map context may publish a result.
export function useCompanyMapFocus(context: Context, keys: ReadonlySet<string>,
  onApplied: () => void, onFailure: (denied: boolean) => void) {
  const [state, setState] = useState<State>();
  const pending = useRef<Request | null>(null);
  const latest = useRef({ context, keys, onApplied, onFailure });
  useLayoutEffect(() => { latest.current = { context, keys, onApplied, onFailure }; });
  useLayoutEffect(() => {
    setState(previous => previous?.context === context ? previous : undefined);
    return () => {
      pending.current?.controller.abort();
      pending.current = null;
    };
  }, [context]);

  function abort() {
    pending.current?.controller.abort();
    pending.current = null;
  }
  function clear() {
    abort();
    setState(undefined);
  }
  function cancelPending() {
    abort();
    setState(previous => previous?.context === context && previous.result
      ? { context, result: previous.result } : undefined);
  }
  function current(request: Request) {
    return pending.current === request && !request.controller.signal.aborted &&
      latest.current.context === request.context && latest.current.keys.has(request.key) &&
      window.location.pathname === '/network/map';
  }
  async function select(key: string) {
    const selected = latest.current;
    const read = selected.context.read;
    if (!selected.context.data || !read || !selected.keys.has(key)) return;
    abort();
    const request: Request = { context: selected.context, key, controller: new AbortController() };
    pending.current = request;
    setState(previous => ({ context: request.context,
      result: previous?.context === request.context ? previous.result : undefined,
      pendingKey: key, status: 'mapFocusPending' }));
    try {
      const value = await read(mapFocusPath(key), request.controller.signal);
      const result = decodeMapFocus(value, key);
      if (!current(request)) return;
      pending.current = null;
      latest.current.onApplied();
      setState({ context: request.context, result });
    } catch (error) {
      if (!current(request)) return;
      pending.current = null;
      const denied = error instanceof IdentityApiError && [401, 403].includes(error.status);
      latest.current.onFailure(denied);
      setState({ context: request.context, status: denied ? 'mapFocusDenied' : 'mapFocusUnavailable' });
    }
  }
  const visible = state?.context === context ? state : undefined;
  return { result: visible?.result, pendingKey: visible?.pendingKey, status: visible?.status,
    denied: visible?.status === 'mapFocusDenied', select, clear, cancelPending };
}

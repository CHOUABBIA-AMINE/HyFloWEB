import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { IdentityApiError } from '../../api/client/identityApi';

type Read = (path: string, signal: AbortSignal) => Promise<unknown>;
type Failure = 'workspaceReadDenied' | 'workspaceReadUnavailable';
type ReadState<T> = {
  key: string;
  resource: string;
  read: Read;
  decode: (value: unknown, resource: string) => T;
  value?: T;
  loading: boolean;
  failure?: Failure;
  continuation?: string;
};

export function useScopedRead<T>(
  read: Read | undefined,
  resourceId: string | undefined,
  path: string | undefined,
  decode: (value: unknown, resourceId: string) => T,
  append?: (previous: T, next: T) => T,
) {
  const [result, setResult] = useState<ReadState<T>>();
  const pending = useRef<AbortController | null>(null);
  const state = result && result.key === path && result.resource === resourceId && result.read === read && result.decode === decode
    ? result : undefined;

  const start = useCallback(async (target: string, previous?: T) => {
    if (!read || !resourceId || !path) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setResult({ key: path, resource: resourceId, read, decode, value: previous, loading: true });
    try {
      const raw = await read(target, request.signal);
      if (request.signal.aborted || pending.current !== request) return;
      const next = decode(raw, resourceId);
      const value = previous === undefined || !append ? next : append(previous, next);
      setResult({ key: path, resource: resourceId, read, decode, value, loading: false });
    } catch (error) {
      if (request.signal.aborted || pending.current !== request || (error instanceof DOMException && error.name === 'AbortError')) return;
      const denied = error instanceof IdentityApiError && [401, 403].includes(error.status);
      setResult({
        key: path, resource: resourceId, read, decode, loading: false, value: denied ? undefined : previous,
        failure: denied ? 'workspaceReadDenied' : 'workspaceReadUnavailable',
        continuation: denied || previous === undefined ? undefined : target,
      });
    }
  }, [read, resourceId, path, decode, append]);

  useLayoutEffect(() => {
    if (path) void start(path);
    return () => pending.current?.abort();
  }, [path, start]);

  return {
    value: state?.value,
    loading: Boolean(path && read && (!state || state.loading)),
    failure: state?.failure,
    retry: () => {
      if (state?.continuation) void start(state.continuation, state.value);
      else if (path) void start(path);
    },
    revalidateAdmitted: () => {
      // An explicit post-command reread may retain a previously admitted value
      // for this exact resource while loading, to avoid unmounting its editor.
      // A 401/403 clears it, and changed path/resource/reader/decoder cannot reuse it.
      if (path) void start(path, state?.failure ? undefined : state?.value);
    },
    more: (next: string | undefined) => {
      if (next && append && state?.value !== undefined && !state.loading) void start(next, state.value);
    },
  };
}

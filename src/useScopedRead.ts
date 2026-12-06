import { useCallback, useEffect, useRef, useState } from 'react';

import { IdentityApiError } from './identityApi';

type Read = (path: string, signal: AbortSignal) => Promise<unknown>;
type Failure = 'workspaceReadDenied' | 'workspaceReadUnavailable';
type ReadState<T> = {
  key: string;
  value?: T;
  loading: boolean;
  failure?: Failure;
  continuation?: string;
};

export function useScopedRead<T>(
  read: Read | undefined,
  scopeId: string | undefined,
  path: string | undefined,
  decode: (value: unknown, scopeId: string) => T,
  append?: (previous: T, next: T) => T,
) {
  const [result, setResult] = useState<ReadState<T>>();
  const pending = useRef<AbortController | null>(null);
  const state = result?.key === path ? result : undefined;

  const start = useCallback(async (target: string, previous?: T) => {
    if (!read || !scopeId || !path) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setResult({ key: path, value: previous, loading: true });
    try {
      const raw = await read(target, request.signal);
      if (request.signal.aborted) return;
      const next = decode(raw, scopeId);
      const value = previous === undefined || !append ? next : append(previous, next);
      setResult({ key: path, value, loading: false });
    } catch (error) {
      if (request.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
      const denied = error instanceof IdentityApiError && [401, 403].includes(error.status);
      setResult({
        key: path, loading: false, value: denied ? undefined : previous,
        failure: denied ? 'workspaceReadDenied' : 'workspaceReadUnavailable',
        continuation: denied || previous === undefined ? undefined : target,
      });
    }
  }, [read, scopeId, path, decode, append]);

  useEffect(() => {
    if (path) void start(path);
    return () => pending.current?.abort();
  }, [path, start]);

  return {
    value: state?.value,
    loading: Boolean(path && (!state || state.loading)),
    failure: state?.failure,
    retry: () => {
      if (state?.continuation) void start(state.continuation, state.value);
      else if (path) void start(path);
    },
    more: (next: string | undefined) => {
      if (next && append && state?.value !== undefined && !state.loading) void start(next, state.value);
    },
  };
}

import { useCallback, useEffect, useRef, useState } from 'react';

import type { Message } from './i18n';
import { identityApi, IdentityApiError, readApiJson, type AccountProfile, type Tokens } from './identityApi';

export function useApiSession() {
  const tokens = useRef<Tokens | null>(null);
  const session = useRef(0);
  const rotation = useRef<Promise<Tokens> | null>(null);
  const [profile, setProfile] = useState<AccountProfile>();
  const [schedule, setSchedule] = useState<Tokens>();
  const [notice, setNotice] = useState<Message>();
  const [closing, setClosing] = useState(false);

  const rotate = useCallback((current: Tokens) => {
    if (rotation.current) return rotation.current;
    const pending = identityApi.refresh(current.refreshToken).then((next) => {
      if (tokens.current === current) {
        tokens.current = next;
        setSchedule(next);
      }
      return next;
    }).finally(() => {
      rotation.current = null;
    });
    rotation.current = pending;
    return pending;
  }, []);

  useEffect(() => {
    if (!schedule) return;
    const now = Date.now();
    const deadline = Math.min(schedule.accessExpiresAt, schedule.sessionExpiresAt);
    const canRefresh = schedule.sessionExpiresAt - schedule.accessExpiresAt > 1000;
    const advance = canRefresh ? Math.min(30_000, Math.max(0, (deadline - now) / 2)) : 0;
    const id = window.setTimeout(async () => {
      if (tokens.current !== schedule) return;
      if (canRefresh && Date.now() < schedule.sessionExpiresAt) {
        try {
          await rotate(schedule);
          return;
        } catch {
          if (tokens.current !== schedule) return;
        }
      }
      session.current += 1;
      tokens.current = null;
      setSchedule(undefined);
      setProfile(undefined);
      setNotice('sessionEnded');
    }, Math.max(0, deadline - now - advance));
    return () => clearTimeout(id);
  }, [schedule, rotate]);

  async function signIn(username: string, password: string) {
    setNotice(undefined);
    const issued = await identityApi.login(username, password);
    try {
      const account = await identityApi.profile(issued.accessToken);
      session.current += 1;
      tokens.current = issued;
      setProfile(account);
      setSchedule(issued);
    } catch (error) {
      await identityApi.logout(issued.accessToken).catch(() => undefined);
      throw error;
    }
  }

  async function signOut() {
    const previous = tokens.current;
    session.current += 1;
    tokens.current = null;
    setSchedule(undefined);
    setProfile(undefined);
    setNotice(undefined);
    if (!previous) return;

    setClosing(true);
    try {
      const pending = rotation.current;
      const current = pending ? await pending.catch(() => previous) : previous;
      if (current.sessionExpiresAt <= Date.now()) return;
      // A failed rotation may already have consumed its input. Never send it again.
      if (pending && current === previous && current.accessExpiresAt <= Date.now()) {
        setNotice('logoutUnconfirmed');
        return;
      }
      const usable = current.accessExpiresAt > Date.now() ? current : await rotate(current);
      await identityApi.logout(usable.accessToken);
    } catch (error) {
      if (!(error instanceof IdentityApiError && error.status === 401)) setNotice('logoutUnconfirmed');
    } finally {
      setClosing(false);
    }
  }

  const authenticatedRead = useCallback(async <T>(read: (access: string) => Promise<T>, signal: AbortSignal) => {
    const generation = session.current;
    const initial = tokens.current;
    if (!initial) throw new IdentityApiError(401);

    const ensureCurrent = () => {
      signal.throwIfAborted();
      if (session.current !== generation) throw new DOMException('Session changed', 'AbortError');
    };

    let result: T;
    try {
      result = await read(initial.accessToken);
    } catch (error) {
      ensureCurrent();
      const current = tokens.current;
      if (!(error instanceof IdentityApiError) || error.status !== 401 ||
          !current || current.sessionExpiresAt <= Date.now()) throw error;
      const usable = current === initial ? await rotate(current) : current;
      ensureCurrent();
      result = await read(usable.accessToken);
    }

    ensureCurrent();
    return result;
  }, [rotate]);

  const readOperatingScopes = useCallback((afterId: string | null, signal: AbortSignal) =>
    authenticatedRead((access) => identityApi.operatingScopes(access, afterId, signal), signal), [authenticatedRead]);

  const readCompanyOperatingScopes = useCallback((afterId: string | null, signal: AbortSignal) =>
    authenticatedRead((access) => identityApi.companyOperatingScopes(access, afterId, signal), signal), [authenticatedRead]);

  const readWorkspace = useCallback((path: string, signal: AbortSignal) =>
    authenticatedRead((access) => readApiJson(path, access, signal), signal), [authenticatedRead]);

  return { profile, signIn, signOut, notice, closing, readOperatingScopes, readCompanyOperatingScopes, readWorkspace };
}

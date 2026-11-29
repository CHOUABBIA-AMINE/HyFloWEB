// Wire fields used by HyFloWEB from HyFloAPI at 8c50c6822bfe331f45db37f63cd7c2eb771fdd3d.
export interface AccountProfile {
  username: string;
  email: string | null;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  sessionExpiresAt: number;
}

export class IdentityApiError extends Error {
  constructor(readonly status: number) {
    super('HyFloAPI identity request failed');
  }
}

async function request(path: string, options: { access?: string; body?: object; logout?: true } = {}) {
  const headers = new Headers({ Accept: 'application/json' });
  if (options.access) headers.set('Authorization', 'Bearer ' + options.access);
  if (options.body) headers.set('Content-Type', 'application/json');
  const response = await fetch('/hyflo/api/v1' + path, {
    method: options.body || options.logout ? 'POST' : 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new IdentityApiError(response.status);
  return response;
}

async function issue(path: '/auth/login' | '/auth/refresh', body: object): Promise<Tokens> {
  const value = await (await request(path, { body })).json();
  const accessExpiresAt = Date.parse(value?.accessExpiresAt);
  const sessionExpiresAt = Date.parse(value?.sessionExpiresAt);
  if (value?.tokenType !== 'Bearer' || typeof value.accessToken !== 'string' || !value.accessToken ||
      typeof value.refreshToken !== 'string' || !value.refreshToken ||
      !Number.isFinite(accessExpiresAt) || !Number.isFinite(sessionExpiresAt) || accessExpiresAt <= Date.now() || sessionExpiresAt <= Date.now()) {
    throw new Error('Invalid identity token response');
  }
  return { accessToken: value.accessToken, refreshToken: value.refreshToken, accessExpiresAt, sessionExpiresAt };
}

export const identityApi = {
  login: (username: string, password: string) => issue('/auth/login', { username, password }),
  refresh: (refreshToken: string) => issue('/auth/refresh', { refreshToken }),
  logout: async (access: string) => { await request('/auth/logout', { access, logout: true }); },
  profile: async (access: string): Promise<AccountProfile> => {
    const value = await (await request('/me/profile', { access })).json();
    if (typeof value?.username !== 'string' || !value.username || (value.email !== null && typeof value.email !== 'string')) {
      throw new Error('Invalid identity profile response');
    }
    return { username: value.username, email: value.email };
  },
};

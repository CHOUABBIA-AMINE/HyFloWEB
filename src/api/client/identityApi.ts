import type { Language } from '../../shared/i18n/i18n';

// Wire fields used by HyFloWEB from HyFloAPI at 8c50c6822bfe331f45db37f63cd7c2eb771fdd3d.
export interface AccountProfile {
  username: string;
  email: string | null;
}

export type OperatingScope = { kind: 'system'; scopeId: string; label: string } |
  { kind: 'company'; scopeId: string; label: string; network: boolean; overviewInventory: boolean };

export interface OperatingScopePage {
  items: OperatingScope[];
  nextAfterId: string | null;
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

async function request(path: string, options: { access?: string; body?: object; logout?: true; signal?: AbortSignal; language?: Language; method?: 'POST' | 'PUT' } = {}) {
  const headers = new Headers({ Accept: 'application/json' });
  if (options.access) headers.set('Authorization', 'Bearer ' + options.access);
  if (options.body) headers.set('Content-Type', 'application/json');
  if (options.language) headers.set('Accept-Language', options.language);
  const timeout = AbortSignal.timeout(10_000);
  const response = await fetch('/hyflo/api/v1' + path, {
    method: options.method ?? (options.body || options.logout ? 'POST' : 'GET'),
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  });
  if (!response.ok) throw new IdentityApiError(response.status);
  return response;
}

export async function readApiJson(path: string, access: string, signal: AbortSignal, language?: Language): Promise<unknown> {
  return (await request(path, { access, signal, language })).json();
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

const positiveId = /^[1-9][0-9]{0,18}$/;
function id(value: unknown): value is string {
  return typeof value === 'string' && positiveId.test(value) && BigInt(value) <= 9223372036854775807n;
}

async function scopePage(kind: 'system' | 'company', access: string, afterId: string | null, signal: AbortSignal): Promise<OperatingScopePage> {
  const query = afterId === null ? '' : '?' + new URLSearchParams({ afterId });
  const endpoint = kind === 'company' ? '/me/company-operating-scopes' : '/me/operating-scopes';
  const value = await (await request(endpoint + query, { access, signal })).json();
  const invalid = () => { throw new Error('Invalid operating scope response'); };
  if (!Array.isArray(value?.items) || value.items.length > 100) invalid();
  const prefix = kind === 'company' ? 'company:' : 'pipeline-system:';
  let previous = afterId === null ? 0n : BigInt(afterId);
  const items: OperatingScope[] = [];
  for (const item of value.items) {
    if (!item || typeof item.scopeId !== 'string' || !item.scopeId.startsWith(prefix) ||
        typeof item.label !== 'string' || !item.label.trim()) invalid();
    const suffix = item.scopeId.slice(prefix.length);
    if (!id(suffix) || BigInt(suffix) <= previous) invalid();
    previous = BigInt(suffix);
    if (kind === 'company') {
      if (typeof item.network !== 'boolean' || typeof item.overviewInventory !== 'boolean' ||
          !(item.network || item.overviewInventory)) invalid();
      items.push({ kind, scopeId: item.scopeId, label: item.label, network: item.network, overviewInventory: item.overviewInventory });
    } else {
      items.push({ kind, scopeId: item.scopeId, label: item.label });
    }
  }
  const nextAfterId = value.nextAfterId;
  if (nextAfterId !== null && (!id(nextAfterId) || items.length === 0 ||
      BigInt(nextAfterId) !== previous)) invalid();
  return { items, nextAfterId };
}

export const identityApi = {
  operatingScopes: (access: string, afterId: string | null, signal: AbortSignal) => scopePage('system', access, afterId, signal),
  companyOperatingScopes: (access: string, afterId: string | null, signal: AbortSignal) => scopePage('company', access, afterId, signal),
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

export interface ApiCommand {
  path: string;
  method: 'POST' | 'PUT';
  body?: object;
  expectedStatus: 200 | 201 | 204 | readonly [200, 201];
}

export async function sendApiCommand(command: ApiCommand, access: string, signal: AbortSignal, language: Language): Promise<unknown> {
  const response = await request(command.path, { ...command, access, signal, language });
  if (typeof command.expectedStatus === 'number' ? response.status !== command.expectedStatus : !command.expectedStatus.some(status => status === response.status)) throw new Error('Unexpected command response status');
  if (response.status === 204) return null;
  return response.json();
}

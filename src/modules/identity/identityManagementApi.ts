import { positiveId, withQuery, page, employee } from '../organization/organizationApi';
import type { ApiCommand } from '../../api/client/identityApi';

export const paths = {
  users: '/identity/users', roles: '/identity/roles', permissions: '/identity/permissions',
  statuses: '/identity/user-statuses', actions: '/identity/actions', resources: '/identity/resource-types',
  platformRoles: '/platform/roles', platformPermissions: '/platform/permissions', groups: '/platform/groups',
  authentication: '/identity/security-history/authentication', lifecycle: '/identity/security-history/account-lifecycle',
  associations: '/identity/security-history/employee-associations', definitions: '/platform/security-history/role-definitions',
  groupEvents: '/platform/security-history/group-definitions', reconciliation: '/platform/security-history/capability-reconciliations',
  unattributed: '/platform/security-history/unattributed-authentication',
};
export type View = keyof typeof paths | 'direct' | 'platformAccounts';
export type Kind = keyof typeof paths | 'memberships' | 'direct' | 'groupGrants' | 'platformGrants' | 'association';
export type Row = { id: number } & Record<string, string | number | boolean | null>;
export type Query = Record<string, string | number | undefined>;
export type Context = { company?: number; user?: number; group?: number; system?: string; selected?: number };

const definition = 'code displayName';
const common = 'occurredAt correlationId';
const event = common + ' eventCode';
const actor = event + ' performedByUserId';
const interval = 'validFrom validTo? revokedAt? grantedBy revokedBy?';
const grant = interval + ' roleId roleCode reason';
const schemas: Record<Kind, string> = {
  users: 'username email? companyId userTypeCode userStatusCode',
  roles: definition + ' enabled', platformRoles: definition + ' enabled platformRole', groups: definition + ' enabled',
  statuses: definition, actions: definition, resources: definition,
  permissions: definition + ' actionCode? resourceTypeCode? validDefinition',
  platformPermissions: definition + ' actionCode? resourceTypeCode? platformPermission supported',
  association: 'userId employeeId?', memberships: interval + ' groupId userId active',
  direct: grant + ' userId companyId scopeType', groupGrants: grant + ' groupId companyId scopeType',
  platformGrants: grant + ' userId correlationId revocationReason? revocationCorrelationId?',
  authentication: event + ' userId identityProviderCode loginSessionId?',
  lifecycle: actor + ' userId companyId previousStatusCode? resultingStatusCode',
  associations: actor + ' userId companyId previousEmployeeId? resultingEmployeeId?',
  definitions: actor + ' roleId roleCode displayName platformRole permissionId?',
  groupEvents: actor + ' groupId groupCode displayName enabled',
  reconciliation: common + ' performedByUserId manifestId manifestDigest insertedActionCodes insertedResourceTypeCodes insertedPermissionCodes',
  unattributed: event + ' identityProviderCode',
};

function invalid(): never { throw new Error('Invalid identity contract'); }
function string(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : invalid();
}
export function systemId(value: string) {
  return /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n ? value : invalid();
}
function instant(value: unknown) {
  const date = string(value);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 19) !== date.slice(0, 19)) invalid();
  return date;
}
function field(key: string, value: unknown) {
  if (['enabled','active','platformRole','platformPermission','supported','validDefinition'].includes(key))
    return typeof value === 'boolean' ? value : invalid();
  if (['validFrom','validTo','revokedAt','occurredAt'].includes(key)) return instant(value);
  if (key.startsWith('inserted')) return Array.isArray(value) ? value.map(string).join(', ') : invalid();
  if (key.endsWith('By') || (key.endsWith('Id') && !['manifestId','correlationId','revocationCorrelationId'].includes(key)))
    return positiveId(value);
  return string(value);
}

export function decode(kind: Kind, value: unknown, context: Context = {}): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const raw = value as Record<string, unknown>;
  const row: Row = { id: positiveId(kind === 'association' ? raw.userId : raw.id) };
  for (const token of schemas[kind].split(' ')) {
    const key = token.replace(/\?$/, '');
    row[key] = token.endsWith('?') && raw[key] === null ? null : field(key, raw[key]);
  }
  if ((context.selected && row.id !== context.selected) ||
      (context.user && row.userId !== context.user) || (context.group && row.groupId !== context.group) ||
      (context.company && 'companyId' in row && row.companyId !== context.company)) invalid();
  if (kind === 'direct' || kind === 'groupGrants') {
    if (row.scopeType !== (context.system ? 'PIPELINE_SYSTEM' : 'GLOBAL') || raw.pipelineSystemId !== context.system) invalid();
    if (context.system) row.pipelineSystemId = systemId(context.system);
  }
  return row;
}

export function list(kind: Kind, raw: unknown, context: Context, after: number, limit = 100) {
  if (kind === 'statuses') {
    if (!Array.isArray(raw)) return invalid();
    return { items: raw.map(item => decode(kind, item)), nextAfterId: null };
  }
  return page(raw, item => decode(kind, item, context), after, true, limit);
}
export function employees(raw: unknown, after: number) {
  return page(raw, employee, after);
}

export type Operation = 'createUser' | 'activate' | 'suspend' | 'reactivate' | 'disable' | 'initialize' | 'reset' |
  'revokeSessions' | 'link' | 'unlink' | 'assign' | 'permanent' | 'revoke' | 'revokePlatform' | 'membership' |
  'createRole' | 'createGroup' | 'rename' | 'retire' | 'associate' | 'remove';
const suffixes: Partial<Record<Operation, string>> = {
  initialize: 'credential/initialize', reset: 'credential/reset', revokeSessions: 'sessions/revoke',
  link: 'employee/link', unlink: 'employee/unlink', revokePlatform: 'revoke',
};
export function command(operation: Operation, base: string, query: Query, form: FormData): ApiCommand {
  const get = (key: string) => String(form.get(key) ?? '');
  function required(key: string, max = 255) {
    const value = string(get(key).trim());
    return value.length <= max ? value : invalid();
  }
  const id = (key: string) => positiveId(Number(required(key)));
  const post = (suffix: string, expectedStatus: 200 | 201 | 204, body?: object): ApiCommand => ({
    path: withQuery(base + (suffix ? '/' + suffix : ''), query), method: 'POST', expectedStatus, body,
  });
  if (operation === 'revoke') return post('revoke', 204);
  if (operation === 'membership') return post('', 201, { userId: id('userId') });
  const reason = required('reason');
  const suffix = suffixes[operation] ?? operation;
  switch (operation) {
    case 'initialize': case 'reset': {
      const password = get('password');
      if (!password.trim() || Array.from(password).length < 15 || new TextEncoder().encode(password).length > 72 ||
          password !== get('repeat') || reason.includes(password.trim())) invalid();
      return post(suffix, 204, { password, reason });
    }
    case 'createUser':
      return post('', 201, { username: required('username', 64), email: required('email', 100), userTypeCode: required('userTypeCode'), reason });
    case 'link': return post(suffix, 204, { employeeId: id('employeeId'), reason });
    case 'unlink': case 'revokeSessions': case 'revokePlatform': case 'associate': case 'remove':
      return post(suffix, 204, { reason });
    case 'assign': {
      const validTo = instant(required('validTo') + ':00Z');
      if (Date.parse(validTo) <= Date.now()) invalid();
      return post('', 201, { roleId: id('roleId'), validTo, reason });
    }
    case 'permanent': return post('', 201, { roleId: id('roleId'), reason });
    case 'createRole': case 'createGroup': {
      const definition = { code: required('code', 64), displayName: required('displayName', 120), reason };
      return post('', 201, operation === 'createRole' ? { ...definition, platformRole: get('kind') === 'platform' } : definition);
    }
    case 'rename': return post(suffix, 200, { displayName: required('displayName', 120), reason });
    default: return post(suffix, 200, { reason });
  }
}

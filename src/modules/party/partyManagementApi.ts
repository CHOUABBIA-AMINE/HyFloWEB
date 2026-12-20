import { IdentityApiError, type ApiCommand } from '../../api/client/identityApi';
import { appointment, type Role, positiveId, calendarDate, type Decoder } from '../organization/organizationApi';

export const root = '/platform/parties';
export type Section = 'addresses' | 'contact-points' | 'role-assignments';
export type Catalog = 'party-types' | 'party-statuses' | 'party-roles' | 'countries' | 'localities';
export const path = (id: number) => root + '/' + positiveId(id);
export const appointmentPath = (id: number) => '/identity/users/' + positiveId(id) + '/platform-role-grants/party-manager-initialize';

function invalid(): never { throw new Error('Invalid counterparty data'); }
function text(x: unknown) { return typeof x === 'string' && x.trim() ? x : invalid(); }
function flag(x: unknown) { return typeof x === 'boolean' ? x : invalid(); }
function optional<T>(decode: Decoder<T>) { return (x: unknown) => x === null ? null : decode(x); }
function fields<T>(schema: { [K in keyof T]: Decoder<T[K]> }): Decoder<T> {
  return value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
    const row = value as Record<string, unknown>;
    return Object.fromEntries(Object.entries<Decoder<unknown>>(schema).map(([k, decode]) => [k, decode(row[k])])) as T;
  };
}

const id = positiveId;
const geo = optional(id);
const nullable = optional(text);
export const party = fields({
  id, code: text, legalName: text, tradeName: nullable, shortName: nullable, registrationNumber: nullable,
  taxIdentifier: nullable, countryId: geo, partyTypeId: id, partyTypeCode: text, partyTypeLabel: text,
  partyStatusId: id, partyStatusCode: text, partyStatusLabel: text,
});
export const lookup = fields({ id, code: text, label: text, active: flag, countryId: geo });
const address = fields({ id, partyId: id, address: text, postalCode: nullable, primaryAddress: flag, countryId: geo, localityId: geo });
const contact = fields({ id, partyId: id, contactTypeCode: text, value: text, primaryContact: flag });
const assignment = fields({ id, partyId: id, partyRoleId: id, partyRoleCode: text, partyRoleLabel: text,
  validFrom: calendarDate, validTo: optional(calendarDate) });
export type Party = ReturnType<typeof party>;
export type Child = ReturnType<typeof address | typeof contact | typeof assignment>;
export type Entry = ReturnType<typeof lookup>;

export function child(section: Section, parent: number): Decoder<Child> {
  return raw => {
    const item = section === 'addresses' ? address(raw) : section === 'contact-points' ? contact(raw) : assignment(raw);
    if (item.partyId !== parent || ('validFrom' in item && item.validTo && item.validTo <= item.validFrom)) return invalid();
    return item;
  };
}

type Profile = Pick<Party, 'legalName' | 'tradeName' | 'shortName' | 'registrationNumber' | 'taxIdentifier' | 'countryId' | 'partyTypeId'>;
type Input = {
  create: Profile & { code: string; partyStatusId: number };
  amend: Profile;
  status: { partyStatusId: number };
  addresses: Omit<ReturnType<typeof address>, 'partyId' | 'id'>;
  'contact-points': Omit<ReturnType<typeof contact>, 'partyId' | 'id'>;
  'role-assignments': { partyRoleId: number; validFrom: string; validTo: string | null };
  end: { validTo: string };
};
export type Action = keyof Input;
export function command(action: Action, data: FormData, parent?: Party, item?: Child): ApiCommand {
  const get = (key: string) => String(data.get(key) ?? '').trim();
  const required = (key: string) => text(get(key));
  const number = (key: string) => positiveId(Number(get(key)));
  const countryId = get('countryId') ? number('countryId') : null;
  const reason = required('reason');
  if (reason.length > 255) return invalid();
  const profile = (): Profile => ({
    legalName: required('legalName'), tradeName: get('tradeName') || null, shortName: get('shortName') || null,
    registrationNumber: get('registrationNumber') || null, taxIdentifier: get('taxIdentifier') || null,
    countryId, partyTypeId: number('partyTypeId'),
  });
  const write = <K extends Action>(kind: K, url: string, fields: Input[K], put = false): ApiCommand => ({
    method: put ? 'PUT' : 'POST', path: url, body: { ...fields, reason },
    expectedStatus: put || kind === 'status' || kind === 'end' ? 200 : 201,
  });
  if (action === 'create') return write(action, root, { ...profile(), code: required('code'), partyStatusId: number('partyStatusId') });
  if (!parent || (item && item.partyId !== parent.id)) return invalid();
  const url = path(parent.id);
  const suffix = item ? '/' + id(item.id) : '';
  const today = new Date().toISOString().slice(0, 10);
  switch (action) {
    case 'amend': return write(action, url, profile(), true);
    case 'status': {
      const partyStatusId = number('partyStatusId');
      if (partyStatusId === parent.partyStatusId) return invalid();
      return write(action, url + '/status', { partyStatusId });
    }
    case 'addresses': return write(action, url + '/addresses' + suffix, {
      address: required('address'), postalCode: get('postalCode') || null, primaryAddress: data.has('primaryAddress'),
      countryId, localityId: get('localityId') ? number('localityId') : null,
    }, !!item);
    case 'contact-points': return write(action, url + '/contact-points' + suffix, {
      contactTypeCode: required('contactTypeCode'), value: required('value'), primaryContact: data.has('primaryContact'),
    }, !!item);
    case 'role-assignments': {
      const validFrom = calendarDate(get('validFrom'));
      const validTo = get('validTo') ? calendarDate(get('validTo')) : null;
      if (validFrom < today || (validTo && validTo <= validFrom)) return invalid();
      return write(action, url + '/role-assignments', { partyRoleId: number('partyRoleId'), validFrom, validTo });
    }
    case 'end': {
      const validTo = calendarDate(get('validTo'));
      if (!item || !('validFrom' in item) || validTo < today || validTo <= item.validFrom ||
          (item.validTo && validTo >= item.validTo)) return invalid();
      return write(action, url + '/role-assignments' + suffix + '/end', { validTo });
    }
  }
}

export const partyPermission = fields({
  id, code: (value: unknown) => text(value), supported: (v: unknown) => v === true ? true : invalid(),
  platformPermission: (v: unknown) => v === true ? true : invalid(),
});

export async function verifyAppointment(raw: unknown, target: number, role: Role,
  read: (path: string, signal: AbortSignal) => Promise<unknown>, signal: AbortSignal) {
  const verify = (value: unknown) => {
    const grant = appointment(value, target, role.id);
    if (grant.roleCode !== role.code || (value as Record<string, unknown>).validTo !== null) return invalid();
    return grant;
  };
  const grant = verify(raw);
  const after = grant.id - 1;
  try {
    const rows = await read('/identity/users/' + target + '/platform-role-grants?afterId=' + after, signal);
    if (!Array.isArray(rows) || verify(rows[0]).id !== grant.id) return invalid();
  } catch (error) {
    if (!(error instanceof IdentityApiError && error.status === 403)) throw error;
  }
}

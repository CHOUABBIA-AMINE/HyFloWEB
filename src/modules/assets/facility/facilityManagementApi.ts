import type { ApiCommand } from '../../../api/client/identityApi';
import { visualReference } from '../../../features/facility-symbols/facilitySymbols';
import { appointment, calendarDate, positiveId, withQuery, type Decoder } from '../../organization/organizationApi';

export const root = '/facilities';
// Pinned Facility.CAPACITY_UNIT_CODE; creation has no detail response yet.
export const capacityUnitCode = 'CUBIC_METRE_PER_HOUR';
export const readPermission = 'facility.read';
export const managePermission = 'facility.manage';
export type Catalog = 'owners' | 'facility-types' | 'asset-statuses' | 'products' | 'parties' | 'party-roles' | 'countries' | 'localities';
export type Section = 'products' | 'parties';
export type Action = 'create' | 'profile' | 'ownership' | 'status' | 'parent' | 'lifecycle' | 'location' | 'product' | 'party' | 'unlink-product' | 'unlink-party';

function invalid(): never { throw new Error('Invalid facility contract'); }
export function cursor(value: unknown): string {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value) || BigInt(value) > 9223372036854775807n) return invalid();
  return value;
}
export function id(value: unknown): string { const result = cursor(value); return result === '0' ? invalid() : result; }
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid();
}
function text(value: unknown): string { return typeof value === 'string' ? value : invalid(); }
function required(value: unknown): string { const result = text(value); return result.trim() ? result : invalid(); }
function flag(value: unknown): boolean { return typeof value === 'boolean' ? value : invalid(); }
function finite(value: unknown): number { return typeof value === 'number' && Number.isFinite(value) ? value : invalid(); }
function nullable<T>(decode: Decoder<T>) { return (value: unknown): T | null => value === null ? null : decode(value); }
function fields<T>(schema: { [K in keyof T]: Decoder<T[K]> }): Decoder<T> {
  return value => {
    const row = object(value);
    return Object.fromEntries(Object.entries<Decoder<unknown>>(schema).map(([key, decode]) => [key, decode(row[key])])) as T;
  };
}
const optionalId = nullable(id);
const optionalText = nullable(text);
const optionalDate = nullable(calendarDate);
function capacity(value: unknown) {
  const result = text(value);
  if (!/^[0-9]{1,13}(?:\.[0-9]{1,6})?$/.test(result) || !/[1-9]/.test(result)) return invalid();
  return result;
}
const coordinate = (limit: number) => (raw: unknown) => {
  const value = finite(raw);
  return Math.abs(value) <= limit ? value : invalid();
};
export const lookup = fields({
  id, code: optionalText, label: optionalText, active: nullable(flag), countryId: optionalId,
  categoryId: optionalId, categoryCode: optionalText, categoryLabel: optionalText,
  station: nullable(flag), markerKind: optionalText, graphicalSymbolRef: visualReference,
});
const summaryFields = {
  facilityId: id, code: required, name: required, version: cursor, facilityType: lookup,
  assetStatus: lookup, locationId: optionalId, decommissioningDate: optionalDate, retirementDate: optionalDate,
};
export const summary = fields(summaryFields);
const location = fields({
  locationId: id, nameAr: optionalText, nameFr: optionalText, nameEn: optionalText,
  latitudeDeg: nullable(coordinate(90)), longitudeDeg: nullable(coordinate(180)), elevationM: nullable(finite), localityId: optionalId,
});
const decodeDetail = fields({
  ...summaryFields, nominalCapacity: nullable(capacity), capacityUnitCode: optionalText,
  installationDate: optionalDate, commissioningDate: optionalDate,
  ownerOrganizationUnitId: id, ownerLabel: optionalText,
  managerOrganizationUnitId: optionalId, managerLabel: optionalText,
  supplierPartyId: optionalId, supplierLabel: optionalText,
  parentFacilityId: optionalId, parentLabel: optionalText, location: nullable(location),
});
export function detail(value: unknown, selected: string) {
  const row = decodeDetail(value);
  if (row.facilityId !== selected || (row.location?.locationId ?? null) !== row.locationId) return invalid();
  return row;
}
const product = fields({ associationId: id, facilityId: id, product: lookup });
const party = fields({ associationId: id, facilityId: id, party: lookup, partyRole: lookup });
export function child(section: Section, parent: string): Decoder<Association> {
  return raw => {
    const row = section === 'products' ? product(raw) : party(raw);
    return row.facilityId === parent ? row : invalid();
  };
}
export type Summary = ReturnType<typeof summary>;
export type Detail = ReturnType<typeof detail>;
export type Lookup = ReturnType<typeof lookup>;
export type Association = ReturnType<typeof product> | ReturnType<typeof party>;
export function page<T>(value: unknown, decode: Decoder<T>, key: (row: T) => string, after: string) {
  const raw = object(value);
  if (!Array.isArray(raw.items) || raw.items.length > 100) return invalid();
  let last = BigInt(cursor(after));
  const items = raw.items.map(item => {
    const row = decode(item);
    const next = BigInt(id(key(row)));
    if (next <= last) return invalid();
    last = next;
    return row;
  });
  const nextAfterId = optionalId(raw.nextAfterId);
  if (nextAfterId !== null && (!items.length || BigInt(nextAfterId) !== last)) return invalid();
  return { items, nextAfterId };
}
export const path = (facilityId: string) => root + '/' + id(facilityId);
export const scoped = (url: string, company: string, query: Record<string, string | undefined> = {}) =>
  withQuery(url, { ...query, companyId: id(company) });

export function command(action: Action, data: FormData, company: string, selected?: Detail, association?: Association, source?: Detail): ApiCommand {
  const raw = (key: string) => text(data.get(key) ?? '').trim();
  const optional = (key: string, max = 160) => { const v = raw(key); return v.length > max ? invalid() : v || null; };
  const mandatory = (key: string, max: number) => required(optional(key, max));
  const ref = (key: string) => id(raw(key));
  const optRef = (key: string) => nullable(id)(optional(key));
  const date = (key: string) => nullable(calendarDate)(optional(key));
  const reason = mandatory('reason', 255);
  const profile = () => ({
    name: mandatory('name', 160), nominalCapacity: nullable(capacity)(optional('nominalCapacity')),
    installationDate: date('installationDate'), commissioningDate: date('commissioningDate'),
    managerOrganizationUnitId: optRef('managerOrganizationUnitId'), supplierPartyId: optRef('supplierPartyId'),
    facilityTypeId: ref('facilityTypeId'),
  });
  const request = (url: string, method: 'POST' | 'PUT', expectedStatus: 200 | 201, body: object): ApiCommand =>
    ({ path: scoped(url, company), method, expectedStatus, body });
  if (action === 'create') return request(root, 'POST', 201, {
    ...profile(), code: mandatory('code', 64), ownerOrganizationUnitId: ref('ownerOrganizationUnitId'),
    assetStatusId: ref('assetStatusId'), parentFacilityId: optRef('parentFacilityId'), reason,
  });
  if (!selected || (association && association.facilityId !== selected.facilityId)) return invalid();
  const target = path(selected.facilityId);
  const revision = { expectedVersion: cursor(selected.version), reason };
  const put = (suffix: string, body: object) => request(target + '/' + suffix, 'PUT', 200, { ...body, ...revision });
  const post = (suffix: string, body: object, status: 200 | 201 = 201) => request(target + '/' + suffix, 'POST', status, { ...body, ...revision });
  switch (action) {
    case 'profile': return put(action, profile());
    case 'ownership': return put(action, { ownerOrganizationUnitId: ref('ownerOrganizationUnitId') });
    case 'status': return put(action, { assetStatusId: ref('assetStatusId') });
    case 'parent': return put(action, { parentFacilityId: optRef('parentFacilityId') });
    case 'lifecycle': return put(action, { decommissioningDate: date('decommissioningDate'), retirementDate: date('retirementDate') });
    case 'location': {
      const mode = raw('mode');
      if (mode === 'CLEAR') return put(action, { mode });
      if (mode === 'ASSIGN' && source && source.facilityId === ref('sourceFacilityId') && source.locationId)
        return put(action, { mode, sourceFacilityId: source.facilityId, locationId: source.locationId });
      if (mode !== 'REPLACE') return invalid();
      const number = (key: string, limit?: number) => {
        const value = mandatory(key, 100);
        const parsed = finite(Number(value));
        return limit === undefined ? parsed : coordinate(limit)(parsed);
      };
      return put(action, { mode, replacement: {
        nameAr: optional('nameAr', 120), nameFr: optional('nameFr', 120), nameEn: optional('nameEn', 120),
        latitudeDeg: number('latitudeDeg', 90), longitudeDeg: number('longitudeDeg', 180),
        elevationM: optional('elevationM') === null ? null : number('elevationM'), localityId: optRef('localityId'),
      } });
    }
    case 'product': return post('products', { productId: ref('productId') });
    case 'party': return post('parties', { partyId: ref('partyId'), partyRoleId: ref('partyRoleId') });
    case 'unlink-product':
      if (!association || !('product' in association)) return invalid();
      return post('products/' + id(association.associationId) + '/unlink', {}, 200);
    case 'unlink-party':
      if (!association || !('party' in association)) return invalid();
      return post('parties/' + id(association.associationId) + '/unlink', {}, 200);
  }
}
const result = fields({ facilityId: id, version: cursor, associationId: optionalId });
export function acknowledge(raw: unknown, action: Action, selected?: Detail, association?: Association) {
  const row = result(raw);
  if (selected && (row.facilityId !== selected.facilityId || BigInt(row.version) <= BigInt(selected.version))) return invalid();
  const linked = action === 'product' || action === 'party';
  const unlinked = action.startsWith('unlink-');
  if (linked && row.associationId === null || unlinked && row.associationId !== association?.associationId ||
      !linked && !unlinked && row.associationId !== null) return invalid();
  return row;
}
export function appointmentCommand(user: number, company: number, readRole: number, manageRole: number, reason: string): ApiCommand {
  if (readRole === manageRole || !reason.trim() || reason.length > 255) return invalid();
  return { method: 'POST', expectedStatus: 201,
    path: withQuery('/identity/users/' + positiveId(user) + '/role-grants/facility-manager-initialize', { companyId: positiveId(company) }),
    body: { readRoleId: positiveId(readRole), manageRoleId: positiveId(manageRole), reason } };
}
export function appointmentPair(raw: unknown, user: number, company: number, readRole: number, manageRole: number) {
  const value = object(raw);
  const read = appointment(value.readGrant, user, readRole, company);
  const manage = appointment(value.manageGrant, user, manageRole, company);
  if (read.id === manage.id || object(value.readGrant).validTo !== null || object(value.manageGrant).validTo !== null) return invalid();
  return { read, manage };
}


// Section drafts use existing commands; they are not atomic transactions.
export type InformationSection = 'summary' | 'lifecycle';
export type SectionAction = 'profile' | 'ownership' | 'status' | 'parent' | 'lifecycle';
export type SectionStep = { action: SectionAction; request: ApiCommand };

export function sectionPlan(section: InformationSection, draft: FormData, company: string, row: Detail): SectionStep[] {
  const data = new FormData();
  const copy = (key: string) => { const value = draft.get(key); if (typeof value !== 'string') return invalid(); data.set(key, value); };
  const preserve = (key: string, value: string | null) => data.set(key, value ?? '');
  copy('reason');
  const profileValues = { name: row.name, nominalCapacity: row.nominalCapacity,
    installationDate: row.installationDate, commissioningDate: row.commissioningDate,
    managerOrganizationUnitId: row.managerOrganizationUnitId, supplierPartyId: row.supplierPartyId,
    facilityTypeId: row.facilityType.id };
  for (const [key, value] of Object.entries(profileValues)) {
    if (section === 'summary' ? !['installationDate', 'commissioningDate'].includes(key) : ['installationDate', 'commissioningDate'].includes(key)) copy(key);
    else preserve(key, value);
  }
  const steps: SectionStep[] = [];
  const add = (action: SectionAction, previous: Record<string, unknown>) => {
    const request = command(action, data, company, row);
    const body = object(request.body);
    if (Object.entries(previous).some(([key, value]) => body[key] !== value)) steps.push({ action, request });
  };
  add('profile', profileValues);
  if (section === 'summary') {
    copy('ownerOrganizationUnitId'); copy('assetStatusId'); copy('parentFacilityId');
    add('parent', { parentFacilityId: row.parentFacilityId });
    add('ownership', { ownerOrganizationUnitId: row.ownerOrganizationUnitId });
    add('status', { assetStatusId: row.assetStatus.id });
  } else {
    copy('decommissioningDate'); copy('retirementDate');
    add('lifecycle', { decommissioningDate: row.decommissioningDate, retirementDate: row.retirementDate });
  }
  return steps;
}

export class SectionSaveError extends Error {
  constructor(readonly acknowledged: readonly SectionAction[], readonly original: unknown) {
    super('Facility section save interrupted; authoritative refresh required');
  }
}

// Callbacks must use the existing company-scoped authenticated transport.
// Stop on any failure, including an intervening version change; never retry.
export async function saveSection(plan: readonly SectionStep[], initial: Detail,
  send: (request: ApiCommand) => Promise<unknown>, read: () => Promise<unknown>, signal: AbortSignal) {
  let current = initial;
  const acknowledged: SectionAction[] = [];
  try {
    for (const step of plan) {
      if (signal.aborted) throw new Error('Aborted');
      const request = { ...step.request, body: { ...object(step.request.body), expectedVersion: current.version } };
      const receipt = acknowledge(await send(request), step.action, current);
      acknowledged.push(step.action);
      if (signal.aborted) throw new Error('Aborted');
      const refreshed = detail(await read(), initial.facilityId);
      if (refreshed.version !== receipt.version) return invalid();
      current = refreshed;
    }
    return { row: current, acknowledged };
  } catch (error) {
    throw new SectionSaveError(acknowledged, error);
  }
}

// W15-A: connection revisions are distinct from Facility aggregate revisions.
// API contract pinned to ccc587f79380024aa9d3c1d64d27bb9860294c0d.
const decodeConnection = fields({ connectionId: id, version: cursor, peer: summary });
export type Connection = ReturnType<typeof decodeConnection>;
export function connection(origin: string): Decoder<Connection> {
  const originId = id(origin);
  return raw => {
    const row = decodeConnection(raw);
    return row.peer.facilityId === originId ? invalid() : row;
  };
}
export function connectionPage(raw: unknown, origin: string, after: string) {
  return page(raw, connection(origin), row => row.connectionId, after);
}
export function connectionsPath(origin: string, company: string, after = '0') {
  return scoped(path(origin) + '/connections', company, { afterId: cursor(after) });
}
export type ConnectionAction = 'connect' | 'unlink-connection';
export function connectionCommand(action: ConnectionAction, data: FormData, company: string,
  origin: Detail, selected?: Connection): ApiCommand {
  const reason = required(text(data.get('reason')).trim());
  if (reason.length > 255) return invalid();
  const target = path(origin.facilityId) + '/connections';
  if (action === 'connect') {
    const peerFacilityId = id(data.get('peerFacilityId'));
    if (peerFacilityId === origin.facilityId) return invalid();
    return { path: scoped(target, company), method: 'POST', expectedStatus: 201,
      body: { peerFacilityId, expectedVersion: cursor(origin.version), reason } };
  }
  if (!selected || id(selected.peer.facilityId) === origin.facilityId) return invalid();
  return { path: scoped(target + '/' + id(selected.connectionId) + '/unlink', company),
    method: 'POST', expectedStatus: 200, body: { expectedVersion: cursor(selected.version), reason } };
}
const connectionReceipt = fields({ facilityId: id, facilityVersion: cursor,
  connectionId: id, connectionVersion: nullable(cursor) });
export function acknowledgeConnection(raw: unknown, action: ConnectionAction, origin: Detail, selected?: Connection) {
  const row = connectionReceipt(raw);
  if (row.facilityId !== origin.facilityId || BigInt(row.facilityVersion) <= BigInt(cursor(origin.version))) return invalid();
  if (action === 'connect') {
    if (row.connectionVersion === null || BigInt(row.facilityVersion) !== BigInt(origin.version) + 1n) return invalid();
  } else if (!selected || row.connectionId !== selected.connectionId || row.connectionVersion !== null) return invalid();
  return row;
}

// W15-B: recorded hierarchy, pinned to API 9e2a2e4bd326723c2eb92d355a86d74d0b916de3.
export function childrenPath(parent: string, company: string, after = '0', limit = 100) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return invalid();
  return scoped(path(parent) + '/children', company, { afterId: cursor(after), limit: String(limit) });
}
export function childrenPage(raw: unknown, parent: string, after: string, limit = 100) {
  const parentId = id(parent);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return invalid();
  const decoded = page(raw, value => {
    const row = summary(value);
    return row.facilityId === parentId ? invalid() : row;
  }, row => row.facilityId, after);
  if (decoded.items.length > limit) return invalid();
  return decoded;
}
export type CompositionAction = 'link' | 'reassign' | 'unlink';
// Child must come from an independently admitted detail read, not a lookup row.
export function compositionCommand(action: CompositionAction, company: string,
  parent: string, child: Detail, reasonText: string): ApiCommand {
  const parentId = id(parent), childId = id(child.facilityId);
  const current = child.parentFacilityId === null ? null : id(child.parentFacilityId);
  const reason = required(reasonText.trim());
  if (reason.length > 255 || parentId === childId || current === childId) return invalid();
  if (action === 'link' ? current !== null : action === 'reassign'
      ? current === null || current === parentId : action === 'unlink' ? current !== parentId : true) return invalid();
  return { path: scoped(path(childId) + '/parent', company), method: 'PUT', expectedStatus: 200,
    body: { parentFacilityId: action === 'unlink' ? null : parentId,
      expectedCurrentParentId: current ?? '0', expectedVersion: cursor(child.version), reason } };
}
export function acknowledgeComposition(raw: unknown, child: Detail) {
  return acknowledge(raw, 'parent', child);
}
export function compositionReadback(raw: unknown, child: Detail, receipt: ReturnType<typeof acknowledgeComposition>,
  expectedParent: string | null) {
  const row = detail(raw, id(child.facilityId));
  if (receipt.facilityId !== child.facilityId || BigInt(receipt.version) <= BigInt(cursor(child.version)) ||
      row.version !== receipt.version || row.parentFacilityId !== (expectedParent === null ? null : id(expectedParent))) return invalid();
  return row;
}

// W15-C: Facility-indexed Equipment installations, pinned to API 702ff39790071743e600108b522a903cc3574cec.
export const equipmentReadPermission = 'equipment.read';
export const equipmentManagePermission = 'equipment.manage';
export const installationManagePermission = 'equipment-installation.manage';
const decodeEquipmentComposition = fields({
  installationId: id, equipmentId: id, equipmentVersion: cursor,
  code: required, name: required, equipmentType: lookup,
  installationDate: calendarDate, commissioningDate: optionalDate, removalDate: optionalDate,
});
export type EquipmentCompositionEntry = ReturnType<typeof decodeEquipmentComposition>;
export function equipmentCompositionPath(facility: string, company: string, asOfDate: string,
  after = '0', limit = 100) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return invalid();
  return scoped(path(facility) + '/equipment', company, {
    asOfDate: calendarDate(asOfDate), afterId: cursor(after), limit: String(limit),
  });
}
export function equipmentCompositionPage(raw: unknown, asOfDate: string, after: string, limit = 100) {
  const date = calendarDate(asOfDate);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return invalid();
  const decoded = page(raw, value => {
    const row = decodeEquipmentComposition(value);
    if (row.installationDate > date || (row.removalDate !== null && row.removalDate <= date)) return invalid();
    return row;
  }, row => row.installationId, after);
  if (decoded.items.length > limit) return invalid();
  return decoded;
}

import { registerBase, registerObject, registerReference, nullableText } from '../../../shared/presentation/registerPage';
export function facilityRegisterRow(raw: unknown) {
  const row = registerObject(raw);
  return { ...registerBase(row), facilityType: registerReference(row.facilityType), assetStatus: registerReference(row.assetStatus),
    ownerOrganizationUnit: registerReference(row.ownerOrganizationUnit), managerOrganizationUnit: registerReference(row.managerOrganizationUnit), locality: nullableText(row.locality) };
}
export function registerLookup(catalog: Catalog, searchable = false) {
  return (company: string, cursor: string, _values: Record<string,string>, search: string) =>
    scoped(root + '/lookups/' + catalog, company, { afterId: cursor, search: searchable && search.trim() ? search.trim() : undefined });
}

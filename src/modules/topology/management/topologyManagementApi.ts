import type { ApiCommand } from '../../../api/client/identityApi';
import { calendarDate, positiveId, withQuery } from '../../organization/organizationApi';
import { cursor, id, appointmentPair } from '../../assets/facility/facilityManagementApi';

export { appointmentPair };
export const readPermission = 'topology.read';
export const managePermission = 'topology.manage';
export const root = '/topology/systems';
export function appointmentCommand(user: number, company: number, readRole: number, manageRole: number, reason: string): ApiCommand {
  if (readRole === manageRole || !reason.trim() || reason.trim().length > 255) invalid();
  return { method: 'POST', expectedStatus: 201,
    path: withQuery('/identity/users/' + positiveId(user) + '/role-grants/network-manager-initialize', { companyId: positiveId(company) }),
    body: { readRoleId: positiveId(readRole), manageRoleId: positiveId(manageRole), reason: reason.trim() } };
}

export const keys = {
  systems: 'systemId', pipelines: 'pipelineId', segments: 'segmentId', coordinates: 'coordinateId',
  nodes: 'nodeId', connections: 'connectionId', suppliers: 'supplierId', facilities: 'associationId',
} as const;
export type Kind = keyof typeof keys;
export type Parent = { systemId?: string; pipelineId?: string; segmentId?: string };
export type Stamp = { version: string; revisionBlocked: boolean };
export type Ref = { id: string; label: string | null; code: string | null; active: boolean | null };
export type Row = Stamp & { id: string; values: Record<string, string>; refs: Record<string, Ref> };
export type Page<T> = { items: T[]; next?: string };
export type Read = (path: string, signal: AbortSignal) => Promise<unknown>;
export const catalogs: Record<string, string> = {
  ownerOrganizationUnitId: 'owners', managerOrganizationUnitId: 'owners', facilityId: 'facilities',
  departureFacilityId: 'facilities', arrivalFacilityId: 'facilities', partyId: 'parties', productId: 'products',
  pipelineSystemTypeId: 'system-types', pipelineTypeId: 'pipeline-types', operationalStatusId: 'operational-statuses',
  connectionTypeId: 'connection-types', flowDirectionId: 'flow-directions',
};
const ownership = ['ownerOrganizationUnitId'];
const status = ['operationalStatusId'];
const endpoints = ['departureFacilityId', 'arrivalFacilityId'];
const lifecycle = ['installationDate', 'commissioningDate', 'decommissioningDate', 'retirementDate'];
const groups = {
  systems: { profile: ['nameAr', 'nameFr', 'nameEn', 'pipelineSystemTypeId'], ownership, status,
    lifecycle: ['commissioningDate', 'retirementDate'], product: ['productId'] },
  pipelines: { profile: ['name', 'pipelineTypeId'], technical: ['nominalDiameter', 'nominalThickness', 'nominalRoughness',
    'nominalConstructionMaterial', 'lengthKm', 'designMaxPressureBarAbsolute', 'designMinPressureBarAbsolute',
    'operatingMaxPressureBarAbsolute', 'operatingMinPressureBarAbsolute', 'designCapacity', 'operatingCapacity'],
    endpoints, ownership, status, lifecycle },
  segments: { profile: ['name', 'terrainType'], technical: ['outsideDiameterMm', 'wallThicknessMm', 'lengthKm', 'roughnessMm'],
    chainage: ['startPointKm', 'endPointKm'], endpoints, manager: ['managerOrganizationUnitId'], status, lifecycle },
  coordinates: { correct: ['latitudeDeg', 'longitudeDeg', 'elevationM', 'chainageKm'] },
  nodes: { correct: ['name'] },
  connections: { correct: ['from', 'to', 'pipelineSegmentId', 'connectionTypeId', 'flowDirectionId'] },
  suppliers: { correct: ['partyId', 'pipelineSegmentId', 'supplyDate', 'contractReference', 'batchReference'] },
  facilities: { unlink: [] },
};
export type Action = 'create' | 'profile' | 'ownership' | 'status' | 'lifecycle' | 'product' | 'technical' |
  'endpoints' | 'chainage' | 'manager' | 'correct' | 'unlink';
export const actions = (kind: Kind) => Object.keys(groups[kind]) as Action[];
export const hasDetail = (kind: Kind) => ['systems', 'pipelines', 'segments'].includes(kind);
export function fields(kind: Kind, action: Action): string[] {
  const choices: Partial<Record<Action, string[]>> = groups[kind];
  if (action !== 'create') return choices[action] ?? invalid();
  if (kind === 'nodes') return invalid();
  if (kind === 'facilities') return ['facilityId'];
  const fixed = kind === 'coordinates' ? ['sequence'] : kind === 'suppliers' ? [] : ['code'];
  return [...fixed, ...Object.values(choices).flat()];
}
const required = new Set(['code', 'name', 'nominalDiameter', 'lengthKm', 'wallThicknessMm', 'outsideDiameterMm',
  'startPointKm', 'endPointKm', 'latitudeDeg', 'longitudeDeg', 'sequence', 'partyId', 'pipelineSystemTypeId',
  'pipelineTypeId', 'ownerOrganizationUnitId', 'operationalStatusId', 'connectionTypeId', 'flowDirectionId',
  'fromNodeId', 'toNodeId']);
export const mandatory = (key: string, kind: Kind) => required.has(key) || key === 'facilityId' && kind === 'facilities';
export const decimal = (key: string) => /(Km|Mm|Deg|BarAbsolute|Capacity)$/.test(key) || key === 'elevationM';
export const units: Partial<Record<Kind, Record<string, string>>> = {
  pipelines: { lengthUnit: 'KILOMETRE', pressureUnit: 'BAR_ABSOLUTE', capacityUnit: 'CUBIC_METRE_PER_HOUR' },
  segments: { lengthUnit: 'KILOMETRE', dimensionUnit: 'MILLIMETRE', chainageUnit: 'KILOMETRE' },
  coordinates: { datum: 'WGS84', angularUnit: 'DEGREE', elevationUnit: 'METRE', chainageUnit: 'KILOMETRE' },
};
function invalid(): never { throw new Error('Invalid network contract'); }
function object(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : invalid();
}
function exact(raw: unknown, names: string[]) {
  const data = object(raw);
  if (Object.keys(data).length !== names.length || names.some(k => !Object.hasOwn(data, k))) invalid();
  return data;
}
function text(raw: unknown) { return typeof raw === 'string' && raw.trim() ? raw : invalid(); }
function flag(raw: unknown) { return typeof raw === 'boolean' ? raw : invalid(); }
function sequence(raw: unknown) {
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 && raw <= 2147483647 ? raw : invalid();
}
function scalar(key: string, raw: unknown) {
  if (key === 'sequence') return String(sequence(raw));
  if (key.endsWith('Id')) return id(raw);
  if (key.endsWith('Date')) return calendarDate(raw);
  const value = text(raw);
  if (decimal(key)) {
    const pattern = key.endsWith('Deg') ? /^-?[0-9]{1,3}([.][0-9]{1,7})?$/ : /^-?[0-9]{1,13}([.][0-9]{1,6})?$/;
    if (!pattern.test(value)) invalid();
  }
  return value;
}
function reference(raw: unknown): Ref {
  const r = exact(raw, ['id', 'code', 'label', 'active']);
  return { id: id(r.id), code: r.code === null ? null : text(r.code), label: r.label === null ? null : text(r.label),
    active: r.active === null ? null : flag(r.active) };
}
const parents: Record<Kind, (keyof Parent)[]> = {
  systems: [], pipelines: ['systemId'], segments: ['systemId', 'pipelineId'],
  coordinates: ['systemId', 'pipelineId', 'segmentId'], nodes: ['systemId'], connections: ['systemId'],
  suppliers: ['systemId', 'pipelineId'], facilities: ['systemId'],
};
export function path(kind: Kind, ctx: Parent, selected?: string) {
  let result = root;
  for (const key of parents[kind]) {
    if (key !== 'systemId') result += key === 'pipelineId' ? '/pipelines' : '/segments';
    result += '/' + id(ctx[key]);
  }
  if (kind !== 'systems') result += '/' + kind;
  return result + (selected === undefined ? '' : '/' + id(selected));
}
export const scoped = (url: string, company: string, args: Record<string, string | undefined> = {}) =>
  withQuery(url, { companyId: id(company), ...args });
function stamp(data: Record<string, unknown>, kind: Kind, ctx: Parent, expected?: Stamp): Stamp {
  for (const name of parents[kind]) if (id(data[name]) !== ctx[name]) invalid();
  const version = cursor(data.version), revisionBlocked = flag(data.revisionBlocked);
  if (expected && (version !== expected.version || revisionBlocked !== expected.revisionBlocked)) throw new Changed();
  return { version, revisionBlocked };
}
export class Changed extends Error {}
export function record(raw: unknown, kind: Kind, ctx: Parent, expected?: Stamp, selected?: string): Row {
  const names = kind === 'nodes' ? ['code', 'name', 'facilityId'] :
    fields(kind, 'create').map(k => k === 'from' || k === 'to' ? k + 'NodeId' : k);
  if (kind === 'segments') names.push('constructionMaterialId', 'exteriorCoatingId', 'interiorCoatingId');
  const unit = units[kind] ?? {};
  const data = exact(raw, [...parents[kind], keys[kind], 'version', 'revisionBlocked', ...names,
    ...names.filter(k => catalogs[k]).map(k => k.slice(0, -2)), ...Object.keys(unit)]);
  for (const [key, value] of Object.entries(unit)) if (data[key] !== value) invalid();
  const row: Row = { id: id(data[keys[kind]]), ...stamp(data, kind, ctx, expected), values: {}, refs: {} };
  if (selected && row.id !== selected) invalid();
  for (const name of names) {
    row.values[name] = data[name] === null && !mandatory(name, kind) ? '' : scalar(name, data[name]);
    if (catalogs[name]) {
      const ref = data[name.slice(0, -2)];
      if (ref !== null) {
        row.refs[name] = reference(ref);
        if (row.refs[name].id !== row.values[name]) invalid();
      } else if (mandatory(name, kind) && name !== 'partyId') invalid();
    }
  }
  if (kind === 'systems' && !['nameAr', 'nameFr', 'nameEn'].some(k => row.values[k])) invalid();
  return row;
}
// The independent owner endpoint returns the same exact detail DTO as the
// nested endpoint, including the authoritative owning system locator.
export function independentPipelineRecord(raw: unknown, selected: string) {
  const systemId = id(object(raw).systemId);
  return { systemId, row: record(raw, 'pipelines', { systemId }, undefined, selected) };
}

function decodePage<T extends { id: string }>(raw: unknown, after: string, decode: (value: unknown) => T,
  ordered?: (value: T) => string): Page<T> {
  const data = object(raw);
  if (!Array.isArray(data.items) || data.items.length > 100) invalid();
  const items = data.items.map(decode);
  const seen = new Set<string>();
  let previous = cursor(after);
  for (const item of items) {
    const current = ordered ? ordered(item) : item.id;
    if (seen.has(item.id) || BigInt(current) <= BigInt(previous)) invalid();
    seen.add(item.id);
    previous = current;
  }
  const next = ordered ? data.nextAfterSequence : data.nextAfterId;
  if (next === null) return { items };
  if (!items.length || (ordered ? String(sequence(next)) : id(next)) !== previous) invalid();
  return { items, next: previous };
}
export function page(raw: unknown, kind: Kind, ctx: Parent, after: string, expected?: Stamp) {
  const coords = kind === 'coordinates';
  const data = exact(raw, ['items', coords ? 'nextAfterSequence' : 'nextAfterId',
    ...(kind === 'systems' ? [] : [...parents[kind], 'version', 'revisionBlocked'])]);
  const header = kind === 'systems' ? undefined : stamp(data, kind, ctx, expected);
  return decodePage(raw, after, value => record(value, kind, ctx, header), coords ? row => row.values.sequence : undefined);
}
export function lookup(raw: unknown, after: string) {
  return decodePage(exact(raw, ['items', 'nextAfterId']), after, reference);
}
export type Edit = { kind: Kind; action: Action; row?: Row };
export type Draft = Record<string, string>;
function node(side: string, draft: Draft) {
  if (draft[side] === 'existing') return { nodeId: id(draft[side + '.nodeId']) };
  if (draft[side] !== 'new') invalid();
  const facility = draft[side + '.facilityId'];
  return { newNode: { code: text(draft[side + '.code']?.trim()), name: text(draft[side + '.name']?.trim()),
    facilityId: facility ? id(facility) : null } };
}
export function command(company: string, ctx: Parent, system: Row | undefined, edit: Edit, draft: Draft): ApiCommand {
  const { kind, action, row } = edit;
  const create = action === 'create', unlink = action === 'unlink', rootCreate = create && kind === 'systems';
  const reason = text(draft.reason?.trim());
  if (reason.length > 255 || create === Boolean(row) || (!rootCreate && (!system || system.revisionBlocked ||
    ctx.systemId !== system.id || row && (row.version !== system.version || row.revisionBlocked)))) invalid();
  const body: Record<string, unknown> = { reason };
  if (!rootCreate) body.expectedVersion = cursor(system!.version);
  for (const key of fields(kind, action)) {
    const value = draft[key]?.trim();
    if (key === 'from' || key === 'to') body[key] = node(key, draft);
    else if (!value && !mandatory(key, kind)) body[key] = null;
    else if (key === 'sequence') body[key] = /^[1-9][0-9]{0,9}$/.test(value) ? sequence(Number(value)) : invalid();
    else body[key] = scalar(key, value);
  }
  if (kind === 'systems' && (create || action === 'profile') && !body.nameAr && !body.nameFr && !body.nameEn) invalid();
  const suffix = create || action === 'correct' ? '' : '/' + action;
  return { path: scoped(path(kind, ctx, row?.id) + suffix, company), body,
    method: create || unlink ? 'POST' : 'PUT', expectedStatus: create ? 201 : 200 };
}
export function acknowledge(raw: unknown, system: Row | undefined, edit: Edit) {
  const data = exact(raw, ['systemId', 'version', 'resourceId']);
  const systemId = id(data.systemId), resourceId = id(data.resourceId), version = cursor(data.version);
  if (edit.kind === 'systems' && resourceId !== systemId || edit.row && resourceId !== edit.row.id ||
      (system ? system.id !== systemId || BigInt(version) <= BigInt(system.version) : version !== '0')) invalid();
  return { systemId, resourceId, version };
}

/** W17-A.1 page-mode summaries; separate from existing cursor/detail decoders. */
import { registerBase, registerObject, registerReference, registerDecimal, nullableText } from '../../../shared/presentation/registerPage';
export function systemRegisterRow(raw: unknown) {
  const row = registerObject(raw);
  return { ...registerBase(row), product: registerReference(row.product), systemType: registerReference(row.systemType),
    operationalStatus: registerReference(row.operationalStatus), ownerOrganizationUnit: registerReference(row.ownerOrganizationUnit) };
}
export function pipelineRegisterRow(raw: unknown) {
  const row = registerObject(raw);
  return { ...registerBase(row), pipelineSystem: registerReference(row.pipelineSystem), product: registerReference(row.product),
    pipelineType: registerReference(row.pipelineType), lengthKm: registerDecimal(row.lengthKm), nominalDiameter: nullableText(row.nominalDiameter),
    operationalStatus: registerReference(row.operationalStatus), ownerOrganizationUnit: registerReference(row.ownerOrganizationUnit) };
}
export function registerLookup(catalog: string, searchable = false) {
  return (company: string, cursor: string, _values: Record<string, string>, search: string) =>
    scoped('/topology/lookups/' + catalog, company, { afterId: cursor, search: searchable && search.trim() ? search.trim() : undefined });
}

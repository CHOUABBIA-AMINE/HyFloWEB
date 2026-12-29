import type { ApiCommand } from '../../../api/client/identityApi';
import { calendarDate, withQuery, type Decoder } from '../../organization/organizationApi';
import { cursor, id, page as boundedPage, appointmentPair, appointmentCommand as facilityAppointment } from '../facility/facilityManagementApi';
export { cursor, id, appointmentPair };
export const root = '/equipment';
export const readPermission = 'equipment.read';
export const managePermission = 'equipment.manage';
export const installationManagePermission = 'equipment-installation.manage';
export type Section = 'installations' | 'attributes';
export type Action = 'create' | 'profile' | 'ownership' | 'status' | 'lifecycle' | 'install' | 'commission' | 'remove' | 'attribute' | 'supersede' | 'end';
export type Catalog = 'owners' | 'equipment-types' | 'models' | 'asset-statuses' | 'definitions' | 'units' | 'facilities' | 'systems' | 'pipelines' | 'segments' | 'parties';
function invalid(): never { throw new Error('Invalid equipment contract'); }
function object(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : invalid();
}
function text(raw: unknown): string { return typeof raw === 'string' ? raw : invalid(); }
function required(raw: unknown) { const value = text(raw); return value.trim() ? value : invalid(); }
function flag(raw: unknown): boolean { return typeof raw === 'boolean' ? raw : invalid(); }
function nullable<T>(decode: Decoder<T>) { return (raw: unknown): T | null => raw === null ? null : decode(raw); }
function fields<T>(schema: { [K in keyof T]: Decoder<T[K]> }): Decoder<T> {
  return raw => {
    const row = object(raw);
    if (Object.keys(row).length !== Object.keys(schema).length) invalid();
    return Object.fromEntries(Object.entries<Decoder<unknown>>(schema).map(([key, decode]) => [key, decode(row[key])])) as T;
  };
}
export function page<T>(raw: unknown, decode: Decoder<T>, key: (row: T) => string, after: string) {
  if (Object.keys(object(raw)).length !== 2) invalid();
  return boundedPage(raw, decode, key, after);
}
const optId = nullable(id), optText = nullable(text), optDate = nullable(calendarDate), optFlag = nullable(flag);
export function decimal(raw: unknown) {
  const value = text(raw);
  return /^-?[0-9]{1,13}(?:\.[0-9]{1,6})?$/.test(value) ? value : invalid();
}
export function instant(raw: unknown) {
  const value = text(raw);
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?Z$/.test(value)) invalid();
  calendarDate(value.slice(0, 10));
  return value;
}
function valueType(raw: unknown) {
  const value = text(raw);
  return value === 'NUMERIC' || value === 'TEXT' || value === 'BOOLEAN' || value === 'DATE' ? value : invalid();
}
const reference = fields({ id, code: required, label: required, active: optFlag });
export type Reference = ReturnType<typeof reference>;
const optRef = nullable(reference);
const decodeDetail = fields({
  equipmentId: id, version: cursor, code: required, name: required, serialNumber: optText, batchNumber: optText,
  manufacturingDate: optDate, decommissioningDate: optDate, retirementDate: optDate,
  ownerOrganizationUnitId: id, equipmentModelId: id, equipmentTypeId: id, manufacturerPartyId: id,
  modelNumber: required, assetStatusId: id, ownerOrganizationUnit: optRef, equipmentModel: optRef,
  equipmentType: optRef, manufacturer: optRef, assetStatus: optRef,
});
function matches(ref: Reference | null, key: string | null) { if (ref && ref.id !== key) invalid(); }
export function detail(raw: unknown, selected?: string) {
  const row = decodeDetail(raw);
  if (selected !== undefined && row.equipmentId !== selected) invalid();
  matches(row.ownerOrganizationUnit, row.ownerOrganizationUnitId); matches(row.equipmentModel, row.equipmentModelId);
  matches(row.equipmentType, row.equipmentTypeId); matches(row.manufacturer, row.manufacturerPartyId); matches(row.assetStatus, row.assetStatusId);
  return row;
}
export type Detail = ReturnType<typeof detail>;
const decodeInstall = fields({
  installationId: id, equipmentId: id, version: cursor, installationDate: calendarDate, commissioningDate: optDate,
  removalDate: optDate, facilityId: optId, systemId: optId, pipelineId: optId, pipelineSegmentId: optId,
  installerPartyId: optId, evidenceFileId: optId, facility: optRef, system: optRef, pipeline: optRef, segment: optRef,
  installerParty: optRef, revisionBlocked: optFlag,
});
export function installation(raw: unknown) {
  const row = decodeInstall(raw);
  if (Boolean(row.systemId) !== Boolean(row.pipelineId) || Boolean(row.pipelineId) !== Boolean(row.pipelineSegmentId) ||
      Boolean(row.pipelineSegmentId) !== (row.revisionBlocked !== null) || (!row.facilityId && !row.pipelineSegmentId)) invalid();
  matches(row.facility, row.facilityId); matches(row.system, row.systemId); matches(row.pipeline, row.pipelineId);
  matches(row.segment, row.pipelineSegmentId); matches(row.installerParty, row.installerPartyId);
  return row;
}
const decodeAttribute = fields({
  valueId: id, equipmentId: id, version: cursor, equipmentAttributeDefinitionId: id, valueType, required: flag,
  measurementDomainId: optId, numericValue: nullable(decimal), textValue: optText, booleanValue: optFlag,
  dateValue: optDate, measurementUnitId: optId, effectiveFrom: instant, effectiveTo: nullable(instant),
  equipmentAttributeDefinition: optRef, measurementUnit: optRef,
});
export function attribute(raw: unknown) {
  const row = decodeAttribute(raw);
  matches(row.equipmentAttributeDefinition, row.equipmentAttributeDefinitionId); matches(row.measurementUnit, row.measurementUnitId);
  if ([row.numericValue, row.textValue, row.booleanValue, row.dateValue].filter(v => v !== null).length !== 1 ||
      (row.valueType === 'NUMERIC') !== (row.numericValue !== null) ||
      (row.valueType === 'TEXT') !== (row.textValue !== null) ||
      (row.valueType === 'BOOLEAN') !== (row.booleanValue !== null) ||
      (row.valueType === 'DATE') !== (row.dateValue !== null) ||
      (row.valueType === 'NUMERIC') !== Boolean(row.measurementUnitId) ||
      (row.valueType === 'NUMERIC') !== Boolean(row.measurementDomainId)) invalid();
  return row;
}
export type Installation = ReturnType<typeof installation>;
export type Attribute = ReturnType<typeof attribute>;
export type Child = Installation | Attribute;
export const childKey = (row: Child) => 'installationId' in row ? row.installationId : row.valueId;
export function childPage(raw: unknown, section: Section, parent: Detail, after: string) {
  const row = object(raw);
  if (Object.keys(row).length !== 4 || id(row.equipmentId) !== parent.equipmentId || cursor(row.version) !== parent.version) invalid();
  return boundedPage<Child>(raw, item => {
    const child = section === 'installations' ? installation(item) : attribute(item);
    return child.equipmentId === parent.equipmentId && child.version === parent.version ? child : invalid();
  }, childKey, after);
}
export const lookup = fields({
  id, code: required, label: required, active: optFlag, equipmentTypeId: optId, manufacturerPartyId: optId,
  modelNumber: optText, valueType: nullable(valueType), required: optFlag, measurementDomainId: optId,
  measurementUnitSymbol: optText, systemId: optId, pipelineId: optId, departureFacilityId: optId,
  arrivalFacilityId: optId, revisionBlocked: optFlag,
});
export type Lookup = ReturnType<typeof lookup>;
export type Query = Record<string, string | undefined>;
export const searchable = (catalog: Catalog) => ['owners', 'models', 'facilities', 'systems', 'pipelines', 'segments', 'parties'].includes(catalog);
export const path = (equipmentId: string) => root + '/' + id(equipmentId);
export const scoped = (url: string, company: string, query: Query = {}) => withQuery(url, { ...query, companyId: id(company) });
export function lookupPath(catalog: Catalog, company: string, after: string, query: Query) {
  const keys = catalog === 'models' || catalog === 'definitions' ? ['equipmentTypeId'] :
    catalog === 'units' ? ['equipmentAttributeDefinitionId'] : catalog === 'pipelines' ? ['systemId'] :
    catalog === 'segments' ? ['systemId', 'pipelineId'] : [];
  for (const key of keys) id(query[key]);
  for (const key of Object.keys(query)) if (query[key] !== undefined && !keys.includes(key) && !(key === 'search' && searchable(catalog))) invalid();
  return scoped(root + '/lookups/' + catalog, company, { ...query, afterId: cursor(after) });
}
export function lookupRow(raw: unknown, catalog: Catalog, query: Query, domain?: string | null) {
  const row = lookup(raw);
  if (row.active === false ||
    (['equipment-types', 'asset-statuses', 'definitions', 'units', 'facilities', 'systems', 'pipelines', 'segments'].includes(catalog) && row.active !== true) ||
    (catalog === 'models' && (row.equipmentTypeId !== query.equipmentTypeId || !row.manufacturerPartyId || !row.modelNumber)) ||
    (catalog === 'definitions' && (row.equipmentTypeId !== query.equipmentTypeId || !row.valueType || row.required === null ||
      (row.valueType === 'NUMERIC') !== Boolean(row.measurementDomainId))) ||
    (catalog === 'units' && (!domain || row.measurementDomainId !== domain)) ||
    (catalog === 'pipelines' && row.systemId !== query.systemId) ||
    (catalog === 'segments' && (row.systemId !== query.systemId || row.pipelineId !== query.pipelineId))) invalid();
  return row;
}
export type Edit = { action: Action; child?: Child };
export type Selections = { type?: Lookup; model?: Lookup; definition?: Lookup; unit?: Lookup; system?: Lookup; pipeline?: Lookup; segment?: Lookup; facility?: Lookup };
export function command(edit: Edit, data: FormData, company: string, row?: Detail, choices: Selections = {}): ApiCommand {
  const { action, child } = edit;
  const raw = (key: string) => text(data.get(key) ?? '').trim();
  const optional = (key: string, max = 160) => { const v = raw(key); return v.length > max ? invalid() : v || null; };
  const mandatory = (key: string, max: number) => required(optional(key, max));
  const ref = (key: string) => id(raw(key));
  const optionalRef = (key: string) => optId(optional(key));
  const date = (key: string) => optDate(optional(key));
  const reason = mandatory('reason', 255);
  const profile = () => ({ name: mandatory('name', 160), serialNumber: optional('serialNumber'), batchNumber: optional('batchNumber'), manufacturingDate: date('manufacturingDate') });
  const lifecycle = () => ({ decommissioningDate: date('decommissioningDate'), retirementDate: date('retirementDate') });
  const request = (url: string, method: 'POST' | 'PUT', expectedStatus: 200 | 201, body: object): ApiCommand =>
    ({ path: scoped(url, company), method, expectedStatus, body });
  if (action === 'create') {
    if (!choices.type || !choices.model || choices.model.equipmentTypeId !== choices.type.id || choices.model.id !== ref('equipmentModelId')) invalid();
    return request(root, 'POST', 201, { ...profile(), ...lifecycle(), code: mandatory('code', 64),
      ownerOrganizationUnitId: ref('ownerOrganizationUnitId'), equipmentModelId: ref('equipmentModelId'), assetStatusId: ref('assetStatusId'), reason });
  }
  if (!row || child && (child.equipmentId !== row.equipmentId || child.version !== row.version)) return invalid();
  const revision = { expectedVersion: cursor(row.version), reason };
  const target = path(row.equipmentId);
  const put = (suffix: string, body: object) => request(target + '/' + suffix, 'PUT', 200, { ...body, ...revision });
  const post = (suffix: string, body: object) => request(target + '/' + suffix, 'POST', 201, { ...body, ...revision });
  switch (action) {
    case 'profile': return put(action, profile());
    case 'ownership': return put(action, { ownerOrganizationUnitId: ref('ownerOrganizationUnitId') });
    case 'status': return put(action, { assetStatusId: ref('assetStatusId') });
    case 'lifecycle': return put(action, lifecycle());
    case 'install': {
      const facilityId = optionalRef('facilityId'), systemId = optionalRef('systemId'), pipelineId = optionalRef('pipelineId'), pipelineSegmentId = optionalRef('pipelineSegmentId');
      if (!facilityId && !pipelineSegmentId || Boolean(systemId) !== Boolean(pipelineId) || Boolean(pipelineId) !== Boolean(pipelineSegmentId) ||
          facilityId && choices.facility?.id !== facilityId ||
          pipelineSegmentId && (!choices.system || !choices.pipeline || !choices.segment || choices.system.id !== systemId || choices.pipeline.id !== pipelineId || choices.pipeline.systemId !== systemId ||
            choices.segment.id !== pipelineSegmentId || choices.segment.systemId !== systemId || choices.segment.pipelineId !== pipelineId ||
            facilityId && ![choices.segment.departureFacilityId, choices.segment.arrivalFacilityId].includes(facilityId))) invalid();
      return post('installations', { installationDate: calendarDate(raw('installationDate')), commissioningDate: date('commissioningDate'),
        removalDate: date('removalDate'), facilityId, systemId, pipelineId, pipelineSegmentId, installerPartyId: optionalRef('installerPartyId') });
    }
    case 'commission': case 'remove':
      if (!child || !('installationId' in child) || (action === 'remove' && child.removalDate) || (action === 'commission' && child.commissioningDate)) return invalid();
      return put('installations/' + child.installationId + '/' + action,
        action === 'commission' ? { commissioningDate: calendarDate(raw('commissioningDate')) } : { removalDate: calendarDate(raw('removalDate')) });
    case 'attribute': case 'supersede': {
      const def = action === 'attribute' ? choices.definition : child && 'valueId' in child && !child.effectiveTo ? child : undefined;
      if (!def || !def.valueType || action === 'attribute' && choices.definition?.equipmentTypeId !== row.equipmentTypeId) return invalid();
      const definitionId = 'id' in def ? def.id : def.equipmentAttributeDefinitionId;
      const numeric = def.valueType === 'NUMERIC';
      const unit = numeric ? ref('measurementUnitId') : null;
      if (numeric && (choices.unit?.id !== unit || choices.unit?.measurementDomainId !== def.measurementDomainId)) invalid();
      const boolean = raw('booleanValue');
      const payload = { numericValue: numeric ? decimal(raw('numericValue')) : null,
        textValue: def.valueType === 'TEXT' ? mandatory('textValue', 1000) : null,
        booleanValue: def.valueType === 'BOOLEAN' ? boolean === 'true' ? true : boolean === 'false' ? false : invalid() : null,
        dateValue: def.valueType === 'DATE' ? calendarDate(raw('dateValue')) : null,
        measurementUnitId: unit, effectiveFrom: instant(raw('effectiveFrom')), effectiveTo: nullable(instant)(optional('effectiveTo')) };
      if (action === 'attribute') return post('attributes', { equipmentAttributeDefinitionId: definitionId, ...payload });
      if (!child || !('valueId' in child)) return invalid();
      return post('attributes/' + child.valueId + '/supersede', payload);
    }
    case 'end':
      if (!child || !('valueId' in child) || child.effectiveTo) return invalid();
      return put('attributes/' + child.valueId + '/end', { effectiveTo: instant(raw('effectiveTo')) });
  }
}
const result = fields({ equipmentId: id, version: cursor, resourceId: id });
export type Ack = ReturnType<typeof result>;
export function acknowledge(raw: unknown, edit: Edit, row?: Detail) {
  const value = result(raw);
  if (row ? value.equipmentId !== row.equipmentId || BigInt(value.version) <= BigInt(row.version) : edit.action !== 'create' || value.version !== '0') invalid();
  if (['create', 'profile', 'ownership', 'status', 'lifecycle'].includes(edit.action) && value.resourceId !== value.equipmentId ||
      edit.child && (edit.action === 'supersede' ? value.resourceId === childKey(edit.child) : value.resourceId !== childKey(edit.child))) invalid();
  return value;
}
export function appointmentCommand(user: number, company: number, readRole: number, manageRole: number, reason: string): ApiCommand {
  const request = facilityAppointment(user, company, readRole, manageRole, reason.trim());
  return { ...request, path: request.path.replace('/facility-manager-initialize', '/equipment-manager-initialize') };
}

// W15-C: permission selection is operation-specific; server authorization remains authoritative.
export function writePermission(action: Action): string {
  return action === 'install' || action === 'commission' || action === 'remove'
    ? installationManagePermission : managePermission;
}

// Facility-only association using the independently admitted Equipment detail.
export function facilityInstallationCommand(company: string, facilityId: string,
  equipment: Detail, installationDate: string, reasonText: string): ApiCommand {
  const reason = required(reasonText.trim());
  if (reason.length > 255) invalid();
  return { path: scoped(path(equipment.equipmentId) + '/installations', company),
    method: 'POST', expectedStatus: 201, body: {
      expectedVersion: cursor(equipment.version), reason,
      facilityId: id(facilityId), installationDate: calendarDate(installationDate),
      commissioningDate: null, removalDate: null, systemId: null, pipelineId: null,
      pipelineSegmentId: null, installerPartyId: null,
    } };
}

// Remove a recorded Facility installation without deleting Equipment or history.
export function facilityRemovalCommand(company: string, equipment: Detail,
  installation: import('../facility/facilityManagementApi').EquipmentCompositionEntry,
  removalDate: string, reasonText: string): ApiCommand {
  const reason = required(reasonText.trim()), effective = calendarDate(removalDate);
  if (reason.length > 255 || installation.equipmentId !== equipment.equipmentId ||
      installation.equipmentVersion !== equipment.version || installation.removalDate !== null ||
      effective < installation.installationDate ||
      (installation.commissioningDate !== null && effective < installation.commissioningDate)) invalid();
  return { path: scoped(path(equipment.equipmentId) + '/installations/' + id(installation.installationId) + '/remove', company),
    method: 'PUT', expectedStatus: 200, body: { expectedVersion: cursor(equipment.version), reason, removalDate: effective } };
}

// W15-D: immutable equipment ports, independently authorized by Equipment.
export type PortDirection = 'INLET' | 'OUTLET';
export type PortDetail = { portId: string; equipmentId: string; code: string;
  direction: PortDirection; compatibilityKey: string; required: boolean };
export type EquipmentPortPage = { equipmentId: string; version: string;
  items: PortDetail[]; nextAfterId: string | null };
export type PortCreate = { code: string; direction: PortDirection; compatibilityKey: string;
  required: boolean; expectedVersion: string; reason: string };
function portCode(raw: unknown): string {
  const value = text(raw);
  return /^[A-Z][A-Z0-9_.-]{0,63}$/.test(value) ? value : invalid();
}
function portDirection(raw: unknown): PortDirection {
  return raw === 'INLET' || raw === 'OUTLET' ? raw : invalid();
}
const decodePort: Decoder<PortDetail> = fields({ portId: id, equipmentId: id,
  code: portCode, direction: portDirection, compatibilityKey: portCode, required: flag });
export function portDetail(raw: unknown, equipmentId: string): PortDetail {
  const row = decodePort(raw);
  return row.equipmentId === id(equipmentId) ? row : invalid();
}
export function portsPath(equipmentId: string, company: string, after = '0'): string {
  return scoped(path(equipmentId) + '/ports', company, { afterId: cursor(after) });
}
export function portPage(raw: unknown, equipmentId: string, after = '0', expectedVersion?: string): EquipmentPortPage {
  const row = object(raw);
  if (Object.keys(row).length !== 4 || id(row.equipmentId) !== id(equipmentId)) invalid();
  const version = cursor(row.version);
  if (expectedVersion !== undefined && version !== cursor(expectedVersion)) invalid();
  const decoded = boundedPage(row, item => portDetail(item, equipmentId), item => item.portId, after);
  if (new Set(decoded.items.map(item => item.code)).size !== decoded.items.length) invalid();
  return { equipmentId, version, ...decoded };
}
export function portCreateCommand(company: string, equipment: Detail, data: PortCreate): ApiCommand {
  const reason = required(data.reason.trim());
  if (reason.length > 255 || cursor(data.expectedVersion) !== equipment.version) invalid();
  return { path: scoped(path(equipment.equipmentId) + '/ports', company), method: 'POST', expectedStatus: 201,
    body: { code: portCode(data.code), direction: portDirection(data.direction),
      compatibilityKey: portCode(data.compatibilityKey), required: flag(data.required),
      expectedVersion: cursor(equipment.version), reason } };
}
export function acknowledgePortCreate(raw: unknown, equipment: Detail): Ack {
  const value = result(raw);
  if (value.equipmentId !== equipment.equipmentId || BigInt(value.version) <= BigInt(equipment.version)) invalid();
  return value;
}
// Call after authoritative detail and port reads, not merely command acknowledgment.
export function confirmPortReadback(ack: Ack, equipment: Detail, port: PortDetail, command: PortCreate): boolean {
  return equipment.equipmentId === ack.equipmentId && equipment.version === ack.version &&
    port.equipmentId === ack.equipmentId && port.portId === ack.resourceId &&
    port.code === command.code && port.direction === command.direction &&
    port.compatibilityKey === command.compatibilityKey && port.required === command.required;
}

import { registerBase, registerObject, registerReference, nullableText, registerDate, validFilter } from '../../../shared/presentation/registerPage';
export function equipmentRegisterRow(raw: unknown) {
  const row = registerObject(raw);
  return { ...registerBase(row), serialNumber: nullableText(row.serialNumber), equipmentType: registerReference(row.equipmentType),
    model: registerReference(row.model), modelNumber: nullableText(row.modelNumber), manufacturer: registerReference(row.manufacturer),
    assetStatus: registerReference(row.assetStatus), ownerOrganizationUnit: registerReference(row.ownerOrganizationUnit),
    installationFacility: registerReference(row.installationFacility), asOf: registerDate(row.asOf) };
}
export function registerLookup(catalog: Catalog) {
  return (company: string, cursor: string, values: Record<string,string>, search: string) => {
    const equipmentTypeId = catalog === 'models' ? validFilter(values.equipmentTypeId ?? '', 'id') : undefined;
    if (catalog === 'models' && !equipmentTypeId) return undefined;
    return lookupPath(catalog, company, cursor, { equipmentTypeId, search: searchable(catalog) && search.trim() ? search.trim() : undefined });
  };
}

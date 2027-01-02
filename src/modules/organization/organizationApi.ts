import type { ApiCommand } from '../../api/client/identityApi';

export type Decoder<T> = (value: unknown) => T;

function invalid(): never {
  throw new Error('Invalid Organization response');
}

export function positiveId(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : invalid();
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value : invalid();
}

function flag(value: unknown): boolean {
  return typeof value === 'boolean' ? value : invalid();
}

function nullable<T>(decode: Decoder<T>): Decoder<T | null> {
  return value => value === null ? null : decode(value);
}

export function calendarDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return invalid();
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? value : invalid();
}

const optionalText = nullable(value => typeof value === 'string' ? value : invalid());
const optionalDate = nullable(calendarDate);
const optionalId = nullable(positiveId);

function fields<T>(schema: { [K in keyof T]: Decoder<T[K]> }): Decoder<T> {
  return value => {
    const row = record(value);
    return Object.fromEntries(Object.entries<Decoder<unknown>>(schema).map(([key, decode]) => [key, decode(row[key])])) as T;
  };
}

export const managementProfile = fields({
  userId: positiveId, companyId: positiveId, username: text, email: optionalText, userTypeCode: text, userStatusCode: text,
});

export function companyPermissions(value: unknown, company: number) {
  const row = record(value);
  if (positiveId(row.companyId) !== company || !Array.isArray(row.permissionCodes)) return invalid();
  return row.permissionCodes.map(text);
}

export const unit = fields({
  id: positiveId, code: text, nameAr: optionalText, nameFr: optionalText, nameEn: optionalText,
  label: text, parentId: optionalId, typeId: positiveId, typeCode: text, statusId: positiveId, statusCode: text,
  validFrom: calendarDate, validTo: optionalDate,
});

const personalText = nullable(value => typeof value === 'string' && value.length <= 255 ? value : invalid());
const privateRecord = fields({
  employeeId: positiveId, birthDate: optionalDate, birthPlaceAr: personalText, birthPlaceLt: personalText,
  addressAr: personalText, addressLt: personalText, birthLocalityId: optionalId,
  addressLocalityId: optionalId, nationalityCountryId: optionalId,
});
export function personalDetails(raw: unknown, resource: string) {
  const { employeeId, ...details } = privateRecord(raw);
  if (String(employeeId) !== resource) return invalid();
  return details;
}
export type PersonalDetails = ReturnType<typeof personalDetails>;

export const employee = fields({
  id: positiveId, employeeNumber: text, firstNameAr: optionalText, lastNameAr: optionalText,
  firstNameLt: optionalText, lastNameLt: optionalText, email: optionalText, phone: optionalText,
  employeeTypeId: positiveId, statusCode: text, hiredOn: calendarDate, employmentEndsOn: optionalDate,
});

export const position = fields({
  id: positiveId, code: text, titleAr: optionalText, titleFr: optionalText, titleEn: optionalText,
  descriptionAr: optionalText, descriptionFr: optionalText, descriptionEn: optionalText,
  label: text, levelId: positiveId, levelCode: text, statusId: positiveId, statusCode: text,
});

export const lookup = fields({ id: positiveId, code: text, label: text, active: nullable(flag) });

export type GeographyCatalog = 'countries' | 'states' | 'districts' | 'localities';
export type GeographyQuery = { stateId?: number; districtId?: number; selectedId?: number };
export type GeographyChoice = ReturnType<typeof lookup> & {
  countryId?: number; countryLabel?: string; stateId?: number; stateLabel?: string;
  districtId?: number; districtLabel?: string;
};

export function geographyChoice(value: unknown, catalog: GeographyCatalog, query: GeographyQuery): GeographyChoice {
  const row = record(value);
  const choice: GeographyChoice = lookup(row);
  if (choice.active !== true || (query.selectedId !== undefined && choice.id !== query.selectedId)) return invalid();
  const ancestor = (id: 'countryId' | 'stateId' | 'districtId', label: 'countryLabel' | 'stateLabel' | 'districtLabel', required: boolean) => {
    if (required) {
      choice[id] = positiveId(row[id]);
      choice[label] = text(row[label]);
    } else if (row[id] != null || row[label] != null) return invalid();
  };
  ancestor('countryId', 'countryLabel', catalog !== 'countries');
  ancestor('stateId', 'stateLabel', catalog === 'districts' || catalog === 'localities');
  ancestor('districtId', 'districtLabel', catalog === 'localities');
  if ((query.stateId !== undefined && query.stateId !== choice.stateId) ||
      (query.districtId !== undefined && query.districtId !== choice.districtId)) return invalid();
  return choice;
}

export function selectedGeography(value: unknown, catalog: GeographyCatalog, id: number): GeographyChoice | undefined {
  const result = page(value, raw => geographyChoice(raw, catalog, { selectedId: id }), 0);
  if (result.items.length > 1 || result.nextAfterId !== null) return invalid();
  return result.items[0];
}

export function assignment(value: unknown, employeeId: number) {
  const row = decodeAssignment(value);
  return row.employeeId === employeeId ? row : invalid();
}

const decodeAssignment = fields({
  id: positiveId, employeeId: positiveId, unitId: positiveId, positionId: positiveId,
  assignmentTypeId: positiveId, statusCode: text, validFrom: calendarDate, validTo: optionalDate,
});

export const namedUser = fields({ id: positiveId, username: text, companyId: positiveId, userTypeCode: text, userStatusCode: text });
export const role = fields({ id: positiveId, code: text, displayName: text, enabled: flag, platformRole: flag });
export const permission = fields({ id: positiveId, code: text });

export function appointment(value: unknown, userId: number, roleId: number, company?: number) {
  const row = record(value);
  if (positiveId(row.userId) !== userId || positiveId(row.roleId) !== roleId ||
      (company !== undefined && (positiveId(row.companyId) !== company || row.scopeType !== 'GLOBAL')) ||
      row.revokedAt !== null || row.revokedBy !== null) return invalid();
  text(row.roleCode);
  text(row.reason);
  positiveId(row.grantedBy);
  for (const key of ['validFrom', 'validTo']) {
    if (key === 'validTo' && row[key] === null) continue;
    if (!Number.isFinite(Date.parse(text(row[key])))) return invalid();
  }
  return { id: positiveId(row.id), roleCode: text(row.roleCode) };
}

export function selected<T extends { id: number }>(decode: Decoder<T>, id: number): Decoder<T> {
  return value => {
    const row = decode(value);
    return row.id === id ? row : invalid();
  };
}

export type Page<T> = { items: T[]; nextAfterId: number | null };

export function page<T extends { id: number }>(value: unknown, decode: Decoder<T>, after: number, array = false, limit = 100): Page<T> {
  const raw = array ? value : record(value).items;
  if (!Array.isArray(raw) || raw.length > limit) return invalid();
  let last = after;
  const items = raw.map(item => {
    const row = decode(item);
    if (row.id <= last) return invalid();
    last = row.id;
    return row;
  });
  const nextAfterId = array ? (items.length === limit ? last : null) : optionalId(record(value).nextAfterId);
  if (nextAfterId !== null && (!items.length || nextAfterId !== last)) return invalid();
  return { items, nextAfterId };
}

export function withQuery(path: string, args: Record<string, string | number | undefined> = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  return query.size ? path + '?' + query : path;
}

export type Unit = ReturnType<typeof unit>;
export type Employee = ReturnType<typeof employee>;
export type Position = ReturnType<typeof position>;
export type Profile = ReturnType<typeof managementProfile>;
export type Role = ReturnType<typeof role>;

type Reason = { reason: string };
type Names = Pick<Unit, 'nameAr' | 'nameFr' | 'nameEn'>;
type Person = { personalDetails?: PersonalDetails } & Pick<Employee, 'firstNameAr' | 'lastNameAr' | 'firstNameLt' | 'lastNameLt' | 'email' | 'phone' | 'employeeTypeId'>;
type Titles = Pick<Position, 'titleAr' | 'titleFr' | 'titleEn' | 'descriptionAr' | 'descriptionFr' | 'descriptionEn'>;
type Placement = { unitId: number; positionId: number; assignmentTypeId: number };
type Commands = {
  createUnit: Names & Reason & { code: string; parentId: number; typeId: number; statusId: number; validTo: string | null };
  amendUnit: Names & Reason & { typeId?: number; statusId?: number };
  createEmployee: Person & Placement & Reason & { employeeNumber: string; hiredOn: string; employmentEndsOn: string | null };
  amendEmployee: Person & Reason;
  transfer: Placement & Reason & { effectiveOn: string };
  terminate: Reason;
  createPosition: Titles & Reason & { code: string; positionLevelId: number; statusId?: number };
  amendPosition: Titles & Reason & { positionLevelId: number; statusId?: number };
  deactivate: Reason;
  appoint: Reason & { roleId: number };
};

export function command<K extends keyof Commands>(
  kind: K, path: string, body: Commands[K],
): ApiCommand {
  const method = kind.startsWith('amend') ? 'PUT' : 'POST';
  const expectedStatus = kind.startsWith('create') || kind === 'transfer' || kind === 'appoint' ? 201 : 200;
  return { path, method, expectedStatus, body };
}

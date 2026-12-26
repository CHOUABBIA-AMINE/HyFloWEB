import type { ApiCommand } from '../../../api/client/identityApi';
import { calendarDate } from '../../organization/organizationApi';
import { cursor, id, page, path, scoped } from './facilityManagementApi';

export type Direction = 'INLET' | 'OUTLET';
export type Completeness = 'EMPTY' | 'INCOMPLETE' | 'COMPLETE';
export type Port = { portId: string; code: string; direction: Direction; compatibilityKey: string; required: boolean };
export type Member = { installationId: string; equipmentId: string; ports: Port[] };
export type Endpoint = { installationId: string; portId: string };
export type Hydraulic = { source: Endpoint; target: Endpoint };
export type Mechanical = { driverInstallationId: string; drivenInstallationId: string };
export type Graph = { members: Member[]; hydraulic: Hydraulic[]; mechanical: Mechanical[] };
export type Snapshot = { facilityId: string; version: string; revisionId: string | null; revisionNumber: string;
  completeness: Completeness; reason: string | null; createdAt: string | null; effectiveDate: string | null;
  actorId: string | null; graph: Graph };
export type RevisionPage = { items: Snapshot[]; nextAfterId: string | null };
export type Replacement = { expectedVersion: string; reason: string; installationIds: string[]; hydraulic: Hydraulic[]; mechanical: Mechanical[] };

function invalid(): never { throw new Error('Invalid facility physical configuration contract'); }
function record(raw: unknown, keys: string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid();
  const row = raw as Record<string, unknown>;
  if (Object.keys(row).length !== keys.length || keys.some(key => !Object.prototype.hasOwnProperty.call(row, key))) invalid();
  return row;
}
function list<T>(raw: unknown, decode: (value: unknown) => T): T[] {
  return Array.isArray(raw) ? raw.map(decode) : invalid();
}
function nullable<T>(raw: unknown, decode: (value: unknown) => T): T | null { return raw === null ? null : decode(raw); }
export function stableCode(raw: unknown): string {
  return typeof raw === 'string' && /^[A-Z][A-Z0-9_.-]{0,63}$/.test(raw) ? raw : invalid();
}
export function direction(raw: unknown): Direction { return raw === 'INLET' || raw === 'OUTLET' ? raw : invalid(); }
function completeness(raw: unknown): Completeness { return raw === 'EMPTY' || raw === 'INCOMPLETE' || raw === 'COMPLETE' ? raw : invalid(); }
function reason(raw: unknown): string { return typeof raw === 'string' && raw.trim() && raw.length <= 255 ? raw : invalid(); }
function instant(raw: unknown): string {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?Z$/.test(raw)) return invalid();
  calendarDate(raw.slice(0, 10)); return raw;
}
function unique<T>(rows: T[], key: (row: T) => string): T[] {
  if (new Set(rows.map(key)).size !== rows.length) invalid();
  return rows;
}
export function port(raw: unknown): Port {
  const r = record(raw, ['portId','code','direction','compatibilityKey','required']);
  if (typeof r.required !== 'boolean') return invalid();
  return { portId: id(r.portId), code: stableCode(r.code), direction: direction(r.direction), compatibilityKey: stableCode(r.compatibilityKey), required: r.required };
}
function member(raw: unknown): Member {
  const r = record(raw, ['installationId','equipmentId','ports']);
  const ports = unique(unique(list(r.ports, port), p => p.portId), p => p.code);
  return { installationId: id(r.installationId), equipmentId: id(r.equipmentId), ports };
}
function endpoint(raw: unknown): Endpoint {
  const r = record(raw, ['installationId','portId']); return { installationId: id(r.installationId), portId: id(r.portId) };
}
function hydraulic(raw: unknown): Hydraulic {
  const r = record(raw, ['source','target']); return { source: endpoint(r.source), target: endpoint(r.target) };
}
function mechanical(raw: unknown): Mechanical {
  const r = record(raw, ['driverInstallationId','drivenInstallationId']);
  return { driverInstallationId: id(r.driverInstallationId), drivenInstallationId: id(r.drivenInstallationId) };
}
export const endpointKey = (e: Endpoint) => `${e.installationId}:${e.portId}`;
export const hydraulicKey = (h: Hydraulic) => `${endpointKey(h.source)}>${endpointKey(h.target)}`;
export const mechanicalKey = (m: Mechanical) => `${m.driverInstallationId}>${m.drivenInstallationId}`;
export function validateGraph(graph: Graph): Graph {
  const members = unique(graph.members, m => m.installationId);
  const byId = new Map(members.map(m => [m.installationId, m]));
  const resolve = (e: Endpoint) => byId.get(e.installationId)?.ports.find(p => p.portId === e.portId);
  for (const h of unique(graph.hydraulic, hydraulicKey)) {
    const source = resolve(h.source), target = resolve(h.target);
    if (h.source.installationId === h.target.installationId || !source || !target || source.direction !== 'OUTLET' || target.direction !== 'INLET' || source.compatibilityKey !== target.compatibilityKey) invalid();
  }
  for (const m of unique(graph.mechanical, mechanicalKey)) {
    if (m.driverInstallationId === m.drivenInstallationId || !byId.has(m.driverInstallationId) || !byId.has(m.drivenInstallationId)) invalid();
  }
  return graph;
}
export function graph(raw: unknown): Graph {
  const r = record(raw, ['members','hydraulic','mechanical']);
  return validateGraph({ members: list(r.members, member), hydraulic: list(r.hydraulic, hydraulic), mechanical: list(r.mechanical, mechanical) });
}
export function snapshot(raw: unknown, facilityId: string, revisionId?: string): Snapshot {
  const r = record(raw, ['facilityId','version','revisionId','revisionNumber','completeness','reason','createdAt','effectiveDate','actorId','graph']);
  const result: Snapshot = { facilityId: id(r.facilityId), version: cursor(r.version), revisionId: nullable(r.revisionId,id),
    revisionNumber: cursor(r.revisionNumber), completeness: completeness(r.completeness), reason: nullable(r.reason,reason),
    createdAt: nullable(r.createdAt,instant), effectiveDate: nullable(r.effectiveDate,calendarDate), actorId: nullable(r.actorId,id), graph: graph(r.graph) };
  if (result.facilityId !== id(facilityId) || (revisionId !== undefined && result.revisionId !== id(revisionId))) invalid();
  if ((result.completeness === 'EMPTY') !== (result.graph.members.length === 0)) invalid();
  const provenance = [result.reason,result.createdAt,result.effectiveDate,result.actorId];
  if (result.revisionId === null) {
    if (result.version !== '0' || result.revisionNumber !== '0' || result.completeness !== 'EMPTY' || provenance.some(v => v !== null)) invalid();
  } else if (result.revisionNumber === '0' || provenance.some(v => v === null)) invalid();
  return result;
}
export function historyPage(raw: unknown, facilityId: string, after: string): RevisionPage {
  record(raw, ['items','nextAfterId']);
  return page(raw, item => {
    const row = snapshot(item, facilityId);
    if (row.revisionId === null) invalid();
    return row;
  }, row => id(row.revisionId), after);
}
const base = (facilityId: string) => path(facilityId) + '/configuration';
export const currentPath = (facilityId: string, company: string) => scoped(base(facilityId), company);
export const historyPath = (facilityId: string, company: string, after = '0') => scoped(base(facilityId) + '/revisions', company, { afterId: cursor(after), limit: '100' });
export const revisionPath = (facilityId: string, company: string, revisionId: string) => scoped(base(facilityId) + '/revisions/' + id(revisionId), company);
export function replacementCommand(company: string, admitted: Snapshot, draft: Graph, changeReason: string): ApiCommand {
  const checked = graph(draft);
  const body: Replacement = { expectedVersion: cursor(admitted.version), reason: reason(changeReason.trim()),
    installationIds: checked.members.map(m => m.installationId), hydraulic: checked.hydraulic, mechanical: checked.mechanical };
  return { path: currentPath(admitted.facilityId, company), method: 'PUT', expectedStatus: 200, body };
}
export function acknowledge(raw: unknown, admitted: Snapshot): Snapshot {
  const row = snapshot(raw, admitted.facilityId);
  if (row.revisionId === null || row.revisionId === admitted.revisionId || BigInt(row.version) <= BigInt(admitted.version) || BigInt(row.revisionNumber) !== BigInt(admitted.revisionNumber) + 1n) invalid();
  return row;
}
// Compare authoritative snapshots without depending on JSON property or collection ordering.
export function sameRevision(a: Snapshot, b: Snapshot): boolean {
  const canonical = (s: Snapshot) => JSON.stringify({ ...s, graph: {
    members: s.graph.members.map(m => ({ ...m, ports: [...m.ports].sort((x,y) => x.portId.localeCompare(y.portId)) })).sort((x,y) => x.installationId.localeCompare(y.installationId)),
    hydraulic: [...s.graph.hydraulic].sort((x,y) => hydraulicKey(x).localeCompare(hydraulicKey(y))),
    mechanical: [...s.graph.mechanical].sort((x,y) => mechanicalKey(x).localeCompare(mechanicalKey(y))),
  } });
  return canonical(a) === canonical(b);
}

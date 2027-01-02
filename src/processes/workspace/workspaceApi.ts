import { decodePlacementCompany, decodePlacementEnvelope, projectBranches, sameRevision, type AdmittedEdge, type BranchProjection, type PlacementEnvelope, type ReachPlacement } from '../../modules/topology/elevation/branchPlacement';
import { visualReference } from '../../features/facility-symbols/facilitySymbols';

type RecordValue = Record<string, unknown>;

const decimalId = /^[1-9][0-9]{0,18}$/;
export const facilityId = /^facility:[1-9][0-9]{0,18}$/;

function invalid(): never {
  throw new Error('Invalid HyFlo workspace response');
}

function object(value: unknown): RecordValue {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid();
  return value as RecordValue;
}

function text(value: unknown, pattern?: RegExp): string {
  if (typeof value !== 'string' || !value.trim() || (pattern && !pattern.test(value))) invalid();
  return value;
}

function array(value: unknown, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) invalid();
  return value;
}

function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalid();
  return value;
}

function scoped(value: unknown, scopeId: string) {
  const item = object(value);
  if (item.scopeId !== scopeId) invalid();
  const asOfDate = text(item.asOfDate, /^\d{4}-\d{2}-\d{2}$/);
  if (!Number.isFinite(Date.parse(asOfDate))) invalid();
  return { item, asOfDate };
}

function revision(value: unknown) {
  if (value === null) return null;
  const row = object(value);
  const publishedAt = text(row.publishedAt);
  if (!Number.isFinite(Date.parse(publishedAt))) invalid();
  const revisionNumber = integer(row.revisionNumber);
  if (revisionNumber === 0) invalid();
  return { revisionId: text(row.revisionId, decimalId), revisionNumber, publishedAt };
}

function inventoryCounts(row: RecordValue) {
  const pumpingStations = integer(row.pumpingStations);
  const compressionStations = integer(row.compressionStations);
  const stations = integer(row.stations);
  if (!Number.isSafeInteger(pumpingStations + compressionStations) ||
      stations !== pumpingStations + compressionStations) invalid();
  return { pipelineSystems: integer(row.pipelineSystems), pipelines: integer(row.pipelines),
    stations, pumpingStations, compressionStations };
}

function productCounts(row: RecordValue) {
  const nullable = (value: unknown) => value === null ? null : text(value);
  const entries = array(row.productCounts, 100000).map(value => {
    const item = object(value);
    return { productId: item.productId === null ? null : longId(item.productId),
      productCode: nullable(item.productCode), nameEn: nullable(item.nameEn),
      nameFr: nullable(item.nameFr), nameAr: nullable(item.nameAr),
      pipelineSystems: integer(item.pipelineSystems), pipelines: integer(item.pipelines) };
  });
  if (new Set(entries.map(item=>item.productId)).size !== entries.length ||
      entries.reduce((sum,item)=>sum+item.pipelineSystems,0)!==row.pipelineSystems ||
      entries.reduce((sum,item)=>sum+item.pipelines,0)!==row.pipelines) invalid();
  return entries;
}

export function decodeMapInventory(value: unknown) {
  const row = object(value);
  return { asOfDate: workspaceDate(row.asOfDate), ...inventoryCounts(row) };
}

export function decodeInventory(value: unknown, scopeId: string) {
  const { item } = scoped(value, scopeId);
  return {
    asOfDate: workspaceDate(item.asOfDate), ...inventoryCounts(item), productCounts: productCounts(item),
    inletTerminals: integer(item.inletTerminals), outletTerminals: integer(item.outletTerminals),
  };
}

export function decodeGraph(value: unknown, scopeId: string) {
  const { item } = scoped(value, scopeId);
  if (item.source !== 'CURRENT_RECORDS') invalid();
  const nodes = array(item.nodes, 1000).map((value) => {
    const node = object(value);
    return {
      nodeId: text(node.nodeId, decimalId), code: text(node.code), label: text(node.label),
      assetId: node.assetId === null ? null : text(node.assetId, facilityId),
      graphicalSymbolRef: visualReference(node.graphicalSymbolRef),
    };
  });
  const nodeIds = new Set(nodes.map((node) => node.nodeId));
  if (nodeIds.size !== nodes.length) invalid();
  const connections = array(item.connections, 500).map((value) => {
    const connection = object(value);
    const from = text(connection.fromNodeId, decimalId);
    const to = text(connection.toNodeId, decimalId);
    if (!nodeIds.has(from) || !nodeIds.has(to)) invalid();
    return {
      connectionId: text(connection.connectionId, decimalId), code: text(connection.code),
      from, to, connectionTypeCode: text(connection.connectionTypeCode),
      flowDirectionCode: text(connection.flowDirectionCode),
    };
  });
  if (new Set(connections.map((edge) => edge.connectionId)).size !== connections.length) invalid();
  return { latestPublishedRevision: revision(item.latestPublishedRevision), nodes, connections };
}

export function decodeSchematic(value: unknown, scopeId: string, pipelineId?: string) {
  longId(scopeId, 'pipeline-system:');
  const { item } = scoped(value, scopeId);
  const graph = decodeGraph(value, scopeId);
  const selected = item.pipeline === null ? null : pipeline(item.pipeline);
  if ((selected?.pipelineId ?? undefined) !== pipelineId) invalid();
  if (selected) longId(selected.pipelineId);
  for (const node of graph.nodes) {
    longId(node.nodeId);
    if (node.assetId) longId(node.assetId, 'facility:');
  }
  const connections = array(item.connections, 500).map((value, index) => {
    const row = object(value);
    const edge = graph.connections[index];
    longId(edge.connectionId);
    const attributed = row.pipelineId === null ? null : longId(row.pipelineId);
    if (pipelineId && attributed !== pipelineId) invalid();
    const segmentId = row.segmentId === null ? null : longId(row.segmentId);
    if (segmentId && !attributed) invalid();
    return { ...edge, pipelineId: attributed, segmentId };
  });
  const facilities = array(item.facilities, 2000).map(value => {
    const row = object(value);
    const markerKind = text(row.markerKind);
    if (!['compressor', 'pump', 'station', 'terminal', 'other'].includes(markerKind)) invalid();
    return { assetId: longId(row.assetId, 'facility:'), code: text(row.code),
      label: text(row.label), facilityTypeCode: text(row.facilityTypeCode), markerKind, graphicalSymbolRef: visualReference(row.graphicalSymbolRef) };
  });
  const ids = new Set(facilities.map(row => row.assetId));
  if (ids.size !== facilities.length) invalid();
  const referenced = new Set<string>();
  const reference = (id: string) => { if (!ids.has(id)) invalid(); referenced.add(id); };
  for (const node of graph.nodes) if (node.assetId) reference(node.assetId);
  const roles = new Set<string>();
  const endpointAttachments = array(item.endpointAttachments, 1000).map(value => {
    const row = object(value);
    const id = longId(row.pipelineId);
    if (pipelineId && id !== pipelineId) invalid();
    const role = row.role;
    if (role !== 'DEPARTURE' && role !== 'ARRIVAL') invalid();
    const key = id + ':' + role;
    if (roles.has(key)) invalid();
    roles.add(key);
    const assetId = longId(row.assetId, 'facility:');
    reference(assetId);
    return { pipelineId: id, pipelineCode: text(row.pipelineCode), pipelineLabel: text(row.pipelineLabel), assetId, role };
  });
  if (referenced.size !== ids.size) invalid();
  return { ...graph, asOfDate: workspaceDate(item.asOfDate), pipeline: selected, connections, facilities, endpointAttachments };
}

function assetLocation(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { latitudeDeg, longitudeDeg } = value as RecordValue;
  if (typeof latitudeDeg !== 'number' || !Number.isFinite(latitudeDeg) || Math.abs(latitudeDeg) > 90 ||
      typeof longitudeDeg !== 'number' || !Number.isFinite(longitudeDeg) || Math.abs(longitudeDeg) > 180) return null;
  return { latitudeDeg, longitudeDeg };
}

function longId(value: unknown, prefix = '') {
  const id = text(value);
  if (!id.startsWith(prefix) || !decimalId.test(id.slice(prefix.length)) ||
      BigInt(id.slice(prefix.length)) > 9223372036854775807n) invalid();
  return id;
}
function mapFocusKey(value: unknown) {
  const key = text(value);
  return key.startsWith('pipeline:') ? longId(key, 'pipeline:') : longId(key, 'facility:');
}

export function mapFocusPath(assetId: string) {
  return '/network/map/focus/' + encodeURIComponent(mapFocusKey(assetId));
}

export function decodeMapFocus(value: unknown, expected: string) {
  const row = object(value);
  if (Object.keys(row).length !== 2 || mapFocusKey(row.assetId) !== mapFocusKey(expected) ||
      !Array.isArray(row.facilityIds)) invalid();
  let previous = 0n;
  const facilityIds: string[] = [];
  for (const value of row.facilityIds) {
    const id = longId(value, 'facility:');
    const numeric = BigInt(id.slice('facility:'.length));
    if (numeric <= previous) invalid();
    previous = numeric;
    facilityIds.push(id);
  }
  if (expected.startsWith('facility:') && (facilityIds.length !== 1 || facilityIds[0] !== expected)) invalid();
  return { assetId: expected, facilityIds };
}

const companyScope = (scope: string) => scope.startsWith('company:');
type SystemContext = { scopeId: string; label: string; latestPublishedRevision: ReturnType<typeof revision> };
function contexts(item: RecordValue, scope: string, represented: string[]): SystemContext[] {
  if (!companyScope(scope)) return [];
  longId(scope, 'company:');
  if (item.latestPublishedRevision !== null || !Array.isArray(item.systemContexts)) invalid();
  const needed = new Set(represented);
  const rows = item.systemContexts.map(value => {
    const row = object(value);
    const scopeId = longId(row.scopeId, 'pipeline-system:');
    if (!needed.delete(scopeId)) invalid();
    const latestPublishedRevision = revision(row.latestPublishedRevision);
    if (latestPublishedRevision) longId(latestPublishedRevision.revisionId);
    return { scopeId, label: text(row.label), latestPublishedRevision };
  });
  if (needed.size) invalid();
  return rows;
}
function membership(row: RecordValue, company: boolean): string[] {
  if (!company) return [];
  if (!Array.isArray(row.systemScopeIds) || !row.systemScopeIds.length) invalid();
  const ids = row.systemScopeIds.map(value => longId(value, 'pipeline-system:'));
  if (new Set(ids).size !== ids.length) invalid();
  return ids;
}
function ordered(ids: string[], next: string | null, prefix = '', previous: string | null = null) {
  let last = previous === null ? 0n : BigInt(longId(previous));
  for (const id of ids) {
    const numeric = BigInt(longId(id, prefix).slice(prefix.length));
    if (numeric <= last) invalid();
    last = numeric;
  }
  if (next !== null && (!ids.length || BigInt(longId(next)) !== last)) invalid();
}
function mergeContexts(previous: SystemContext[], next: SystemContext[]) {
  const result = new Map(previous.map(row => [row.scopeId, row]));
  for (const row of next) result.set(row.scopeId, row);
  return [...result.values()];
}

function asset(value: unknown, company = false) {
  const row = object(value);
  return {
    assetId: text(row.assetId, facilityId), code: text(row.code), label: text(row.label),
    facilityTypeCode: text(row.facilityTypeCode), location: assetLocation(row.location), systemScopeIds: membership(row, company), graphicalSymbolRef: visualReference(row.graphicalSymbolRef),
  };
}

export type NetworkAsset = ReturnType<typeof asset>;

export function decodeAssetPage(value: unknown, scopeId: string) {
  const { item } = scoped(value, scopeId);
  const company = companyScope(scopeId);
  const items = array(item.items, 50).map(value => asset(value, company));
  const nextAfterId = item.nextAfterId === null ? null : text(item.nextAfterId, decimalId);
  if (nextAfterId !== null && items.at(-1)?.assetId !== 'facility:' + nextAfterId) invalid();
  if (company) ordered(items.map(row => row.assetId), nextAfterId, 'facility:');
  return { latestPublishedRevision: revision(item.latestPublishedRevision), items, nextAfterId, company,
    systemContexts: contexts(item, scopeId, items.flatMap(row => row.systemScopeIds)) };
}

export function decodeAssetDetail(value: unknown, scopeId: string) {
  const { item } = scoped(value, scopeId);
  const selected = asset(item.asset, companyScope(scopeId));
  if (companyScope(scopeId)) longId(selected.assetId, 'facility:');
  return { latestPublishedRevision: revision(item.latestPublishedRevision), asset: selected,
    systemContexts: contexts(item, scopeId, selected.systemScopeIds) };
}

export function appendAssetPage(previous: ReturnType<typeof decodeAssetPage>, page: ReturnType<typeof decodeAssetPage>) {
  if (previous.company) {
    if (!page.company || previous.nextAfterId === null) invalid();
    ordered(page.items.map(row => row.assetId), page.nextAfterId, 'facility:', previous.nextAfterId);
    return { ...page, items: [...previous.items, ...page.items], systemContexts: mergeContexts(previous.systemContexts, page.systemContexts) };
  }
  if (page.nextAfterId !== null && previous.nextAfterId !== null &&
      BigInt(page.nextAfterId) <= BigInt(previous.nextAfterId)) invalid();

  const seen = new Set(previous.items.map(({ assetId }) => assetId));
  const additions = page.items.filter(({ assetId }) => {
    if (seen.has(assetId)) return false;
    seen.add(assetId);
    return true;
  });
  return { ...page, items: [...previous.items, ...additions] };
}

function pipeline(value: unknown, company = false) {
  const row = object(value);
  return { pipelineId: company ? longId(row.pipelineId) : text(row.pipelineId, decimalId), code: text(row.code), label: text(row.label),
    systemScopeId: company ? longId(row.systemScopeId, 'pipeline-system:') : undefined };
}

export function decodePipelinePage(value: unknown, scopeId: string) {
  const { item } = scoped(value, scopeId);
  const company = companyScope(scopeId);
  const items = array(item.items, 50).map(value => pipeline(value, company));
  const nextAfterId = item.nextAfterId === null ? null : text(item.nextAfterId, decimalId);
  if (nextAfterId !== null && items.at(-1)?.pipelineId !== nextAfterId) invalid();
  if (company) ordered(items.map(row => row.pipelineId), nextAfterId);
  return { items, nextAfterId, company, systemContexts: contexts(item, scopeId, items.flatMap(row => row.systemScopeId ? [row.systemScopeId] : [])) };
}

export function appendPipelinePage(
  previous: ReturnType<typeof decodePipelinePage>,
  next: ReturnType<typeof decodePipelinePage>,
) {
  if (previous.company) {
    if (!next.company || previous.nextAfterId === null) invalid();
    ordered(next.items.map(row => row.pipelineId), next.nextAfterId, '', previous.nextAfterId);
    return { ...next, items: [...previous.items, ...next.items], systemContexts: mergeContexts(previous.systemContexts, next.systemContexts) };
  }
  if (next.nextAfterId !== null && previous.nextAfterId !== null &&
      BigInt(next.nextAfterId) <= BigInt(previous.nextAfterId)) invalid();

  const seen = new Set(previous.items.map(({ pipelineId }) => pipelineId));
  const additions = next.items.filter(({ pipelineId }) => {
    if (seen.has(pipelineId)) return false;
    seen.add(pipelineId);
    return true;
  });
  return { ...next, items: [...previous.items, ...additions] };
}

function finite(value: unknown, min = -Infinity, max = Infinity): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) invalid();
  return value;
}

function routeSegments(item: RecordValue, strictIds: boolean) {
  const segmentIds = new Set<string>();
  let remainingPoints = 10_000;
  return array(item.segments, 500).map((value) => {
    const segment = object(value);
    const segmentId = strictIds ? longId(segment.segmentId) : text(segment.segmentId, decimalId);
    if (segmentIds.has(segmentId)) invalid();
    segmentIds.add(segmentId);
    const startChainageKm = finite(segment.startChainageKm, 0);
    const endChainageKm = finite(segment.endChainageKm, startChainageKm);
    const samples = array(segment.points, remainingPoints);
    remainingPoints -= samples.length;
    let previousSequence = 0;
    const points = samples.map((value) => {
      const point = object(value);
      const sequence = integer(point.sequence);
      if (sequence <= previousSequence) invalid();
      previousSequence = sequence;
      return {
        sequence, latitudeDeg: finite(point.latitudeDeg, -90, 90), longitudeDeg: finite(point.longitudeDeg, -180, 180),
        chainageKm: point.chainageKm === null ? null : finite(point.chainageKm, startChainageKm, endChainageKm),
        elevationM: point.elevationM === null ? null : finite(point.elevationM),
      };
    });
    return { segmentId, code: text(segment.code), label: text(segment.label), startChainageKm, endChainageKm, points };
  });
}

export function decodeRouteGeometry(value: unknown, scopeId: string, pipelineId: string) {
  const { item, asOfDate } = scoped(value, scopeId);
  const selected = pipeline(item.pipeline, companyScope(scopeId));
  if (item.source !== 'CURRENT_RECORDS' || selected.pipelineId !== pipelineId) invalid();

  return {
    pipeline: selected, latestPublishedRevision: revision(item.latestPublishedRevision), segments: routeSegments(item, companyScope(scopeId)), asOfDate,
    systemContexts: contexts(item, scopeId, selected.systemScopeId ? [selected.systemScopeId] : []),
    horizontalReference: item.horizontalReference === null ? null : text(item.horizontalReference),
    elevationReference: item.elevationReference === null ? null : text(item.elevationReference),
  };
}

export type RouteGeometry = Omit<ReturnType<typeof decodeRouteGeometry>, 'systemContexts' | 'pipeline' | 'asOfDate'> & {
  asOfDate?: string;
  systemContexts?: SystemContext[];
  pipeline: Omit<ReturnType<typeof pipeline>, 'systemScopeId'> & { systemScopeId?: string };
};

export type PublishedRevision = NonNullable<ReturnType<typeof revision>>;

export function scopedPath(path: string, scopeId: string | undefined, fields: Record<string, string> = {}) {
  return scopeId ? path + '?' + new URLSearchParams({ scopeId, ...fields }) : undefined;
}

function mapLocation(value: unknown) {
  const point = object(value);
  return {
    latitudeDeg: finite(point.latitudeDeg, -90, 90),
    longitudeDeg: finite(point.longitudeDeg, -180, 180),
  };
}

function decodeMapPage<T>(
  value: unknown, afterId: string | null, decode: (value: RecordValue) => { id: string; item: T },
) {
  const page = object(value);
  let lastId = afterId;
  const items = array(page.items, 50).map(value => {
    const { id, item } = decode(object(value));
    if (lastId !== null && BigInt(id) <= BigInt(lastId)) invalid();
    lastId = id;
    return item;
  });
  const nextAfterId = page.nextAfterId === null ? null : longId(page.nextAfterId);
  if (nextAfterId !== null && (!items.length || nextAfterId !== lastId)) invalid();
  return { items, nextAfterId };
}

function nullableMapCode(value: unknown): string | null {
  return value === null ? null : text(value);
}

function mapProductCodes(value: unknown): string[] {
  if (!Array.isArray(value)) invalid();
  const codes = value.map(code => text(code));
  if (new Set(codes).size !== codes.length || codes.some((code, index) => index > 0 && code < codes[index - 1])) invalid();
  return codes;
}

function mapOperationalStatus(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !/^[A-Z][A-Z0-9_.-]{0,63}$/.test(value)) invalid();
  return value;
}

export function decodeMapPipelines(value: unknown, afterId: string | null) {
  return decodeMapPage(value, afterId, row => {
    const pipelineId = longId(row.pipelineId);
    return { id: pipelineId, item: { pipelineId, code: text(row.code), label: text(row.label),
      pipelineTypeCode: nullableMapCode(row.pipelineTypeCode), productCode: nullableMapCode(row.productCode),
      operationalStatusCode: mapOperationalStatus(row.operationalStatusCode) } };
  });
}

function mapFacilityClassification(row: RecordValue) {
  const category = row.facilityCategory === null ? null : object(row.facilityCategory);
  const facilityCategory = category === null ? null : { code: text(category.code, /^[A-Z][A-Z0-9_.-]{0,63}$/), label: text(category.label) };
  const station = row.station;
  const terminal = row.terminal;
  if (typeof station !== 'boolean' || typeof terminal !== 'boolean' ||
      (station && facilityCategory?.code !== 'TRANSPORT') || (terminal && !facilityCategory)) invalid();
  const markerKind = text(row.markerKind);
  return { facilityTypeLabel: text(row.facilityTypeLabel), facilityCategory, station, terminal, graphicalSymbolRef: visualReference(row.graphicalSymbolRef),
    markerKind: facilityCategory && ['compressor', 'pump', 'station', 'terminal', 'other'].includes(markerKind) ? markerKind : 'other' };
}

export function decodeMapPlaces(value: unknown, afterId: string | null) {
  return decodeMapPage(value, afterId, row => {
    const pointId = longId(row.pointId);
    const kind = row.kind;
    if (kind !== 'CITY' && kind !== 'INTEREST_ZONE') invalid();
    const priority = finite(row.priority, 0, 100);
    if (!Number.isInteger(priority)) invalid();
    return { id: pointId, item: { pointId, kind: kind as 'CITY' | 'INTEREST_ZONE', label: text(row.label), location: mapLocation(row.location), priority } };
  });
}

export function decodeMapFacilities(value: unknown, afterId: string | null) {
  return decodeMapPage(value, afterId, row => {
    const assetId = longId(row.assetId, 'facility:');
    return {
      id: assetId.slice('facility:'.length),
      item: { assetId, code: text(row.code), label: text(row.label), location: row.location === null ? null : mapLocation(row.location),
        facilityTypeCode: nullableMapCode(row.facilityTypeCode), productCodes: mapProductCodes(row.productCodes),
        ...mapFacilityClassification(row) },
    };
  });
}

export function decodeMapGeometry(value: unknown, pipelineId: string) {
  const row = object(value);
  if (row.pipelineId !== pipelineId) invalid();
  let remaining = 10_000;
  return {
    horizontalReference: row.horizontalReference === null ? null : text(row.horizontalReference),
    segments: array(row.segments, 500).map((value, index) => {
      const samples = array(object(value).points, remaining);
      remaining -= samples.length;
      return { segmentId: String(index), points: samples.map(mapLocation) };
    }),
  };
}

/** Resource-addressed workspace contract (P1-04B). */
export function workspaceContextId(value: unknown): string {
  const id = text(value);
  if (id.startsWith('company:')) return longId(id, 'company:');
  return longId(id, 'pipeline-system:');
}

function compareWorkspaceContext(left: string, right: string): number {
  const a = workspaceContextId(left);
  const b = workspaceContextId(right);
  const aCompany = a.startsWith('company:');
  const bCompany = b.startsWith('company:');
  if (aCompany !== bCompany) return aCompany ? -1 : 1;
  const aId = BigInt(a.slice(a.indexOf(':') + 1));
  const bId = BigInt(b.slice(b.indexOf(':') + 1));
  return aId < bId ? -1 : aId > bId ? 1 : 0;
}

function workspaceDate(value: unknown): string {
  const date = text(value, /^\d{4}-\d{2}-\d{2}$/);
  const parsed = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) invalid();
  return date;
}

function workspaceContext(row: RecordValue) {
  return { contextId: workspaceContextId(row.contextId), label: text(row.label) };
}

type WorkspaceContextItem = ReturnType<typeof workspaceContext>;
type WorkspacePage<T extends WorkspaceContextItem> = { items: T[]; nextAfterId: string | null };

function workspacePage<T extends WorkspaceContextItem>(value: unknown, afterId: string | null,
  decode: (row: RecordValue) => T): WorkspacePage<T> {
  const page = object(value);
  let last = afterId === null ? null : workspaceContextId(afterId);
  const items = array(page.items, 50).map(value => {
    const item = decode(object(value));
    if (last !== null && compareWorkspaceContext(last, item.contextId) >= 0) invalid();
    last = item.contextId;
    return item;
  });
  const nextAfterId = page.nextAfterId === null ? null : workspaceContextId(page.nextAfterId);
  if (nextAfterId !== null && (items.length !== 50 || nextAfterId !== last)) invalid();
  return { items, nextAfterId };
}

export function decodeWorkspaceContexts(value: unknown, afterId: string | null = null) {
  return workspacePage(value, afterId, workspaceContext);
}

export function decodeWorkspaceInventory(value: unknown, afterId: string | null = null) {
  return workspacePage(value, afterId, row => ({
    ...workspaceContext(row), asOfDate: workspaceDate(row.asOfDate),
    ...inventoryCounts(row), productCounts: productCounts(row), inletTerminals: integer(row.inletTerminals),
    outletTerminals: integer(row.outletTerminals),
  }));
}

export function appendWorkspacePage<T extends WorkspaceContextItem>(previous: WorkspacePage<T>, page: WorkspacePage<T>): WorkspacePage<T> {
  const cursor = previous.nextAfterId;
  if (cursor === null || previous.items.at(-1)?.contextId !== cursor) invalid();
  let last = cursor;
  for (const item of page.items) {
    if (compareWorkspaceContext(last, item.contextId) >= 0) invalid();
    last = item.contextId;
  }
  if (page.nextAfterId !== null && (page.items.length !== 50 || page.nextAfterId !== last)) invalid();
  return { items: [...previous.items, ...page.items], nextAfterId: page.nextAfterId };
}

function workspaceResource(value: unknown) {
  const item = object(value);
  if ('scopeId' in item || 'latestPublishedRevision' in item) invalid();
  return { item, asOfDate: workspaceDate(item.asOfDate) };
}

function workspaceSystemContexts(item: RecordValue, represented: string[]): SystemContext[] {
  if (!represented.length || !Array.isArray(item.systemContexts) || item.systemContexts.length !== represented.length) invalid();
  ordered(represented, null, 'pipeline-system:');
  return item.systemContexts.map((value, index) => {
    const row = object(value);
    const scopeId = longId(row.scopeId, 'pipeline-system:');
    if (scopeId !== represented[index]) invalid();
    const latestPublishedRevision = revision(row.latestPublishedRevision);
    if (latestPublishedRevision) longId(latestPublishedRevision.revisionId);
    return { scopeId, label: text(row.label), latestPublishedRevision };
  });
}

function catalog(value: unknown) {
  const row = object(value);
  return { code: text(row.code), label: text(row.label) };
}

function nullable<T>(value: unknown, decode: (value: unknown) => T): T | null {
  return value === null ? null : decode(value);
}

function capacityUnit(value: unknown) {
  if (value !== 'CUBIC_METRE_PER_HOUR') invalid();
  return value;
}

function assetDates(row: RecordValue) {
  const installationDate = nullable(row.installationDate, workspaceDate);
  const commissioningDate = nullable(row.commissioningDate, workspaceDate);
  if (installationDate && commissioningDate && installationDate > commissioningDate) invalid();
  return { installationDate, commissioningDate };
}

function pipelineInformation(value: unknown) {
  const row = object(value);
  const dates = assetDates(row);
  const decommissioningDate = nullable(row.decommissioningDate, workspaceDate);
  const retirementDate = nullable(row.retirementDate, workspaceDate);
  const ordered = [dates.installationDate, dates.commissioningDate, decommissioningDate, retirementDate].filter((date): date is string => date !== null);
  if (ordered.some((date, index) => index > 0 && ordered[index - 1] > date)) invalid();
  return {
    pipelineType: catalog(row.pipelineType), operationalStatus: catalog(row.operationalStatus),
    productCode: nullable(row.productCode, text), lengthKm: nullable(row.lengthKm, finite),
    nominalDiameter: nullable(row.nominalDiameter, text), nominalThickness: nullable(row.nominalThickness, text),
    nominalRoughness: nullable(row.nominalRoughness, text), nominalConstructionMaterial: nullable(row.nominalConstructionMaterial, text),
    designMaxPressureBarAbsolute: nullable(row.designMaxPressureBarAbsolute, finite),
    designMinPressureBarAbsolute: nullable(row.designMinPressureBarAbsolute, finite),
    operatingMaxPressureBarAbsolute: nullable(row.operatingMaxPressureBarAbsolute, finite),
    operatingMinPressureBarAbsolute: nullable(row.operatingMinPressureBarAbsolute, finite),
    designCapacity: nullable(row.designCapacity, finite), operatingCapacity: nullable(row.operatingCapacity, finite),
    capacityUnitCode: capacityUnit(row.capacityUnitCode), ...dates, decommissioningDate, retirementDate,
  };
}

function facilityInformation(value: unknown) {
  const row = object(value);
  if (typeof row.station !== 'boolean') invalid();
  return {
    facilityTypeLabel: text(row.facilityTypeLabel), facilityCategory: nullable(row.facilityCategory, catalog),
    station: row.station, markerKind: text(row.markerKind), assetStatus: catalog(row.assetStatus), graphicalSymbolRef: visualReference(row.graphicalSymbolRef),
    productCodes: mapProductCodes(row.productCodes), nominalCapacity: nullable(row.nominalCapacity, finite),
    capacityUnitCode: capacityUnit(row.capacityUnitCode), ...assetDates(row),
  };
}

export function decodeWorkspaceAsset(value: unknown, expectedId: string) {
  longId(expectedId, 'facility:');
  const { item, asOfDate } = workspaceResource(value);
  const raw = object(item.asset);
  if (raw.location !== null) mapLocation(raw.location);
  const selected = asset(raw, true);
  if (longId(selected.assetId, 'facility:') !== expectedId) invalid();
  return { asOfDate, asset: selected, information: facilityInformation(item.information), systemContexts: workspaceSystemContexts(item, selected.systemScopeIds) };
}

function engineeringDecimal(value: unknown) {
  return text(value, /^[0-9]{1,13}(?:\.[0-9]{1,6})?$/);
}

// Only call with validated DECIMAL(19,6) strings. Retain the original for display.
export function scaledChainage(value: string) {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}

function segmentFacility(value: unknown) {
  const row = object(value);
  return { assetId: longId(row.assetId, 'facility:'), ...catalog(row), graphicalSymbolRef: visualReference(row.graphicalSymbolRef),
    localityLabel: nullable(row.localityLabel, text) };
}

function segmentDetail(value: unknown, segment: ReturnType<typeof routeSegments>[number]) {
  const row = object(value);
  const segmentId = longId(row.segmentId);
  const startChainageKm = engineeringDecimal(row.startChainageKm);
  const endChainageKm = engineeringDecimal(row.endChainageKm);
  // The older geometry carries JSON numbers. Compare projections only.
  if (segmentId !== segment.segmentId || scaledChainage(startChainageKm) > scaledChainage(endChainageKm)
    || Number(startChainageKm) !== segment.startChainageKm || Number(endChainageKm) !== segment.endChainageKm) invalid();
  return {
    segmentId, startChainageKm, endChainageKm, lengthKm: engineeringDecimal(row.lengthKm),
    outsideDiameterMm: engineeringDecimal(row.outsideDiameterMm), wallThicknessMm: engineeringDecimal(row.wallThicknessMm),
    roughnessMm: nullable(row.roughnessMm, engineeringDecimal), operationalStatus: catalog(row.operationalStatus),
    terrainType: nullable(row.terrainType, text), ...assetDates(row),
    departureFacility: nullable(row.departureFacility, segmentFacility),
    arrivalFacility: nullable(row.arrivalFacility, segmentFacility),
  };
}

export type WorkspaceSegmentDetail = ReturnType<typeof segmentDetail>;
export type WorkspaceRouteGeometry = ReturnType<typeof decodeWorkspaceGeometry>;

export function decodeWorkspaceGeometry(value: unknown, expectedId: string) {
  longId(expectedId);
  const { item, asOfDate } = workspaceResource(value);
  const selected = pipeline(item.pipeline, true);
  if (item.source !== 'CURRENT_RECORDS' || selected.pipelineId !== expectedId || !selected.systemScopeId) invalid();
  const segments = routeSegments(item, true);
  const details = array(item.segmentDetails, segments.length);
  if (details.length !== segments.length) invalid();
  return {
    asOfDate, pipeline: selected, latestPublishedRevision: null, information: pipelineInformation(item.information),
    segments, segmentDetails: details.map((value, index) => segmentDetail(value, segments[index])),
    systemContexts: workspaceSystemContexts(item, [selected.systemScopeId]),
    horizontalReference: item.horizontalReference === null ? null : text(item.horizontalReference),
    elevationReference: item.elevationReference === null ? null : text(item.elevationReference),
  };
}

export function workspacePagePath(path: '/workspace/network/contexts' | '/workspace/overview/inventory', afterId: string | null = null) {
  return afterId === null ? path : path + '?' + new URLSearchParams({ afterId: workspaceContextId(afterId) });
}

type AssetLanguage = 'en' | 'fr' | 'ar';

export function workspaceAssetPath(id: string, language: AssetLanguage) {
  return '/workspace/network/assets/' + encodeURIComponent(longId(id, 'facility:')) + '?' + new URLSearchParams({ language });
}

function workspacePipelinePath(id: string) {
  return '/workspace/network/pipelines/' + longId(id);
}

export function workspaceGeometryPath(id: string, language: AssetLanguage) {
  return workspacePipelinePath(id) + '/geometry?' + new URLSearchParams({ language });
}

export function workspaceSchematicPath(id: string) {
  return workspacePipelinePath(id) + '/schematic';
}

function page<T>(value: unknown, cursor: string | null, decode: (row: RecordValue) => T,
  id: (item: T) => string, prefix = '', limit=50) {
  const row = object(value);
  const items = array(row.items, limit).map(raw => decode(object(raw)));
  const nextAfterId = nullable(row.nextAfterId, value => longId(value));
  ordered(items.map(id), nextAfterId, prefix, cursor);
  if (nextAfterId && items.length !== limit) invalid();
  return { items, nextAfterId };
}

export function decodeWorkspaceComposition(value: unknown, id: string, child: string | null, equipment: string | null, childLimit=50, equipmentLimit=50) {
  const row = object(value);
  if (longId(row.assetId, 'facility:') !== id) invalid();
  const asOfDate = workspaceDate(row.asOfDate);
  return {
    asOfDate,
    children: page(row.children, child, item => ({
      assetId: longId(item.assetId, 'facility:'), code: text(item.code), label: text(item.label),
      facilityType: catalog(item.facilityType), assetStatus: catalog(item.assetStatus), graphicalSymbolRef: visualReference(item.graphicalSymbolRef),
    }), item => item.assetId, 'facility:', childLimit),
    equipment: page(row.equipment, equipment, item => {
      const installationDate = workspaceDate(item.installationDate);
      const commissioningDate = nullable(item.commissioningDate, workspaceDate);
      if (installationDate > asOfDate || (commissioningDate && commissioningDate < installationDate)) invalid();
      return { installationId: longId(item.installationId), equipmentId: longId(item.equipmentId),
        code: text(item.code), label: text(item.label), equipmentType: catalog(item.equipmentType),
        assetStatus: catalog(item.assetStatus), modelCode: text(item.modelCode), modelLabel: text(item.modelLabel),
        installationDate, commissioningDate };
    }, item => item.installationId, "", equipmentLimit),
  };
}

export function workspaceCompositionPath(id: string, language: AssetLanguage, child: string | null, equipment: string | null) {
  const [path, query] = workspaceAssetPath(id, language).split('?');
  const params = new URLSearchParams(query);
  if (child) params.set('afterFacilityId', longId(child));
  if (equipment) params.set('afterInstallationId', longId(equipment));
  return path + '/composition?' + params;
}

function alarmTime(value: unknown) {
  const utc = text(value, /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?Z$/);
  workspaceDate(utc.slice(0, 10));
  return utc;
}

export function decodeWorkspaceAlarms(value: unknown, id: string, facility: boolean, cursor: string | null, limit=50) {
  const row = object(value);
  if (row.subjectTypeCode !== (facility ? 'FACILITY' : 'PIPELINE') ||
      longId(row.subjectId) !== (facility ? longId(id, 'facility:').slice(9) : longId(id))) invalid();
  return page(row, cursor, item => {
    const raisedAt = alarmTime(item.raisedAt);
    const firstDetectedAt = alarmTime(item.firstDetectedAt);
    const sortable = (value: string) => value.slice(0, 19) + (value.split('.')[1]?.slice(0, -1) ?? '').padEnd(9, '0');
    if (sortable(firstDetectedAt) > sortable(raisedAt) || item.provenance !== 'RECORDED_SUBJECT') invalid();
    return { alarmId: longId(item.alarmId), alarmNumber: text(item.alarmNumber), title: text(item.title),
      raisedAt, firstDetectedAt, type: catalog(item.type), severity: catalog(item.severity),
      status: nullable(item.status, catalog), topologyRevisionId: longId(item.topologyRevisionId) };
  }, item => item.alarmId, "", limit);
}

export function workspaceAlarmsPath(id: string, language: AssetLanguage, facility: boolean, cursor: string | null) {
  const path = facility ? workspaceAssetPath(id, language).split('?')[0] : workspacePipelinePath(id);
  const params = new URLSearchParams({ language });
  if (cursor) params.set('afterId', longId(cursor));
  return path + '/alarms?' + params;
}

// W4D-B: protected placement evidence is admitted independently of geometry.
export function workspacePlacementsPath(id: string) {
  return workspacePipelinePath(id) + '/placements';
}

type PlacementGraph = ReturnType<typeof decodeSchematic>;
export type MeasuredPlacement = { kind: 'ready'; projection: BranchProjection; geometries: ReadonlyMap<string, WorkspaceRouteGeometry> } |
  { kind: 'empty' | 'malformed' };
type PlacementRead = (path: string, signal: AbortSignal, language?: AssetLanguage) => Promise<unknown>;

export async function readMeasuredPlacement(read: PlacementRead, signal: AbortSignal, route: WorkspaceRouteGeometry,
  username: string, language: AssetLanguage, selectedGraph?: PlacementGraph): Promise<MeasuredPlacement> {
  const pipelineId = route.pipeline.pipelineId;
  const system = route.pipeline.systemScopeId;
  const context = route.systemContexts.find(row => row.scopeId === system);
  if (!system || !context) return { kind: 'malformed' };
  const [profile, raw] = await Promise.all([read('/me/profile', signal), read(workspacePlacementsPath(pipelineId), signal)]);
  signal.throwIfAborted();
  let envelope: PlacementEnvelope;
  try {
    envelope = decodePlacementEnvelope(raw, { companyId: decodePlacementCompany(profile, username), pipelineId,
      systemScopeId: system, asOfDate: route.asOfDate, publishedRevision: context.latestPublishedRevision });
  } catch { return { kind: 'malformed' }; }
  if (!envelope.placements.length) return { kind: 'empty' };
  const graphMatches = (graph: PlacementGraph) => graph.asOfDate === envelope.asOfDate &&
    sameRevision(graph.latestPublishedRevision, envelope.publishedRevision);
  const geometryMatches = (candidate: WorkspaceRouteGeometry) => candidate.pipeline.systemScopeId === system &&
    candidate.asOfDate === envelope.asOfDate && candidate.systemContexts.some(row => row.scopeId === system &&
      sameRevision(row.latestPublishedRevision, envelope.publishedRevision));
  const readGraph = async (path: string, selected?: string): Promise<PlacementGraph | undefined> => {
    const rawGraph = await read(path, signal);
    signal.throwIfAborted();
    try {
      const graph = decodeSchematic(rawGraph, system, selected);
      return graphMatches(graph) ? graph : undefined;
    } catch { return undefined; }
  };
  const graph = selectedGraph ?? await readGraph(workspaceSchematicPath(pipelineId), pipelineId);
  if (!graph || !graphMatches(graph) || graph.pipeline?.pipelineId !== pipelineId) return { kind: 'malformed' };
  const selectedEdges = new Map(graph.connections.map(edge => [edge.connectionId, edge]));
  // The placement response never authorizes another read. Only ancestors of a selected,
  // independently admitted edge may be resolved against a separately admitted system graph.
  const rows = new Map(envelope.placements.map(row => [row.connectionId, row]));
  const edgeMatches = (edge: AdmittedEdge | undefined, row: ReachPlacement) => !!edge &&
    edge.pipelineId === row.pipelineId && edge.segmentId === row.segmentId && edge.from === row.fromNodeId && edge.to === row.toNodeId;
  const ancestors = new Set<string>();
  for (const row of envelope.placements) {
    if (row.pipelineId !== pipelineId || !edgeMatches(selectedEdges.get(row.connectionId), row)) continue;
    const visited = new Set<string>([row.connectionId]);
    let current = row;
    while (current.parentConnectionId !== null && !visited.has(current.parentConnectionId)) {
      const parent = rows.get(current.parentConnectionId);
      if (!parent) break;
      visited.add(parent.connectionId);
      if (parent.pipelineId !== pipelineId) ancestors.add(parent.connectionId);
      current = parent;
    }
  }
  const edges: AdmittedEdge[] = [...graph.connections];
  const geometries = new Map<string, WorkspaceRouteGeometry>([[pipelineId, route]]);
  if (ancestors.size) {
    const systemGraph = await readGraph(scopedPath('/network/schematic', system)!);
    if (systemGraph) {
      const byId = new Map(systemGraph.connections.map(edge => [edge.connectionId, edge]));
      const parents = new Set<string>();
      for (const ancestor of ancestors) {
        const row = rows.get(ancestor)!;
        const edge = byId.get(ancestor);
        if (!edge || !edgeMatches(edge, row)) continue;
        edges.push(edge);
        parents.add(row.pipelineId);
      }
      // Graph decoder bounds the total graph to 500 edges. Four concurrent reads,
      // no pagination or broad company scan; one geometry per referenced pipeline.
      const ids = [...parents];
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
        while (next < ids.length) {
          signal.throwIfAborted();
          const parentId = ids[next++];
          const rawGeometry = await read(workspaceGeometryPath(parentId, language), signal);
          signal.throwIfAborted();
          try {
            const candidate = decodeWorkspaceGeometry(rawGeometry, parentId);
            if (geometryMatches(candidate)) geometries.set(parentId, candidate);
          } catch { /* Withhold this unadmitted ancestor, including all dependent joins. */ }
        }
      }));
    }
  }
  const bounds = [...geometries.values()].flatMap(geometry => geometry.segmentDetails.map(detail => ({
    pipelineId: geometry.pipeline.pipelineId, segmentId: detail.segmentId,
    startChainageKm: detail.startChainageKm, endChainageKm: detail.endChainageKm,
  })));
  try {
    const projection = projectBranches(envelope.placements, edges, bounds, pipelineId);
    // Do not retain unrelated parent geometries in the returned presentation state.
    const admitted = new Set([pipelineId, ...projection.ancestors.map(reach => reach.row.pipelineId)]);
    for (const parentId of geometries.keys()) if (!admitted.has(parentId)) geometries.delete(parentId);
    return { kind: 'ready', projection, geometries };
  } catch { return { kind: 'malformed' }; }
}

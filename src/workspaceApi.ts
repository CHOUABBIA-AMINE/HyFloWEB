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

export function decodeInventory(value: unknown, scopeId: string) {
  const { item, asOfDate } = scoped(value, scopeId);
  return {
    asOfDate, pipelineSystems: integer(item.pipelineSystems), pipelines: integer(item.pipelines),
    stations: integer(item.stations), inletTerminals: integer(item.inletTerminals),
    outletTerminals: integer(item.outletTerminals),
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
    return { ...edge, pipelineId: attributed };
  });
  const facilities = array(item.facilities, 2000).map(value => {
    const row = object(value);
    return { assetId: longId(row.assetId, 'facility:'), code: text(row.code),
      label: text(row.label), facilityTypeCode: text(row.facilityTypeCode) };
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
  return { ...graph, pipeline: selected, connections, facilities, endpointAttachments };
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
    facilityTypeCode: text(row.facilityTypeCode), location: assetLocation(row.location), systemScopeIds: membership(row, company),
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

export function decodeRouteGeometry(value: unknown, scopeId: string, pipelineId: string) {
  const { item, asOfDate } = scoped(value, scopeId);
  const selected = pipeline(item.pipeline, companyScope(scopeId));
  if (item.source !== 'CURRENT_RECORDS' || selected.pipelineId !== pipelineId) invalid();

  const segmentIds = new Set<string>();
  let remainingPoints = 10_000;
  const segments = array(item.segments, 500).map((value) => {
    const segment = object(value);
    const segmentId = companyScope(scopeId) ? longId(segment.segmentId) : text(segment.segmentId, decimalId);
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
  return {
    pipeline: selected, latestPublishedRevision: revision(item.latestPublishedRevision), segments, asOfDate,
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

export function decodeMapFacilities(value: unknown, afterId: string | null) {
  return decodeMapPage(value, afterId, row => {
    const assetId = longId(row.assetId, 'facility:');
    return {
      id: assetId.slice('facility:'.length),
      item: { assetId, code: text(row.code), label: text(row.label), location: row.location === null ? null : mapLocation(row.location),
        facilityTypeCode: nullableMapCode(row.facilityTypeCode), productCodes: mapProductCodes(row.productCodes) },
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

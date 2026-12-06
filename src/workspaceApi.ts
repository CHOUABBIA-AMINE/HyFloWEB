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

function asset(value: unknown) {
  const row = object(value);
  return {
    assetId: text(row.assetId, facilityId), code: text(row.code), label: text(row.label),
    facilityTypeCode: text(row.facilityTypeCode),
  };
}

export function decodeAssetPage(value: unknown, scopeId: string) {
  const { item } = scoped(value, scopeId);
  const items = array(item.items, 50).map(asset);
  const nextAfterId = item.nextAfterId === null ? null : text(item.nextAfterId, decimalId);
  if (nextAfterId !== null && items.at(-1)?.assetId !== 'facility:' + nextAfterId) invalid();
  return { latestPublishedRevision: revision(item.latestPublishedRevision), items, nextAfterId };
}

export function decodeAssetDetail(value: unknown, scopeId: string) {
  const { item } = scoped(value, scopeId);
  return { latestPublishedRevision: revision(item.latestPublishedRevision), asset: asset(item.asset) };
}

export function appendAssetPage(previous: ReturnType<typeof decodeAssetPage>, page: ReturnType<typeof decodeAssetPage>) {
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

export type PublishedRevision = NonNullable<ReturnType<typeof revision>>;

export function scopedPath(path: string, scopeId: string | undefined, fields: Record<string, string> = {}) {
  return scopeId ? path + '?' + new URLSearchParams({ scopeId, ...fields }) : undefined;
}

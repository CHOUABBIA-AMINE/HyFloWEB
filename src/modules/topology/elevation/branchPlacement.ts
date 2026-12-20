/** Exact, pure measured placement validation and projection. No transport or authority inference. */
export type ReachPlacement = {
  pipelineId: string; connectionId: string; segmentId: string; fromNodeId: string; toNodeId: string;
  startChainageKm: string; endChainageKm: string; root: boolean;
  parentConnectionId: string | null; junctionNodeId: string | null; parentTieKm: string | null;
  entryKm: string; exitKm: string; chainageBasis: 'LOCAL' | 'CUMULATIVE'; orientation: 1 | -1;
  sourceVersion: string; recordedAt: string;
};
export type AdmittedEdge = { connectionId: string; pipelineId: string | null; segmentId: string | null; from: string; to: string };
export type AdmittedSegment = { pipelineId: string; segmentId: string; startChainageKm: string; endChainageKm: string };
export type ProjectedReach = {
  row: ReachPlacement; rootConnectionId: string; depth: number; entry: bigint; exit: bigint;
  direction: 1 | -1; parentTie: bigint | null;
};
const decimal = /^[0-9]{1,13}(?:\.[0-9]{1,6})?$/;
const positive = /^[1-9][0-9]{0,18}$/;
function invalid(): never { throw new Error('Invalid measured placement evidence'); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function id(value: unknown): string {
  if (typeof value !== 'string' || !positive.test(value) || BigInt(value) > 9223372036854775807n) invalid();
  return value;
}
function chainage(value: unknown): string {
  if (typeof value !== 'string' || !decimal.test(value)) invalid();
  return value;
}
function instant(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,19) !== value.slice(0,19)) invalid();
  return value;
}
export type PlacementRevision = { revisionId: string; revisionNumber: number; publishedAt: string };
export type PlacementContext = { companyId: string; systemScopeId: string; pipelineId: string; asOfDate: string; publishedRevision: PlacementRevision | null };
export type PlacementEnvelope = PlacementContext & { placements: ReachPlacement[] };
export function sameRevision(left: PlacementRevision | null, right: PlacementRevision | null): boolean {
  return left === null ? right === null : right !== null && left.revisionId === right.revisionId &&
    left.revisionNumber === right.revisionNumber && left.publishedAt === right.publishedAt;
}
/** The existing own-profile wire contract uses a JSON long; accept only losslessly decoded values.
 *  Placement identifiers themselves remain strings, including all graph and geometry IDs. */
export function decodePlacementCompany(value: unknown, username: string): string {
  const profile = record(value);
  const company = profile.companyId;
  if (profile.username !== username || typeof company !== 'number' || !Number.isSafeInteger(company) || company <= 0) invalid();
  return id(String(company));
}
export function decodePlacementEnvelope(value: unknown, expected: PlacementContext): PlacementEnvelope {
  const item = record(value);
  const companyId = id(item.companyId), pipelineId = id(item.pipelineId);
  const systemScopeId = item.systemScopeId, asOfDate = item.asOfDate;
  if (companyId !== expected.companyId || pipelineId !== expected.pipelineId || systemScopeId !== expected.systemScopeId ||
      typeof systemScopeId !== 'string' || !systemScopeId.startsWith('pipeline-system:') ||
      typeof asOfDate !== 'string' || asOfDate !== expected.asOfDate || !/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) invalid();
  id(systemScopeId.slice('pipeline-system:'.length));
  if (!Number.isFinite(Date.parse(asOfDate)) || new Date(asOfDate).toISOString().slice(0,10) !== asOfDate) invalid();
  let publishedRevision: PlacementRevision | null = null;
  if (item.publishedRevision !== null) {
    const row = record(item.publishedRevision), number = row.revisionNumber;
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number <= 0) invalid();
    publishedRevision = { revisionId: id(row.revisionId), revisionNumber: number, publishedAt: instant(row.publishedAt) };
  }
  if (!sameRevision(publishedRevision, expected.publishedRevision)) invalid();
  if (!Array.isArray(item.placements) || item.placements.length > 500) invalid();
  const seen = new Set<string>();
  const placements = item.placements.map((value): ReachPlacement => {
    const row = record(value);
    const connectionId = id(row.connectionId);
    if (seen.has(connectionId)) invalid();
    seen.add(connectionId);
    const root = row.root, orientation = row.orientation, chainageBasis = row.chainageBasis;
    if (typeof root !== 'boolean' || (orientation !== 1 && orientation !== -1) ||
        (chainageBasis !== 'LOCAL' && chainageBasis !== 'CUMULATIVE')) invalid();
    const parentConnectionId = row.parentConnectionId === null ? null : id(row.parentConnectionId);
    const junctionNodeId = row.junctionNodeId === null ? null : id(row.junctionNodeId);
    const parentTieKm = row.parentTieKm === null ? null : chainage(row.parentTieKm);
    const fromNodeId = id(row.fromNodeId), toNodeId = id(row.toNodeId);
    const startChainageKm = chainage(row.startChainageKm), endChainageKm = chainage(row.endChainageKm);
    const entryKm = chainage(row.entryKm), exitKm = chainage(row.exitKm);
    const low = exactKm(startChainageKm), high = exactKm(endChainageKm), entry = exactKm(entryKm), exit = exactKm(exitKm);
    if (root ? parentConnectionId !== null || junctionNodeId !== null || parentTieKm !== null
      : parentConnectionId === null || parentConnectionId === connectionId || junctionNodeId !== fromNodeId || parentTieKm === null) invalid();
    if (fromNodeId === toNodeId || low > high || entry === exit || !between(entry, low, high) || !between(exit, low, high)) invalid();
    return { pipelineId: id(row.pipelineId), connectionId, segmentId: id(row.segmentId), fromNodeId, toNodeId,
      startChainageKm, endChainageKm, root, parentConnectionId, junctionNodeId, parentTieKm, entryKm, exitKm,
      chainageBasis, orientation, sourceVersion: id(row.sourceVersion), recordedAt: instant(row.recordedAt) };
  });
  if (placements.length && !placements.some(row => row.pipelineId === pipelineId)) invalid();
  return { companyId, systemScopeId, pipelineId, asOfDate, publishedRevision, placements };
}
export function exactKm(value: string): bigint {
  if (typeof value !== 'string' || !decimal.test(value)) throw new Error('Invalid placement decimal');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}
const sign = (value: bigint): 1 | -1 => value < 0n ? -1 : 1;
const key = (pipeline: string, segment: string) => `${pipeline}:${segment}`;
const between = (value: bigint, a: bigint, b: bigint) => value >= (a < b ? a : b) && value <= (a > b ? a : b);
/** Map a recorded PK only within this exact measured reach. */
export function projectPk(reach: ProjectedReach, pk: string): bigint | null {
  const value = exactKm(pk), entry = exactKm(reach.row.entryKm), exit = exactKm(reach.row.exitKm);
  if (!between(value, entry, exit)) return null;
  return reach.entry + BigInt(reach.direction * sign(exit - entry)) * (value - entry);
}
/** Inputs must already have passed company, system, date, revision and request admission.
 *  This function cannot establish those outer conditions itself.
 *  Returns only complete admitted ancestry, preserving connection rather than segment identity.
 */
export function projectBranches(rows: readonly ReachPlacement[], edges: readonly AdmittedEdge[], segments: readonly AdmittedSegment[], selectedPipelineId: string) {
  const byId = new Map<string, ReachPlacement>();
  const graph = new Map<string, AdmittedEdge>();
  const bounds = new Map<string, AdmittedSegment>();
  const rejected = new Set<string>();
  const resolved = new Map<string, ProjectedReach>();
  if (rows.length > 500 || edges.length > 500) throw new Error('Placement limit exceeded');
  for (const edge of edges) {
    if (graph.has(edge.connectionId)) throw new Error('Duplicate graph connection');
    graph.set(edge.connectionId, edge);
  }
  for (const segment of segments) {
    const id = key(segment.pipelineId, segment.segmentId);
    if (bounds.has(id)) throw new Error('Duplicate geometry segment');
    bounds.set(id, segment);
  }
  for (const row of rows) {
    if (byId.has(row.connectionId)) throw new Error('Duplicate placement connection');
    byId.set(row.connectionId, row);
  }
  function resolve(id: string, active: Set<string>): ProjectedReach | undefined {
    const prior = resolved.get(id);
    if (prior) return prior;
    if (active.has(id) || rejected.has(id)) return undefined;
    const row = byId.get(id), edge = graph.get(id);
    if (!row || !edge) { rejected.add(id); return undefined; }
    active.add(id);
    try {
      if (![row.pipelineId, row.connectionId, row.segmentId, row.fromNodeId, row.toNodeId, row.sourceVersion].every(v => positive.test(v) && BigInt(v) <= 9223372036854775807n) || typeof row.root !== 'boolean' ||
        edge.pipelineId !== row.pipelineId || edge.segmentId !== row.segmentId || edge.from !== row.fromNodeId || edge.to !== row.toNodeId ||
        row.fromNodeId === row.toNodeId || (row.orientation !== 1 && row.orientation !== -1) ||
        !['LOCAL', 'CUMULATIVE'].includes(row.chainageBasis) || !Number.isFinite(Date.parse(row.recordedAt))) return undefined;
      const segment = bounds.get(key(row.pipelineId, row.segmentId));
      if (!segment) return undefined;
      const low = exactKm(row.startChainageKm), high = exactKm(row.endChainageKm);
      const entry = exactKm(row.entryKm), exit = exactKm(row.exitKm);
      if (low !== exactKm(segment.startChainageKm) || high !== exactKm(segment.endChainageKm) || low > high ||
        entry === exit || !between(entry, low, high) || !between(exit, low, high)) return undefined;
      let rootConnectionId = id, depth = 0, direction = row.orientation, anchor = 0n, parentTie: bigint | null = null;
      if (row.root) {
        if (row.parentConnectionId !== null || row.junctionNodeId !== null || row.parentTieKm !== null) return undefined;
      } else {
        if (!row.parentConnectionId || row.junctionNodeId !== row.fromNodeId || row.parentTieKm === null) return undefined;
        const parent = resolve(row.parentConnectionId, active);
        if (!parent) return undefined;
        const tie = exactKm(row.parentTieKm);
        const parentEntry = row.junctionNodeId === parent.row.fromNodeId && tie === exactKm(parent.row.entryKm);
        const parentExit = row.junctionNodeId === parent.row.toNodeId && tie === exactKm(parent.row.exitKm);
        if (!parentEntry && !parentExit) return undefined;
        anchor = parentEntry ? parent.entry : parent.exit;
        parentTie = anchor;
        rootConnectionId = parent.rootConnectionId;
        depth = parent.depth + 1;
        direction = (parent.direction * row.orientation) as 1 | -1;
      }
      const distance = entry < exit ? exit - entry : entry - exit;
      // Resolve relative positions first. Cumulative constraints fix the component origin below.
      if (row.chainageBasis === 'CUMULATIVE' && sign(exit - entry) !== direction) return undefined;
      const projected = { row, rootConnectionId, depth, direction, entry: anchor, exit: anchor + BigInt(direction) * distance, parentTie };
      resolved.set(id, projected);
      return projected;
    } catch { return undefined; }
    finally { active.delete(id); if (!resolved.has(id)) rejected.add(id); }
  }
  const selected = rows.filter(row => row.pipelineId === selectedPipelineId);
  const candidates = selected.flatMap(row => { const reach = resolve(row.connectionId, new Set()); return reach ? [reach] : []; });
  // A cumulative reach fixes the translation of its whole root component. Never concatenate
  // its recorded PK or choose one conflicting absolute origin by response order.
  const origins = new Map<string, bigint>();
  const conflicts = new Set<string>();
  const used = new Set<string>();
  for (const candidate of candidates) {
    let current: ProjectedReach | undefined = candidate;
    while (current && !used.has(current.row.connectionId)) {
      used.add(current.row.connectionId);
      current = current.row.parentConnectionId === null ? undefined : resolved.get(current.row.parentConnectionId);
    }
  }
  for (const reach of resolved.values()) {
    if (!used.has(reach.row.connectionId) || reach.row.chainageBasis !== 'CUMULATIVE') continue;
    const offset = exactKm(reach.row.entryKm) - reach.entry;
    const previous = origins.get(reach.rootConnectionId);
    if (previous !== undefined && previous !== offset) conflicts.add(reach.rootConnectionId);
    else origins.set(reach.rootConnectionId, offset);
  }
  for (const [id, reach] of resolved) {
    if (conflicts.has(reach.rootConnectionId)) { rejected.add(id); continue; }
    const offset = origins.get(reach.rootConnectionId) ?? 0n;
    resolved.set(id, { ...reach, entry: reach.entry + offset, exit: reach.exit + offset,
      parentTie: reach.parentTie === null ? null : reach.parentTie + offset });
  }
  const reaches = candidates.filter(reach => !conflicts.has(reach.rootConnectionId)).map(reach => resolved.get(reach.row.connectionId)!);
  const ancestorIds = new Set<string>();
  for (const reach of reaches) {
    let id = reach.row.parentConnectionId;
    while (id !== null && !ancestorIds.has(id)) { ancestorIds.add(id); id = resolved.get(id)?.row.parentConnectionId ?? null; }
  }
  const ancestors = [...ancestorIds].map(id => resolved.get(id)!).filter(reach => reach.row.pipelineId !== selectedPipelineId);
  const placed = new Set(reaches.map(reach => reach.row.segmentId));
  const localSegments = segments.filter(s => s.pipelineId === selectedPipelineId);
  const partialSegmentIds = localSegments.filter(segment => {
    if (!placed.has(segment.segmentId)) return false;
    const intervals = reaches.filter(reach => reach.row.segmentId === segment.segmentId).map(reach => {
      const a = exactKm(reach.row.entryKm), b = exactKm(reach.row.exitKm);
      return a < b ? [a,b] : [b,a];
    }).sort((a,b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    let frontier = exactKm(segment.startChainageKm);
    for (const [start,end] of intervals) {
      if (start > frontier) return true;
      if (end > frontier) frontier = end;
    }
    return frontier < exactKm(segment.endChainageKm);
  }).map(segment => segment.segmentId);
  return { reaches, ancestors, rejectedConnectionIds: selected.filter(row => rejected.has(row.connectionId)).map(row => row.connectionId),
    unplacedSegmentIds: localSegments.filter(s => !placed.has(s.segmentId)).map(s => s.segmentId), partialSegmentIds };
}

export type BranchProjection = ReturnType<typeof projectBranches>;
/** Legacy geometry points are JSON numbers, not exact decimal strings. Refuse to use
 *  an ambiguous point for measured placement if its six-decimal integer is unsafe. */
export function projectGeometryPk(reach: ProjectedReach, value: number): bigint | null {
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(value * 1_000_000))) return null;
  const raw = value.toFixed(6);
  if (Number(raw) !== value) return null;
  const scaled = exactKm(raw);
  if (Number(plottingKm(scaled + 1n)) === value || (scaled > 0n && Number(plottingKm(scaled - 1n)) === value)) return null;
  return projectPk(reach, raw);
}
/** The canvas requires numbers; suppress a point if conversion would conflate distinct exact PK values. */
export function plottingNumber(value: bigint): number | null {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < -BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const projected = Number(plottingKm(value));
  return Number.isFinite(projected) && Number(plottingKm(value - 1n)) !== projected &&
    Number(plottingKm(value + 1n)) !== projected ? projected : null;
}
export function plottingKm(value: bigint): string {
  const abs = value < 0n ? -value : value;
  return (value < 0n ? '-' : '') + (abs / 1000000n).toString() + '.' + (abs % 1000000n).toString().padStart(6, '0');
}

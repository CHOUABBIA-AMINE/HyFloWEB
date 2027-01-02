import type { WorkspaceRouteGeometry } from '../../processes/workspace/workspaceApi';
import { exactKm } from './elevation/branchPlacement';

type Route = Pick<WorkspaceRouteGeometry, 'pipeline' | 'segmentDetails'>;
type Tie = { parent: string; parentPk: bigint; localPk: bigint };

export function groupByFacility<T>(items: readonly T[], assetId: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = assetId(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

/** Derive a translation from recorded facility attachments, without changing
 * route length or direction. Prefer the earliest supported departure tie.
 * Later shared stations may be reached at different distances on parallel paths. */
export function systemFacilityChainage(routes: readonly Route[]) {
  const locations = new Map<string, Map<string, Set<bigint>>>();
  const departures = new Map<string, { assetId: string; pk: bigint }[]>();
  const earliest = new Map<string, bigint>();
  for (const route of routes) {
    const id = route.pipeline.pipelineId;
    const starts: { assetId: string; pk: bigint }[] = [];
    if (!route.segmentDetails.length) continue;
    for (const segment of route.segmentDetails) {
      const start = exactKm(segment.startChainageKm);
      const previous = earliest.get(id);
      if (previous === undefined || start < previous) earliest.set(id, start);
      if (segment.departureFacility) starts.push({ assetId: segment.departureFacility.assetId, pk: start });
      for (const [ref, pk] of [
        [segment.departureFacility, start],
        [segment.arrivalFacility, exactKm(segment.endChainageKm)],
      ] as const) {
        if (!ref) continue;
        const pipelines = locations.get(ref.assetId) ?? new Map<string, Set<bigint>>();
        const points = pipelines.get(id) ?? new Set<bigint>();
        points.add(pk);
        pipelines.set(id, points);
        locations.set(ref.assetId, pipelines);
      }
    }
    departures.set(id, starts);
  }

  const ties = new Map<string, Tie[]>();
  const ambiguous = new Set<string>();
  for (const [id, starts] of departures) {
    let firstTie: bigint | undefined;
    let candidates: Tie[] = [];
    let conflict = false;
    for (const { assetId, pk } of starts) {
      if (firstTie !== undefined && pk > firstTie) continue;
      const peers = [...(locations.get(assetId) ?? [])].filter(([peer, points]) => {
        if (peer === id) return false;
        // Sibling pipelines leaving the same starting facility do not establish a parent.
        return ![...points].every(point => point === earliest.get(peer) &&
          departures.get(peer)?.some(start => start.assetId === assetId && start.pk === point));
      });
      if (!peers.length) continue;
      if (firstTie === undefined || pk < firstTie) {
        firstTie = pk;
        candidates = [];
        conflict = false;
      }
      if (locations.get(assetId)?.get(id)?.size !== 1) conflict = true;
      for (const [parent, points] of peers) {
        if (points.size !== 1) conflict = true;
        else candidates.push({ parent, parentPk: [...points][0], localPk: pk });
      }
    }
    if (conflict) ambiguous.add(id);
    ties.set(id, candidates);
  }

  // A single common starting facility anchors sibling departures. Use its
  // recorded PK when they agree, otherwise give that station a relative zero.
  const rootStarts = new Map<string, { id: string; pk: bigint }[]>();
  for (const [id, starts] of departures) {
    const pk = earliest.get(id)!;
    const ids = new Set(starts.filter(start => start.pk === pk).map(start => start.assetId));
    if (ambiguous.has(id) || ties.get(id)?.length || ids.size !== 1) continue;
    const facility = [...ids][0];
    if (locations.get(facility)?.get(id)?.size !== 1) continue;
    const members = rootStarts.get(facility) ?? [];
    members.push({ id, pk });
    rootStarts.set(facility, members);
  }
  const siblingOrigins = new Map<string, { offset: bigint; root: string }>();
  for (const [root, members] of rootStarts) {
    if (members.length < 2) continue;
    const common = members.every(member => member.pk === members[0].pk) ? members[0].pk : 0n;
    for (const { id, pk } of members) siblingOrigins.set(id, { root, offset: common - pk });
  }

  const resolved = new Map<string, { offset: bigint; root: string }>();
  function resolve(id: string, active: Set<string>): { offset: bigint; root: string } | undefined {
    if (active.has(id) || ambiguous.has(id) || !ties.has(id)) return undefined;
    const previous = resolved.get(id);
    if (previous) return previous;
    active.add(id);
    const parents = ties.get(id)!;
    const options = parents.map(({ parent, parentPk, localPk }) => {
      const position = resolve(parent, active);
      return position && { root: position.root, offset: position.offset + parentPk - localPk };
    });
    active.delete(id);
    const first = options[0];
    const result = !options.length ? siblingOrigins.get(id) ?? { root: id, offset: 0n } : first &&
      options.every(option => option !== undefined && option.root === first.root && option.offset === first.offset) ? first : undefined;
    if (result) resolved.set(id, result);
    return result;
  }
  for (const id of ties.keys()) resolve(id, new Set());
  const sharedRoots = new Set([...resolved].filter(([id, value]) => id !== value.root).map(([, value]) => value.root));
  // Without a designated reference, multiple independent origins remain local.
  const sharedRoot = sharedRoots.size === 1 ? [...sharedRoots][0] : undefined;
  const aligned = new Map([...resolved].filter(([, position]) => position.root === sharedRoot)
    .map(([id, position]) => [id, position.offset]));
  return { aligned, offsets: new Map([...resolved].map(([id, position]) => [id, position.offset])) };
}

export function systemFacilityOffsets(routes: readonly Route[]) {
  return systemFacilityChainage(routes).offsets;
}

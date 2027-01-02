import type { WorkspaceRouteGeometry } from '../../processes/workspace/workspaceApi';
import { exactKm } from './elevation/branchPlacement';

type Route = Pick<WorkspaceRouteGeometry, 'pipeline' | 'segmentDetails'>;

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

/** Derive relative system offsets from recorded facility attachments without
 * changing route length or direction. Validate redundant constraints after
 * propagation; unequal parallel distances remain explicit conflicts. */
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

  // Treat attachments as undirected constraints: parallel routes can share
  // both endpoints, so recursive parent selection can create a false cycle.
  const edges = new Map<string, { peer: string; here: bigint; there: bigint; facility: string }[]>();
  for (const id of earliest.keys()) edges.set(id, []);
  for (const [facility, members] of locations) {
    const unique = [...members].filter(([, points]) => points.size === 1);
    for (const [id, points] of unique) for (const [peer, other] of unique) {
      if (id !== peer) edges.get(id)!.push({ peer, here: [...points][0], there: [...other][0], facility });
    }
  }
  const ids = [...earliest.keys()].sort((a,b) => {
    const independentStart = (id: string) => {
      const starts = departures.get(id)?.filter(start=>start.pk===earliest.get(id)) ?? [];
      return starts.some(start=>locations.get(start.assetId)?.size===1) ? 0 : starts.length ? 2 : 1;
    };
    const rank = independentStart(a) - independentStart(b);
    if (rank) return rank;
    const pa = earliest.get(a)!, pb = earliest.get(b)!;
    return pa < pb ? -1 : pa > pb ? 1 : a.localeCompare(b);
  });
  const offsets = new Map<string,bigint>();
  const components: string[][] = [];
  const conflicts = new Set<string>();
  for (const root of ids) {
    if (offsets.has(root)) continue;
    offsets.set(root, 0n);
    const queue = [root];
    for (let i=0;i<queue.length;i++) {
      const id = queue[i];
      const ties = [...edges.get(id)!].sort((a,b) => a.there < b.there ? -1 : a.there > b.there ? 1 :
        a.here < b.here ? -1 : a.here > b.here ? 1 : a.facility.localeCompare(b.facility) || a.peer.localeCompare(b.peer));
      for (const tie of ties) {
        const proposed = offsets.get(id)! + tie.here - tie.there;
        if (!offsets.has(tie.peer)) { offsets.set(tie.peer, proposed); queue.push(tie.peer); }
        else if (offsets.get(tie.peer) !== proposed) conflicts.add(tie.facility);
      }
    }
    components.push(queue);
  }
  for (const [facility,members] of locations) if (members.size > 1 && [...members.values()].some(points=>points.size!==1)) conflicts.add(facility);
  const connected = components.filter(component=>component.length>1);
  const aligned = new Map<string,bigint>();
  if (connected.length===1) for (const id of connected[0]) aligned.set(id,offsets.get(id)!);
  return { aligned, offsets, conflicts };

}

export function systemFacilityOffsets(routes: readonly Route[]) {
  return systemFacilityChainage(routes).offsets;
}

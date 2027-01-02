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

/**
 * A topology coordinate is not a distance. Preserve the old translation where
 * possible, and resolve unequal parallel lengths with monotone shared anchors.
 * Never reverse a route or collapse distinct PKs to make an invalid graph fit.
 */
export function systemFacilityLayout(routes: readonly Route[]) {
  const base = systemFacilityChainage(routes);
  const translated = (id: string, pk: bigint) => pk + (base.aligned.get(id) ?? 0n);
  const fallback = { ...base, project: translated, warped: false };
  if (!base.conflicts.size || !base.aligned.size) return fallback;

  const sites = new Map<string, Map<string, Set<bigint>>>();
  for (const route of routes) {
    const id = route.pipeline.pipelineId;
    if (!base.aligned.has(id)) continue;
    for (const detail of route.segmentDetails) {
      for (const [ref, value] of [[detail.departureFacility, detail.startChainageKm],
        [detail.arrivalFacility, detail.endChainageKm]] as const) {
        if (!ref) continue;
        const members = sites.get(ref.assetId) ?? new Map<string, Set<bigint>>();
        const pks = members.get(id) ?? new Set<bigint>();
        pks.add(exactKm(value)); members.set(id, pks); sites.set(ref.assetId, members);
      }
    }
  }
  const shared = [...sites].filter(([, members]) => members.size > 1);
  if (shared.some(([, members]) => [...members.values()].some(pks => pks.size !== 1))) return fallback;
  const anchors = new Map<string, { facility: string; pk: bigint }[]>();
  const positions = new Map<string, bigint>();
  const edges = new Map<string, Map<string, bigint>>();
  const indegree = new Map<string, number>();
  for (const [facility, members] of shared) {
    let position: bigint | undefined;
    for (const [id, pks] of members) {
      const pk = [...pks][0];
      const list = anchors.get(id) ?? [];
      list.push({ facility, pk }); anchors.set(id, list);
      const candidate = translated(id, pk);
      if (position === undefined || candidate < position) position = candidate;
    }
    positions.set(facility, position!); edges.set(facility, new Map()); indegree.set(facility, 0);
  }
  for (const list of anchors.values()) {
    list.sort((a,b) => a.pk < b.pk ? -1 : a.pk > b.pk ? 1 : a.facility.localeCompare(b.facility));
    for (let i=1; i<list.length; i++) {
      const a=list[i-1], b=list[i], delta=b.pk-a.pk;
      // Multiple shared IDs at one PK are not unambiguous ordered anchors.
      if (delta <= 0n) return fallback;
      const outgoing=edges.get(a.facility)!;
      const previous=outgoing.get(b.facility);
      if (previous === undefined) indegree.set(b.facility, indegree.get(b.facility)!+1);
      if (previous === undefined || delta>previous) outgoing.set(b.facility,delta);
    }
  }
  const queue=[...indegree].filter(([, n])=>n===0).map(([id])=>id).sort();
  for(let i=0;i<queue.length;i++){
    const id=queue[i];
    for(const [next, distance] of edges.get(id)!){
      const candidate=positions.get(id)!+distance;
      if(candidate>positions.get(next)!) positions.set(next,candidate);
      const remaining=indegree.get(next)!-1;
      indegree.set(next,remaining);
      if(remaining===0)queue.push(next);
    }
  }
  if(queue.length!==shared.length || [...base.conflicts].some(id=>!positions.has(id)))return fallback;
  function project(id: string, pk: bigint): bigint {
    const list=anchors.get(id);
    if(!list?.length)return translated(id,pk);
    const first=list[0], last=list[list.length-1];
    if(pk<=first.pk)return positions.get(first.facility)!+pk-first.pk;
    if(pk>=last.pk)return positions.get(last.facility)!+pk-last.pk;
    const i=list.findIndex(anchor=>anchor.pk>=pk);
    const a=list[i-1], b=list[i];
    const start=positions.get(a.facility)!, end=positions.get(b.facility)!;
    return start+(pk-a.pk)*(end-start)/(b.pk-a.pk);
  }
  return {...base, project, conflicts:new Set<string>(), warped:true};
}

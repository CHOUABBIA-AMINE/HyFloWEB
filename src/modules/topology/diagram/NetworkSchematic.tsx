import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import type { Translate } from '../../../shared/i18n/i18n';
import { facilitySymbol } from '../map/companyMapLayerRules';
import { FacilitySymbol, SymbolCatalogFeedback } from '../../../features/facility-symbols/FacilitySymbol';
import { referenceKey } from '../../../features/facility-symbols/facilitySymbols';
import type { decodeSchematic } from '../../../processes/workspace/workspaceApi';

type Graph = ReturnType<typeof decodeSchematic>;
type Connection = Graph['connections'][number];
type Position = { rank: number; lane: number };

const nodeWidth = 170;
const nodeHeight = 60;
const columnStep = 274;
const laneStep = 108;
const padding = 20;

function compareId(a: string, b: string) {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

function layoutGraph({ nodes, connections }: Pick<Graph, 'nodes' | 'connections'>) {
  const ordered = [...nodes].sort((a, b) => compareId(a.nodeId, b.nodeId));
  const byId = new Map(ordered.map((node) => [node.nodeId, node]));
  const neighbors = new Map(ordered.map(({ nodeId }) => [nodeId, [] as string[]]));
  const outgoing = new Map(ordered.map(({ nodeId }) => [nodeId, [] as Connection[]]));
  const hasIncoming = new Set<string>();
  for (const edge of connections) {
    neighbors.get(edge.from)!.push(edge.to);
    neighbors.get(edge.to)!.push(edge.from);
    outgoing.get(edge.from)!.push(edge);
    hasIncoming.add(edge.to);
  }
  for (const edges of outgoing.values()) {
    edges.sort((a, b) => compareId(a.to, b.to) || compareId(a.connectionId, b.connectionId));
  }

  const assigned = new Set<string>();
  return ordered.flatMap(({ nodeId }) => {
    if (assigned.has(nodeId)) return [];

    // Keep disconnected components in their own drawings, even when edge directions differ.
    const members = [nodeId];
    assigned.add(nodeId);
    for (let index = 0; index < members.length; index += 1) {
      for (const neighbor of neighbors.get(members[index])!) {
        if (!assigned.has(neighbor)) {
          assigned.add(neighbor);
          members.push(neighbor);
        }
      }
    }
    members.sort(compareId);

    const positions = new Map<string, Position>();
    const pending: string[] = [];
    let lanes = 0;
    const place = (id: string, rank: number, lane: number) => {
      positions.set(id, { rank, lane });
      pending.push(id);
    };
    for (const id of members) {
      if (!hasIncoming.has(id)) place(id, 0, lanes++);
    }
    let index = 0;
    const placeBranches = () => {
      while (index < pending.length) {
        const from = pending[index++];
        const position = positions.get(from)!;
        let firstBranch = true;
        for (const edge of outgoing.get(from)!) {
          if (positions.has(edge.to)) continue;
          place(edge.to, position.rank + 1, firstBranch ? position.lane : lanes++);
          firstBranch = false;
        }
      }
    };
    placeBranches();
    for (const id of members) {
      // A cycle can reach a rooted path without being reachable from that path.
      if (positions.has(id)) continue;
      place(id, 0, lanes++);
      placeBranches();
    }

    const points = pending.map(id => ({ node: byId.get(id)!, ...positions.get(id)! }));
    const edges = pending.flatMap(id => outgoing.get(id)!);
    return drawing(points, positions, edges, lanes);
  });
}

type Point = Position & { node: Graph['nodes'][number] };

// Reserve a track above the nodes for each non-straight edge. Separate column
// gutters carry the two ends so no route has to pass through another card.
function drawing(points: Point[], positions: Map<string, Position>, edges: Connection[], lanes: number) {
  const used = new Set<string>();
  const ports = new Map<number, number>();
  function port(rank: number) {
    const slot = ports.get(rank) ?? 0;
    ports.set(rank, slot + 1);
    return slot;
  }
  let tracks = 0;
  const routes = edges.map(edge => {
    const a = positions.get(edge.from)!;
    const b = positions.get(edge.to)!;
    const straight = b.rank === a.rank + 1 && a.lane === b.lane && !used.has(edge.from);
    if (straight) used.add(edge.from);
    return { edge, a, b, detour: straight ? null : {
      track: tracks++, start: port(a.rank), end: port(b.rank),
    } };
  });
  const columns = [padding];
  const lastRank = Math.max(...points.map(point => point.rank));
  for (let rank = 0; rank <= lastRank; rank++) {
    columns.push(columns[rank] + columnStep + (ports.get(rank) ?? 0) * 8);
  }
  const y = (lane: number) => padding + tracks * 44 + lane * laneStep;
  const paths = routes.map(({ edge, a, b, detour }) => {
    const x1 = columns[a.rank] + nodeWidth;
    const y1 = y(a.lane) + nodeHeight / 2;
    const y2 = y(b.lane) + nodeHeight / 2;
    const x2 = columns[b.rank];
    if (!detour) return { edge, d: 'M' + x1 + ' ' + y1 + ' H' + x2,
      x: (x1 + x2) / 2, y: y1, alternate: false };
    const top = padding + detour.track * 44;
    const left = x1 + 18 + detour.start * 8;
    const right = x2 + nodeWidth + 18 + detour.end * 8;
    // Spread parallel arrivals and departures along the card, leaving its centre free.
    const offset = 6 + 18 * (detour.track + 1) / tracks;
    const level = y2 + offset;
    const same = a.rank === b.rank;
    const bend = same ? Math.max(left, right) + 48 : (left + right) / 2;
    // In a single column use a raised shoulder for the selection target.
    const cross = same ? ' H' + (bend + 20) + ' v20 H' + right : ' H' + right;
    return { edge, d: 'M' + x1 + ' ' + (y1 - offset) + ' H' + left + ' V' + top + cross +
      ' V' + level + ' H' + (x2 + nodeWidth), x: bend, y: top, alternate: true };
  });
  return { paths, nodes: points.map(({ node, rank, lane }) => ({ node, x: columns[rank], y: y(lane) })),
    width: columns[columns.length - 1] - 12, height: y(lanes - 1) + nodeHeight + padding };
}

interface Props {
  graph: Graph;
  assetLink: (id: string) => string;
  facilityState: (id: string) => { scopeId?: string; pipelineId?: string; facility: string; fromSchematic: boolean };
  endpoint?: (id: string) => ReactNode;
  match?: (edge: Connection) => string | undefined;
  onSegment?: (id: string) => void;
  t: Translate;
}

function Diagram({ component, selected, choose, symbols, assetLink, facilityState, t }: {
  component: ReturnType<typeof drawing>;
  selected?: string;
  choose: (edge: Connection) => void;
  symbols: Map<string, ReturnType<typeof facilitySymbol> & {reference: Graph['facilities'][number]['graphicalSymbolRef']}>;
} & Pick<Props, 'assetLink' | 'facilityState' | 't'>) {
  const { width, height, nodes, paths } = component;
  const viewport = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const [zoom, setZoom] = useState<number>();
  useLayoutEffect(() => {
    const element = viewport.current!;
    const observer = new ResizeObserver(() => setAvailable(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const fit = Math.min(1, (available || width) / width, 410 / height);
  const scale = Math.max(fit, zoom ?? fit);
  return <div className="schematic-component">
    <div className="graph-tools">
      <button type="button" aria-label={t('gisZoomOut')} disabled={scale <= fit}
        onClick={() => setZoom(Math.max(fit, scale / 1.5))}>−</button>
      <button type="button" aria-label={t('gisZoomIn')} disabled={scale >= 2}
        onClick={() => setZoom(Math.min(2, Math.max(.5, scale * 1.5)))}>+</button>
      <button type="button" onClick={() => { setZoom(undefined); viewport.current?.scrollTo(0, 0); }}>{t('sharedMapFit')}</button>
      <small>{t('graphPan')}</small>
    </div>
    <div className="schematic-scroll" ref={viewport} dir="ltr" role="group" aria-label={t('schematicDiagram')} tabIndex={0}>
      <div className="graph-frame" style={{ width: width * scale, height: height * scale }}>
        <div className="schematic-track" style={{ width, height, transform: 'scale(' + scale + ')' }}>
          <svg className="schematic-connectors" width={width} height={height} aria-hidden="true">
            {paths.map(({ edge, d }) => <g key={edge.connectionId}>
              <path data-edge={edge.connectionId} d={d} className={selected === edge.connectionId ? 'active' : ''}
                onClick={() => choose(edge)}><title>{edge.code}</title></path>
            </g>)}
          </svg>
          {paths.map(({ edge, x, y }) => <button key={edge.connectionId} type="button" className="graph-badge"
            style={{ left: x, top: y }} title={edge.code} aria-label={t('graphSelect') + ' ' + edge.code}
            aria-pressed={selected === edge.connectionId} onClick={() => choose(edge)}>{edge.code}</button>)}
          <ul className="schematic-nodes">{nodes.map(({ node, x, y }) => {
            const symbol = node.assetId ? symbols.get(node.assetId) : undefined;
            const label = symbol && t(symbol.kind === 'compressor' ? 'graphCompressor' : symbol.kind === 'pump'
              ? 'graphPump' : symbol.kind === 'terminal' ? 'terminal' : symbol.kind === 'station' ? 'station' : 'graphOther');
            return <li key={node.nodeId} className="schematic-node" data-node={node.nodeId}
              style={{ left: x, top: y, width: nodeWidth, height: nodeHeight }}>
              {node.assetId && symbol ? <Link to={assetLink(node.assetId)} state={facilityState(node.assetId)}
                className="schematic-facility" title={node.label + ' · ' + label}>
                <span role="img" aria-label={label} data-marker={symbol.kind}><FacilitySymbol reference={node.graphicalSymbolRef === undefined ? symbol.reference : referenceKey(node.graphicalSymbolRef) === referenceKey(symbol.reference) ? symbol.reference : undefined} fallback={symbol.glyph} /></span>
                <bdi>{node.label}</bdi><small dir="auto">{node.code}</small>
              </Link> : <div className="schematic-junction" title={node.label}>
                <bdi>{node.label}</bdi><small dir="auto">{node.code}</small>
              </div>}
            </li>;
          })}</ul>
        </div>
      </div>
    </div>
  </div>;
}

export function NetworkSchematic({ graph, assetLink, facilityState, endpoint, match, onSegment, t }: Props) {
  const id = useId();
  const components = useMemo(() => layoutGraph(graph), [graph]);
  const symbols = useMemo(() => new Map(graph.facilities.map(row => [row.assetId, {...facilitySymbol(row.markerKind), reference: row.graphicalSymbolRef}])), [graph]);
  const byId = new Map(graph.nodes.map(node => [node.nodeId, node]));
  const [selected, setSelected] = useState<string>();
  const active = graph.connections.find(edge => edge.connectionId === selected);
  function attribution(edge: Connection) {
    if (!edge.segmentId) return t('graphNone');
    if (match && !match(edge)) return t('graphUnavailable');
    return <>{t('graphSegment')} <bdi>{edge.segmentId}</bdi></>;
  }
  function choose(edge: Connection) {
    setSelected(edge.connectionId);
    const segment = match?.(edge);
    if (segment) onSegment?.(segment);
  }
  function node(id: string) {
    return endpoint ? endpoint(id) : <bdi>{byId.get(id)!.label}</bdi>;
  }
  return <>
    <section className="panel network-schematic" aria-labelledby={id}>
      <header className="schematic-header">
        <h2 id={id}>{t('networkSchematic')}</h2>
        <p>{t('schematicScale')}</p>
      </header>
      {components.map(component => <Diagram key={component.nodes[0].node.nodeId} component={component}
        selected={selected} choose={choose} symbols={symbols} assetLink={assetLink} facilityState={facilityState} t={t} />)}
      <SymbolCatalogFeedback t={t} refs={graph.facilities.map(row => row.graphicalSymbolRef)} />
      {active && <p className="graph-selection" aria-live="polite">
        <strong><bdi>{active.code}</bdi></strong> · <bdi>{active.connectionTypeCode}</bdi> · <bdi>{active.flowDirectionCode}</bdi> · {attribution(active)}
      </p>}
    </section>
    <ul className="network-connections" data-view="recorded" aria-label={t('networkConnections')}>
      {components.flatMap(component => component.paths.map(({ edge, alternate }) =>
        <li key={edge.connectionId} className="panel network-connection" data-alternate={alternate}>
          <button type="button" aria-pressed={selected === edge.connectionId} onClick={() => choose(edge)}>
            <bdi>{edge.code}</bdi>
          </button>
          <span className="network-endpoint"><span>{t('connectionFrom')}</span> {node(edge.from)}</span>
          <span className="network-endpoint"><span>{t('connectionTo')}</span> {node(edge.to)}</span>
          <span className="network-edge-label"><bdi>{edge.connectionTypeCode}</bdi> · <bdi>{edge.flowDirectionCode}</bdi></span>
          {!match && edge.pipelineId && <span>{t('graphPipeline')} <bdi>{edge.pipelineId}</bdi></span>}
          <span>{attribution(edge)}</span>
        </li>))}
    </ul>
  </>;
}

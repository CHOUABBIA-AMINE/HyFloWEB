import { useId, useMemo } from 'react';
import { Link } from 'react-router';

import type { Translate } from './i18n';
import type { decodeGraph } from './workspaceApi';

type Graph = ReturnType<typeof decodeGraph>;
type Node = Graph['nodes'][number];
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

    const tracks = new Set<string>();
    const connectors: Connection[] = [];
    const otherConnections: Connection[] = [];
    for (const id of pending) {
      for (const edge of outgoing.get(id)!) {
        const pair = edge.from + ':' + edge.to;
        if (positions.get(edge.to)!.rank === positions.get(edge.from)!.rank + 1 && !tracks.has(pair)) {
          connectors.push(edge);
          tracks.add(pair);
        } else {
          otherConnections.push(edge);
        }
      }
    }
    const points = pending.map((id) => ({ node: byId.get(id)!, ...positions.get(id)! }));
    return [{ points, positions, connectors, otherConnections, lanes }];
  });
}

function nodeX(rank: number) {
  return padding + rank * columnStep;
}

function nodeY(lane: number) {
  return padding + lane * laneStep;
}

export function NetworkSchematic({ nodes, connections, assetLink, t }: {
  nodes: Graph['nodes'];
  connections: Graph['connections'];
  assetLink: (id: string) => string;
  t: Translate;
}) {
  const id = useId();
  const components = useMemo(() => layoutGraph({ nodes, connections }), [nodes, connections]);
  const byId = new Map<string, Node>(nodes.map((node) => [node.nodeId, node]));

  return (
    <section className="panel network-schematic" aria-labelledby={id}>
      <header className="schematic-header">
        <h2 id={id}>{t('networkSchematic')}</h2>
        <p>{t('schematicScale')}</p>
      </header>
      {components.map(({ points, positions, connectors, otherConnections, lanes }, index) => {
        const width = nodeX(Math.max(...points.map(({ rank }) => rank))) + nodeWidth + padding;
        const height = nodeY(lanes - 1) + nodeHeight + padding;
        const arrow = id + '-arrow-' + index;
        return (
          <div className="schematic-component" key={points[0].node.nodeId}>
            <div className="schematic-scroll" role="group" aria-label={t('schematicDiagram')} tabIndex={0}>
              <div className="schematic-track" dir="ltr" style={{ width, height }}>
                <svg className="schematic-connectors" width={width} height={height} aria-hidden="true">
                  <defs>
                    <marker id={arrow} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path d="M0 0 L8 4 L0 8 Z" />
                    </marker>
                  </defs>
                  {connectors.map((edge) => {
                    const from = positions.get(edge.from)!;
                    const to = positions.get(edge.to)!;
                    const x1 = nodeX(from.rank) + nodeWidth;
                    const x2 = nodeX(to.rank) - 4;
                    const y1 = nodeY(from.lane) + nodeHeight / 2;
                    const y2 = nodeY(to.lane) + nodeHeight / 2;
                    const middle = (x1 + x2) / 2;
                    const label = edge.code.length > 13 ? edge.code.slice(0, 12) + '…' : edge.code;
                    return (
                      <g key={edge.connectionId}>
                        <path d={`M${x1} ${y1} C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`}
                          markerEnd={`url(#${arrow})`} />
                        <text x={middle} y={(y1 + y2) / 2 - 8}>{label}</text>
                      </g>
                    );
                  })}
                </svg>
                <ul className="schematic-nodes">
                  {points.map(({ node, rank, lane }) => (
                    <li key={node.nodeId} className="schematic-node"
                      style={{ left: nodeX(rank), top: nodeY(lane), width: nodeWidth, height: nodeHeight }}>
                      {node.assetId ? (
                        <Link to={assetLink(node.assetId)} className="schematic-facility" title={node.label}>
                          <bdi>{node.label}</bdi>
                          <small dir="auto">{node.code}</small>
                        </Link>
                      ) : (
                        <div className="schematic-junction" title={node.label}>
                          <bdi>{node.label}</bdi>
                          <small dir="auto">{node.code}</small>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            {otherConnections.length > 0 && (
              <ul className="schematic-other" aria-label={t('schematicOtherConnections')}>
                {otherConnections.map((edge) => (
                  <li key={edge.connectionId}>
                    <bdi>{edge.code}</bdi>
                    <span>{t('connectionFrom')} <bdi>{byId.get(edge.from)!.label}</bdi></span>
                    <span>{t('connectionTo')} <bdi>{byId.get(edge.to)!.label}</bdi></span>
                    <bdi>{edge.flowDirectionCode}</bdi>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}

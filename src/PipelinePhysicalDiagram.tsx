import { engineeringDisplay } from './engineeringDisplay';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { FacilitySymbol, SymbolCatalogFeedback } from './FacilitySymbol';
import { referenceKey, type SymbolReference } from './facilitySymbols';
import { intervals, pkRange, PipelineSegmentInspector } from './PipelineSegmentInspector';
import type { Language, Translate, Message } from './i18n';
import type { WorkspaceRouteGeometry, decodeSchematic } from './workspaceApi';

type Graph = ReturnType<typeof decodeSchematic>;
type Site = { assetId: string; label: string; kind: string; roles: Set<string>; reference: SymbolReference };
type Props = {
  route: WorkspaceRouteGeometry; graph: Graph; t: Translate; language: Language;
  selectedSegmentId?: string; onSelect: (id: string) => void; assetLink: (id: string) => string;
};

const layers = ['stations', 'terminals', 'physicalOther', 'physicalLabels', 'physicalPK'] as const;
type Layer = typeof layers[number];
function layer(site: Site): Layer {
  return site.kind === 'terminal' ? 'terminals' : ['station', 'pump', 'compressor'].includes(site.kind) ? 'stations' : 'physicalOther';
}

function SymbolShape({ kind }: { kind: string }) {
  return <svg className="physical-symbol" viewBox="-20 -20 40 40" aria-hidden="true" fill="white" stroke="currentColor" strokeWidth="2">
    {kind === 'terminal' ? <>
      <path d="M-13 -10V12Q0 19 13 12V-10Z" /><ellipse cy="-10" rx="13" ry="5" />
      <path d="M-13 5Q0 12 13 5" fill="none" />
    </> : kind === 'pump' || kind === 'compressor' ? <>
      <circle r="15" /><path d={kind === 'pump' ? 'M-10 10V-10L12 0Z' : 'M-10 -10L11 -5V5L-10 10Z'} />
    </> : kind === 'station' ? <>
      <rect x="-15" y="-13" width="30" height="26" rx="3" /><path d="M-10 -7V7L10 -7V7Z" />
    </> : <path d="M0 -15L15 0L0 15L-15 0Z M-7 0H7 M0 -7V7" />}
  </svg>;
}

function siteKind(kind: string): Message {
  switch (kind) {
    case 'terminal': return 'terminal';
    case 'station': return 'station';
    case 'pump': return 'graphPump';
    case 'compressor': return 'graphCompressor';
    default: return 'graphOther';
  }
}

export function PipelinePhysicalDiagram(props: Props) {
  const { route, graph, t, language, selectedSegmentId, onSelect, assetLink } = props;
  const { rows, first, span, ratio, lanes, gaps, overlap } = useMemo(() => intervals(route), [route]);
  const [hidden, setHidden] = useState<Layer[]>([]);
  const [zoom, setZoom] = useState(1);
  const [focus, setFocus] = useState<string>();
  const [assets, setAssets] = useState(false);
  const view = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useLayoutEffect(() => {
    const element = view.current!;
    const resize = new ResizeObserver(() => setWidth(element.clientWidth));
    resize.observe(element);
    return () => resize.disconnect();
  }, []);
  const selected = selectedSegmentId ?? rows[0]?.detail.segmentId;
  const active = (key: Layer) => !hidden.includes(key);
  const sites = new Map<string, Site>();
  const classifications = new Map(graph.facilities.map(f => [f.assetId, f.markerKind]));
  function site(ref: { assetId: string; label: string; graphicalSymbolRef?: SymbolReference }, role?: string) {
    let entry = sites.get(ref.assetId);
    if (!entry) {
      entry = { assetId: ref.assetId, label: ref.label, roles: new Set(), kind: classifications.get(ref.assetId) ?? 'other', reference: ref.graphicalSymbolRef };
      sites.set(ref.assetId, entry);
    }
    else if(referenceKey(entry.reference)!==referenceKey(ref.graphicalSymbolRef)) entry.reference=undefined;
    if (role) entry.roles.add(role);
    return entry;
  }
  const declarations = graph.endpointAttachments.map(row => {
    const role = t(row.role === 'DEPARTURE' ? 'schematicDeparture' : 'schematicArrival');
    return { role, entry: site(graph.facilities.find(f => f.assetId === row.assetId)!, role), start: row.role === 'DEPARTURE' };
  });
  const pins = new Map<string, { entry: Site; pk: bigint; lane: number; reference: SymbolReference }>();
  const ticks = new Map<bigint, string>();
  for (const { detail, lane, start, end } of rows) {
    for (const [pk, value, ref, role] of [
      [start, detail.startChainageKm, detail.departureFacility, 'segmentDeparture'],
      [end, detail.endChainageKm, detail.arrivalFacility, 'segmentArrival'],
    ] as const) {
      const label = engineeringDisplay(value, language, t, 'km');
      ticks.set(pk, label);
      if (!ref) continue;
      const entry = site(ref, t(role) + ' · PK ' + label);
      const key = ref.assetId + ':' + pk;
      if (!pins.has(key)) pins.set(key, { entry, pk, lane, reference: ref.graphicalSymbolRef });
      else if(referenceKey(pins.get(key)!.reference)!==referenceKey(ref.graphicalSymbolRef)) pins.get(key)!.reference=undefined;
    }
  }
  for (const ref of graph.facilities) site(ref);
  const visible = (entry: Site) => active(layer(entry));
  const available = Array.from(sites.values()).filter(visible);
  const marks = [...ticks.keys()].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const inset = 66;
  const length = Math.max(width * zoom - 2 * inset, (marks.length - 1) * 92, 180);
  const step = marks.length > 1 ? length / (marks.length - 1) : 0;
  const schematic = !span || marks.some((pk, i) => i > 0 && ratio(pk - marks[i - 1]) * length < 88);
  const positions = new Map(marks.map((pk, i) => [pk, inset + (!span ? length / 2
    : schematic ? i * step : ratio(pk - first) * length)]));
  const x = (pk: bigint) => positions.get(pk)!;
  const stack = new Map<bigint, number>();
  const symbols = [...pins.values()].filter(pin => visible(pin.entry)).map(pin => {
    const level = stack.get(pin.pk) ?? 0;
    stack.set(pin.pk, level + 1);
    return { ...pin, level };
  });
  const top = 76 + Math.max(0, ...stack.values()) * 68;
  const y = (lane: number) => top + lane * 72;
  const height = top + Math.max(1, lanes) * 72 + 10;
  const diagramWidth = length + inset * 2;
  const selectAsset = (id: string) => { setFocus(id); setAssets(true); };
  function fit() {
    setZoom(1);
    view.current?.scrollTo(0, 0);
  }
  return <section className="panel physical" aria-label={t('physicalView')}>
    <header><h2><bdi>{route.pipeline.label}</bdi></h2>
      <div className="graph-tools">
        <button disabled={zoom === 1} aria-label={t('gisZoomOut')} onClick={() => setZoom(zoom - 1)}>−</button>
        <button disabled={zoom === 6} aria-label={t('gisZoomIn')} onClick={() => setZoom(zoom + 1)}>+</button>
        <button onClick={fit}>{t('sharedMapFit')}</button>
      </div>
    </header>
    <div className="physical-layers" role="group" aria-label={t('mapFilters')}>
      {layers.map(key => <label key={key}><input type="checkbox" checked={active(key)} onChange={() => {
        setHidden(active(key) ? [...hidden, key] : hidden.filter(item => item !== key));
        setFocus(undefined);
      }} />{t(key)}</label>)}
      <button onClick={() => { setHidden([]); setFocus(undefined); fit(); }}>{t('mapResetFilters')}</button>
    </div>
    <div className="physical-ends" aria-label={t('schematicDeclarations')}>
      {declarations.filter(({ entry }) => visible(entry)).map(({ role, entry, start }) =>
        <button key={role} className={start ? 'departure' : 'arrival'} onClick={() => selectAsset(entry.assetId)}>
          <FacilitySymbol reference={entry.reference} className="physical-symbol" fallback={<SymbolShape kind={entry.kind} />} /><span><small>{role}</small><bdi>{entry.label}</bdi></span>
        </button>)}
    </div>
    <div className="physical-scroll" role="group" aria-label={t('schematicDiagram')} dir="ltr" tabIndex={0} ref={view}>
      {!rows.length ? <p>{t('segmentEmpty')}</p> : <div style={{ width: diagramWidth, height }}>
        <svg width={diagramWidth} height={height} aria-hidden="true">
          {marks.map(pk => <g key={String(pk)}>
            <path d={'M' + x(pk) + ' 20V' + (height - 18)} stroke="#c9dad7" strokeDasharray="3 5" />
            {active('physicalPK') && <text x={x(pk)} y="21" textAnchor="middle">PK {ticks.get(pk)}</text>}
          </g>)}
          {symbols.map(({entry, pk, lane, level}) => <path key={entry.assetId + ':' + pk}
            d={'M' + x(pk) + ' ' + y(lane) + 'V' + (top - 56 - level * 68)} stroke="#52817d" strokeWidth="2" />)}
          {rows.map(({ start, end, lane, detail }) => <g key={detail.segmentId} data-span={detail.segmentId}>
            <path d={'M' + x(start) + ' ' + y(lane) + 'H' + x(end)} stroke={detail.segmentId === selected ? '#008878' : '#355369'} strokeWidth="10" />
            {[x(start), x(end)].map((at, i) => <rect key={i} x={at - 3} y={y(lane) - 11} width="6" height="22" rx="2" fill="#173a45" />)}
          </g>)}
        </svg>
        {rows.map(({ segment, start, end, lane }) =>
          <button className="physical-span" key={segment.segmentId} aria-pressed={selected === segment.segmentId}
            aria-label={segment.label} title={segment.label} onClick={() => { onSelect(segment.segmentId); setAssets(false); }}
            style={{ left: x(start) - (start === end ? 20 : 0), width: Math.max(40, x(end) - x(start)), top: y(lane) - 18 }}>
            {active('physicalLabels') && <bdi>{segment.label}</bdi>}
          </button>)}
        {symbols.map(({entry, pk, level, reference}) => <button key={entry.assetId + ':' + pk} className="physical-pin"
          title={entry.label} aria-pressed={focus === entry.assetId} data-kind={entry.kind}
          onClick={() => selectAsset(entry.assetId)} style={{ left: x(pk), top: top - 94 - level * 68 }}>
          <FacilitySymbol reference={reference} className="physical-symbol" fallback={<SymbolShape kind={entry.kind} />} /><bdi>{entry.label}</bdi>
        </button>)}
      </div>}
    </div>
    <SymbolCatalogFeedback t={t} refs={[...available.map(site=>site.reference),...symbols.map(pin=>pin.reference)]} />
    <p className="physical-note"><bdi dir="ltr">{t('segmentAxis')} (km)</bdi>
      {schematic && <> · {t('segmentDiscrete')}</>}{overlap && <> · {t('segmentOverlap')}</>}
      {gaps.size > 0 && <> · {t('segmentGap')} <bdi>{[...gaps.values()].map(pair => pkRange(pair, language, t)).join(', ')}</bdi></>}
    </p>
    <div className="physical-views">
      <button aria-pressed={!assets} onClick={() => setAssets(false)}>{t('physicalDetails')}</button>
      <button aria-pressed={assets} onClick={() => setAssets(true)}>{t('physicalAssets')}</button>
    </div>
    {assets ? <div className="physical-assets">
      {!available.length && <p>{t('physicalEmpty')}</p>}
      {available.sort((a,b) => Number(b.assetId === focus) - Number(a.assetId === focus)).map(entry =>
        <article key={entry.assetId} data-focused={focus === entry.assetId}>
          <FacilitySymbol reference={entry.reference} className="physical-symbol" fallback={<SymbolShape kind={entry.kind} />} /><div><Link to={assetLink(entry.assetId)}><bdi>{entry.label}</bdi></Link>
            <small>{t(siteKind(entry.kind))} · {entry.roles.size ? [...entry.roles].join(' / ') : t('physicalGraphOnly')}</small>
          </div>
        </article>)}
    </div> : <PipelineSegmentInspector {...props} compact />}
    <details className="engineering-evidence"><summary>{t('readEvidence')}</summary>
      <p>{t('physicalDate')} <bdi>{route.asOfDate}</bdi> · {t('graphDate')} <bdi>{graph.asOfDate}</bdi></p>
    </details>
  </section>;
}

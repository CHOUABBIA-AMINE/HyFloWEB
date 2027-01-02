import { engineeringDisplay } from '../../../shared/presentation/engineeringDisplay';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router';
import { FacilitySymbol, SymbolCatalogFeedback } from '../../../features/facility-symbols/FacilitySymbol';
import { referenceKey, type SymbolReference } from '../../../features/facility-symbols/facilitySymbols';
import { intervals } from './PipelineSegmentInspector';
import { groupByFacility, systemFacilityLayout } from '../systemFacilityChainage';
import type { Language, Translate } from '../../../shared/i18n/i18n';
import type { WorkspaceRouteGeometry, decodeSchematic, MeasuredPlacement } from '../../../processes/workspace/workspaceApi';
import { plottingKm, projectPk, type ProjectedReach } from '../elevation/branchPlacement';
type ReadyPlacement = Extract<MeasuredPlacement, {kind:'ready'}>;

type Graph = ReturnType<typeof decodeSchematic>;
type Site = { assetId: string; code: string; label: string; kind: string; roles: Set<string>; reference: SymbolReference };
type DiagramRoute = Pick<WorkspaceRouteGeometry, "pipeline" | "segments" | "segmentDetails">;
type Props = {
  route: DiagramRoute; graph: Graph; t: Translate; language: Language;
  systemRoutes?: readonly DiagramRoute[];
  systemConnections?: readonly {id:string;from:string;to:string}[];
  navigationState?: Record<string,unknown>;
  status?: import("react").ReactNode;
  guard?: () => boolean; placement?: ReadyPlacement; selectedSegmentId?: string; onSelect: (id: string) => void; assetLink: (id: string) => string;
};

const layers = ['pipelineEngineeringFacilities', 'physicalLabels', 'physicalPK'] as const;
type Layer = typeof layers[number];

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

function MeasuredBranchBoards({ placement, selectedPipeline, selected, onSelect, onAsset, onOpenSegment, onOpenAsset, active, kinds, t, language, width, zoom }: {
  placement: ReadyPlacement; selectedPipeline: string; selected?: string; onSelect: (id: string) => void;
  onOpenSegment: (id: string) => void; onOpenAsset: (id: string) => void;
  onAsset: (id: string) => void; active: (layer: Layer) => boolean; kinds: ReadonlyMap<string, string>;
  t: Translate; language: Language; width: number; zoom: number;
}) {
  const groups = new Map<string, ProjectedReach[]>();
  for (const reach of [...placement.projection.reaches, ...placement.projection.ancestors]) {
    const rows = groups.get(reach.rootConnectionId) ?? [];
    rows.push(reach); groups.set(reach.rootConnectionId, rows);
  }
  return <div className="measured-branches" dir="ltr" aria-label={t('branchMeasured')}>
    {[...groups].map(([root, group], groupIndex) => {
      const rows = group.sort((a,b) => a.depth - b.depth || a.row.connectionId.localeCompare(b.row.connectionId));
      const lanes = new Map(rows.map((row,i) => [row.row.connectionId, i]));
      const marks = [...new Set(rows.flatMap(row => [row.entry, row.exit]))].sort((a,b) => a < b ? -1 : a > b ? 1 : 0);
      const first = marks[0], span = marks.at(-1)! - first;
      const ratio = (value: bigint) => span ? Number((value-first)*1000000000n/span)/1e9 : 0;
      const inset = 88, length = Math.max((width || 800)*zoom-2*inset, (marks.length-1)*110, 180);
      // Nonlinear display spacing is explicit when needed for readable engineering labels.
      const discrete = marks.some((mark,i) => i>0 && (ratio(mark)-ratio(marks[i-1]))*length<88);
      const positions = new Map(marks.map((mark,i) => [mark, inset+(discrete?i*length/(marks.length-1):ratio(mark)*length)]));
      const x = (value: bigint) => positions.get(value)!;
      const y = (lane: number) => 65 + lane*108;
      const height = y(rows.length-1)+65, boardWidth=length+2*inset;
      return <section key={root} className="branch-board" aria-label={t('branchComponent')+' '+(groupIndex+1)}>
        <p className="physical-note"><bdi>{t('branchComponent')} {groupIndex+1} · {t('branchDerivedAxis')}{discrete?' · '+t('segmentDiscrete'):''}</bdi></p>
        <p className="physical-note">{t(rows.some(reach=>reach.row.chainageBasis==='CUMULATIVE')?'branchAbsoluteOrigin':'branchRelativeOrigin')}</p>
        <div className="physical-scroll measured-physical-scroll" role="group" aria-label={t('schematicDiagram')} tabIndex={0}>
          <div style={{width:boardWidth,height}}>
            <svg width={boardWidth} height={height} aria-hidden="true">
              {marks.map(mark=><g key={String(mark)}>
                <path d={'M'+x(mark)+' 22V'+(height-14)} stroke="#d5e2e0" strokeDasharray="3 5"/>
                {active('physicalPK')&&<text x={x(mark)} y="18" textAnchor="middle">{engineeringDisplay(plottingKm(mark),language,t)}</text>}
              </g>)}
              {rows.map(reach=>{
                const parent=reach.row.parentConnectionId, lane=lanes.get(reach.row.connectionId)!;
                if(parent===null||reach.parentTie===null||!lanes.has(parent))return null;
                const at=x(reach.parentTie);
                return <g key={reach.row.connectionId} data-junction={reach.row.connectionId} data-parent-connection={parent}
                  data-parent-pk={reach.row.parentTieKm!} data-plot-km={plottingKm(reach.parentTie)}>
                  <path d={'M'+at+' '+y(lanes.get(parent)!)+'V'+y(lane)} stroke="white" strokeWidth="6" fill="none"/>
                  <path d={'M'+at+' '+y(lanes.get(parent)!)+'V'+y(lane)} stroke="#007463" strokeWidth="2" strokeDasharray="5 3" fill="none"/>
                  <circle cx={at} cy={y(lanes.get(parent)!)} r="4" fill="#007463"/>
                  <circle cx={at} cy={y(lane)} r="4" fill="#007463"/>
                </g>;
              })}
              {rows.map(reach=>{
                const lane=lanes.get(reach.row.connectionId)!, contextual=reach.row.pipelineId!==selectedPipeline;
                const entry=x(reach.entry), exit=x(reach.exit);
                return <g key={reach.row.connectionId} data-measured-reach={reach.row.connectionId} data-plot-entry={plottingKm(reach.entry)}
                  data-plot-exit={plottingKm(reach.exit)} data-root={root}>
                  <path d={'M'+entry+' '+y(lane)+'H'+exit} stroke={contextual?'#7d9096':reach.row.segmentId===selected?'#008878':'#355369'}
                    strokeWidth="9" strokeDasharray={contextual?'7 4':undefined}/>
                  {[entry,exit].map((at,i)=><rect key={i} x={at-2} y={y(lane)-9} width="4" height="18" rx="1" fill="#173a45"/>)}
                  {active('physicalPK')&&<>
                    <text x={entry} y={y(lane)+42} textAnchor="middle">{engineeringDisplay(reach.row.entryKm,language,t)}</text>
                    <text x={exit} y={y(lane)+42} textAnchor="middle">{engineeringDisplay(reach.row.exitKm,language,t)}</text>
                  </>}
                </g>;
              })}
            </svg>
            {rows.map(reach=>{
              const geometry=placement.geometries.get(reach.row.pipelineId)!;
              const segment=geometry.segments.find(row=>row.segmentId===reach.row.segmentId)!;
              const detail=geometry.segmentDetails.find(row=>row.segmentId===reach.row.segmentId)!;
              const lane=lanes.get(reach.row.connectionId)!;
              const contextual=reach.row.pipelineId!==selectedPipeline;
              const left=Math.min(x(reach.entry),x(reach.exit)), span=Math.max(40,Math.abs(x(reach.exit)-x(reach.entry)));
              const label=segment.label+' · '+reach.row.connectionId;
              const tooltip=label+' · PK '+engineeringDisplay(reach.row.entryKm,language,t,'km')+' – '+engineeringDisplay(reach.row.exitKm,language,t,'km');
              return <div key={reach.row.connectionId} className="branch-reach-content">
                {contextual?<span className="branch-contextual-span" style={{left,width:span,top:y(lane)+10}} title={tooltip}>
                  {active('physicalLabels')&&<bdi>{t('branchAncestor')} · {segment.code}</bdi>}</span>:
                  <button className="physical-span measured-span" data-connection-id={reach.row.connectionId}
                    aria-pressed={reach.row.segmentId===selected} aria-label={label} title={tooltip}
                    onClick={()=>onSelect(reach.row.segmentId)} onDoubleClick={()=>onOpenSegment(reach.row.segmentId)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();onOpenSegment(reach.row.segmentId);}}} style={{left,width:span,top:y(lane)-18}}>
                    {active('physicalLabels')&&<bdi>{segment.code}</bdi>}
                  </button>}
                {!contextual&&([[detail.departureFacility,detail.startChainageKm],[detail.arrivalFacility,detail.endChainageKm]] as const).map(([ref,pk],i)=>{
                  if(!ref)return null;
                  const position=projectPk(reach,pk);
                  if(position===null||!positions.has(position))return null;
                  const kind=kinds.get(ref.assetId)??'other';
                  if(!active('pipelineEngineeringFacilities'))return null;
                  return <button key={i} className="physical-pin branch-pin" data-kind={kind} title={ref.label}
                    style={{left:x(position),top:y(lane)-22}} onClick={()=>onAsset(ref.assetId)} onDoubleClick={()=>onOpenAsset(ref.assetId)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();onOpenAsset(ref.assetId);}}}>
                    <span className="physical-pin-circle"><FacilitySymbol reference={ref.graphicalSymbolRef} className="physical-symbol" fallback={<SymbolShape kind={kind}/>}/></span><bdi>{ref.code}</bdi>
                  </button>;
                })}
              </div>;
            })}
          </div>
        </div>
        <details className="branch-provenance"><summary>{t('readEvidence')}</summary>
          <ul>{rows.map(reach=><li key={reach.row.connectionId}><bdi>{reach.row.connectionId}</bdi> · {t('branchSourceVersion')} <bdi>{reach.row.sourceVersion}</bdi> · <time dateTime={reach.row.recordedAt}><bdi>{reach.row.recordedAt}</bdi></time></li>)}</ul>
        </details>
      </section>;
    })}
  </div>;
}

export function PipelinePhysicalDiagram(props: Props) {
  const { route, graph, t, language, selectedSegmentId, onSelect, assetLink, placement } = props;
  const location = useLocation();
  const navigate = useNavigate();
  const systemRoutes = props.systemRoutes;
  const owners = useMemo(() => new Map((systemRoutes ?? [route]).flatMap(item =>
    item.segmentDetails.map(row => [row.segmentId, item.pipeline.pipelineId] as const))), [route, systemRoutes]);
  const admittedSegments = owners;
  const selectSegment = (id: string) => {
    if (!admittedSegments.has(id)) return;
    onSelect(id);
  };
  const openSegment = (id: string) => {
    if (!admittedSegments.has(id) || (props.guard && !props.guard())) return;
    const previous: unknown = location.state;
    const state = previous && typeof previous === 'object' ? previous : {};
    navigate('/network/pipelines/' + encodeURIComponent(owners.get(id)!) + '/segments',
      { state: { ...state, ...props.navigationState, engineeringSelection: { pipelineId: owners.get(id)!, segmentId: id } } });
  };
  const openAsset = (id: string) => { if (!props.guard || props.guard()) void navigate(assetLink(id), props.navigationState ? {state:{...props.navigationState,facility:id,fromSchematic:true}} : undefined); };
  const measured = !!placement?.projection.reaches.length;
  const systemLayout = useMemo(() => systemRoutes ? systemFacilityLayout(systemRoutes) : undefined, [systemRoutes]);
  const { rows, first, span, ratio, lanes, gaps, overlap, laneLabels, localLanes } = useMemo(() => {
    const laneLabels = new Map<number,string>();
    const localLanes = new Set<number>();
    if(systemRoutes && systemLayout) {
      const { aligned, project } = systemLayout;
      const layouts = systemRoutes.map(item => ({item, layout:intervals(item)}));
      let lanes=0;
      const rows=layouts.flatMap(({item,layout})=>{
        laneLabels.set(lanes,item.pipeline.code);
        const offset = aligned.get(item.pipeline.pipelineId);
        if (offset === undefined) {
          for (const row of layout.rows) localLanes.add(row.lane + lanes);
        }
        const result = layout.rows.map(row => ({
          ...row, lane: row.lane + lanes, start: project(item.pipeline.pipelineId, row.start), end: project(item.pipeline.pipelineId, row.end),
        }));
        lanes+=Math.max(1,layout.lanes)+1;
        return result;
      });
      const first=rows.reduce((a,row)=>row.start<a?row.start:a, rows[0]?.start??0n);
      const last=rows.reduce((a,row)=>row.end>a?row.end:a,first);
      const span=last-first;
      const ratio=(delta:bigint)=>span?Number(delta*1000000000n/span)/1e9:0;
      return {rows,first,span,ratio,lanes,gaps:new Map(layouts.flatMap(({layout})=>[...layout.gaps])),overlap:layouts.some(({layout})=>layout.overlap),laneLabels,localLanes};
    }
    const missing = new Set([...placement?.projection.unplacedSegmentIds ?? [], ...placement?.projection.partialSegmentIds ?? []]);
    const raw = measured ? { segments: route.segments.filter(row=>missing.has(row.segmentId)),
      segmentDetails: route.segmentDetails.filter(row=>missing.has(row.segmentId)) } : route;
    const layout=intervals(raw);
    // Raw intervals never imply connectivity, even when two PK endpoints are equal.
    return {...layout,laneLabels,localLanes};
  }, [route, placement, measured, systemRoutes, systemLayout]);
  const [hidden, setHidden] = useState<Layer[]>([]);
  const [zoom, setZoom] = useState(1);
  const [focus, setFocus] = useState<string>();
  const view = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useLayoutEffect(() => {
    const element = view.current!;
    const resize = new ResizeObserver(() => setWidth(element.clientWidth));
    resize.observe(element);
    return () => resize.disconnect();
  }, []);
  const defaultSelected = systemRoutes ? rows[0]?.detail.segmentId : intervals(route).rows[0]?.detail.segmentId;
  const selected = selectedSegmentId && admittedSegments.has(selectedSegmentId) ? selectedSegmentId : defaultSelected;
  const active = (key: Layer) => !hidden.includes(key);
  const sites = new Map<string, Site>();
  const classifications = new Map(graph.facilities.map(f => [f.assetId, f.markerKind]));
  function site(ref: { assetId: string; code: string; label: string; graphicalSymbolRef?: SymbolReference }, role?: string) {
    let entry = sites.get(ref.assetId);
    if (!entry) {
      entry = { assetId: ref.assetId, code: ref.code, label: ref.label, roles: new Set(), kind: classifications.get(ref.assetId) ?? 'other', reference: ref.graphicalSymbolRef };
      sites.set(ref.assetId, entry);
    }
    else if(referenceKey(entry.reference)!==referenceKey(ref.graphicalSymbolRef)) entry.reference=undefined;
    if (role) entry.roles.add(role);
    return entry;
  }
  const declarations = (systemRoutes ? [] : graph.endpointAttachments).map(row => {
    const role = t(row.role === 'DEPARTURE' ? 'schematicDeparture' : 'schematicArrival');
    return { role, entry: site(graph.facilities.find(f => f.assetId === row.assetId)!, role), start: row.role === 'DEPARTURE' };
  });
  const pins = new Map<string, { entry: Site; pk: bigint; lane: number; reference: SymbolReference }>();
  const ticks = new Map<bigint, string>();
  const laneTicks = new Map<string, {pk:bigint; lane:number; value:string}>();
  for (const { detail, lane, start, end } of rows) {
    for (const [pk, value, ref, role] of [
      [start, detail.startChainageKm, detail.departureFacility, 'segmentDeparture'],
      [end, detail.endChainageKm, detail.arrivalFacility, 'segmentArrival'],
    ] as const) {
      const label = engineeringDisplay(systemRoutes ? plottingKm(pk) : value, language, t);
      ticks.set(pk, label);
      if(systemRoutes) laneTicks.set(lane+':'+pk, {pk,lane,value});
      if (!ref) continue;
      const entry = site(ref, (systemRoutes ? (systemRoutes.find(item=>item.pipeline.pipelineId===owners.get(detail.segmentId))?.pipeline.code ?? '')+' · ' : '') + t(role) + ' · PK ' + engineeringDisplay(value, language, t, 'km'));
      const key = ref.assetId + ':' + pk + ':' + lane;
      if (!pins.has(key)) pins.set(key, { entry, pk, lane, reference: ref.graphicalSymbolRef });
      else if(referenceKey(pins.get(key)!.reference)!==referenceKey(ref.graphicalSymbolRef)) pins.get(key)!.reference=undefined;
    }
  }
  for (const ref of graph.facilities) site(ref);
  if (measured) for (const detail of route.segmentDetails) {
    for (const [ref,pk,role] of [[detail.departureFacility,detail.startChainageKm,'segmentDeparture'],
      [detail.arrivalFacility,detail.endChainageKm,'segmentArrival']] as const) {
      if (ref) site(ref,t(role)+' · PK '+engineeringDisplay(pk,language,t,'km'));
    }
  }
  const visible = () => active('pipelineEngineeringFacilities');
  const available = Array.from(sites.values()).filter(visible);
  const marks = [...ticks.keys()].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const inset = 66;
  const length = Math.max(width * zoom - 2 * inset, (marks.length - 1) * 92, 180);
  const step = marks.length > 1 ? length / (marks.length - 1) : 0;
  const schematic = !span || marks.some((pk, i) => i > 0 && ratio(pk - marks[i - 1]) * length < 88);
  const positions = new Map(marks.map((pk, i) => [pk, inset + (!span ? length / 2
    : schematic ? i * step : ratio(pk - first) * length)]));
  const x = (pk: bigint) => positions.get(pk)!;
  const pinGroups = new Map<string, { entry: Site; pk: bigint; lane: number; reference: SymbolReference }[]>();
  for (const pin of pins.values()) {
    if (!systemRoutes && !visible()) continue;
    const key = `${pin.pk}:${pin.lane}`;
    const group = pinGroups.get(key) ?? [];
    group.push(pin);
    pinGroups.set(key, group);
  }
  const symbols = [...pinGroups.values()].flatMap(group => group.map((pin, index) => ({
    ...pin, offset: (index - (group.length - 1) / 2) * 48,
  })));
  const top = 76;
  const y = (lane: number) => top + lane * 72;
  const height = top + Math.max(1, lanes) * 72 + 10;
  const diagramWidth = length + inset * 2;
  const placed = groupByFacility(symbols, pin => pin.entry.assetId);
  const conflicts = systemLayout?.conflicts ?? new Set<string>();
  const renderedSymbols = !visible() ? [] : systemRoutes ? [...placed.values()].map(([anchor]) => anchor) : symbols;
  const hub = (pin: typeof symbols[number]) => {
    const group = placed.get(pin.entry.assetId) ?? [pin];
    const consistent = group.every(p=>p.pk===group[0].pk && !localLanes.has(p.lane));
    const anchor = group[0];
    return { x: x(anchor.pk), y: consistent ? (Math.min(...group.map(p=>y(p.lane))) + Math.max(...group.map(p=>y(p.lane))))/2 : y(anchor.lane) };
  };
  const line = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    'M' + a.x + ' ' + a.y + 'L' + b.x + ' ' + b.y;
  const selectAsset = (id: string) => { setFocus(id); };
  function fit() {
    setZoom(1);
    view.current?.querySelectorAll('.physical-scroll').forEach(element=>element.scrollTo(0,0));
  }
  return <section className={"panel physical"+(systemRoutes?" system-physical":"")} aria-label={t('physicalView')}>
    {props.status}
    {conflicts.size>0 && <p role="status">{t('systemChainageConflict')}</p>}
    <header className="physical-toolbar">
      <div className="physical-layers" role="group" aria-label={t('mapFilters')}>
      {layers.map(key => <label key={key}><input type="checkbox" checked={active(key)} onChange={() => {
        setHidden(active(key) ? [...hidden, key] : hidden.filter(item => item !== key));
        setFocus(undefined);
      }} />{t(key)}</label>)}
      </div>
      <div className="graph-tools">
        <button disabled={zoom === 1} aria-label={t('gisZoomOut')} onClick={() => setZoom(zoom - 1)}>−</button>
        <button disabled={zoom === 6} aria-label={t('gisZoomIn')} onClick={() => setZoom(zoom + 1)}>+</button>
        <button type="button" aria-label={t('sharedMapFit')} title={t('sharedMapFit')} onClick={fit}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6" /></svg></button>
        <button type="button" aria-label={t('mapResetFilters')} title={t('mapResetFilters')} onClick={() => { setHidden([]); setFocus(undefined); fit(); }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 12a9 9 0 1 1 3 6.7M3 12V5m0 7h7" /></svg></button>
      </div>
    </header>
    {!systemRoutes && <div className="physical-ends" aria-label={t('schematicDeclarations')}>
      {declarations.filter(visible).map(({ role, entry, start }) =>
        <button key={role} className={start ? 'departure' : 'arrival'} onClick={() => selectAsset(entry.assetId)} onDoubleClick={() => openAsset(entry.assetId)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); openAsset(entry.assetId); } }}>
          <FacilitySymbol reference={entry.reference} className="physical-symbol" fallback={<SymbolShape kind={entry.kind} />} /><span><small>{role}</small><bdi>{entry.code}</bdi></span>
        </button>)}
    </div>}
    <div ref={view} className="branch-boards">
    {measured && placement && <MeasuredBranchBoards placement={placement} selectedPipeline={route.pipeline.pipelineId} selected={selected}
      onSelect={selectSegment} onAsset={selectAsset} onOpenSegment={openSegment} onOpenAsset={openAsset} active={active} kinds={classifications} t={t} language={language} width={width} zoom={zoom}/>}
    {(rows.length>0 || !measured) && <>
    <div className="physical-scroll" role="group" aria-label={t('schematicDiagram')} dir="ltr" tabIndex={0}>
      {!rows.length ? <p>{t('segmentEmpty')}</p> : <div style={{ width: diagramWidth, height }}>
        <svg width={diagramWidth} height={height} aria-hidden="true">
          {marks.map(pk => <g key={String(pk)}>
            <path d={'M' + x(pk) + ' 20V' + (height - 18)} stroke="#c9dad7" strokeDasharray="3 5" />
            {!systemRoutes && active('physicalPK') && <text x={x(pk)} y="21" textAnchor="middle">{ticks.get(pk)}</text>}
          </g>)}
          {systemRoutes && [...laneLabels].map(([lane, code]) => <text key={lane} x="8" y={y(lane)-34}>
            {code}{localLanes.has(lane) ? ' · ' + t('systemLocalChainage') : ''}
          </text>)}

          {systemRoutes && visible() && props.systemConnections?.flatMap(pair=>{
            const a=placed.get(pair.from)?.[0], b=placed.get(pair.to)?.[0];
            return a&&b?[<path key={pair.id} d={line(hub(a),hub(b))} stroke="#007463" strokeWidth="2" fill="none" data-facility-connection={pair.id}/>]:[];
          })}
          {rows.map(({ start, end, lane, detail }) => <g key={detail.segmentId} data-span={detail.segmentId} data-system-segment-start={systemRoutes ? plottingKm(start) : undefined} data-recorded-start={systemRoutes ? detail.startChainageKm : undefined} data-recorded-end={systemRoutes ? detail.endChainageKm : undefined}>
            <path d={'M' + x(start) + ' ' + y(lane) + 'H' + x(end)} fill="none" stroke={detail.segmentId === selected ? '#008878' : '#355369'} strokeWidth="10" />
            {[{x:x(start),y:y(lane)}, {x:x(end),y:y(lane)}].map((at, i) => <rect key={i} x={at.x - 3} y={at.y - 11} width="6" height="22" rx="2" fill="#173a45" />)}
          </g>)}
          {systemRoutes && active('physicalPK') && [...laneTicks.values()].map(({pk,lane,value}) => <text key={lane+':'+pk} data-system-pk={value} x={x(pk)} y={y(lane)+34} textAnchor="middle" className="system-physical-pk">{engineeringDisplay(value, language, t)}</text>)}
          {systemRoutes && visible() && symbols.map(pin => {
            const at = hub(pin);
            const px = x(pin.pk), py = y(pin.lane);
            const key = pin.entry.assetId + ':' + pin.pk + ':' + pin.lane;
            return <g key={key}>
              {px === at.x && py !== at.y && <path data-shared-facility={pin.entry.assetId}
                d={`M${px} ${py}V${at.y}`} fill="none" stroke="#007463" strokeWidth="2" strokeDasharray="4 3" />}
              <circle data-system-facility-attachment={pin.entry.assetId} data-chainage={plottingKm(pin.pk)} data-recorded-pk={laneTicks.get(pin.lane+':'+pin.pk)?.value}
                cx={px} cy={py} r={5} fill="white" stroke="#007463" strokeWidth={2} />
              {px !== at.x && <text x={px} y={py-15} textAnchor="middle">{pin.entry.code}</text>}
            </g>;
          })}
        </svg>
        {rows.map(({ segment, start, end, lane, detail }) =>
          <button className="physical-span" key={segment.segmentId} aria-pressed={selected === segment.segmentId}
            aria-label={systemRoutes ? segment.code : segment.label} title={systemRoutes ? segment.label+' · PK '+engineeringDisplay(detail.startChainageKm,language,t,'km')+' – '+engineeringDisplay(detail.endChainageKm,language,t,'km') : segment.label} onClick={() => selectSegment(segment.segmentId)} onDoubleClick={() => openSegment(segment.segmentId)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); openSegment(segment.segmentId); } }}
            style={{ left: x(start) - (start === end ? 20 : 0), width: Math.max(40, x(end) - x(start)), top: y(lane) - 18 }}>
            {active('physicalLabels') && <bdi>{segment.code}</bdi>}
          </button>)}
        {renderedSymbols.map(({entry, pk, lane, offset, reference}) => <button
          key={systemRoutes ? entry.assetId : entry.assetId + ':' + pk + ':' + lane} className="physical-pin"
          data-system-facility={systemRoutes ? entry.assetId : undefined}
          title={systemRoutes ? [entry.label,...entry.roles].join(' · ') : entry.label} aria-pressed={focus === entry.assetId} data-kind={entry.kind}
          onClick={() => selectAsset(entry.assetId)} onDoubleClick={() => openAsset(entry.assetId)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); openAsset(entry.assetId); } }} style={{ left: systemRoutes ? hub(placed.get(entry.assetId)![0]).x : x(pk) + offset, top: (systemRoutes ? hub(placed.get(entry.assetId)![0]).y : y(lane)) - 22 }}>
          <span className="physical-pin-circle"><FacilitySymbol reference={systemRoutes ? entry.reference : reference} className="physical-symbol" fallback={<SymbolShape kind={entry.kind} />} /></span><bdi>{entry.code}</bdi>
        </button>)}
      </div>}
    </div></>}
    </div>
    {systemRoutes && active('pipelineEngineeringFacilities') && [...sites.values()].some(site=>!placed.has(site.assetId)) &&
      <section aria-label={t('schematicFacilities')}><ul>{[...sites.values()].filter(site=>!placed.has(site.assetId)).map(site=><li key={site.assetId}><button type="button" onClick={()=>openAsset(site.assetId)}>{site.code}</button></li>)}</ul></section>}
    {systemRoutes && active('pipelineEngineeringFacilities') && props.systemConnections?.some(pair=>!placed.has(pair.from)||!placed.has(pair.to)) &&
      <ul>{props.systemConnections.filter(pair=>!placed.has(pair.from)||!placed.has(pair.to)).map(pair=><li key={pair.id}>{sites.get(pair.from)?.code??t('netUnknown')} ↔ {sites.get(pair.to)?.code??t('netUnknown')}</li>)}</ul>}
    <SymbolCatalogFeedback t={t} refs={[...available.map(site=>site.reference),...symbols.map(pin=>pin.reference)]} />
    <p className="physical-note"><bdi dir="ltr">{t(systemRoutes ? 'systemTopologyAxis' : 'segmentAxis')}</bdi>
      {!systemRoutes && schematic && <> · {t('segmentDiscrete')}</>}{overlap && <> · {t('segmentOverlap')}</>}
      {gaps.size > 0 && <> · {t('segmentGap')} <bdi>{[...gaps.values()].map(pair => pair.map(value => engineeringDisplay(value, language, t)).join(' – ')).join(', ')}</bdi></>}
    </p>
  </section>;
}

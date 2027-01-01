import { engineeringDisplay } from '../../../shared/presentation/engineeringDisplay';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import type { Language, Translate } from '../../../shared/i18n/i18n';
import type { useScopedSystemGeometry } from './useScopedSystemGeometry';
import type { RouteGeometry, WorkspaceSegmentDetail, WorkspaceRouteGeometry, MeasuredPlacement } from '../../../processes/workspace/workspaceApi';
import { exactKm, plottingKm, plottingNumber, projectPk, projectGeometryPk, type ProjectedReach } from './branchPlacement';
type ReadyPlacement = Extract<MeasuredPlacement, {kind:'ready'}>;
import { FacilitySymbol, SymbolCatalogFeedback } from '../../../features/facility-symbols/FacilitySymbol';
import { referenceKey, type SymbolReference } from '../../../features/facility-symbols/facilitySymbols';

type Segment = RouteGeometry['segments'][number];
type Sample = { km: number; m: number; bridge: boolean; rawKm?: number; connectionId?: string; series?: number };
type Axis = { low: number; high: number; ticks: number[] };
type Curve = { a: Sample; b: Sample; c1: number; c2: number };

function profileSegment(segment: Segment) {
  const runs: Sample[][] = [];
  let run: Sample[] = [];
  let lastPK: number | undefined;
  let missing = false;
  let connected = false;
  for (const { chainageKm: km, elevationM: m } of segment.points) {
    if (km !== null) {
      if (lastPK !== undefined && km <= lastPK) run = [];
      lastPK = km;
    }
    if (km === null || m === null) {
      missing = true;
      continue;
    }
    if (!run.length) runs.push(run);
    if (run.length && !missing) connected = true;
    run.push({ km, m, bridge: run.length > 0 && missing });
    missing = false;
  }
  return { segment, runs, count: runs.reduce((n, points) => n + points.length, 0), connected };
}

// Harmonic tangents preserve local extrema. Clamp controls to the measured range.
function smooth(run: Sample[], linearGaps = false): Curve[] {
  const slopes = run.slice(1).map((p, i) => (p.m - run[i].m) / (p.km - run[i].km));
  const tangent = (i: number) => {
    const u = slopes[i - 1] ?? slopes[i], v = slopes[i] ?? slopes[i - 1];
    return u * v > 0 ? 2 / (1 / u + 1 / v) : 0;
  };
  return run.slice(1).map((b, i) => {
    const a = run[i], delta = (b.km - a.km) / 3;
    const clamp = (m: number) => Math.max(Math.min(a.m, b.m), Math.min(Math.max(a.m, b.m), m));
    if (linearGaps && b.bridge) return { a, b, c1: a.m + (b.m - a.m) / 3, c2: a.m + 2 * (b.m - a.m) / 3 };
    return { a, b, c1: clamp(a.m + tangent(i) * delta), c2: clamp(b.m - tangent(i + 1) * delta) };
  });
}

function axis(values: number[], horizontal = false): Axis {
  const min = values.reduce((a, b) => Math.min(a, b)), max = values.reduce((a, b) => Math.max(a, b));
  const range = max - min || 1;
  const power = 10 ** Math.floor(Math.log10(range));
  const unit = horizontal ? power / 10 : power / 2;
  const low = Math.floor(min / unit) * unit - (min === max && !horizontal ? unit : 0);
  const high = Math.ceil(max / unit) * unit + (min === max ? unit : 0);
  const step = [1, 2, 5, 10, 20, 50, 100].map(n => n * unit).find(n => n >= (high - low) / 6) ?? power;
  const ticks = [low];
  for (let i = 1; i <= 6 && low + i * step < high - step * .48; i++) ticks.push(low + i * step);
  return { low, high, ticks: [...ticks, high] };
}

function prepare(segments: ReturnType<typeof profileSegment>[], reference: string | null, joinAllowed = true, linearGaps = false) {
  const runs: Sample[][] = [];
  const sorted = [...segments].sort((a,b) => a.segment.startChainageKm - b.segment.startChainageKm);
  let frontier = -Infinity, previousUnambiguous = false;
  sorted.forEach(({ segment, runs: pieces }, index) => {
    const previous = sorted[index - 1];
    const last = runs.at(-1);
    const end = last?.at(-1);
    const start = pieces[0]?.[0];
    // Never cross a branch, a reversed interval, an empty segment or an unknown datum.
    const join = joinAllowed && reference && previous?.runs.length === 1 && pieces.length === 1 &&
      previous.segment.endChainageKm === segment.startChainageKm && frontier === segment.startChainageKm &&
      previousUnambiguous && segment.endChainageKm > segment.startChainageKm &&
      (sorted[index + 1]?.segment.startChainageKm ?? Infinity) >= segment.endChainageKm;
    if (join && last && end && start && start.km >= end.km && (start.km !== end.km || start.m === end.m)) {
      if (start.km > end.km) last.push({ ...start, bridge: true });
      last.push(...pieces[0].slice(1));
    } else runs.push(...pieces.map(run => run.slice()));
    previousUnambiguous = frontier <= segment.startChainageKm && segment.endChainageKm > segment.startChainageKm;
    frontier = Math.max(frontier, segment.endChainageKm);
  });
  const samples = runs.flat();
  const curves = runs.flatMap(run => smooth(run, linearGaps));
  if (!curves.length) return null;
  const horizontal = axis(samples.map(p => p.km), true);
  const vertical = axis(samples.map(p => p.m));
  return { samples, curves, horizontal, vertical, interpolated: curves.some(c => c.b.bridge) };
}

type Plot = NonNullable<ReturnType<typeof prepare>> & { isolated?: Sample[] };
const fraction = (value: number, domain: Axis) => (value - domain.low) / (domain.high - domain.low);

function paint(canvas: HTMLCanvasElement, plot: Plot, continuous = false) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const density = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = width * density;
  canvas.height = height * density;
  context.scale(density, density);
  const x = (pk: number) => width * fraction(pk, plot.horizontal);
  const y = (m: number) => height * (1 - fraction(m, plot.vertical));
  context.lineWidth = 2.25;
  context.lineCap = 'round';
  for (const { a, b, c1, c2 } of plot.curves) {
    context.strokeStyle = b.bridge && !continuous ? '#b15b16' : ['#007463','#355369','#7a5195','#a94f27','#3266a8'][b.series === undefined ? 0 : b.series % 5];
    context.setLineDash(b.series === undefined || b.series % 2 === 0 ? [] : [5,3]);
    context.beginPath();
    context.moveTo(x(a.km), y(a.m));
    const dx = (x(b.km) - x(a.km)) / 3;
    context.bezierCurveTo(x(a.km) + dx, y(c1), x(b.km) - dx, y(c2), x(b.km), y(b.m));
    context.stroke();
  }
  for(const point of plot.isolated??[]){
    context.fillStyle=['#007463','#355369','#7a5195','#a94f27','#3266a8'][(point.series??0)%5];
    context.beginPath();
    context.arc(x(point.km),y(point.m),3,0,Math.PI*2);
    context.fill();
  }
}


type Facility = { assetId: string; facilityTypeCode: string; markerKind: string };
type Annotation={interpolated?:boolean;assetId:string; key:string; label:string; km:number; rawKm?:number; m:number; reference:SymbolReference};
// Resolve against the actual rendered curve, never extrapolate beyond its coverage.
function curveHeight(curves: Curve[], km: number) {
  const matches = curves.filter(({a,b}) => km >= a.km && km <= b.km).map(({a,b,c1,c2}) => {
    const u = (km-a.km)/(b.km-a.km), v = 1-u;
    return {m: v**3*a.m + 3*v*v*u*c1 + 3*v*u*u*c2 + u**3*b.m,
      interpolated: u !== 0 && u !== 1};
  });
  const first = matches[0];
  return first && matches.every(p => Math.abs(p.m-first.m)<1e-8) ? first : undefined;
}
function profileAnnotations(route:RouteGeometry & {segmentDetails?:WorkspaceSegmentDetail[]}, plot: Plot | null, pipelineDetail: boolean):Annotation[]{
  if(!plot||(!pipelineDetail&&!route.elevationReference)||!route.segmentDetails)return [];
  const result=new Map<string,Annotation>(),ambiguous=new Set<string>();
  for(const detail of route.segmentDetails){
    const segment=route.segments.find(s=>s.segmentId===detail.segmentId);
    if(!segment)continue;
    for(const [ref,km] of [[detail.departureFacility,segment.startChainageKm],[detail.arrivalFacility,segment.endChainageKm]] as const){
      if(!ref)continue;
      const local=curveHeight(profileSegment(segment).runs.flatMap(run=>smooth(run,pipelineDetail)),km);
      const height=curveHeight(plot.curves,km);
      if(!height||(!local&&!pipelineDetail))continue;
      // Only use the selected segment or its continuous joined boundary, not an overlapping reach.
      if(route.segments.some(other=>other.segmentId!==segment.segmentId&&other.startChainageKm<km&&other.endChainageKm>km))continue;
      if(!local && !plot.curves.some(c=>c.a.km<km&&c.b.km>km&&c.b.bridge))continue;
      const key=ref.assetId+':'+km;
      const previous=result.get(key);
      if(previous&&(Math.abs(previous.m-height.m)>1e-8||referenceKey(previous.reference)!==referenceKey(ref.graphicalSymbolRef)))ambiguous.add(key);
      result.set(key,{assetId:ref.assetId,key,label:ref.label,km,m:height.m,interpolated:height.interpolated,reference:ref.graphicalSymbolRef});
    }
  }
  return [...result.values()].filter(item=>!ambiguous.has(item.key));
}

function ProfileChart({ plot, language, t, annotations, pipelineDetail, description, derived = false, facilityKinds, seriesLabels }: { plot: Plot; language: Language; t: Translate; annotations:Annotation[]; pipelineDetail: boolean; description?: string; derived?: boolean; facilityKinds?: ReadonlyMap<string, string>; seriesLabels?: ReadonlyMap<number,string> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ km: number; m: number; recorded: boolean; rawKm?: number; connectionId?: string; series?: number }>();
  const index = useRef(0);
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 8 });
  const integerTick = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
  const tick = (n: number) => pipelineDetail ? integerTick.format(n) : number.format(n);
  const measure = (n: number, unit: string) => pipelineDetail ? engineeringDisplay(n, language, t, unit) : n + ' ' + unit;
  useEffect(() => {
    const node = canvas.current!;
    const observer = new ResizeObserver(() => paint(node, plot, pipelineDetail));
    observer.observe(node);
    index.current = 0;
    setHover(undefined);
    return () => observer.disconnect();
  }, [plot, pipelineDetail]);
  const { horizontal, vertical } = plot;
  return <div className={'elevation-chart'+(pipelineDetail?' pipeline-elevation-chart':'')} dir="ltr">
    <span className="elevation-y-label" dir="auto">{t('elevationAxis')}</span>
    <div className="elevation-y-ticks" aria-hidden="true">
      {vertical.ticks.map(n => <bdi key={n} style={{ bottom: fraction(n, vertical) * 100 + '%' }}>{tick(n)}</bdi>)}
    </div>
    <div className="profile-plot">
      {vertical.ticks.map(n => <i key={n} style={{ bottom: fraction(n, vertical) * 100 + '%' }} />)}
      <canvas ref={canvas} role="img" tabIndex={0} aria-label={t('elevationAxis') + ' · ' + t(derived ? 'branchDerivedAxis' : 'chainageAxis')} aria-describedby={description}
        onPointerLeave={() => setHover(undefined)} onBlur={() => setHover(undefined)}
        onKeyDown={event => {
          if (event.key === 'Escape') return setHover(undefined);
          if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault();
          index.current = Math.max(0, Math.min(plot.samples.length - 1,
            hover ? index.current + (event.key === 'ArrowRight' ? 1 : -1) : 0));
          setHover({ ...plot.samples[index.current], recorded: true });
        }}
        onPointerMove={event => {
          const box = event.currentTarget.getBoundingClientRect();
          const km = horizontal.low + (event.clientX - box.left) / box.width * (horizontal.high - horizontal.low);
          const matches = plot.curves.filter(({ a, b }) => km >= a.km && km <= b.km);
          if (!matches.length) {
            const isolated=(plot.isolated??[]).find(point=>Math.abs(fraction(point.km,horizontal)*box.width-(event.clientX-box.left))<5&&Math.abs((1-fraction(point.m,vertical))*box.height-(event.clientY-box.top))<5);
            return setHover(isolated?{...isolated,recorded:true}:undefined);
          }
          const projected = matches.map(({ a, b, c1, c2 }) => {
            const u = (km - a.km) / (b.km - a.km), v = 1 - u;
            const m = v ** 3 * a.m + 3 * v * v * u * c1 + 3 * v * u * u * c2 + u ** 3 * b.m;
            const near = u < .5 ? a : b;
            const distance = Math.abs(1 - fraction(m, vertical) - (event.clientY - box.top) / box.height);
            return { m, near, distance, rawKm: a.rawKm!==undefined&&b.rawKm!==undefined ? a.rawKm+u*(b.rawKm-a.rawKm) : undefined };
          }).sort((a,b) => a.distance - b.distance)[0];
          const { near, m, rawKm } = projected;
          index.current = plot.samples.indexOf(near);
          setHover(Math.abs(km - near.km) * box.width / (horizontal.high - horizontal.low) < 3
            ? { ...near, recorded: true } : { km, m, rawKm, connectionId: near.connectionId, series:near.series, recorded: false });
        }} />
      {annotations.map(a=>
        <span key={a.key} className="profile-facility-symbol" role="img"
          aria-label={a.label+' · '+t(a.interpolated?'interpolatedHeight':'recordedHeight')+' · '+measure(a.rawKm??a.km, 'km')+' · '+measure(a.m, 'm')} title={a.label+' · '+measure(a.rawKm??a.km, 'km')+' · '+measure(a.m, 'm')}
          style={{left:100*fraction(a.km,horizontal)+'%',bottom:100*fraction(a.m,vertical)+'%'}}>
          <FacilitySymbol reference={a.reference} kind={facilityKinds?.get(a.assetId)}/>
        </span>)}
      {!pipelineDetail && plot.interpolated && <span className="profile-key">{t('interpolatedHeight')}</span>}
      {hover && <output className="height-tip" style={{ left: fraction(hover.km, horizontal) < .5 ? 'auto' : '4px',
        right: fraction(hover.km, horizontal) < .5 ? '4px' : 'auto' }}>
        {hover.series!==undefined&&seriesLabels?.has(hover.series)&&<><bdi>{seriesLabels.get(hover.series)}</bdi> · </>}{t(hover.recorded ? 'recordedHeight' : 'interpolatedHeight')} · {derived?'PK ':''}{measure(hover.rawKm??(hover.recorded || pipelineDetail ? hover.km : +hover.km.toFixed(3)), 'km')}
        {derived&&<> · {t('branchDerivedAxis')} {measure(hover.km,'km')}{hover.connectionId&&<> · <bdi>{hover.connectionId}</bdi></>}</>}
        {' · '}{measure(hover.recorded || pipelineDetail ? hover.m : +hover.m.toFixed(2), 'm')}
      </output>}
    </div>
    <div className="elevation-x-ticks" aria-hidden="true">
      {horizontal.ticks.map(n => <bdi key={n} style={{ left: fraction(n, horizontal) * 100 + '%' }}>{tick(n)}</bdi>)}
    </div>
    <span className="elevation-x-label" dir="auto">{t(derived?'branchDerivedAxis':'chainageAxis')}</span>
  </div>;
}

function measuredProfile(route: WorkspaceRouteGeometry, reach: ProjectedReach) {
  const original=route.segments.find(row=>row.segmentId===reach.row.segmentId)!;
  const detail=route.segmentDetails.find(row=>row.segmentId===reach.row.segmentId)!;
  const result=profileSegment(original);
  const runs:Sample[][]=[];
  for(const run of result.runs){
    let current:Sample[]=[];
    const flush=()=>{
      if(!current.length)return;
      if(current[0].km>current.at(-1)!.km){
        const reversed=current.slice().reverse();
        current=reversed.map((point,i)=>({...point,bridge:i>0&&reversed[i-1].bridge}));
      }
      // Never join separate runs or numeric projections that became indistinguishable.
      let piece:Sample[]=[];
      for(const sample of current){
        if(piece.length&&sample.km<=piece.at(-1)!.km){runs.push(piece);piece=[];}
        piece.push(piece.length?sample:{...sample,bridge:false});
      }
      if(piece.length)runs.push(piece);
      current=[];
    };
    for(const point of run){
      const position=projectGeometryPk(reach,point.km);
      if(position===null){flush();continue;}
      const km=plottingNumber(position);
      if(km===null){flush();continue;}
      current.push({...point,km,rawKm:point.km,connectionId:reach.row.connectionId});
    }
    flush();
  }
  const annotations:Annotation[]=[];
  if(route.elevationReference){
    for(const [ref,pk] of [[detail.departureFacility,detail.startChainageKm],[detail.arrivalFacility,detail.endChainageKm]] as const){
      if(!ref)continue;
      const projected=projectPk(reach,pk);
      if(projected===null)continue;
      if(projectGeometryPk(reach,Number(pk))!==projected)continue;
      const km=plottingNumber(projected);
      if(km===null)continue;
      const height=curveHeight(runs.flatMap(run=>smooth(run,true)),km);
      if(!height)continue;
      annotations.push({assetId:ref.assetId,key:reach.row.connectionId+':'+ref.assetId+':'+pk,label:ref.label,
        km,rawKm:Number(pk),m:height.m,interpolated:height.interpolated,reference:ref.graphicalSymbolRef});
    }
  }
  return {runs,annotations,label:original.label};
}

function MeasuredElevationBoards({ placement, route, language, t, visible, facilityKinds }: {
  placement: ReadyPlacement; route: RouteGeometry; language: Language; t: Translate; visible: (a: Annotation) => boolean; facilityKinds?: ReadonlyMap<string, string>;
}) {
  const chartId=useId();
  const groups=new Map<string,ProjectedReach[]>();
  for(const reach of [...placement.projection.reaches,...placement.projection.ancestors]){
    const rows=groups.get(reach.rootConnectionId)??[];rows.push(reach);groups.set(reach.rootConnectionId,rows);
  }
  return <div className="measured-elevation" aria-label={t('branchMeasured')}>
    {[...groups].map(([root,rows],index)=>{
      // A common axis is allowed only for independently matching vertical reference.
      const qualified=rows.filter(reach=>{
        const geometry=placement.geometries.get(reach.row.pipelineId)!;
        return !!route.elevationReference&&geometry.elevationReference===route.elevationReference;
      });
      const pieces=qualified.map((reach,series)=>{
        const piece=measuredProfile(placement.geometries.get(reach.row.pipelineId)!,reach);
        return {...piece,reach,runs:piece.runs.map(run=>run.map(point=>({...point,series})))};
      });
      const curves=pieces.flatMap(piece=>piece.runs.flatMap(run => smooth(run, true)));
      const samples=pieces.flatMap(piece=>piece.runs.flat());
      const plot:Plot|null=curves.length?{samples,curves,horizontal:axis(samples.map(point=>point.km),true),
        vertical:axis(samples.map(point=>point.m)),interpolated:curves.some(curve=>curve.b.bridge)}:null;
      return <section className="branch-profile" key={root} data-root={root} aria-label={t('branchComponent')+' '+(index+1)}>
        <h3>{t('branchComponent')} {index+1} · {t('branchDerivedAxis')}</h3>
        <p>{t(rows.some(reach=>reach.row.chainageBasis==='CUMULATIVE')?'branchAbsoluteOrigin':'branchRelativeOrigin')}</p>
        <ul className="branch-legend" dir="auto" id={chartId+'-'+root}>
          {rows.map(reach=>{
            const geometry=placement.geometries.get(reach.row.pipelineId)!;
            const label=geometry.segments.find(segment=>segment.segmentId===reach.row.segmentId)!.label;
            return <li key={reach.row.connectionId} data-profile-reach={reach.row.connectionId} data-plot-entry={plottingKm(reach.entry)} data-plot-exit={plottingKm(reach.exit)}>
              <bdi>{label}</bdi> · {reach.row.pipelineId!==route.pipeline.pipelineId?t('branchAncestor')+' · ':''}
              <bdi>PK {engineeringDisplay(reach.row.entryKm,language,t,'km')} – {engineeringDisplay(reach.row.exitKm,language,t,'km')}</bdi>
              {reach.row.parentTieKm!==null&&<> · {t('branchJunction')} <bdi>{engineeringDisplay(reach.row.parentTieKm,language,t,'km')}</bdi></>}
            </li>;
          })}
        </ul>
        {plot&&<ProfileChart plot={plot} language={language} t={t} annotations={pieces.filter(piece=>piece.reach.row.pipelineId===route.pipeline.pipelineId).flatMap(piece=>piece.annotations).filter(visible)} facilityKinds={facilityKinds} pipelineDetail derived description={chartId+'-'+root}/>}
      </section>;
    })}
  </div>;
}

export function NetworkElevationProfile({ route, language, t, system = false, pipelineDetail = false, placement, facilities }: {
  route: RouteGeometry & {segmentDetails?:WorkspaceSegmentDetail[]}; language: Language; t: Translate; system?: boolean; pipelineDetail?: boolean; placement?: ReadyPlacement; facilities?: readonly Facility[];
}) {
  const [hiddenTypes, setHiddenTypes] = useState<string[]>([]);
  const types = [...new Set(facilities?.map(f => f.facilityTypeCode) ?? [])].sort();
  const facilityTypes = new Map(facilities?.map(f => [f.assetId, f.facilityTypeCode]));
  const facilityKinds = new Map(facilities?.map(f => [f.assetId, f.markerKind]));
  const visible = (a: Annotation) => !hiddenTypes.includes(facilityTypes.get(a.assetId) ?? '');
  const segments = useMemo(() => route.segments.map(profileSegment), [route.segments]);
  const measured = !!(pipelineDetail && placement?.projection.reaches.length);
  const fallback = useMemo(()=>{
    if (!measured || !route.elevationReference || !placement) return segments;
    const ids=new Set([...placement.projection.unplacedSegmentIds,...placement.projection.partialSegmentIds]);
    return segments.filter(row=>ids.has(row.segment.segmentId));
  },[segments,measured,route.elevationReference,placement]);
  const plot = useMemo(() => prepare(fallback, route.elevationReference, true, pipelineDetail), [fallback, route.elevationReference,pipelineDetail]);
  const annotations = useMemo(()=>{
    if (!measured || !route.elevationReference) return profileAnnotations(route,plot,pipelineDetail);
    const ids=new Set(fallback.map(row=>row.segment.segmentId));
    return profileAnnotations({...route,segments:route.segments.filter(row=>ids.has(row.segmentId)),
      segmentDetails:route.segmentDetails?.filter(row=>ids.has(row.segmentId))},plot,pipelineDetail);
  },[route, fallback, measured, plot, pipelineDetail]);
  const partial = segments.some(({ segment, count }) => count === 0 || count < segment.points.length);
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 6 });
  const coverageText = ({segment, count, connected}: ReturnType<typeof profileSegment>) =>
    number.format(count) + '/' + number.format(segment.points.length) + ' ' + t('elevationSamples')
    + (count === 0 ? ' · ' + t('elevationGap') : !connected ? ' · ' + t('elevationIsolated') : '');

  return (
    <section className="panel elevation-profile" aria-label={t('elevationProfile')}>
      <h2><bdi>{route.pipeline.label}</bdi></h2>
      {system && <p className="network-reference">
        <bdi>{route.pipeline.code}</bdi> · {t('currentTopology')}
        {route.asOfDate && <> · {t('profileReadDate')} <time dateTime={route.asOfDate}>{route.asOfDate}</time></>}
        <br />
        {route.latestPublishedRevision
          ? <>{t('systemPublication')} <bdi>{number.format(route.latestPublishedRevision.revisionNumber)}</bdi>
            {' · '}<time dateTime={route.latestPublishedRevision.publishedAt}>{new Intl.DateTimeFormat(language, {
              dateStyle: 'medium', timeZone: 'UTC',
            }).format(new Date(route.latestPublishedRevision.publishedAt))}</time></>
          : t('noSystemPublication')}
      </p>}
      {!pipelineDetail && route.elevationReference && <p className="network-reference"><bdi>{route.elevationReference}</bdi></p>}
      {!pipelineDetail && <details className="profile-details">
        <summary>{t('profileDetails')}</summary>
        {!route.elevationReference && <p>{t('elevationUnknownReference')}</p>}
        {partial && plot && <p role="status">{t('elevationPartial')}</p>}
      {segments.length > 0 && (
        <ul className="map-segments" aria-label={t('elevationCoverage')}>
          {segments.map(row => (
            <li key={row.segment.segmentId}>
              <bdi>{row.segment.label}</bdi>
              <span>{coverageText(row)}</span>
            </li>
          ))}
        </ul>
      )}
      </details>}
      {pipelineDetail && types.length > 0 && <div className="physical-layers" role="group" aria-label={t('profileFacilityTypes')}>
        {types.map(type => <label key={type}><input type="checkbox" checked={!hiddenTypes.includes(type)}
          onChange={event => { const checked = event.target.checked; setHiddenTypes(previous => checked ? previous.filter(value => value !== type) : [...previous, type]); }}/><bdi>{type}</bdi></label>)}
      </div>}
      {measured&&placement&&<MeasuredElevationBoards placement={placement} route={route} language={language} t={t} visible={visible} facilityKinds={facilityKinds} />}
      {plot ? <ProfileChart plot={plot} language={language} t={t} annotations={annotations.filter(visible)} facilityKinds={facilityKinds} pipelineDetail={!!pipelineDetail} />
        : !pipelineDetail&&(!measured||fallback.length>0)&&<p role="status">{t(fallback.some(row => row.count) ? 'profileInsufficient' : 'elevationEmpty')}</p>}
    </section>
  );
}


/**
 * With no measured placement, a unique recorded departure facility shared with
 * another pipeline supplies a translation only (never a guessed distance).
 * Roots retain their recorded PK. Conflicting, cyclic, or ambiguous ties are
 * not assigned an origin. No proximity or product-based ordering is used.
 */
export function systemFacilityOffsets(routes:readonly WorkspaceRouteGeometry[]) {
  const locations=new Map<string,Map<string,Set<bigint>>>();
  const starts=new Map<string,{pk:bigint;facilities:Set<string>}>();
  for(const route of routes){
    const id=route.pipeline.pipelineId;
    const details=route.segmentDetails;
    if(!details.length)continue;
    const first=details.reduce((pk,d)=>exactKm(d.startChainageKm)<pk?exactKm(d.startChainageKm):pk,exactKm(details[0].startChainageKm));
    const facilities=new Set<string>();
    for(const d of details){
      for(const [ref,pk] of [[d.departureFacility,exactKm(d.startChainageKm)],[d.arrivalFacility,exactKm(d.endChainageKm)]] as const){
        if(!ref)continue;
        const perPipeline=locations.get(ref.assetId)??new Map<string,Set<bigint>>();
        const values=perPipeline.get(id)??new Set<bigint>();values.add(pk);perPipeline.set(id,values);locations.set(ref.assetId,perPipeline);
      }
      if(exactKm(d.startChainageKm)===first&&d.departureFacility)facilities.add(d.departureFacility.assetId);
    }
    starts.set(id,{pk:first,facilities});
  }
  const offsets=new Map<string,bigint>();
  const unresolved=new Set<string>();
  function resolve(id:string,active:Set<string>):bigint|undefined{
    if(offsets.has(id))return offsets.get(id);
    if(active.has(id)||unresolved.has(id))return undefined;
    const start=starts.get(id);if(!start)return undefined;
    active.add(id);
    const candidates:{parent:string;pk:bigint}[]=[];
    for(const facility of start.facilities){
      for(const [parent,pks] of locations.get(facility)??[]){
        if(parent===id)continue;
        if(pks.size!==1){unresolved.add(id);continue;}
        // Two pipelines departing the same facility are siblings, not parent/child.
        if(starts.get(parent)?.facilities.has(facility))continue;
        candidates.push({parent,pk:[...pks][0]});
      }
    }
    let offset:bigint|undefined=0n;
    if(unresolved.has(id)||start.facilities.size>1)offset=undefined;
    else if(candidates.length){
      const unique=new Map(candidates.map(c=>[c.parent+':'+c.pk,c]));
      if(unique.size!==1)offset=undefined;
      else {const tie=[...unique.values()][0];const prior=resolve(tie.parent,active);offset=prior===undefined?undefined:prior+tie.pk-start.pk;}
    }
    active.delete(id);
    if(offset===undefined)unresolved.add(id);else offsets.set(id,offset);
    return offset;
  }
  for(const id of starts.keys())resolve(id,new Set());
  return offsets;
}

export function CombinedSystemElevationProfiles({ items, geometry, listIncomplete, language, t, placements }: {
  items: RouteGeometry['pipeline'][];
  geometry: ReturnType<typeof useScopedSystemGeometry>;
  discovered: number;
  listIncomplete: boolean;
  onSelect: (id: string) => void;
  language: Language;
  t: Translate;
  placements?: ReadonlyMap<string,MeasuredPlacement>;
}) {
  const [hidden, setHidden] = useState<string[]>([]);
  const failures = items.filter(item=>geometry.routes?.get(item.pipelineId)?.failure);
  const loaded = items.flatMap((item,series)=>{
    const route=geometry.routes?.get(item.pipelineId)?.workspaceRoute;
    return route ? [{route,series}] : [];
  });
  const offsets=systemFacilityOffsets(loaded.map(({route})=>route));
  // A measured root may be translated by a cumulative constraint on any
  // admitted member. Reconcile its origin across independently read placements.
  const roots=new Map<string,{origin:bigint;absolute:boolean;conflict:boolean}>();
  for(const placement of placements?.values()??[]){
    if(placement.kind!=='ready')continue;
    const reaches=[...placement.projection.reaches,...placement.projection.ancestors];
    for(const root of reaches.filter(reach=>reach.row.root)){
      const absolute=reaches.some(reach=>reach.rootConnectionId===root.rootConnectionId&&reach.row.chainageBasis==='CUMULATIVE');
      const origin=absolute?root.entry:exactKm(root.row.entryKm);
      const prior=roots.get(root.rootConnectionId);
      if(prior?.absolute&&absolute&&prior.origin!==origin){prior.conflict=true;continue;}
      if(!prior||(absolute&&!prior.absolute))roots.set(root.rootConnectionId,{origin,absolute,conflict:false});
    }
  }
  const visible=loaded.filter(({route})=>!hidden.includes(route.pipeline.pipelineId));
  const pieces=visible.flatMap<{runs:Sample[][];annotations:Annotation[]}>(({route,series})=>{
    const placement=placements?.get(route.pipeline.pipelineId);
    if(placement?.kind==='ready'&&placement.projection.reaches.length){
      return placement.projection.reaches.flatMap(reach=>{
        const origin=roots.get(reach.rootConnectionId);
        const root=[...placement.projection.reaches,...placement.projection.ancestors].find(item=>item.row.connectionId===reach.rootConnectionId);
        if(!origin||origin.conflict||!root)return [];
        const shift=origin.origin-root.entry;
        const piece=measuredProfile(route,{...reach,entry:reach.entry+shift,exit:reach.exit+shift,parentTie:reach.parentTie===null?null:reach.parentTie+shift});
        return [{runs:piece.runs.map(run=>run.map(point=>({...point,series}))),annotations:piece.annotations}];
      });
    }
    // Empty/no explicit measured reach: only translate using admitted facility IDs.
    // An unresolved origin retains visibly local PK rather than guessing a tie.
    const offset=placement?.kind==='malformed'?0:plottingNumber(offsets.get(route.pipeline.pipelineId)??0n)??0;
    const runs=route.segments.flatMap(segment=>profileSegment(segment).runs.flatMap(run=>{
      const pieces:Sample[][]=[];
      for(const point of run){
        if(!pieces.length||point.bridge)pieces.push([]);
        pieces.at(-1)!.push({...point,series,bridge:false});
      }
      return pieces;
    }));
    const localCurves=runs.flatMap(run=>smooth(run,true));
    const localSamples=runs.flat();
    const localPlot:Plot|null=localSamples.length?{samples:localSamples,curves:localCurves,
      horizontal:axis(localSamples.map(p=>p.km),true),vertical:axis(localSamples.map(p=>p.m)),interpolated:false}:null;
    return [{runs:runs.map(run=>run.map(point=>({...point,rawKm:point.km,km:point.km+offset}))),
      annotations:profileAnnotations(route,localPlot,true).map(point=>({...point,rawKm:point.km,km:point.km+offset,key:route.pipeline.pipelineId+':'+point.key}))}];
  });
  const runs=pieces.flatMap(piece=>piece.runs);
  const curves=runs.flatMap(run=>smooth(run,true));
  const samples=runs.flat();
  const isolated=runs.filter(run=>run.length===1).flat();
  const plot:Plot|null=samples.length?{samples,curves,isolated,horizontal:axis(samples.map(p=>p.km),true),
    vertical:axis(samples.map(p=>p.m)),interpolated:false}:null;
  const labels=new Map(loaded.map(({route,series})=>[series,route.pipeline.code]));
  const annotations=pieces.flatMap(piece=>piece.annotations);
  return <section className="panel elevation-profile system-profiles" aria-label={t('systemProfiles')}>
    {(geometry.loading||listIncomplete)&&<p role="status">{t('workspaceReadLoading')}</p>}
    {failures.length>0&&<div className="scope-actions"><p role="alert">{t('workspaceReadUnavailable')}</p>
      <button type="button" onClick={geometry.retry}>{t('retryScopes')}</button></div>}
    <div className="physical-layers">
      {loaded.map(({route,series})=><div className="system-profile-series" key={route.pipeline.pipelineId}><label
        title={(route.elevationReference??t('elevationUnknownReference'))+' · '+t('systemCombinedAxes')+(placements?.get(route.pipeline.pipelineId)?.kind==='malformed'?' · '+t('branchMalformed'):!offsets.has(route.pipeline.pipelineId)?' · '+t('branchPartial'):'')}>
        <input type="checkbox" checked={!hidden.includes(route.pipeline.pipelineId)} onChange={e=>setHidden(prev=>e.target.checked?prev.filter(id=>id!==route.pipeline.pipelineId):[...prev,route.pipeline.pipelineId])}/>
        <span style={{color:['#007463','#355369','#7a5195','#a94f27','#3266a8'][series%5]}}><bdi>{route.pipeline.code}</bdi></span>
        </label></div>)}
    </div>
    {plot?<ProfileChart plot={plot} language={language} t={t} annotations={annotations} seriesLabels={labels} pipelineDetail derived/>:
      !geometry.loading&&!listIncomplete&&<p role="status">{t('elevationEmpty')}</p>}
  </section>;
}

export function SystemElevationProfiles({ items, geometry, discovered, listIncomplete, onSelect, language, t }: {
  items: RouteGeometry['pipeline'][];
  geometry: ReturnType<typeof useScopedSystemGeometry>;
  discovered: number;
  listIncomplete: boolean;
  onSelect: (id: string) => void;
  language: Language;
  t: Translate;
}) {
  const [visibleGroup, setVisibleGroup] = useState(0);
  const groups: RouteGeometry[][] = [[]];
  const failures: typeof items = [];
  let loaded = 0;
  let pointsInGroup = 0;

  for (const item of items) {
    const result = geometry.routes?.get(item.pipelineId);
    if (result?.failure) failures.push(item);
    if (!result?.route) continue;
    loaded++;
    const points = result.route.segments.reduce((total, segment) => total + segment.points.length, 0);
    if (pointsInGroup + points > 20_000) {
      groups.push([]);
      pointsInGroup = 0;
    }
    groups[groups.length - 1].push(result.route);
    pointsInGroup += points;
  }

  const index = Math.min(visibleGroup, groups.length - 1);
  const routes = groups[index];
  const format = new Intl.NumberFormat(language);
  return (
    <section aria-label={t('systemProfiles')} className="system-profiles">
      <p>{t('profileIndependentAxes')}</p>
      <p>
        {t(listIncomplete ? 'gisDiscovered' : 'profilePipelines')}{' '}
        <bdi>{format.format(discovered)}</bdi>
      </p>
      <div className="profile-counts" aria-label={t('profilePageCoverage')}>
        <span>{t('profileLoaded')} <bdi>{format.format(loaded)}</bdi></span>
        <span>{t('profileFailed')} <bdi>{format.format(failures.length)}</bdi></span>
        <span>{t('profileUnread')} <bdi>{format.format(items.length - loaded - failures.length)}</bdi></span>
        <span>{t('profileOutsideChartGroup')} <bdi>{format.format(loaded - routes.length)}</bdi></span>
      </div>
      {geometry.loading && <p role="status">{t('workspaceReadLoading')}</p>}
      {failures.length > 0 && <div className="scope-actions">
        <p role="alert">{t('workspaceReadUnavailable')}</p>
        <ul>{failures.map(item => <li key={item.pipelineId}><bdi>{item.label}</bdi></li>)}</ul>
        <button type="button" className="secondary" onClick={geometry.retry} disabled={geometry.loading}>
          {t('retryScopes')}
        </button>
      </div>}
      {groups.length > 1 && <div className="scope-actions">
        <button type="button" className="secondary" disabled={index === 0 || geometry.loading}
          onClick={() => setVisibleGroup(index - 1)}>{t('profilePreviousCharts')}</button>
        <button type="button" className="secondary" disabled={index + 1 === groups.length || geometry.loading}
          onClick={() => setVisibleGroup(index + 1)}>{t('profileNextCharts')}</button>
      </div>}
      <div className="profile-grid">
        {routes.map(route => <div className="profile-card" key={route.pipeline.pipelineId}>
          <NetworkElevationProfile route={route} language={language} t={t} system />
          <button type="button" className="secondary" onClick={() => onSelect(route.pipeline.pipelineId)}>
            {t('individualProfile')} · <bdi>{route.pipeline.label}</bdi>
          </button>
        </div>)}
      </div>
    </section>
  );
}

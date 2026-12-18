import { engineeringDisplay } from './engineeringDisplay';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import type { Language, Translate } from './i18n';
import type { useScopedSystemGeometry } from './useScopedSystemGeometry';
import type { RouteGeometry, WorkspaceSegmentDetail } from './workspaceApi';
import { FacilitySymbol, SymbolCatalogFeedback } from './FacilitySymbol';
import { referenceKey, type SymbolReference } from './facilitySymbols';

type Segment = RouteGeometry['segments'][number];
type Sample = { km: number; m: number; bridge: boolean };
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
function smooth(run: Sample[]): Curve[] {
  const slopes = run.slice(1).map((p, i) => (p.m - run[i].m) / (p.km - run[i].km));
  const tangent = (i: number) => {
    const u = slopes[i - 1] ?? slopes[i], v = slopes[i] ?? slopes[i - 1];
    return u * v > 0 ? 2 / (1 / u + 1 / v) : 0;
  };
  return run.slice(1).map((b, i) => {
    const a = run[i], delta = (b.km - a.km) / 3;
    const clamp = (m: number) => Math.max(Math.min(a.m, b.m), Math.min(Math.max(a.m, b.m), m));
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

function prepare(segments: ReturnType<typeof profileSegment>[], reference: string | null) {
  const runs: Sample[][] = [];
  const sorted = [...segments].sort((a,b) => a.segment.startChainageKm - b.segment.startChainageKm);
  let frontier = -Infinity, previousUnambiguous = false;
  sorted.forEach(({ segment, runs: pieces }, index) => {
    const previous = sorted[index - 1];
    const last = runs.at(-1);
    const end = last?.at(-1);
    const start = pieces[0]?.[0];
    // Never cross a branch, a reversed interval, an empty segment or an unknown datum.
    const join = reference && previous?.runs.length === 1 && pieces.length === 1 &&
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
  const curves = runs.flatMap(smooth);
  if (!curves.length) return null;
  const horizontal = axis(samples.map(p => p.km), true);
  const vertical = axis(samples.map(p => p.m));
  return { samples, curves, horizontal, vertical, interpolated: curves.some(c => c.b.bridge) };
}

type Plot = NonNullable<ReturnType<typeof prepare>>;
const fraction = (value: number, domain: Axis) => (value - domain.low) / (domain.high - domain.low);

function paint(canvas: HTMLCanvasElement, plot: Plot) {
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
    context.strokeStyle = b.bridge ? '#b15b16' : '#007463';
    context.beginPath();
    context.moveTo(x(a.km), y(a.m));
    const dx = (x(b.km) - x(a.km)) / 3;
    context.bezierCurveTo(x(a.km) + dx, y(c1), x(b.km) - dx, y(c2), x(b.km), y(b.m));
    context.stroke();
  }
}


type Annotation={key:string; label:string; km:number; m:number; reference:SymbolReference};
function profileAnnotations(route:RouteGeometry & {segmentDetails?:WorkspaceSegmentDetail[]}):Annotation[]{
  if(!route.elevationReference||!route.segmentDetails)return [];
  const result=new Map<string,Annotation>(),ambiguous=new Set<string>();
  for(const detail of route.segmentDetails){
    const segment=route.segments.find(s=>s.segmentId===detail.segmentId);
    if(!segment)continue;
    for(const [ref,km] of [[detail.departureFacility,segment.startChainageKm],[detail.arrivalFacility,segment.endChainageKm]] as const){
      if(!ref)continue;
      const points=segment.points.filter(p=>p.chainageKm===km);
      if(points.length!==1||points[0].elevationM===null)continue;
      const m=points[0].elevationM;
      const key=ref.assetId+':'+km;
      const previous=result.get(key);
      if(previous&&(previous.m!==m||referenceKey(previous.reference)!==referenceKey(ref.graphicalSymbolRef)))ambiguous.add(key);
      // An overlapping segment may contradict the recorded height; never choose one by order.
      if(route.segments.some(other=>other.segmentId!==segment.segmentId&&other.startChainageKm<km&&other.endChainageKm>km))ambiguous.add(key);
      result.set(key,{key,label:ref.label,km,m,reference:ref.graphicalSymbolRef});
    }
  }
  return [...result.values()].filter(item=>!ambiguous.has(item.key));
}

function ProfileChart({ plot, language, t, annotations, pipelineDetail, description }: { plot: Plot; language: Language; t: Translate; annotations:Annotation[]; pipelineDetail: boolean; description?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ km: number; m: number; recorded: boolean }>();
  const index = useRef(0);
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 8 });
  const tick = (n: number) => pipelineDetail ? engineeringDisplay(n, language, t) : number.format(n);
  const measure = (n: number, unit: string) => pipelineDetail ? engineeringDisplay(n, language, t, unit) : n + ' ' + unit;
  useEffect(() => {
    const node = canvas.current!;
    const observer = new ResizeObserver(() => paint(node, plot));
    observer.observe(node);
    index.current = 0;
    setHover(undefined);
    return () => observer.disconnect();
  }, [plot]);
  const { horizontal, vertical } = plot;
  return <div className="elevation-chart" dir="ltr">
    <span className="elevation-y-label" dir="auto">{t('elevationAxis')}</span>
    <div className="elevation-y-ticks" aria-hidden="true">
      {vertical.ticks.map(n => <bdi key={n} style={{ bottom: fraction(n, vertical) * 100 + '%' }}>{tick(n)}</bdi>)}
    </div>
    <div className="profile-plot">
      {vertical.ticks.map(n => <i key={n} style={{ bottom: fraction(n, vertical) * 100 + '%' }} />)}
      <canvas ref={canvas} role="img" tabIndex={0} aria-label={t('elevationAxis') + ' · ' + t('chainageAxis')} aria-describedby={description}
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
          if (!matches.length) return setHover(undefined);
          const projected = matches.map(({ a, b, c1, c2 }) => {
            const u = (km - a.km) / (b.km - a.km), v = 1 - u;
            const m = v ** 3 * a.m + 3 * v * v * u * c1 + 3 * v * u * u * c2 + u ** 3 * b.m;
            const near = u < .5 ? a : b;
            const distance = Math.abs(1 - fraction(m, vertical) - (event.clientY - box.top) / box.height);
            return { m, near, distance };
          }).sort((a,b) => a.distance - b.distance)[0];
          const { near, m } = projected;
          index.current = plot.samples.indexOf(near);
          setHover(Math.abs(km - near.km) * box.width / (horizontal.high - horizontal.low) < 3
            ? { ...near, recorded: true } : { km, m, recorded: false });
        }} />
      {annotations.filter(a=>plot.samples.some(p=>p.km===a.km&&p.m===a.m)).map(a=>
        <span key={a.key} className="profile-facility-symbol" role="img"
          aria-label={a.label+' · '+t('recordedHeight')+' · '+measure(a.km, 'km')+' · '+measure(a.m, 'm')} title={a.label+' · '+measure(a.km, 'km')+' · '+measure(a.m, 'm')}
          style={{left:100*fraction(a.km,horizontal)+'%',bottom:100*fraction(a.m,vertical)+'%'}}>
          <FacilitySymbol reference={a.reference}/>
        </span>)}
      {plot.interpolated && <span className="profile-key">{t('interpolatedHeight')}</span>}
      {hover && <output className="height-tip" style={{ left: fraction(hover.km, horizontal) < .5 ? 'auto' : '4px',
        right: fraction(hover.km, horizontal) < .5 ? '4px' : 'auto' }}>
        {t(hover.recorded ? 'recordedHeight' : 'interpolatedHeight')} · {measure(hover.recorded || pipelineDetail ? hover.km : +hover.km.toFixed(3), 'km')}
        {' · '}{measure(hover.recorded || pipelineDetail ? hover.m : +hover.m.toFixed(2), 'm')}
      </output>}
    </div>
    <div className="elevation-x-ticks" aria-hidden="true">
      {horizontal.ticks.map(n => <bdi key={n} style={{ left: fraction(n, horizontal) * 100 + '%' }}>{tick(n)}</bdi>)}
    </div>
    <span className="elevation-x-label" dir="auto">{t('chainageAxis')}</span>
  </div>;
}

export function NetworkElevationProfile({ route, language, t, system = false, pipelineDetail = false }: {
  route: RouteGeometry & {segmentDetails?:WorkspaceSegmentDetail[]}; language: Language; t: Translate; system?: boolean; pipelineDetail?: boolean;
}) {
  const segments = useMemo(() => route.segments.map(profileSegment), [route.segments]);
  const plot = useMemo(() => prepare(segments, route.elevationReference), [segments, route.elevationReference]);
  const annotations = useMemo(()=>profileAnnotations(route),[route]);
  const partial = segments.some(({ segment, count }) => count === 0 || count < segment.points.length);
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 6 });
  const coverageId = useId();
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
      {pipelineDetail ? <>
        {(partial || !route.elevationReference) && <p role="status">
          {partial && t('elevationPartial')} {!route.elevationReference && t('datumWarning')}
        </p>}
        <details className="engineering-evidence"><summary>{t('readEvidence')}</summary>
          <p>{t('currentTopology')}{route.asOfDate && <> · {t('profileReadDate')} <time dateTime={route.asOfDate}>{route.asOfDate}</time></>}</p>
          <p>{t('elevationReference')} · <bdi>{route.elevationReference ?? t('elevationUnknownReference')}</bdi></p>
        </details>
        <div className="sr-only" id={coverageId}>
          {t('elevationCoverage')} · {route.elevationReference ?? t('elevationUnknownReference')}
          {route.asOfDate && <> · {t('profileReadDate')} {route.asOfDate}</>}
          {partial && <> · {t('elevationPartial')}</>}
          {segments.map(row => <span key={row.segment.segmentId}> · <bdi>{row.segment.label}</bdi> {coverageText(row)}</span>)}
        </div>
      </> : <details className="profile-details">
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
      {plot ? <ProfileChart plot={plot} language={language} t={t} annotations={annotations} pipelineDetail={!!pipelineDetail} description={pipelineDetail ? coverageId : undefined} />
        : <p role="status">{t(segments.some(row => row.count) ? 'profileInsufficient' : 'elevationEmpty')}</p>}
    </section>
  );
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

import { useEffect, useMemo, useRef, useState } from 'react';

import type { Language, Translate } from './i18n';
import type { useScopedSystemGeometry } from './useScopedSystemGeometry';
import type { RouteGeometry } from './workspaceApi';

type Segment = RouteGeometry['segments'][number];
type Sample = { chainageKm: number; elevationM: number };
type Axis = { low: number; mid: number; high: number };

const width = 720;
const height = 360;

function profileSegment(segment: Segment) {
  const runs: Sample[][] = [];
  let run: Sample[] = [];
  for (const { chainageKm, elevationM } of segment.points) {
    if (chainageKm === null || elevationM === null) {
      run = [];
      continue;
    }
    const previous = run.at(-1);
    if (!previous || chainageKm <= previous.chainageKm) {
      run = [];
      runs.push(run);
    }
    run.push({ chainageKm, elevationM });
  }
  const count = runs.reduce((total, points) => total + points.length, 0);
  return { segment, runs, count, connected: runs.some((points) => points.length > 1) };
}

function axis(values: number[], minimum = -Infinity): Axis {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const padding = low === high ? Math.max(1, Math.abs(low) * 0.05) : (high - low) * 0.05;
  const start = Math.max(minimum, low - padding);
  const end = high + padding;
  return { low: start, mid: (start + end) / 2, high: end };
}

function drawProfile(context: CanvasRenderingContext2D, runs: Sample[][], chainage: Axis, elevation: Axis) {
  const x = (sample: Sample) => width * (sample.chainageKm - chainage.low) / (chainage.high - chainage.low);
  const y = (sample: Sample) => height * (elevation.high - sample.elevationM) / (elevation.high - elevation.low);
  context.setTransform(2, 0, 0, 2, 0, 0);
  context.clearRect(0, 0, width, height);
  context.strokeStyle = '#176d58';
  context.fillStyle = '#176d58';
  context.lineWidth = 3;
  for (const run of runs) {
    if (run.length > 1) {
      context.beginPath();
      run.forEach((sample, index) => {
        if (index === 0) context.moveTo(x(sample), y(sample));
        else context.lineTo(x(sample), y(sample));
      });
      context.stroke();
    }
    context.beginPath();
    for (const sample of run) {
      const cx = x(sample);
      const cy = y(sample);
      context.moveTo(cx + 3.5, cy);
      context.arc(cx, cy, 3.5, 0, Math.PI * 2);
    }
    context.fill();
  }
}

export function NetworkElevationProfile({ route, language, t, system = false }: {
  route: RouteGeometry; language: Language; t: Translate; system?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const segments = useMemo(() => route.segments.map(profileSegment), [route.segments]);
  const plot = useMemo(() => {
    const runs = segments.flatMap((segment) => segment.runs);
    const samples = runs.flat();
    if (!samples.length) return null;
    return {
      runs,
      chainage: axis(samples.map((sample) => sample.chainageKm), 0),
      elevation: axis(samples.map((sample) => sample.elevationM)),
    };
  }, [segments]);
  const partial = segments.some(({ segment, count }) => count === 0 || count < segment.points.length);
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 6 });

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (plot && context) drawProfile(context, plot.runs, plot.chainage, plot.elevation);
  }, [plot]);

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
      <p className="network-reference">
        {t('elevationReference')} <bdi>{route.elevationReference ?? t('elevationUnknownReference')}</bdi>
      </p>
      {plot ? (
        <>
          <div className="elevation-chart" dir="ltr">
            <span className="elevation-y-label" dir="auto">{t('elevationAxis')}</span>
            <div className="elevation-y-ticks" aria-hidden="true">
              {[plot.elevation.high, plot.elevation.mid, plot.elevation.low].map((value) =>
                <bdi key={value}>{number.format(value)}</bdi>)}
            </div>
            <canvas ref={canvas} role="img"
              aria-label={t('elevationAxis') + ' · ' + t('chainageAxis')}
              width={width * 2} height={height * 2} />
            <div className="elevation-x-ticks" aria-hidden="true">
              {[plot.chainage.low, plot.chainage.mid, plot.chainage.high].map((value) =>
                <bdi key={value}>{number.format(value)}</bdi>)}
            </div>
            <span className="elevation-x-label" dir="auto">{t('chainageAxis')}</span>
          </div>
          {partial && <p role="status">{t('elevationPartial')}</p>}
        </>
      ) : <p role="status">{t('elevationEmpty')}</p>}
      {segments.length > 0 && (
        <ul className="map-segments" aria-label={t('elevationCoverage')}>
          {segments.map(({ segment, count, connected }) => (
            <li key={segment.segmentId}>
              <bdi>{segment.label}</bdi>
              <span>{number.format(count)}/{number.format(segment.points.length)} {t('elevationSamples')}
                {count === 0 && <> · {t('elevationGap')}</>}
                {count > 0 && !connected && <> · {t('elevationIsolated')}</>}
              </span>
            </li>
          ))}
        </ul>
      )}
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

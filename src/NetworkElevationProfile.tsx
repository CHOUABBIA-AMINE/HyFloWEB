import { useEffect, useMemo, useRef } from 'react';

import type { Language, Translate } from './i18n';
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

export function NetworkElevationProfile({ route, language, t }: {
  route: RouteGeometry; language: Language; t: Translate;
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

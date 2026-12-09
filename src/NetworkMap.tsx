import { useEffect, useMemo, useRef } from 'react';

import type { Language, Translate } from './i18n';
import { NetworkGisMap, type RouteLines } from './NetworkGisMap';
import type { RouteGeometry } from './workspaceApi';

type Segment = RouteGeometry['segments'][number];
type Location = Pick<Segment['points'][number], 'latitudeDeg' | 'longitudeDeg'>;
type GeographicSegment = { segmentId: string; points: Location[] };
type GeographicRoute = Pick<RouteGeometry, 'horizontalReference'> & {
  pipeline: Pick<RouteGeometry['pipeline'], 'pipelineId'>;
  segments: GeographicSegment[];
};

const width = 720;
const height = 380;
const margin = 28;

function canDraw({ points }: GeographicSegment) {
  const first = points[0];
  return first !== undefined && points.some((point) =>
    point.latitudeDeg !== first.latitudeDeg || (point.longitudeDeg - first.longitudeDeg) % 360 !== 0);
}

function drawRoute(context: CanvasRenderingContext2D, segments: Segment[]) {
  const points = segments.flatMap((segment) => segment.points);
  const latitudes = points.map(({ latitudeDeg }) => latitudeDeg);
  const lowLat = Math.min(...latitudes);
  const highLat = Math.max(...latitudes);
  const centerLat = (highLat + lowLat) / 2;
  const latitudeScale = Math.max(0.01, Math.cos(centerLat * Math.PI / 180));
  const firstLongitude = points[0].longitudeDeg;
  const east = (point: Location) =>
    (((point.longitudeDeg - firstLongitude + 540) % 360) - 180) * latitudeScale;
  const longitudes = points.map(east);
  const lowEast = Math.min(...longitudes);
  const highEast = Math.max(...longitudes);
  const centerEast = (lowEast + highEast) / 2;
  const scale = Math.min((width - 2 * margin) / (highEast - lowEast), (height - 2 * margin) / (highLat - lowLat));

  context.clearRect(0, 0, width, height);
  context.strokeStyle = '#176d58';
  context.lineWidth = 4;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const segment of segments) {
    context.beginPath();
    segment.points.forEach((point, index) => {
      const x = width / 2 + (east(point) - centerEast) * scale;
      const y = height / 2 - (point.latitudeDeg - centerLat) * scale;
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.stroke();
  }
}

export function routeReference(route: Pick<GeographicRoute, 'horizontalReference'>) {
  const reference = route.horizontalReference?.trim().toUpperCase();
  if (reference === 'EPSG:4326' || reference === 'WGS 84') return 'supported';
  return route.horizontalReference === null ? 'unknown' : 'unsupported';
}

export function geographicRouteLines(route: GeographicRoute): RouteLines | null {
  const drawable = route.segments.filter(canDraw);
  if (!drawable.length) return null;
  const features = drawable.map(({ segmentId, points }) => ({
    type: 'Feature' as const, id: segmentId,
    properties: { pipelineId: route.pipeline.pipelineId, approximate: routeReference(route) === 'unknown' },
    geometry: { type: 'LineString' as const, coordinates: points.map(({ longitudeDeg, latitudeDeg }) => [longitudeDeg, latitudeDeg]) },
  }));
  const points = features.flatMap(({ geometry }) => geometry.coordinates);
  const longitude = points.map(([lon]) => lon);
  if (points.some(([, lat]) => Math.abs(lat) > 85.05112878) ||
      Math.max(...longitude) - Math.min(...longitude) > 180) return null;
  return { type: 'FeatureCollection', features };
}

export function NetworkMap({ route, language, t, localOnly = false }: {
  route: RouteGeometry; language: Language; t: Translate; localOnly?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { segments } = route;
  const drawable = segments.filter(canDraw);
  const hasRoute = drawable.length > 0;
  const number = new Intl.NumberFormat(language);

  const lines = useMemo(() => geographicRouteLines(route), [route]);
  const reference = routeReference(route);
  const gis = !localOnly && reference !== 'unsupported' ? lines : null;

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    const lines = segments.filter(canDraw);
    if (context && lines.length) {
      context.setTransform(2, 0, 0, 2, 0, 0);
      drawRoute(context, lines);
    }
  }, [segments, gis]);

  return (
    <section className="panel network-map" aria-label={t('mapRoute')}>
      <h2><bdi>{route.pipeline.label}</bdi></h2>
      <p className="network-reference">{t('mapDatum')} <bdi>{route.horizontalReference ?? t('mapUnknownDatum')}</bdi></p>
      {hasRoute && (!lines || reference === 'unsupported') && <p role="status">{t('gisUnsupported')}</p>}
      {gis && reference === 'unknown' && (
        <>
          <div className="gis-reference gis-map-status">
            <p role="status">{t('gisApproximateVisible')}</p>
          </div>
          <details className="gis-map-details">
            <summary>{t('gisMapDetails')}</summary>
            <p>{t('gisApproximateReference')}</p>
          </details>
        </>
      )}
      {gis && <NetworkGisMap route={gis} t={t} />}
      {hasRoute ? (
        <details open={!gis}>
          <summary>{t('gisLocalPlot')}</summary>
          <div className="map-frame" dir="ltr">
          <span className="map-north" aria-hidden="true">↑ {t('mapNorth')}</span>
          <canvas ref={canvas} role="img" aria-label={t('mapRoute')} width={width * 2} height={height * 2} />
          </div>
        </details>
      ) : <p role="status">{t('mapNoRoute')}</p>}
      {segments.length > 0 && (
        <ul className="map-segments" aria-label={t('mapSegments')}>
          {segments.map((segment) => (
            <li key={segment.segmentId}>
              <bdi>{segment.label}</bdi>
              <span>{canDraw(segment) ? t('mapDrawn') : t('mapGap')} · {number.format(segment.points.length)} {t('mapPoints')}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { FeatureCollection, LineString, Point, Position } from 'geojson';
import type { ExpressionSpecification, Map as MapLibreMap, Marker as MapMarker } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

import type { Translate } from './i18n';

export type RouteLines = FeatureCollection<LineString, { pipelineId: string; approximate: boolean; label?: string }>;
export type FacilityMarker = {
  id: string;
  href: string;
  label: string;
  kind: 'station' | 'terminal';
  coordinates: [number, number];
};
const noFacilities: FacilityMarker[] = [];
const defaultVisibility = { pipelines: true, stations: true, terminals: true, labels: true };
type Visibility = typeof defaultVisibility;

function visiblePositions(route: RouteLines, facilities: FacilityMarker[], visibility: Visibility): Position[] {
  return [
    ...(visibility.pipelines ? route.features.flatMap(({ geometry }) => geometry.coordinates) : []),
    ...facilities.filter(({ kind }) => kind === 'station' ? visibility.stations : visibility.terminals).map(({ coordinates }) => coordinates),
  ];
}
type Places = FeatureCollection<Point, { NAME: string; SCALERANK: number }>;

const basePath = import.meta.env.BASE_URL + 'maps/natural-earth/';

async function readLayer<T>(name: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(basePath + name + '.geojson', { signal, credentials: 'omit' });
  if (!response.ok) throw new Error('Basemap layer unavailable');
  const data = await response.json();
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length) {
    throw new Error('Invalid basemap layer');
  }
  return data;
}

export function NetworkGisMap({ route, facilities = noFacilities, selected, onSelect, t }: {
  route: RouteLines; facilities?: FacilityMarker[]; selected?: string; onSelect?: (id: string) => void; t: Translate;
}) {
  const navigate = useNavigate();
  const mapRef = useRef<MapLibreMap | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const retryLayers = useRef<(() => void) | null>(null);
  const fitPositions = useRef<((positions: Position[]) => void) | null>(null);
  const updateNetwork = useRef<((route: RouteLines, facilities: FacilityMarker[]) => void) | null>(null);
  const data = useRef({ route, facilities });
  data.current = { route, facilities };
  const [visibility, setVisibility] = useState(defaultVisibility);
  const visibilityRef = useRef(visibility);
  const [attempt, retry] = useState(0);
  const [ready, setReady] = useState(false);
  const [rendererError, setRendererError] = useState(false);
  const [basemapError, setBasemapError] = useState(false);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    const lifetime = new AbortController();
    let layers: AbortController | undefined;
    let observer: ResizeObserver | undefined;
    let map: MapLibreMap | undefined;
    let labels: MapMarker[] = [];
    const networkMarkers: MapMarker[] = [];
    const tidy = () => {
      labels.forEach((marker) => marker.remove());
      labels = [];
    };
    setReady(false);
    setRendererError(false);
    setBasemapError(false);
    void (async () => {
      try {
        const { Map: LibreMap, Marker, LngLatBounds, ScaleControl, setWorkerUrl } = await import('maplibre-gl');
        if (lifetime.signal.aborted) return;
        setWorkerUrl(new URL(workerUrl, location.href).href);
        const instance = new LibreMap({
          container, center: [0, 0], zoom: 1, maxZoom: 18,
          dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false,
          locale: { 'ScaleControl.Meters': t('gisMetres'), 'ScaleControl.Kilometers': t('gisKilometres') },
          style: { version: 8, sources: { route: { type: 'geojson', data: data.current.route } }, layers: [
            { id: 'water', type: 'background', paint: { 'background-color': '#dceef6' } },
            { id: 'pipeline', type: 'line', source: 'route',
              layout: { 'line-cap': 'round', 'line-join': 'round' },
              paint: { 'line-color': ['case', ['boolean', ['get', 'approximate'], false], '#984719', '#125e4e'],
                'line-width': 4 } },
          ] },
        });
        map = instance;
        mapRef.current = instance;
        instance.touchZoomRotate.disableRotation();
        fitPositions.current = (positions) => {
          if (!positions.length) return;
          // A fit can be requested before ResizeObserver delivers the new container size.
          instance.resize();
          const bounds = new LngLatBounds();
          for (const [lon, lat] of positions) bounds.extend([lon, lat]);
          instance.fitBounds(bounds, { padding: 44, maxZoom: 14, duration: 0 });
        };
        let places: Places | undefined;
        const showPlaces = () => {
          tidy();
          const viewport = instance.getBounds();
          const occupied: Array<{ x: number; y: number }> = [];
          for (const { geometry, properties } of places?.features ?? []) {
            if (labels.length >= 18) break;
            const at: [number, number] = [geometry.coordinates[0], geometry.coordinates[1]];
            if (!viewport.contains(at)) continue;
            if (properties.SCALERANK > (instance.getZoom() < 5 ? 3 : 10)) continue;
            const point = instance.project(at);
            if (occupied.some((other) => Math.abs(point.x - other.x) < 90 && Math.abs(point.y - other.y) < 24)) continue;
            occupied.push(point);
            const element = document.createElement('span');
            element.className = 'gis-place';
            element.textContent = properties.NAME;
            labels.push(new Marker({ element }).setLngLat(at).addTo(instance));
          }
        };
        const loadBasemap = async () => {
          layers?.abort();
          const request = new AbortController();
          layers = request;
          setBasemapError(false);
          try {
            const [countries, towns] = await Promise.all([
              readLayer<FeatureCollection>('countries', request.signal),
              readLayer<Places>('places', request.signal),
            ]);
            if (request.signal.aborted) return;
            instance.addSource('countries', { type: 'geojson', data: countries });
            instance.addLayer({ id: 'land', type: 'fill', source: 'countries',
              paint: { 'fill-color': '#f2efd9' } }, 'pipeline');
            instance.addLayer({ id: 'boundaries', type: 'line', source: 'countries',
              paint: { 'line-color': '#748879', 'line-width': 0.8 } }, 'pipeline');
            places = towns;
            showPlaces();
          } catch {
            if (!request.signal.aborted) setBasemapError(true);
          }
        };
        retryLayers.current = () => { void loadBasemap(); };
        const failRenderer = () => setRendererError(true);
        instance.on('error', failRenderer);
        instance.on('webglcontextlost', failRenderer);
        instance.on('moveend', showPlaces);
        if (onSelect) {
          instance.on('click', 'pipeline', (event) => {
            const id = event.features?.[0]?.properties.pipelineId;
            if (typeof id === 'string') onSelect(id);
          });
          instance.on('mouseenter', 'pipeline', () => { instance.getCanvas().style.cursor = 'pointer'; });
          instance.on('mouseleave', 'pipeline', () => { instance.getCanvas().style.cursor = ''; });
        }
        instance.once('load', () => {
          instance.setLayoutProperty('pipeline', 'visibility', visibilityRef.current.pipelines ? 'visible' : 'none');
          instance.addControl(new ScaleControl({ unit: 'metric' }));
          const scale = container.querySelector('.maplibregl-ctrl-scale');
          scale?.setAttribute('role', 'group');
          scale?.setAttribute('aria-label', t('gisScale'));
          updateNetwork.current = (route, facilities) => {
            networkMarkers.splice(0).forEach(marker => marker.remove());
            const source = instance.getSource('route');
            if (source?.type === 'geojson') (source as import('maplibre-gl').GeoJSONSource).setData(route);
            const routeEnds = new Map<string, [number[], number[]]>();
            for (const { geometry, properties } of route.features) {
              const previous = routeEnds.get(properties.pipelineId);
              routeEnds.set(properties.pipelineId, [
                previous?.[0] ?? geometry.coordinates[0], geometry.coordinates.at(-1)!,
              ]);
            }
            for (const [id, ends] of routeEnds) {
              for (const [lon, lat] of ends) {
                const element = document.createElement('span');
                element.className = 'gis-endpoint';
                element.dataset.pipelineId = id;
                element.setAttribute('aria-hidden', 'true');
                networkMarkers.push(new Marker({ element }).setLngLat([lon, lat]).addTo(instance));
              }
            }
            for (const { geometry, properties } of route.features) {
              if (!properties.label) continue;
              const [lon, lat] = geometry.coordinates[Math.floor((geometry.coordinates.length - 1) / 2)];
              const element = document.createElement('bdi');
              element.className = 'gis-route-label';
              element.dataset.pipelineId = properties.pipelineId;
              element.textContent = properties.label;
              networkMarkers.push(new Marker({ element, anchor: 'bottom', offset: [0, -9] })
                .setLngLat([lon, lat]).addTo(instance));
            }
            for (const facility of facilities) {
              const element = document.createElement('a');
              element.className = 'gis-facility';
              element.dataset.assetId = facility.id;
              element.dataset.facilityKind = facility.kind;
              element.href = facility.href;
              element.setAttribute('aria-label', t(facility.kind) + ': ' + facility.label);
              const symbol = document.createElement('span');
              symbol.className = 'gis-facility-symbol' + (facility.kind === 'terminal' ? ' gis-facility-terminal' : '');
              symbol.setAttribute('aria-hidden', 'true');
              const name = document.createElement('bdi');
              name.textContent = facility.label;
              element.append(symbol, name);
              element.addEventListener('click', (event) => {
                if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                void navigate(facility.href);
              });
              networkMarkers.push(new Marker({ element, anchor: 'left', offset: [-10, 0] })
                .setLngLat(facility.coordinates).addTo(instance));
            }
            fitPositions.current?.(visiblePositions(route, facilities, visibilityRef.current));
          };
          setReady(true);
          void loadBasemap();
        });
        observer = new ResizeObserver(() => instance.resize());
        observer.observe(container);
      } catch {
        if (!lifetime.signal.aborted) setRendererError(true);
      }
    })();
    return () => {
      lifetime.abort();
      layers?.abort();
      observer?.disconnect();
      tidy();
      networkMarkers.forEach((marker) => marker.remove());
      map?.remove();
      mapRef.current = null;
      retryLayers.current = null;
      fitPositions.current = null;
      updateNetwork.current = null;
    };
  }, [attempt, onSelect, navigate, t]);

  useEffect(() => { if (ready) updateNetwork.current?.(route, facilities); }, [route, facilities, ready]);

  useEffect(() => {
    visibilityRef.current = visibility;
    const map = mapRef.current;
    if (ready && map?.getLayer('pipeline')) {
      map.setLayoutProperty('pipeline', 'visibility', visibility.pipelines ? 'visible' : 'none');
    }
  }, [ready, visibility]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map?.getLayer('pipeline')) return;
    const selection: ExpressionSpecification = ['==', ['get', 'pipelineId'], selected ?? ''];
    for (const marker of host.current?.querySelectorAll<HTMLElement>('[data-pipeline-id]') ?? []) {
      marker.classList.toggle('gis-marker-selected', marker.dataset.pipelineId === selected);
      if (marker.classList.contains('gis-endpoint')) {
        marker.classList.toggle('gis-endpoint-selected', marker.dataset.pipelineId === selected);
      }
    }
    map.setPaintProperty('pipeline', 'line-width', ['case', selection, 8, 4]);
    map.setPaintProperty('pipeline', 'line-color', [
      'case', selection,
      ['case', ['boolean', ['get', 'approximate'], false], '#9c340b', '#063d30'],
      ['case', ['boolean', ['get', 'approximate'], false], '#984719', '#125e4e'],
    ]);
  }, [ready, selected, route, facilities]);

  const showPipelines = visibility.pipelines && route.features.length > 0;
  const showStations = visibility.stations && facilities.some(({ kind }) => kind === 'station');
  const showTerminals = visibility.terminals && facilities.some(({ kind }) => kind === 'terminal');
  const showFacilities = showStations || showTerminals;
  const selectedId = selected ?? (onSelect ? undefined : route.features[0]?.properties.pipelineId);
  const selectedFeatures = route.features.filter(({ properties }) => properties.pipelineId === selectedId);
  const mapUnavailable = !ready || rendererError;
  const layers = [
    { key: 'pipelines', label: 'gisPipelines', available: route.features.length > 0 },
    { key: 'stations', label: 'stations', available: facilities.some(({ kind }) => kind === 'station') },
    { key: 'terminals', label: 'terminals', available: facilities.some(({ kind }) => kind === 'terminal') },
    { key: 'labels', label: 'gisLabels', available: facilities.length > 0 || route.features.some(({ properties }) => properties.label) },
  ] as const;
  const hiddenLayers = layers.filter(({ key }) => !visibility[key]).map(({ key }) => key).join(' ');

  return (
    <>
      <fieldset className="gis-layers" disabled={mapUnavailable}>
        <legend>{t('gisLayers')}</legend>
        {layers.filter(({ available }) => available).map(({ key, label }) => (
          <label key={key}>
            <input type="checkbox" checked={visibility[key]} onChange={(event) => {
              const checked = event.target.checked;
              setVisibility((current) => ({ ...current, [key]: checked }));
            }} />
            {t(label)}
          </label>
        ))}
      </fieldset>
      {(showPipelines || showFacilities) && (
        <ul className="gis-legend" aria-label={t('gisLegend')}>
          {showPipelines && <li><span className="gis-legend-line" aria-hidden="true" />{t('gisPipeline')}</li>}
          {showStations && (
            <li><span className="gis-facility-symbol" aria-hidden="true" />{t('stations')}</li>
          )}
          {showTerminals && (
            <li><span className="gis-facility-symbol gis-facility-terminal" aria-hidden="true" />{t('terminals')}</li>
          )}
        </ul>
      )}
      <div className="gis-controls">
        <button type="button" disabled={!ready || rendererError} onClick={() => mapRef.current?.zoomIn({ duration: 0 })}>{t('gisZoomIn')}</button>
        <button type="button" disabled={!ready || rendererError} onClick={() => mapRef.current?.zoomOut({ duration: 0 })}>{t('gisZoomOut')}</button>
        <button type="button" disabled={mapUnavailable || (!showPipelines && !showFacilities)}
          onClick={() => fitPositions.current?.(visiblePositions(route, facilities, visibility))}>{t('gisFitSystem')}</button>
        <button type="button" disabled={mapUnavailable || !showPipelines || !selectedFeatures.length}
          onClick={() => fitPositions.current?.(selectedFeatures.flatMap(({ geometry }) => geometry.coordinates))}>
          {t('gisFit')}
        </button>
      </div>
      <div ref={host} className="gis-map" data-hidden-layers={hiddenLayers} dir="ltr" role="region" aria-label={t(route.features.length ? 'gisView' : 'gisFacilityView')} hidden={rendererError} />
      <p className="network-reference">{t('gisAttribution')}</p>
      {rendererError ? (
        <p role="alert">{t('gisRendererError')} <button type="button" onClick={() => retry((n) => n + 1)}>{t('gisRetry')}</button></p>
      ) : basemapError ? (
        <p role="alert">{t('gisBasemapError')} <button type="button" onClick={() => retryLayers.current?.()}>{t('gisRetry')}</button></p>
      ) : null}
    </>
  );
}

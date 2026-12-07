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
const satellitePath = import.meta.env.BASE_URL + 'maps/satellite/';
const satelliteSource = 'local-satellite';
const satelliteLayer = 'satellite-raster';
const satelliteProtocol = 'hyflosatellite';
const satelliteAttribution = 'NASA Earth Observatory · MODIS Blue Marble';
type SatelliteManifest = {
  source: 'BlueMarble_ShadedRelief_Bathymetry';
  date: '2004-08';
  attribution: typeof satelliteAttribution;
  minZoom: number;
  maxZoom: number;
  bounds: [number, number, number, number];
};
type BasemapStatus = 'standard' | 'loading' | 'unavailable' | 'satellite' | 'partial';

function localSatelliteUrl(file: string) {
  const url = new URL(satellitePath + file, window.location.origin);
  if (url.origin !== window.location.origin) throw new Error('Invalid local satellite path');
  return url.href;
}

async function readLimited(response: Response, limit: number): Promise<ArrayBuffer> {
  if (!response.ok || !response.body) throw new Error('Local imagery unavailable');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error('Local imagery response exceeds limit');
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes.buffer;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function readSatelliteManifest(signal: AbortSignal): Promise<SatelliteManifest> {
  const response = await fetch(localSatelliteUrl('manifest.json'), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
  });
  const raw: unknown = JSON.parse(new TextDecoder().decode(await readLimited(response, 16_384)));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid satellite manifest');
  const item = raw as Record<string, unknown>;
  const keys = ['source', 'date', 'attribution', 'minZoom', 'maxZoom', 'bounds'];
  if (Object.keys(item).length !== keys.length || keys.some(key => !Object.hasOwn(item, key)) ||
      item.source !== 'BlueMarble_ShadedRelief_Bathymetry' || item.date !== '2004-08' ||
      item.attribution !== satelliteAttribution ||
      typeof item.minZoom !== 'number' || typeof item.maxZoom !== 'number' ||
      !Number.isInteger(item.minZoom) || !Number.isInteger(item.maxZoom) ||
      item.minZoom < 0 || item.maxZoom > 18 || item.minZoom > item.maxZoom ||
      !Array.isArray(item.bounds) || item.bounds.length !== 4 ||
      !item.bounds.every(value => typeof value === 'number' && Number.isFinite(value))) {
    throw new Error('Invalid satellite manifest');
  }
  const [west, south, east, north] = item.bounds as number[];
  if (west < -180 || east > 180 || west >= east ||
      south < -85.05112878 || north > 85.05112878 || south >= north) {
    throw new Error('Invalid satellite bounds');
  }
  return { source: item.source, date: item.date, attribution: item.attribution,
    minZoom: item.minZoom, maxZoom: item.maxZoom, bounds: [west, south, east, north] };
}

// A stateless protocol resolves only canonical local XYZ paths. Redirects are
// rejected before a browser can send a tile request to another origin.
let satelliteProtocolRegistered = false;
function registerSatelliteProtocol(addProtocol: typeof import('maplibre-gl').addProtocol) {
  if (satelliteProtocolRegistered) return;
  addProtocol(satelliteProtocol, async (request, controller) => {
    try {
      const match = /^hyflosatellite:\/\/tiles\/(\d+)\/(\d+)\/(\d+)\.jpg$/.exec(request.url);
      if (!match) throw new Error('Invalid tile path');
      const [z, x, y] = match.slice(1).map(Number);
      if (![z, x, y].every(Number.isSafeInteger) || z < 0 || z > 18 ||
          x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) throw new Error('Invalid tile index');
      const response = await fetch(localSatelliteUrl('tiles/' + z + '/' + x + '/' + y + '.jpg'), {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      });
      const bytes = await readLimited(response, 2_097_152);
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      // Reject non-JPEG and wrong-sized or corrupt tiles, even with HTTP 200.
      const signature = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 3));
      if (signature[0] !== 255 || signature[1] !== 216 || signature[2] !== 255) throw new Error('Invalid JPEG');
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
      if (bitmap.width !== 256 || bitmap.height !== 256 || controller.signal.aborted) {
        bitmap.close();
        throw new Error('Invalid tile dimensions or cancelled request');
      }
      bitmap.close();
      return { data: bytes };
    } catch (error) {
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      throw new Error('Local satellite tile unavailable', { cause: error });
    }
  });
  satelliteProtocolRegistered = true;
}

function satelliteCoverage(map: MapLibreMap, manifest: SatelliteManifest) {
  const view = map.getBounds();
  const [west, south, east, north] = manifest.bounds;
  const overlapLat = view.getNorth() > south && view.getSouth() < north;
  const insideLat = view.getSouth() >= south && view.getNorth() <= north;
  const insideZoom = map.getZoom() >= manifest.minZoom;
  if (west === -180 && east === 180) return { overlaps: overlapLat, complete: insideLat && insideZoom };
  // MapLibre may report an unwrapped longitude when panning across a world copy.
  const shift = 360 * Math.round((view.getCenter().lng - (west + east) / 2) / 360);
  const intervals = [-360, 0, 360].map(offset => [west + shift + offset, east + shift + offset]);
  return {
    overlaps: overlapLat && intervals.some(([w, e]) => view.getEast() > w && view.getWest() < e),
    complete: insideLat && insideZoom && intervals.some(([w, e]) => view.getWest() >= w && view.getEast() <= e),
  };
}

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
  const [basemap, setBasemap] = useState<BasemapStatus>('standard');
  const switchBasemap = useRef<((satellite: boolean) => void) | null>(null);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    const lifetime = new AbortController();
    let layers: AbortController | undefined;
    let imagery: AbortController | undefined;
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
    setBasemap('standard');
    void (async () => {
      try {
        const { Map: LibreMap, Marker, LngLatBounds, ScaleControl, setWorkerUrl, addProtocol } = await import('maplibre-gl');
        if (lifetime.signal.aborted) return;
        setWorkerUrl(new URL(workerUrl, location.href).href);
        registerSatelliteProtocol(addProtocol);
        const instance = new LibreMap({
          container, center: [0, 0], zoom: 1, maxZoom: 18,
          dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false,
          locale: { 'ScaleControl.Meters': t('gisMetres'), 'ScaleControl.Kilometers': t('gisKilometres') },
          style: { version: 8, sources: { route: { type: 'geojson', data: data.current.route } }, layers: [
            { id: 'water', type: 'background', paint: { 'background-color': '#dceef6' } },
            { id: 'pipeline-casing', type: 'line', source: 'route',
              layout: { 'visibility': 'none', 'line-cap': 'round', 'line-join': 'round' },
              paint: { 'line-color': '#ffffff', 'line-width': 12 } },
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
        let manifest: SatelliteManifest | undefined;
        let activeSatellite = false;
        let tileFailure = false;
        const updateCoverage = () => {
          if (!activeSatellite || !manifest) return;
          setBasemap(tileFailure || !satelliteCoverage(instance, manifest).complete ? 'partial' : 'satellite');
        };
        const restoreStandard = () => {
          activeSatellite = false;
          manifest = undefined;
          tileFailure = false;
          if (instance.getLayer(satelliteLayer)) instance.removeLayer(satelliteLayer);
          if (instance.getSource(satelliteSource)) instance.removeSource(satelliteSource);
          if (instance.getLayer('pipeline-casing')) instance.setLayoutProperty('pipeline-casing', 'visibility', 'none');
        };
        switchBasemap.current = (useSatellite) => {
          imagery?.abort();
          if (!useSatellite) {
            restoreStandard();
            setBasemap('standard');
            return;
          }
          const request = new AbortController();
          imagery = request;
          setBasemap('loading');
          void (async () => {
            try {
              const available = await readSatelliteManifest(request.signal);
              if (request.signal.aborted || lifetime.signal.aborted) return;
              if (!satelliteCoverage(instance, available).overlaps) throw new Error('Imagery outside viewport');
              manifest = available;
              activeSatellite = true;
              tileFailure = false;
              instance.addSource(satelliteSource, {
                type: 'raster', tiles: [satelliteProtocol + '://tiles/{z}/{x}/{y}.jpg'],
                tileSize: 256, minzoom: available.minZoom, maxzoom: available.maxZoom, bounds: available.bounds,
              });
              instance.addLayer({ id: satelliteLayer, type: 'raster', source: satelliteSource,
                paint: { 'raster-fade-duration': 0 } }, 'pipeline-casing');
              instance.setLayoutProperty('pipeline-casing', 'visibility', visibilityRef.current.pipelines ? 'visible' : 'none');
              updateCoverage();
            } catch {
              if (request.signal.aborted || lifetime.signal.aborted) return;
              restoreStandard();
              setBasemap('unavailable');
            }
          })();
        };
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
            const before = instance.getLayer(satelliteLayer) ? satelliteLayer : 'pipeline-casing';
            if (!instance.getSource('countries')) instance.addSource('countries', { type: 'geojson', data: countries });
            if (!instance.getLayer('land')) instance.addLayer({ id: 'land', type: 'fill', source: 'countries',
              paint: { 'fill-color': '#f2efd9' } }, before);
            if (!instance.getLayer('boundaries')) instance.addLayer({ id: 'boundaries', type: 'line', source: 'countries',
              paint: { 'line-color': '#748879', 'line-width': 0.8 } }, before);
            places = towns;
            showPlaces();
          } catch {
            if (!request.signal.aborted) setBasemapError(true);
          }
        };
        retryLayers.current = () => { void loadBasemap(); };
        const failRenderer = () => setRendererError(true);
        instance.on('error', event => {
          const sourceId = (event as { sourceId?: string }).sourceId;
          if (sourceId === satelliteSource || event.error?.message.includes('Local satellite tile unavailable')) {
            if (activeSatellite) {
              tileFailure = true;
              updateCoverage();
            }
            return;
          }
          failRenderer();
        });
        instance.on('webglcontextlost', failRenderer);
        instance.on('moveend', showPlaces);
        instance.on('moveend', updateCoverage);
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
      imagery?.abort();
      switchBasemap.current = null;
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
      map.setLayoutProperty('pipeline-casing', 'visibility', visibility.pipelines && (basemap === 'satellite' || basemap === 'partial') ? 'visible' : 'none');
    }
  }, [ready, visibility, basemap]);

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
  const satelliteActive = basemap === 'satellite' || basemap === 'partial';
  const layers = [
    { key: 'pipelines', label: 'gisPipelines', available: route.features.length > 0 },
    { key: 'stations', label: 'stations', available: facilities.some(({ kind }) => kind === 'station') },
    { key: 'terminals', label: 'terminals', available: facilities.some(({ kind }) => kind === 'terminal') },
    { key: 'labels', label: 'gisLabels', available: facilities.length > 0 || route.features.some(({ properties }) => properties.label) },
  ] as const;
  const hiddenLayers = layers.filter(({ key }) => !visibility[key]).map(({ key }) => key).join(' ');

  return (
    <>
      <fieldset className="gis-basemap" disabled={mapUnavailable}>
        <legend>{t('gisBasemap')}</legend>
        <button type="button" aria-pressed={!satelliteActive} onClick={() => switchBasemap.current?.(false)}>{t('gisStandard')}</button>
        <button type="button" aria-pressed={satelliteActive}
          disabled={basemap === 'loading' || basemap === 'unavailable'}
          onClick={() => { if (!satelliteActive) switchBasemap.current?.(true); }}>{t('gisSatellite')}</button>
      </fieldset>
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
      <p className="network-reference">{t('gisAttribution')}{satelliteActive && <> · {satelliteAttribution} · {t('gisSatelliteHistorical')}</>}</p>
      {basemap === 'loading' && <p className="gis-imagery-status">{t('gisSatelliteLoading')}</p>}
      {basemap === 'unavailable' && <p className="gis-imagery-status" role="alert">{t('gisSatelliteUnavailable')}{' '}
        <button type="button" disabled={mapUnavailable} onClick={() => switchBasemap.current?.(true)}>{t('gisSatelliteRetry')}</button></p>}
      {basemap === 'partial' && <p className="gis-imagery-status" role="alert">{t('gisSatellitePartial')}{' '}
        <button type="button" disabled={mapUnavailable} onClick={() => switchBasemap.current?.(false)}>{t('gisRestoreStandard')}</button></p>}
      {rendererError ? (
        <p role="alert">{t('gisRendererError')} <button type="button" onClick={() => retry((n) => n + 1)}>{t('gisRetry')}</button></p>
      ) : basemapError ? (
        <p role="alert">{t('gisBasemapError')} <button type="button" onClick={() => retryLayers.current?.()}>{t('gisRetry')}</button></p>
      ) : null}
    </>
  );
}

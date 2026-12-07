import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { FeatureCollection, LineString, Point } from 'geojson';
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
  const fitRoute = useRef<(() => void) | null>(null);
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
        const { Map: LibreMap, Marker, LngLatBounds, setWorkerUrl } = await import('maplibre-gl');
        if (lifetime.signal.aborted) return;
        setWorkerUrl(new URL(workerUrl, location.href).href);
        const instance = new LibreMap({
          container, center: [0, 0], zoom: 1, maxZoom: 18,
          dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false,
          style: { version: 8, sources: { route: { type: 'geojson', data: route } }, layers: [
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
        const bounds = new LngLatBounds();
        for (const { geometry } of route.features) {
          for (const [lon, lat] of geometry.coordinates) bounds.extend([lon, lat]);
        }
        for (const { coordinates } of facilities) bounds.extend(coordinates);
        fitRoute.current = () => instance.fitBounds(bounds, { padding: 44, maxZoom: 14, duration: 0 });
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
          fitRoute.current?.();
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
      fitRoute.current = null;
    };
  }, [attempt, route, facilities, onSelect, navigate, t]);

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
  }, [ready, selected, route]);

  return (
    <>
      <div className="gis-controls">
        <button type="button" disabled={!ready || rendererError} onClick={() => mapRef.current?.zoomIn({ duration: 0 })}>{t('gisZoomIn')}</button>
        <button type="button" disabled={!ready || rendererError} onClick={() => mapRef.current?.zoomOut({ duration: 0 })}>{t('gisZoomOut')}</button>
        <button type="button" disabled={!ready || rendererError} onClick={() => fitRoute.current?.()}>{t(onSelect || facilities.length ? 'gisFitSystem' : 'gisFit')}</button>
      </div>
      <div ref={host} className="gis-map" dir="ltr" role="region" aria-label={t(route.features.length ? 'gisView' : 'gisFacilityView')} hidden={rendererError} />
      <p className="network-reference">{t('gisAttribution')}</p>
      {rendererError ? (
        <p role="alert">{t('gisRendererError')} <button type="button" onClick={() => retry((n) => n + 1)}>{t('gisRetry')}</button></p>
      ) : basemapError ? (
        <p role="alert">{t('gisBasemapError')} <button type="button" onClick={() => retryLayers.current?.()}>{t('gisRetry')}</button></p>
      ) : null}
    </>
  );
}

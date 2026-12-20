import { algeriaMapPlaces } from './algeriaMapPlaces';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { FacilitySymbol, mountFacilitySymbol, useSymbolCatalog, SymbolCatalogFeedback } from '../../../features/facility-symbols/FacilitySymbol';
import { referenceKey, type SymbolReference } from '../../../features/facility-symbols/facilitySymbols';
import { useNavigate } from 'react-router';
import type { FeatureCollection, LineString, Point, Position } from 'geojson';
import type { ExpressionSpecification, Map as MapLibreMap, Marker as MapMarker } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

import Add from '@mui/icons-material/Add';
import Remove from '@mui/icons-material/Remove';
import FitScreen from '@mui/icons-material/FitScreen';
import { CompanyMapBasemap } from './CompanyMapBasemap';
import type { Translate } from '../../../shared/i18n/i18n';
import { geographicSymbol, facilityProductBorder, facilityProductLabels, facilitySymbol, facilityTypeLabel, defaultGeographicLayers, type GeographicLayers, type GeographicPoint, productLabel, typeLabel,
  statusPatterns, statusLabel, placeMinimumZoom, industrialBand, facilityZoomVisible, pipelineZoomVisible, type MapToolbarPanel, type FacilityClassification } from './companyMapLayerRules';
import { inMapRegion, mapRegionInvalid, regionalBounds, regionalCenter, regionalLinePositions,
  regionalMaxZoom, regionalMinimumZoom } from './regionalMapCamera';

export type RouteLines = FeatureCollection<LineString, { pipelineId: string; approximate: boolean; label?: string; code?: string;
  pipelineTypeCode?: string | null; productCode?: string | null; routeColor?: string; routeWidth?: number; routeLabel?: string;
  operationalStatusCode?: string | null; statusPattern?: typeof statusPatterns[number]['key'] }>;
export type FacilityMarker = {
  id: string;
  label: string;
  code?: string;
  coordinates: [number, number];
  classification?: FacilityClassification;
  graphicalSymbolRef?: SymbolReference;
} & ({ kind: 'station' | 'terminal'; href: string } | { kind: 'facility'; href?: never });
const noFacilities: FacilityMarker[] = [];
const defaultVisibility = { pipelines: true, stations: true, terminals: true, labels: true };
type Visibility = typeof defaultVisibility;

function visiblePositions(route: RouteLines, facilities: FacilityMarker[], visibility: Visibility): Position[] {
  return [
    ...(visibility.pipelines ? route.features.flatMap(({ geometry }) => regionalLinePositions(geometry.coordinates)) : []),
    ...facilities.filter(({ kind, coordinates }) => inMapRegion(coordinates) && (kind === 'facility' || (kind === 'station' ? visibility.stations : visibility.terminals))).map(({ coordinates }) => coordinates),
  ];
}
type Places = FeatureCollection<Point, { NAME: string; SCALERANK: number; ADM0CAP?: number }>;

type PlaceCandidate = {
  at: [number, number]; label: string; capital: boolean; rank: number;
  landmark?: boolean; supplement?: boolean; aliases?: string[];
  point?: GeographicPoint; replaces?: PlaceCandidate;
};

function placeKey(name: string) {
  const key = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (['algiers', 'alger', 'الجزائر'].includes(key)) return 'algiers';
  return key === 'وهران' ? 'oran' : key;
}

function distanceKm(a: PlaceCandidate['at'], b: PlaceCandidate['at']) {
  const rad = Math.PI / 180;
  const h = Math.sin((a[1] - b[1]) * rad / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((a[0] - b[0]) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function placeGroup(place: PlaceCandidate) {
  if (place.capital) return 0;
  if (place.rank <= 3) return 1;
  if (place.point?.kind === 'CITY') return 2;
  return place.point ? 3 : 4;
}

function comparePlaces(a: PlaceCandidate, b: PlaceCandidate) {
  const group = placeGroup(a) - placeGroup(b);
  if (group) return group;
  if (a.point && b.point) {
    const id = BigInt(a.point.pointId) - BigInt(b.point.pointId);
    return b.point.priority - a.point.priority || (id < 0n ? -1 : id > 0n ? 1 : 0);
  }
  // Consider a localized replacement before its public counterpart.
  return Number(!!b.point) - Number(!!a.point) || a.rank - b.rank ||
    (a.label < b.label ? -1 : a.label > b.label ? 1 : 0) || a.at[0] - b.at[0] || a.at[1] - b.at[1];
}

function landingPlaces(map: MapLibreMap, towns: PlaceCandidate[], points: GeographicPoint[], layers: GeographicLayers) {
  const zoom = map.getZoom();
  const bounds = map.getBounds();
  const candidates: PlaceCandidate[] = [];
  const byName = new Map<string, PlaceCandidate[]>();
  const local = algeriaMapPlaces(document.documentElement.lang);
  for (const town of [...towns, ...local]) {
    if (!(town.landmark ? layers.zones : layers.cities) || !inMapRegion(town.at)) continue;
    for (const label of new Set(town.aliases ?? [town.label])) {
      const key = (town.landmark ? 'zone:' : 'city:') + placeKey(label);
      const group = byName.get(key) ?? [];
      group.push(town);
      byName.set(key, group);
    }
    if (zoom >= placeMinimumZoom(town) && bounds.contains(town.at)) candidates.push(town);
  }
  for (const point of points) {
    const city = point.kind === 'CITY';
    if (city ? !layers.cities : !layers.zones) continue;
    const at: PlaceCandidate['at'] = [point.location.longitudeDeg, point.location.latitudeDeg];
    if (!inMapRegion(at) || !bounds.contains(at)) continue;
    let replaces: PlaceCandidate | undefined;
    let nearest = 5;
    const matches = byName.get((city ? 'city:' : 'zone:') + placeKey(point.label));
    for (const town of matches ?? []) {
      const distance = distanceKm(town.at, at);
      if (distance < nearest || (distance === nearest && (!replaces || comparePlaces(town, replaces) < 0))) {
        replaces = town;
        nearest = distance;
      }
    }
    const candidate = { at, point, label: point.label, capital: replaces?.capital ?? false, rank: replaces?.rank ?? Infinity, landmark: replaces?.landmark, replaces };
    if (zoom >= placeMinimumZoom(candidate)) candidates.push(candidate);
  }
  candidates.sort(comparePlaces);
  // Reserve an early slot for an eligible landmark without displacing the capital.
  const zone = candidates.findIndex(row => row.point?.kind === 'INTEREST_ZONE' || row.landmark);
  if (zone > 2) candidates.splice(2, 0, ...candidates.splice(zone, 1));
  return candidates;
}

function placeLabel({ capital, rank, label, point, landmark, supplement }: PlaceCandidate) {
  const element = document.createElement('span');
  element.className = 'gis-place';
  element.dataset.capital = String(capital);
  element.dir = 'ltr';
  if (supplement) element.dataset.supplement = landmark ? 'landmark' : 'city';
  if (landmark) element.dataset.placeKind = 'INTEREST_ZONE';
  if (Number.isFinite(rank)) element.dataset.scaleRank = String(rank);
  if (point) {
    element.dataset.pointId = point.pointId;
    element.dataset.placeKind = point.kind;
  }
  const symbol = document.createElement('span');
  symbol.className = 'company-place-symbol';
  symbol.textContent = geographicSymbol(capital, landmark ? 'INTEREST_ZONE' : point?.kind);
  symbol.setAttribute('aria-hidden', 'true');
  const name = document.createElement('bdi');
  name.textContent = label;
  element.append(symbol, name);
  return element;
}

function layoutPlaces(map: MapLibreMap, candidates: PlaceCandidate[]) {
  const container = map.getContainer();
  const { clientWidth: width, clientHeight: height } = container;
  const budget = Math.max(12, Math.min(120, Math.floor(width * height / 6000)));
  const accepted: Array<{ at: PlaceCandidate['at']; element: HTMLElement; offset: number; x: number; y: number; w: number; h: number }> = [];
  const replaced = new Set<PlaceCandidate>();
  // Batch text measurement in the same font and direction as the final markers.
  const probe = document.createElement('div');
  probe.className = 'company-place-measure';
  container.append(probe);
  try {
    for (let i = 0; i < candidates.length && accepted.length < budget; i += 96) {
      // A point already under an accepted label cannot fit, regardless of its text.
      const batch = candidates.slice(i, i + 96).map(candidate => ({
        candidate, center: map.project(candidate.at),
      })).filter(({ center }) => !accepted.some(other =>
        Math.abs(center.x - other.x) < other.w && Math.abs(center.y - other.y) < other.h));
      if (!batch.length) continue;
      const elements = batch.map(({ candidate }) => placeLabel(candidate));
      probe.replaceChildren(...elements);
      for (const [index, { candidate, center }] of batch.entries()) {
        if (accepted.length >= budget) break;
        if (replaced.has(candidate)) continue;
        const { y } = center;
        const element = elements[index];
        const box = element.getBoundingClientRect();
        const w = box.width / 2 + 3, h = box.height / 2 + 3;
        const shift = (box.width - element.firstElementChild!.getBoundingClientRect().width) / 2;
        // Face away from nearby priority anchors before trying the opposite side.
        const neighbor = batch.slice(index + 1, index + 5).find(row =>
          Math.abs(row.center.y - y) < 2 * h && Math.abs(row.center.x - center.x) < 2 * w &&
          Math.abs(row.center.x - center.x) > 8);
        const first = neighbor && neighbor.center.x > center.x ? -shift : shift;
        const offset = [first, -first].find(dx => {
          const x = center.x + dx;
          return x >= w && x + w <= width && y >= h && y + h <= height &&
            !accepted.some(other => Math.abs(x - other.x) < w + other.w && Math.abs(y - other.y) < h + other.h);
        });
        if (offset === undefined) continue;
        if (offset < 0) element.style.flexDirection = 'row-reverse';
        accepted.push({ at: candidate.at, element, offset, x: center.x + offset, y, w, h });
        if (candidate.replaces) replaced.add(candidate.replaces);
      }
    }
  } finally {
    probe.remove();
  }
  return accepted;
}

const landingStrokeIds = statusPatterns.map(pattern => pattern.key === 'solid' ? 'pipeline' : 'pipeline-status-' + pattern.key);

const basePath = import.meta.env.BASE_URL + 'maps/natural-earth/';
const satellitePath = import.meta.env.BASE_URL + 'maps/satellite/';
const satelliteLayer = 'satellite-raster';
const satelliteProtocols = { local: 'hyflosatellite', online: 'hyfloonlinesatellite' };
const onlineBase = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/';
const onlineCoverage: Pick<SatelliteManifest, 'minZoom' | 'maxZoom' | 'bounds'> = {
  minZoom: 0, maxZoom: 8, bounds: [-180, -85.05112878, 180, 85.05112878],
};
type ImageryMode = keyof typeof satelliteProtocols;
export type LandingCamera = { center: [number, number]; zoom: number; basemap: 'standard' | ImageryMode };
export type LandingCameraCommand = { kind: 'fit' } | { kind: 'restore'; camera: LandingCamera };
let imagerySequence = 0;
const imageryRequests = new Map<number, { mode: ImageryMode; signal: AbortSignal }>();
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
  if (!response.ok || !response.body) throw new Error('Imagery unavailable');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error('Imagery response exceeds limit');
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

// A source can fetch tiles only while it is selected on a live map instance.
let satelliteProtocolRegistered = false;
function registerSatelliteProtocol(addProtocol: typeof import('maplibre-gl').addProtocol) {
  if (satelliteProtocolRegistered) return;
  for (const mode of ['local', 'online'] as const) {
    addProtocol(satelliteProtocols[mode], async (request, controller) => {
      const match = /^[a-z]+:\/\/tiles\/([1-9]\d*)\/(0|[1-9]\d*)\/(0|[1-9]\d*)\/(0|[1-9]\d*)\.jpg$/.exec(request.url);
      if (!match) throw new Error('Invalid satellite tile path');
      const [generation, z, x, y] = match.slice(1).map(Number);
      const active = imageryRequests.get(generation);
      if (!active || active.mode !== mode || active.signal.aborted || controller.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const cancelled = AbortSignal.any([controller.signal, active.signal]);
      try {
        if (![z, x, y].every(Number.isSafeInteger) || z > (mode === 'online' ? onlineCoverage.maxZoom : 18) ||
            x >= 2 ** z || y >= 2 ** z) throw new Error('Invalid tile index');
        const url = mode === 'online' ? onlineBase + z + '/' + y + '/' + x + '.jpeg'
          : localSatelliteUrl('tiles/' + z + '/' + x + '/' + y + '.jpg');
        const signal = AbortSignal.any([cancelled, AbortSignal.timeout(10_000)]);
        const response = await fetch(url, {
          signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        });
        const bytes = await readLimited(response, 2_097_152);
        signal.throwIfAborted();
        const signature = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 3));
        if (signature[0] !== 255 || signature[1] !== 216 || signature[2] !== 255) throw new Error('Invalid JPEG');
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
        const valid = bitmap.width === 256 && bitmap.height === 256;
        bitmap.close();
        signal.throwIfAborted();
        if (!valid) throw new Error('Invalid tile dimensions');
        return { data: bytes };
      } catch (error) {
        if (cancelled.aborted) throw new DOMException('Aborted', 'AbortError');
        throw new Error('Satellite tile unavailable: ' + generation, { cause: error });
      }
    });
  }
  satelliteProtocolRegistered = true;
}

function satelliteCoverage(map: MapLibreMap, manifest: Pick<SatelliteManifest, 'bounds' | 'minZoom'>) {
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

export function NetworkGisMap({ route, facilities = noFacilities, selected, selectedFacility, onSelect, onInspectFacility, company = false, landing = false, landingBasemapAvailable = false, places: geographicPoints = [], geographic = defaultGeographicLayers, t, children, landingControls, landingSearch, onLandingHit, landingPanel, onLandingPanelToggle, onLandingDismiss, restoreCamera, captureCamera, cameraCommand, focusActive = false, onLandingZoom, landingDataReady = false }: {
  restoreCamera?: LandingCamera;
  cameraCommand?: LandingCameraCommand;
  focusActive?: boolean;
  captureCamera?: (value: LandingCamera) => void;
  onLandingZoom?: (zoom: number) => void;
  landingDataReady?: boolean;
  company?: boolean;
  landing?: boolean;
  children?: ReactNode;
  landingControls?: ReactNode;
  landingSearch?: (center: (key: string) => void, ready: boolean) => ReactNode;
  onLandingHit?: (keys: string[], origin: HTMLElement) => void;
  landingPanel?: MapToolbarPanel | null;
  onLandingPanelToggle?: (panel: MapToolbarPanel) => void;
  onLandingDismiss?: () => void;
  landingBasemapAvailable?: boolean;
  places?: GeographicPoint[];
  geographic?: GeographicLayers;
  route: RouteLines;
  facilities?: FacilityMarker[];
  selected?: string;
  selectedFacility?: string;
  onSelect?: (id: string) => void;
  onInspectFacility?: (href: string, id: string) => void;
  t: Translate;
}) {
  const navigate = useNavigate();
  const recoveryId = useId();
  const symbolCatalog = useSymbolCatalog(facilities.map(f => f.graphicalSymbolRef ?? f.classification?.graphicalSymbolRef));
  const symbolCatalogRef = useRef(symbolCatalog);
  symbolCatalogRef.current = symbolCatalog;
  const symbolHosts = useRef(new Map<HTMLElement, {reference: SymbolReference; fallback: string | null}>());
  const presentation = useRef({ restoreCamera, captureCamera, cameraCommand, focusActive, onLandingZoom, landingDataReady });
  presentation.current = { restoreCamera, captureCamera, cameraCommand, focusActive, onLandingZoom, landingDataReady };
  const lastLandingCamera = useRef<LandingCamera | undefined>(undefined);
  const interactions = useRef({ onSelect, onInspectFacility, onLandingHit, onLandingDismiss });
  interactions.current = { onSelect, onInspectFacility, onLandingHit, onLandingDismiss };
  const selectable = !!onSelect;
  // Keep a session refresh from rebuilding the map when the locale is unchanged.
  const metresLabel = t('gisMetres');
  const kilometresLabel = t('gisKilometres');
  const scaleLabel = t('gisScale');
  const stationLabel = t('station');
  const terminalLabel = t('terminal');
  const facilityLabel = t('sharedMapFacility');
  const translateRef = useRef(t);
  translateRef.current = t;
  const mapRef = useRef<MapLibreMap | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const retryLayers = useRef<(() => void) | null>(null);
  const fitPositions = useRef<((positions: Position[]) => void) | null>(null);
  const consumedCameraCommand = useRef<LandingCameraCommand | undefined>(undefined);
  const updateNetwork = useRef<((route: RouteLines, facilities: FacilityMarker[]) => void) | null>(null);
  const refreshPlaces = useRef<(() => void) | null>(null);
  const geographicRef = useRef({ geographicPoints, geographic });
  geographicRef.current = { geographicPoints, geographic };
  const data = useRef({ route, facilities });
  data.current = { route, facilities };
  const [visibility, setVisibility] = useState(defaultVisibility);
  const visibilityRef = useRef(visibility);
  const [attempt, retry] = useState(0);
  const [ready, setReady] = useState(false);
  const [rendererError, setRendererError] = useState(false);
  const [basemapError, setBasemapError] = useState(false);
  const [basemap, setBasemap] = useState<BasemapStatus>('standard');
  const [imageryMode, setImageryMode] = useState<ImageryMode>('local');
  const [confirmOnline, setConfirmOnline] = useState(false);
  const switchBasemap = useRef<((mode: 'standard' | ImageryMode) => void) | null>(null);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    if (landing) delete container.dataset.mapZoom;
    const rebuildCamera = lastLandingCamera.current;
    const lifetime = new AbortController();
    let layers: AbortController | undefined;
    let imagery: { controller: AbortController; generation: number } | undefined;
    const stopImagery = () => {
      if (!imagery) return;
      imagery.controller.abort();
      imageryRequests.delete(imagery.generation);
      imagery = undefined;
    };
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
    setConfirmOnline(false);
    void (async () => {
      try {
        const { Map: LibreMap, Marker, LngLatBounds, ScaleControl, setWorkerUrl, addProtocol } = await import('maplibre-gl');
        if (lifetime.signal.aborted) return;
        setWorkerUrl(new URL(workerUrl, location.href).href);
        registerSatelliteProtocol(addProtocol);
        const instance = new LibreMap({
          container, center: regionalCenter, maxBounds: regionalBounds, renderWorldCopies: false,
          zoom: regionalMinimumZoom(container.clientWidth, container.clientHeight),
          minZoom: regionalMinimumZoom(container.clientWidth, container.clientHeight), maxZoom: regionalMaxZoom,
          dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false,
          locale: { 'ScaleControl.Meters': metresLabel, 'ScaleControl.Kilometers': kilometresLabel },
          style: { version: 8, sources: { route: { type: 'geojson', data: data.current.route } }, layers: [
            { id: 'water', type: 'background', paint: { 'background-color': '#dceef6' } },
            { id: 'pipeline-casing', type: 'line', source: 'route',
              layout: { 'visibility': 'none', 'line-cap': 'round', 'line-join': 'round' },
              paint: { 'line-color': '#ffffff', 'line-width': 4 } },
            { id: 'pipeline', type: 'line', source: 'route',
              layout: { 'line-cap': 'round', 'line-join': 'round' },
              paint: { 'line-color': '#125e4e', 'line-width': 2 } },
          ] },
        });
        map = instance;
        mapRef.current = instance;
        instance.touchZoomRotate.disableRotation();
        instance.keyboard.disableRotation();
        const resizeCamera = () => {
          instance.setMinZoom(regionalMinimumZoom(container.clientWidth, container.clientHeight));
          instance.resize();
        };
        fitPositions.current = (positions) => {
          // A fit can be requested before ResizeObserver delivers the new container size.
          resizeCamera();
          if (!positions.length) {
            instance.jumpTo({ center: regionalCenter, zoom: instance.getMinZoom() });
            return;
          }
          const bounds = new LngLatBounds();
          for (const [lon, lat] of positions) bounds.extend([lon, lat]);
          instance.fitBounds(bounds, { padding: 44, maxZoom: Math.max(14, instance.getMinZoom()), duration: 0 });
        };
        let towns: PlaceCandidate[] = [];
        let coverage: Pick<SatelliteManifest, 'minZoom' | 'maxZoom' | 'bounds'> | undefined;
        let activeSource: string | undefined;
        let tileFailure = false;
        let imageryLoaded = false;
        const updateCoverage = () => {
          if (!activeSource || !coverage) return;
          if (tileFailure || !satelliteCoverage(instance, coverage).complete) setBasemap('partial');
          else setBasemap(imageryLoaded ? 'satellite' : 'loading');
        };
        const restoreStandard = () => {
          const previous = activeSource;
          activeSource = undefined;
          coverage = undefined;
          tileFailure = false;
          imageryLoaded = false;
          if (instance.getLayer(satelliteLayer)) instance.removeLayer(satelliteLayer);
          if (previous && instance.getSource(previous)) instance.removeSource(previous);
          if (instance.getLayer('pipeline-casing')) instance.setLayoutProperty('pipeline-casing', 'visibility', 'none');
        };
        let selectedBasemap: LandingCamera['basemap'] = 'standard';
        const capturePresentation = () => {
          const center = instance.getCenter();
          if (landing) {
            const camera: LandingCamera = { center: [center.lng, center.lat], zoom: instance.getZoom(), basemap: selectedBasemap };
            lastLandingCamera.current = camera;
            presentation.current.captureCamera?.(camera);
            container.dataset.mapZoom = String(camera.zoom);
            presentation.current.onLandingZoom?.(camera.zoom);
          }
        };
        switchBasemap.current = (mode) => {
          selectedBasemap = mode;
          capturePresentation();
          stopImagery();
          restoreStandard();
          setConfirmOnline(false);
          if (mode === 'standard') {
            setBasemap('standard');
            return;
          }
          const request = new AbortController();
          const generation = ++imagerySequence;
          imagery = { controller: request, generation };
          imageryRequests.set(generation, { mode, signal: request.signal });
          setImageryMode(mode);
          setBasemap('loading');
          void (async () => {
            try {
              const available = mode === 'online' ? onlineCoverage : await readSatelliteManifest(request.signal);
              if (request.signal.aborted || lifetime.signal.aborted) return;
              if (!satelliteCoverage(instance, available).overlaps) throw new Error('Imagery outside viewport');
              coverage = available;
              const source = mode + '-satellite-' + generation;
              activeSource = source;
              instance.addSource(source, {
                type: 'raster', tiles: [satelliteProtocols[mode] + '://tiles/' + generation + '/{z}/{x}/{y}.jpg'],
                tileSize: 256, minzoom: available.minZoom, maxzoom: available.maxZoom, bounds: available.bounds,
              });
              instance.addLayer({ id: satelliteLayer, type: 'raster', source,
                paint: { 'raster-fade-duration': 0 } }, instance.getLayer('boundaries') ? 'boundaries' : 'pipeline-casing');
              instance.setLayoutProperty('pipeline-casing', 'visibility', visibilityRef.current.pipelines ? 'visible' : 'none');
              updateCoverage();
            } catch {
              if (request.signal.aborted || lifetime.signal.aborted) return;
              stopImagery();
              restoreStandard();
              setBasemap('unavailable');
            }
          })();
        };
        const showPlaces = () => {
          if (lifetime.signal.aborted) return;
          tidy();
          if (landing) {
            const { geographicPoints, geographic } = geographicRef.current;
            const candidates = landingPlaces(instance, towns, geographicPoints, geographic);
            for (const { element, at, offset } of layoutPlaces(instance, candidates)) {
              labels.push(new Marker({ element, offset: [offset, 0] }).setLngLat(at).addTo(instance));
            }
            return;
          }
          const viewport = instance.getBounds();
          const occupied: Array<{ x: number; y: number }> = [];
          const rankLimit = instance.getZoom() < 5 ? 3 : 10;
          for (const { at, rank, label } of towns) {
            if (labels.length >= 18) break;
            if (rank > rankLimit || !viewport.contains(at)) continue;
            const point = instance.project(at);
            if (occupied.some(other => Math.abs(point.x - other.x) < 90 && Math.abs(point.y - other.y) < 24)) continue;
            occupied.push(point);
            const element = document.createElement('span');
            element.className = 'gis-place';
            element.textContent = label;
            labels.push(new Marker({ element }).setLngLat(at).addTo(instance));
          }
        };
        refreshPlaces.current = showPlaces;
        const loadBasemap = async () => {
          layers?.abort();
          const request = new AbortController();
          layers = request;
          setBasemapError(false);
          try {
            const [countries, places] = await Promise.all([
              readLayer<FeatureCollection>('countries', request.signal),
              readLayer<Places>('places', request.signal),
            ]);
            if (request.signal.aborted) return;
            const before = instance.getLayer(satelliteLayer) ? satelliteLayer : 'pipeline-casing';
            if (!instance.getSource('countries')) instance.addSource('countries', { type: 'geojson', data: countries });
            if (!instance.getLayer('land')) instance.addLayer({ id: 'land', type: 'fill', source: 'countries',
              filter: ['==', ['geometry-type'], 'Polygon'],
              paint: { 'fill-color': '#f2efd9' } }, before);
            const borderColor = landing ? '#50616c' : '#748879';
            const borderWidth = landing ? 1.2 : 0.8;
            if (!instance.getLayer('boundaries')) instance.addLayer({ id: 'boundaries', type: 'line', source: 'countries',
              filter: ['any', ['==', ['get', 'BOUNDARY_KIND'], 'REGIONAL_OUTLINE'],
                ['all', ['==', ['geometry-type'], 'Polygon'],
                  ['!', ['in', ['coalesce', ['get', 'ADM0_A3'], ''], ['literal', ['MAR', 'SAH']]]]]],
              paint: { 'line-color': borderColor, 'line-width': borderWidth } }, 'pipeline-casing');
            if (!instance.getLayer('disputed-boundaries')) instance.addLayer({ id: 'disputed-boundaries', type: 'line', source: 'countries',
              filter: ['==', ['get', 'BOUNDARY_KIND'], 'DISPUTED_TERRITORIAL_LIMIT'],
              paint: { 'line-color': borderColor, 'line-width': borderWidth, 'line-dasharray': [4, 3] } }, 'pipeline-casing');
            towns = places.features.map(({ geometry, properties }) => ({
              at: [geometry.coordinates[0], geometry.coordinates[1]], label: properties.NAME,
              capital: properties.ADM0CAP === 1, rank: properties.SCALERANK,
            }));
            showPlaces();
          } catch {
            if (!request.signal.aborted) setBasemapError(true);
          }
        };
        retryLayers.current = () => { void loadBasemap(); };
        const failRenderer = () => setRendererError(true);
        instance.on('error', event => {
          const sourceId = (event as { sourceId?: string }).sourceId;
          const tileError = /^Satellite tile unavailable: (\d+)$/.exec(event.error?.message ?? '');
          if (sourceId?.match(/^(local|online)-satellite-/) || tileError) {
            if ((sourceId && sourceId === activeSource) ||
                (tileError && Number(tileError[1]) === imagery?.generation)) {
              tileFailure = true;
              updateCoverage();
            }
            return;
          }
          failRenderer();
        });
        instance.on('sourcedata', event => {
          if (activeSource && event.sourceId === activeSource && event.isSourceLoaded) {
            imageryLoaded = true;
            updateCoverage();
          }
        });
        instance.on('webglcontextlost', failRenderer);
        // ResizeObserver calls MapLibre.resize(), which also ends with moveend.
        instance.on('moveend', showPlaces);
        instance.on('moveend', updateCoverage);
        instance.on('moveend', capturePresentation);
        if (landing) instance.on('zoom', () => {
          const zoom = instance.getZoom();
          container.dataset.mapZoom = String(zoom);
          presentation.current.onLandingZoom?.(zoom);
        });
        // Rendered tiles can lag behind a source update, even for the same pipeline ID.
        let revision = 0;
        let drawnRoute: RouteLines | undefined;
        const eligibleFacility = (facility: FacilityMarker, band: ReturnType<typeof industrialBand>) =>
          presentation.current.focusActive || (facility.classification && facilityZoomVisible(facility.classification, band));
        const collectHits = (x: number, y: number) => {
          const frame = instance.getCanvas().getBoundingClientRect();
          const hits = new Map<string, string>();
          if (x < frame.left || x >= frame.right || y < frame.top || y >= frame.bottom) return hits;
          const { route, facilities } = data.current;
          if (route !== drawnRoute) return hits;
          const band = industrialBand(instance.getZoom());
          const focused = presentation.current.focusActive;
          const layers = landingStrokeIds.filter(id => instance.getLayer(id));
          const left = x - frame.left, top = y - frame.top;
          const strokes = layers.length ? instance.queryRenderedFeatures(
            [[left - 6, top - 6], [left + 6, top + 6]], { layers }) : [];
          const ids = new Set(strokes.filter(row => row.properties.hitRevision === revision)
            .map(row => row.properties.pipelineId));
          // Resolve codes and order from the current admitted lists, never from tile order.
          for (const { properties } of route.features) {
            if (ids.has(properties.pipelineId) && (focused || pipelineZoomVisible(properties.pipelineTypeCode ?? null, band))) {
              hits.set('pipeline:' + properties.pipelineId, properties.code ?? '');
            }
          }
          const markers = new Set<string>();
          for (const node of document.elementsFromPoint(x, y)) {
            if (!(node instanceof HTMLElement) || !node.matches('.gis-facility[data-asset-id]') || !container.contains(node)) continue;
            const box = node.getBoundingClientRect();
            if (x >= box.left && x < box.right && y >= box.top && y < box.bottom) markers.add(node.dataset.assetId!);
          }
          for (const facility of facilities) {
            if (markers.has(facility.id) && eligibleFacility(facility, band)) {
              hits.set(facility.id, facility.code ?? '');
            }
          }
          return hits;
        };
        const hit = (x: number, y: number, origin: HTMLElement) => {
          const keys = [...collectHits(x, y).keys()];
          interactions.current.onLandingDismiss?.();
          if (keys.length) interactions.current.onLandingHit?.(keys, origin);
        };
        const activate = (element: HTMLElement, key: string) => {
          element.addEventListener('click', event => {
            event.stopPropagation();
            hideHover();
            if (!element.isConnected) return;
            if (event.detail !== 0) {
              hit(event.clientX, event.clientY, element);
              return;
            }
            // Keyboard activation addresses just the focused control, even at a crossing.
            const band = industrialBand(instance.getZoom());
            const eligible = key.startsWith('pipeline:')
              ? data.current.route.features.some(({ properties }) => 'pipeline:' + properties.pipelineId === key &&
                (presentation.current.focusActive || pipelineZoomVisible(properties.pipelineTypeCode ?? null, band)))
              : data.current.facilities.some(row => row.id === key && eligibleFacility(row, band));
            if (eligible) interactions.current.onLandingHit?.([key], element);
          });
        };
        let hoverLabel: HTMLElement | undefined;
        const hideHover = () => {
          hoverLabel?.remove();
          hoverLabel = undefined;
          instance.getCanvas().style.cursor = '';
        };
        const showCodes = (codes: string[], x: number, y: number) => {
          if (!codes.length || instance.isMoving()) { hideHover(); return; }
          if (!hoverLabel) {
            hoverLabel = document.createElement('div');
            hoverLabel.className = 'company-map-hover-label';
            hoverLabel.setAttribute('aria-hidden', 'true');
            container.append(hoverLabel);
          }
          const label = hoverLabel;
          const signature = JSON.stringify(codes);
          if (label.dataset.codes !== signature) {
            label.dataset.codes = signature;
            const list = document.createElement('div');
            for (const code of codes) {
              const item = document.createElement('bdi');
              item.textContent = code;
              if (list.childElementCount) list.append(' · ');
              list.append(item);
            }
            label.replaceChildren(list);
            if (list.scrollHeight > list.clientHeight) {
              const hint = document.createElement('strong');
              hint.textContent = translateRef.current('mapOverlapMore');
              label.append(hint);
            }
          }
          const width = label.offsetWidth, height = label.offsetHeight;
          label.style.left = Math.max(4, Math.min(x - width / 2, container.clientWidth - width - 4)) + 'px';
          const above = y - height - 12;
          label.style.top = Math.max(4, Math.min(above >= 4 ? above : y + 12, container.clientHeight - height - 4)) + 'px';
        };
        const showAssetLabel = (code: string | undefined, at: [number, number]) => {
          const point = instance.project(at);
          showCodes(code ? [code] : [], point.x, point.y);
        };
        const hover = (event: PointerEvent) => {
          if (event.pointerType !== 'mouse' || instance.isMoving()) { hideHover(); return; }
          const hits = collectHits(event.clientX, event.clientY);
          const frame = instance.getCanvas().getBoundingClientRect();
          instance.getCanvas().style.cursor = hits.size ? 'pointer' : '';
          showCodes([...new Set(hits.values())].filter(Boolean), event.clientX - frame.left, event.clientY - frame.top);
        };
        const pipelineLabel = (properties: RouteLines['features'][number]['properties']) => {
          const tr = translateRef.current;
          return (properties.routeLabel ?? properties.label ?? properties.pipelineId) + ' · ' +
            productLabel(properties.productCode ?? null, tr) + ' · ' +
            typeLabel('pipeline', properties.pipelineTypeCode ?? null, tr) + ' · ' +
            statusLabel(properties.operationalStatusCode, tr) + (properties.code ? ' · ' + properties.code : '');
        };
        if (landing) {
          instance.on('click', event => {
            hideHover();
            hit(event.originalEvent.clientX, event.originalEvent.clientY, instance.getCanvas());
          });
          instance.getCanvas().addEventListener('pointermove', hover, { signal: lifetime.signal });
          instance.getCanvas().addEventListener('pointerleave', hideHover, { signal: lifetime.signal });
          instance.on('movestart', hideHover);
          lifetime.signal.addEventListener('abort', hideHover, { once: true });
        } else if (selectable) {
          // Keep the interaction target independent of the thin visual stroke.
          // Prefer the original exact rendered hit; for an offset click, choose
          // the closest currently rendered route inside the same 6 px tolerance
          // used by the company map. Hidden or superseded routes cannot be hit.
          const scopedHits = (point: { x: number; y: number }, radius: number) => {
            if (!visibilityRef.current.pipelines || !instance.getLayer('pipeline')) return [];
            const visible = new Set(data.current.route.features.map(feature => feature.properties.pipelineId));
            const features = radius === 0
              ? instance.queryRenderedFeatures([point.x, point.y], { layers: ['pipeline'] })
              : instance.queryRenderedFeatures([[point.x - radius, point.y - radius],
                  [point.x + radius, point.y + radius]], { layers: ['pipeline'] });
            return [...new Set(features.map(feature => feature.properties.pipelineId)
              .filter((id): id is string => typeof id === 'string' && visible.has(id)))];
          };
          instance.on('click', event => {
            const exact = scopedHits(event.point, 0);
            if (exact.length) { interactions.current.onSelect?.(exact[0]); return; }
            const nearby = scopedHits(event.point, 6);
            if (nearby.length === 1) { interactions.current.onSelect?.(nearby[0]); return; }
            if (!nearby.length) return;
            // Distances are in screen pixels. Compare recorded segment edges,
            // never connect a gap or use a label/marker as authority.
            const candidates = new Set(nearby);
            let best: { id: string; distance: number } | undefined;
            for (const feature of data.current.route.features) {
              const id = feature.properties.pipelineId;
              if (!candidates.has(id)) continue;
              const points = feature.geometry.coordinates;
              for (let i = 1; i < points.length; i++) {
                const a = instance.project([points[i - 1][0], points[i - 1][1]]);
                const b = instance.project([points[i][0], points[i][1]]);
                const dx = b.x - a.x, dy = b.y - a.y;
                const length = dx * dx + dy * dy;
                const fraction = length ? Math.max(0, Math.min(1,
                  ((event.point.x - a.x) * dx + (event.point.y - a.y) * dy) / length)) : 0;
                const distance = Math.hypot(event.point.x - (a.x + fraction * dx),
                  event.point.y - (a.y + fraction * dy));
                if (!best || distance < best.distance) best = { id, distance };
              }
            }
            if (best) interactions.current.onSelect?.(best.id);
          });
          instance.on('mousemove', event => {
            instance.getCanvas().style.cursor = scopedHits(event.point, 6).length ? 'pointer' : '';
          });
          instance.getCanvas().addEventListener('pointerleave', () => {
            instance.getCanvas().style.cursor = '';
          }, { signal: lifetime.signal });
        }
        instance.once('load', () => {
          instance.setLayoutProperty('pipeline', 'visibility', visibilityRef.current.pipelines ? 'visible' : 'none');
          if (landing) {
            const color: ExpressionSpecification = ['coalesce', ['get', 'routeColor'], '#808080'];
            const width: ExpressionSpecification = ['number', ['get', 'routeWidth'], 2];
            instance.setFilter('pipeline', ['==', ['get', 'statusPattern'], 'solid']);
            instance.setPaintProperty('pipeline', 'line-color', color);
            instance.setPaintProperty('pipeline', 'line-width', width);
            for (const pattern of statusPatterns) {
              if (pattern.key === 'solid') continue;
              instance.addLayer({ id: 'pipeline-status-' + pattern.key, type: 'line', source: 'route',
                filter: ['==', ['get', 'statusPattern'], pattern.key],
                layout: { 'line-cap': 'round', 'line-join': 'round' },
                paint: { 'line-color': color, 'line-width': width, 'line-dasharray': [...pattern.dash] } });
            }
          }
          instance.addControl(new ScaleControl({ unit: 'metric' }));
          const scale = container.querySelector('.maplibregl-ctrl-scale');
          scale?.setAttribute('role', 'group');
          scale?.setAttribute('aria-label', scaleLabel);
          let initiallyFitted = false;
          updateNetwork.current = (route, facilities) => {
            hideHover();
            networkMarkers.splice(0).forEach(marker => marker.remove());
            symbolHosts.current.clear();
            const source = instance.getSource('route');
            if (source?.type === 'geojson') {
              drawnRoute = route;
              const hitRevision = ++revision;
              (source as import('maplibre-gl').GeoJSONSource).setData(landing ? {
                ...route, features: route.features.map(feature => ({
                  ...feature, properties: { ...feature.properties, hitRevision },
                })),
              } : route);
            }
            const routeEnds = new Map<string, [number[], number[]]>();
            for (const { geometry, properties } of route.features) {
              const previous = routeEnds.get(properties.pipelineId);
              routeEnds.set(properties.pipelineId, [
                previous?.[0] ?? geometry.coordinates[0], geometry.coordinates.at(-1)!,
              ]);
            }
            for (const [id, ends] of routeEnds) {
              for (const [lon, lat] of ends.filter(inMapRegion)) {
                const element = document.createElement('span');
                element.className = 'gis-endpoint';
                element.dataset.pipelineId = id;
                element.setAttribute('aria-hidden', 'true');
                networkMarkers.push(new Marker({ element }).setLngLat([lon, lat]).addTo(instance));
              }
            }
            for (const { geometry, properties } of route.features) {
              if (!properties.label) continue;
              const inside = landing ? regionalLinePositions(geometry.coordinates) : geometry.coordinates.filter(inMapRegion);
              if (!inside.length) continue;
              const [lon, lat] = inside[Math.floor((inside.length - 1) / 2)];
              const element = document.createElement(landing ? 'button' : 'bdi');
              if (landing) element.setAttribute('type', 'button');
              element.className = 'gis-route-label';
              element.dataset.pipelineId = properties.pipelineId;
              element.textContent = properties.label;
              if (landing) {
                const tr = translateRef.current;
                const classification = productLabel(properties.productCode ?? null, tr) + ' · ' +
                  typeLabel('pipeline', properties.pipelineTypeCode ?? null, tr);
                element.textContent = '';
                const name = document.createElement('bdi');
                name.className = 'company-pipeline-name';
                name.textContent = properties.label;
                element.append(name);
                activate(element, 'pipeline:' + properties.pipelineId);
                element.setAttribute('aria-label', pipelineLabel(properties));
                element.addEventListener('focus', () => showAssetLabel(properties.code, [lon, lat]));
                element.addEventListener('blur', hideHover);
                element.dataset.classification = classification + ' · ' + statusLabel(properties.operationalStatusCode, tr);
                element.dataset.statusPattern = properties.statusPattern ?? 'fallback';
                element.dataset.operationalStatus = properties.operationalStatusCode ?? '';
                element.dataset.routeColor = properties.routeColor ?? '#808080';
                element.dataset.routeWidth = String(properties.routeWidth ?? 3);
                element.dataset.approximate = String(properties.approximate);
                element.style.setProperty('--route-color', element.dataset.routeColor);
              }
              networkMarkers.push(new Marker({ element, anchor: landing ? 'center' : 'bottom', offset: landing ? [0, 0] : [0, -9] })
                .setLngLat([lon, lat]).addTo(instance));
            }
            for (const facility of facilities.filter(({ coordinates }) => inMapRegion(coordinates))) {
              const { href } = facility;
              const element = landing ? document.createElement('button') : href ? document.createElement('a') : document.createElement('span');
              if (landing) element.setAttribute('type', 'button');
              element.className = 'gis-facility';
              element.dataset.assetId = facility.id;
              element.dataset.facilityKind = facility.kind;
              if (href) element.setAttribute('href', href);
              else if (!landing) element.setAttribute('role', 'img');
              const kindLabel = facility.kind === 'facility' ? translateRef.current('sharedMapFacility') : facility.kind === 'station' ? stationLabel : terminalLabel;
              element.setAttribute('aria-label', kindLabel + ': ' + facility.label);
              const symbol = document.createElement('span');
              symbol.className = 'gis-facility-symbol' + (facility.kind === 'terminal' ? ' gis-facility-terminal' : '');
              symbol.setAttribute('aria-hidden', 'true');
              const name = document.createElement('bdi');
              name.textContent = facility.label;
              element.append(symbol, name);
              if (landing && facility.classification) {
                const tr = translateRef.current;
                const { productCodes } = facility.classification;
                const presentation = facilitySymbol(facility.classification.markerKind);
                symbol.dataset.symbol = presentation.kind;
                symbol.classList.add('company-classified-symbol');
                symbol.style.background = facilityProductBorder(productCodes);
                const definition = {reference: facility.graphicalSymbolRef ?? facility.classification.graphicalSymbolRef, fallback: presentation.glyph};
                symbolHosts.current.set(symbol, definition);
                mountFacilitySymbol(symbol, symbolCatalogRef.current, definition.reference, definition.fallback);
                const details = document.createElement('bdi');
                details.className = 'company-facility-classification';
                details.textContent = facilityTypeLabel(facility.classification) + ' · ' +
                  facilityProductLabels(facility.classification, tr);
                element.append(details);
                element.setAttribute('aria-label', kindLabel + ': ' + facility.label + ' · ' + details.textContent);
              }
              if (!landing && facility.graphicalSymbolRef) {
                const definition = {reference: facility.graphicalSymbolRef, fallback: null};
                symbolHosts.current.set(symbol, definition);
                mountFacilitySymbol(symbol, symbolCatalogRef.current, definition.reference, definition.fallback);
              }
              if (landing) {
                element.setAttribute('aria-label', (element.getAttribute('aria-label') ?? facility.label) + (facility.code ? ' · ' + facility.code : ''));
                const showFacilityLabel = () => showAssetLabel(facility.code, facility.coordinates);
                element.addEventListener('pointerenter', hover);
                element.addEventListener('pointermove', hover);
                element.addEventListener('pointerleave', hideHover);
                element.addEventListener('focus', () => { if (element.matches(':focus-visible')) showFacilityLabel(); });
                element.addEventListener('blur', hideHover);
                activate(element, facility.id);
              } else if (href) element.addEventListener('click', (event) => {
                if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                if (interactions.current.onInspectFacility) {
                  interactions.current.onInspectFacility(href, facility.id);
                } else {
                  void navigate(href);
                }
              });
              networkMarkers.push(new Marker({ element, anchor: landing ? 'center' : 'left', offset: landing ? [0, 0] : [-10, 0] })
                .setLngLat(facility.coordinates).addTo(instance));
            }
            const positions = visiblePositions(route, facilities, visibilityRef.current);
            const currentPresentation = presentation.current;
            const saved = currentPresentation.focusActive &&
                consumedCameraCommand.current === currentPresentation.cameraCommand
              ? rebuildCamera : currentPresentation.restoreCamera;
            if (landing && !initiallyFitted && saved && inMapRegion(saved.center)
                && Number.isFinite(saved.zoom) && saved.zoom >= instance.getMinZoom() && saved.zoom <= instance.getMaxZoom()) {
              initiallyFitted = true;
              instance.jumpTo({ center: saved.center, zoom: saved.zoom });
              if (saved.basemap !== 'standard') switchBasemap.current?.(saved.basemap);
            } else if (landing && !initiallyFitted && currentPresentation.focusActive) {
              // The focused fit command, if still pending, owns the initial fit.
              initiallyFitted = true;
            } else if (!landing || (!initiallyFitted && currentPresentation.landingDataReady)) {
              if (!landing || positions.length) fitPositions.current?.(positions);
              initiallyFitted = true;
            }
            capturePresentation();
          };
          setReady(true);
          void loadBasemap();
        });
        observer = new ResizeObserver(resizeCamera);
        observer.observe(container);
      } catch {
        if (!lifetime.signal.aborted) setRendererError(true);
      }
    })();
    return () => {
      lifetime.abort();
      layers?.abort();
      stopImagery();
      switchBasemap.current = null;
      observer?.disconnect();
      tidy();
      networkMarkers.forEach((marker) => marker.remove());
      symbolHosts.current.clear();
      map?.remove();
      mapRef.current = null;
      retryLayers.current = null;
      fitPositions.current = null;
      updateNetwork.current = null;
      refreshPlaces.current = null;
    };
  }, [attempt, selectable, navigate, landing ? '' : metresLabel, landing ? '' : kilometresLabel, landing ? '' : scaleLabel,
    landing ? '' : stationLabel, landing ? '' : terminalLabel, landing ? '' : facilityLabel, landing]);

  useLayoutEffect(() => {
    for (const [host, {reference, fallback}] of symbolHosts.current) mountFacilitySymbol(host, symbolCatalog, reference, fallback);
  }, [symbolCatalog.rows]);
  useEffect(() => {
    if (landing && !landingBasemapAvailable) switchBasemap.current?.('standard');
  }, [landing, landingBasemapAvailable]);

  // The translator function is recreated on App renders; do not replace focused
  // markers on session/parent renders. Landing labels refresh only on a real locale change.
  const landingMarkerLocale = landing ? facilityLabel : '';
  useEffect(() => { if (ready) updateNetwork.current?.(route, facilities); }, [route, facilities, ready, landingMarkerLocale, landingDataReady]);
  useEffect(() => {
    const map = mapRef.current;
    if (!landing || !ready || !map || !updateNetwork.current || !cameraCommand ||
        consumedCameraCommand.current === cameraCommand) return;
    consumedCameraCommand.current = cameraCommand;
    if (cameraCommand.kind === 'fit') {
      const positions = visiblePositions(route, facilities, visibilityRef.current);
      if (positions.length) fitPositions.current?.(positions);
    } else {
      const saved = cameraCommand.camera;
      if (inMapRegion(saved.center) && Number.isFinite(saved.zoom) &&
          saved.zoom >= map.getMinZoom() && saved.zoom <= map.getMaxZoom()) {
        // Restore only the camera; the user's current basemap remains independent.
        map.jumpTo({ center: saved.center, zoom: saved.zoom });
      }
    }
  }, [landing, ready, cameraCommand, route, facilities]);
  useEffect(() => { if (ready && landing) refreshPlaces.current?.(); }, [geographicPoints, geographic, ready, landing]);
  useEffect(() => {
    if (ready && landing) host.current?.querySelector('.maplibregl-ctrl-scale')?.setAttribute('aria-label', scaleLabel);
  }, [ready, landing, scaleLabel]);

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
    if (!ready || !map?.getLayer('pipeline') || landing) return;
    const selection: ExpressionSpecification = ['==', ['get', 'pipelineId'], selected ?? ''];
    for (const marker of host.current?.querySelectorAll<HTMLElement>('[data-pipeline-id]') ?? []) {
      marker.classList.toggle('gis-marker-selected', marker.dataset.pipelineId === selected);
      if (marker.classList.contains('gis-endpoint')) {
        marker.classList.toggle('gis-endpoint-selected', marker.dataset.pipelineId === selected);
      }
    }
    map.setPaintProperty('pipeline', 'line-width', ['case', selection, 3, 2]);
    map.setPaintProperty('pipeline', 'line-color', ['case', selection, '#063d30', '#125e4e']);
    map.setPaintProperty('pipeline-casing', 'line-width', ['case', selection, 5, 4]);
  }, [ready, selected, route, facilities, landing]);

  useEffect(() => {
    for (const marker of host.current?.querySelectorAll<HTMLElement>('.gis-facility') ?? []) {
      if (selectedFacility && marker.dataset.assetId === selectedFacility) marker.setAttribute('aria-current', 'true');
      else marker.removeAttribute('aria-current');
    }
  }, [ready, route, facilities, selectedFacility]);

  const legendReference = (kind: 'station'|'terminal') => {
    const refs = facilities.filter(f=>f.kind===kind).map(f=>f.graphicalSymbolRef);
    return refs.length && refs.every(ref=>referenceKey(ref)===referenceKey(refs[0])) ? refs[0] : undefined;
  };
  const showPipelines = visibility.pipelines && route.features.length > 0;
  const showStations = visibility.stations && facilities.some(({ kind }) => kind === 'station');
  const showTerminals = visibility.terminals && facilities.some(({ kind }) => kind === 'terminal');
  const showFacilities = landing ? facilities.length > 0 : showStations || showTerminals;
  const selectedId = selected ?? (onSelect ? undefined : route.features[0]?.properties.pipelineId);
  const selectedFeatures = route.features.filter(({ properties }) => properties.pipelineId === selectedId);
  const mapUnavailable = !ready || rendererError;
  const selectedFit = selectedFeatures.flatMap(({ geometry }) => regionalLinePositions(geometry.coordinates));
  const satelliteActive = basemap === 'satellite' || basemap === 'partial';
  const layers = [
    { key: 'pipelines', label: 'gisPipelines', available: route.features.length > 0 },
    { key: 'stations', label: 'stations', available: facilities.some(({ kind }) => kind === 'station') },
    { key: 'terminals', label: 'terminals', available: facilities.some(({ kind }) => kind === 'terminal') },
    { key: 'labels', label: 'gisLabels', available: facilities.length > 0 || route.features.some(({ properties }) => properties.label) },
  ] as const;
  const hiddenLayers = layers.filter(({ key }) => !visibility[key]).map(({ key }) => key).join(' ');

  const mapError = rendererError ? (
    <p role="alert">{t('gisRendererError')} <button type="button" onClick={() => retry(n => n + 1)}>{t('gisRetry')}</button></p>
  ) : basemapError ? (
    <p role="alert">{t('gisBasemapError')} <button type="button" onClick={() => retryLayers.current?.()}>{t('gisRetry')}</button></p>
  ) : null;

  const attribution = <>
    {t('gisAttribution')} · {t('gisTerritorialLimit')}{satelliteActive && <> · {satelliteAttribution}{imageryMode === 'online' && ' · NASA GIBS'} · {t('gisSatelliteHistorical')}</>}
  </>;
  const imageryStatus = (
    <>
      {basemap === 'loading' && <p className="gis-imagery-status" role="status">{t(imageryMode === 'online' ? 'gisOnlineLoading' : 'gisSatelliteLoading')}</p>}
      {basemap === 'unavailable' && <p className="gis-imagery-status" role="alert">{t(imageryMode === 'online' ? 'gisOnlineUnavailable' : 'gisSatelliteUnavailable')}{' '}
        <button type="button" disabled={mapUnavailable} onClick={() => switchBasemap.current?.(imageryMode)}>{t('gisSatelliteRetry')}</button>
        {landing && <button type="button" disabled={mapUnavailable}
          onClick={() => switchBasemap.current?.('standard')}>{t('gisRestoreStandard')}</button>}</p>}
      {basemap === 'partial' && <p className="gis-imagery-status" role="alert">{t(imageryMode === 'online' ? 'gisOnlinePartial' : 'gisSatellitePartial')}{' '}
        {imageryMode === 'online' && <button type="button" disabled={mapUnavailable}
          onClick={() => switchBasemap.current?.('online')}>{t('gisSatelliteRetry')}</button>}{' '}
        <button type="button" disabled={mapUnavailable} onClick={() => switchBasemap.current?.('standard')}>{t('gisRestoreStandard')}</button></p>}
    </>
  );


  const recoveryMessage = rendererError ? t('gisRendererError') : basemapError ? t('gisBasemapError') :
    basemap === 'loading' ? t(imageryMode === 'online' ? 'gisOnlineLoading' : 'gisSatelliteLoading') :
    basemap === 'unavailable' ? t(imageryMode === 'online' ? 'gisOnlineUnavailable' : 'gisSatelliteUnavailable') :
    basemap === 'partial' ? t(imageryMode === 'online' ? 'gisOnlinePartial' : 'gisSatellitePartial') :
    mapRegionInvalid ? t('gisRegionFallback') : '';
  const controls = (
      <div className="gis-controls">
        <button type="button" className={landing ? 'company-camera-control' : undefined} aria-label={t('gisZoomIn')}
          disabled={!ready || rendererError} onClick={() => { if (landing) onLandingDismiss?.(); mapRef.current?.zoomIn({ duration: 0 }); }}>
          {landing ? <Add fontSize="small" aria-hidden="true" /> : t('gisZoomIn')}</button>
        <button type="button" className={landing ? 'company-camera-control' : undefined} aria-label={t('gisZoomOut')}
          disabled={!ready || rendererError} onClick={() => { if (landing) onLandingDismiss?.(); mapRef.current?.zoomOut({ duration: 0 }); }}>
          {landing ? <Remove fontSize="small" aria-hidden="true" /> : t('gisZoomOut')}</button>
        <button type="button" className={landing ? 'company-camera-control' : undefined}
          aria-label={t(landing ? 'sharedMapFit' : company ? 'companyFitRoutes' : 'gisFitSystem')} disabled={mapUnavailable || (!showPipelines && !showFacilities)}
          onClick={() => { if (landing) onLandingDismiss?.(); fitPositions.current?.(visiblePositions(route, facilities, visibility)); }}>
          {landing ? <FitScreen fontSize="small" aria-hidden="true" /> : t(company ? 'companyFitRoutes' : 'gisFitSystem')}</button>
        {landing && landingControls}
        {landing && (landingBasemapAvailable || rendererError || basemapError || mapRegionInvalid) && <CompanyMapBasemap t={t} disabled={mapUnavailable || !landingBasemapAvailable}
          feedbackId={recoveryMessage && landingPanel !== 'basemap' ? recoveryId : undefined}
          feedback={<>{landingBasemapAvailable && imageryStatus}{mapError}{mapRegionInvalid && <p>{t('gisRegionFallback')}</p>}</>}
          active={satelliteActive ? imageryMode : 'standard'} pending={basemap === 'loading' ? imageryMode : undefined}
          open={landingPanel === 'basemap'} onToggle={() => onLandingPanelToggle?.('basemap')} onClose={() => onLandingDismiss?.()}
          onChoose={mode => switchBasemap.current?.(mode)} />}
        {landing && landingSearch?.(key => {
          const positions = key.startsWith('pipeline:') ? route.features
            .filter(feature => 'pipeline:' + feature.properties.pipelineId === key)
            .flatMap(feature => regionalLinePositions(feature.geometry.coordinates))
            : facilities.filter(facility => facility.id === key).map(facility => facility.coordinates);
          if (!mapUnavailable && positions.length) fitPositions.current?.(positions);
        }, !mapUnavailable)}
        {!landing && <button type="button" disabled={mapUnavailable || !showPipelines || !selectedFit.length}
          onClick={() => fitPositions.current?.(selectedFit)}>
          {t('gisFit')}
        </button>}
      </div>
  );
  const mapHost = <div ref={host} className="gis-map" data-hidden-layers={hiddenLayers} dir="ltr" role="region"
    aria-label={t(landing ? 'sharedMapCanvas' : route.features.length ? 'gisView' : 'gisFacilityView')} hidden={rendererError} />;

  if (landing) return (
    <>
      <div className="company-map-frame">
        {mapHost}
        {controls}
        <small className="company-map-attribution">{attribution}</small>
      </div>
      {children}
      {recoveryMessage && landingPanel !== 'basemap' && (landingBasemapAvailable || rendererError || basemapError || mapRegionInvalid) &&
        <div id={recoveryId} className="sr-only" role={basemap === 'loading' && !rendererError && !basemapError ? 'status' : 'alert'}>{recoveryMessage}</div>}
    </>
  );

  return (
    <>
      {controls}
      {mapRegionInvalid && <small>{t('gisRegionFallback')}</small>}
      {selected && !selectedFit.length && <small>{t('gisSelectedFitUnavailable')}</small>}
      {mapHost}
      <p className="network-reference">{attribution}</p>
      <details className="gis-settings">
        <summary>{t('gisMapSettings')}</summary>
        <fieldset className="gis-basemap" disabled={mapUnavailable}>
          <legend>{t('gisBasemap')}</legend>
          <button type="button" aria-pressed={!satelliteActive} onClick={() => switchBasemap.current?.('standard')}>{t('gisStandard')}</button>
          <button type="button" aria-pressed={satelliteActive && imageryMode === 'local'}
            disabled={imageryMode === 'local' && (basemap === 'loading' || basemap === 'unavailable')}
            onClick={() => { if (!satelliteActive || imageryMode !== 'local') switchBasemap.current?.('local'); }}>{t('gisSatelliteLocal')}</button>
          <button type="button" aria-pressed={satelliteActive && imageryMode === 'online'}
            onClick={() => { if (!satelliteActive || imageryMode !== 'online') setConfirmOnline(true); }}>{t('gisSatelliteOnline')}</button>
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
              <li><span className="gis-facility-symbol" aria-hidden="true"><FacilitySymbol reference={legendReference('station')} fallback={null}/></span>{t('stations')}</li>
            )}
            {showTerminals && (
              <li><span className="gis-facility-symbol gis-facility-terminal" aria-hidden="true"><FacilitySymbol reference={legendReference('terminal')} fallback={null}/></span>{t('terminals')}</li>
            )}
          </ul>
        )}
      </details>
      {confirmOnline && (
        <div className="gis-imagery-notice">
          <p role="status">{t('gisOnlineNotice')}</p>
          <button type="button" disabled={mapUnavailable} onClick={() => switchBasemap.current?.('online')}>{t('gisOnlineActivate')}</button>
          <button type="button" onClick={() => setConfirmOnline(false)}>{t('gisOnlineCancel')}</button>
        </div>
      )}
      {imageryStatus}
      {mapError}
      <SymbolCatalogFeedback t={t} refs={facilities.map(f => f.graphicalSymbolRef)} />
    </>
  );
}

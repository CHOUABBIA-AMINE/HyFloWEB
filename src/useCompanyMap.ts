import { useEffect, useState } from 'react';

import { IdentityApiError, type AccountProfile } from './identityApi';
import type { FacilityMarker, RouteLines } from './NetworkGisMap';
import { geographicRouteLines, routeReference } from './NetworkMap';
import { inMapRegion, regionalLinePositions } from './regionalMapCamera';
import type { Language } from './i18n';
import { decodeMapFacilities, decodeMapGeometry, decodeMapInventory, decodeMapPipelines, decodeMapPlaces } from './workspaceApi';

type Read = (path: string, signal: AbortSignal) => Promise<unknown>;
type Page<T> = { items: T[]; nextAfterId: string | null };
type MapData = {
  inventory: ReturnType<typeof decodeMapInventory> | null;
  features: RouteLines['features'];
  facilities: FacilityMarker[];
  pipelines: ReturnType<typeof decodeMapPipelines>['items'];
  assets: ReturnType<typeof decodeMapFacilities>['items'];
  places: ReturnType<typeof decodeMapPlaces>['items'];
  placeStatus: 'ready' | 'unavailable' | 'partial' | 'limited';
  denied?: boolean;
  partial: boolean;
  limited: boolean;
  missing: boolean;
  unavailable: boolean;
};

const mapBase = '/network/map';
const maxPages = 20;
const maxPlacePages = 80;
const workers = 4;
const pointLimit = 20_000;

async function loadPages<T>(
  path: string,
  request: (path: string) => Promise<unknown>,
  decode: (value: unknown, cursor: string | null) => Page<T>,
  language?: Language,
  pageLimit: number | null = maxPages,
) {
  const items: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; pageLimit === null || page < pageLimit; page++) {
    try {
      const params = new URLSearchParams();
      if (cursor !== null) params.set('afterId', cursor);
      if (language) params.set('language', language);
      const suffix = params.size ? '?' + params : '';
      const result = decode(await request(path + suffix), cursor);
      items.push(...result.items);
      cursor = result.nextAfterId;
      if (cursor === null) return { items, limited: false, failed: false };
    } catch {
      return { items, limited: false, failed: true };
    }
  }
  return { items, limited: true, failed: false };
}

export function useCompanyMap(read: Read | undefined, profile: AccountProfile, language: Language) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ profile: AccountProfile; language: Language; attempt: number; data: MapData }>();

  useEffect(() => {
    if (!read) return;
    const controller = new AbortController();
    const { signal } = controller;
    const finish = (data: MapData) => setResult({ profile, language, attempt, data });
    const unavailable: MapData = {
      inventory: null, features: [], facilities: [], pipelines: [], assets: [], places: [], placeStatus: 'unavailable', partial: false, limited: false, missing: false, unavailable: true, denied: true,
    };
    const request = async (path: string) => {
      signal.throwIfAborted();
      try {
        const value = await read(path, signal);
        signal.throwIfAborted();
        return value;
      } catch (error) {
        if (!signal.aborted && error instanceof IdentityApiError && [401, 403].includes(error.status)) {
          controller.abort();
          finish(unavailable);
        }
        throw error;
      }
    };

    async function load() {
      const [pipelines, assets, places, inventory] = await Promise.all([
        loadPages(mapBase + '/pipelines', request, decodeMapPipelines),
        loadPages(mapBase + '/facilities', request, decodeMapFacilities, language, null),
        loadPages(mapBase + '/places', request, decodeMapPlaces, language, maxPlacePages),
        request(mapBase + '/inventory').then(decodeMapInventory).catch(() => null),
      ]);
      if (signal.aborted) return;
      const metadata = new Map<string | null, string>();
      const inconsistent = new Set<string | null>();
      for (const row of assets.items) {
        const value = JSON.stringify([row.facilityTypeLabel, row.facilityCategory, row.station, row.markerKind]);
        if (metadata.has(row.facilityTypeCode) && metadata.get(row.facilityTypeCode) !== value) inconsistent.add(row.facilityTypeCode);
        metadata.set(row.facilityTypeCode, value);
      }
      const validAssets = assets.items.filter(row => !inconsistent.has(row.facilityTypeCode));
      const facilities: FacilityMarker[] = [];
      for (const { assetId, code, label, location, ...classification } of validAssets) {
        if (!location) continue;
        const coordinates: [number, number] = [location.longitudeDeg, location.latitudeDeg];
        if (inMapRegion(coordinates)) facilities.push({ id: assetId, code, label, kind: 'facility', coordinates, classification, graphicalSymbolRef: classification.graphicalSymbolRef });
      }
      const features: RouteLines['features'] = [];
      let pointCount = 0;
      let partial = pipelines.failed || assets.failed || inconsistent.size > 0;
      let limited = pipelines.limited || assets.limited;
      let missing = validAssets.length > facilities.length;

      for (let start = 0; start < pipelines.items.length && !signal.aborted; start += workers) {
        if (pointCount >= pointLimit) {
          limited = true;
          break;
        }
        const batch = await Promise.allSettled(pipelines.items.slice(start, start + workers).map(async pipeline => {
          const raw = await request(mapBase + '/pipelines/' + pipeline.pipelineId + '/geometry');
          const route = { ...decodeMapGeometry(raw, pipeline.pipelineId), pipeline };
          if (routeReference(route) === 'unsupported') return [];
          const lines = geographicRouteLines(route);
          return lines?.features.filter(line => regionalLinePositions(line.geometry.coordinates).length > 0)
            .map((line, index) => ({
              ...line,
              id: pipeline.pipelineId + ':' + line.id,
              properties: { ...line.properties, code: pipeline.code, productCode: pipeline.productCode, pipelineTypeCode: pipeline.pipelineTypeCode, operationalStatusCode: pipeline.operationalStatusCode, routeLabel: pipeline.label,
                ...(index === 0 ? { label: pipeline.label } : {}) },
            })) ?? [];
        }));
        if (signal.aborted) return;
        for (const item of batch) {
          if (item.status === 'rejected') {
            partial = true;
            continue;
          }
          if (!item.value.length) {
            missing = true;
            continue;
          }
          const points = item.value.reduce((total, line) => total + line.geometry.coordinates.length, 0);
          if (pointCount + points > pointLimit) {
            limited = true;
            continue;
          }
          features.push(...item.value);
          pointCount += points;
        }
      }
      if (!signal.aborted) finish({
        inventory, features, facilities, pipelines: pipelines.items, assets: validAssets, partial, limited, missing,
        places: places.items,
        placeStatus: places.failed ? (places.items.length ? 'partial' : 'unavailable') : places.limited ? 'limited' : 'ready',
        unavailable: pipelines.failed && assets.failed && !features.length && !facilities.length,
      });
    }
    void load();
    return () => controller.abort();
  }, [read, profile, language, attempt]);

  return {
    data: result?.profile === profile && result.language === language && result.attempt === attempt ? result.data : undefined,
    previouslyAvailable: result?.profile === profile && !result.data.unavailable,
    retry: () => setAttempt(current => current + 1),
  };
}

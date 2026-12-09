import { useEffect, useState } from 'react';

import { IdentityApiError, type AccountProfile } from './identityApi';
import type { FacilityMarker, RouteLines } from './NetworkGisMap';
import { geographicRouteLines, routeReference } from './NetworkMap';
import { inMapRegion, regionalLinePositions } from './regionalMapCamera';
import { decodeMapFacilities, decodeMapGeometry, decodeMapPipelines } from './workspaceApi';

type Read = (path: string, signal: AbortSignal) => Promise<unknown>;
type Page<T> = { items: T[]; nextAfterId: string | null };
type MapData = {
  features: RouteLines['features'];
  facilities: FacilityMarker[];
  pipelines: ReturnType<typeof decodeMapPipelines>['items'];
  assets: ReturnType<typeof decodeMapFacilities>['items'];
  denied?: boolean;
  partial: boolean;
  limited: boolean;
  missing: boolean;
  unavailable: boolean;
};

const mapBase = '/network/map';
const maxPages = 20;
const workers = 4;
const pointLimit = 20_000;

async function loadPages<T>(
  path: string,
  request: (path: string) => Promise<unknown>,
  decode: (value: unknown, cursor: string | null) => Page<T>,
) {
  const items: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    try {
      const suffix = cursor === null ? '' : '?' + new URLSearchParams({ afterId: cursor });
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

export function useCompanyMap(read: Read | undefined, profile: AccountProfile) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ profile: AccountProfile; attempt: number; data: MapData }>();

  useEffect(() => {
    if (!read) return;
    const controller = new AbortController();
    const { signal } = controller;
    const finish = (data: MapData) => setResult({ profile, attempt, data });
    const unavailable: MapData = {
      features: [], facilities: [], pipelines: [], assets: [], partial: false, limited: false, missing: false, unavailable: true, denied: true,
    };
    const request = async (path: string) => {
      signal.throwIfAborted();
      try {
        return await read(path, signal);
      } catch (error) {
        if (!signal.aborted && error instanceof IdentityApiError && [401, 403].includes(error.status)) {
          controller.abort();
          finish(unavailable);
        }
        throw error;
      }
    };

    async function load() {
      const [pipelines, assets] = await Promise.all([
        loadPages(mapBase + '/pipelines', request, decodeMapPipelines),
        loadPages(mapBase + '/facilities', request, decodeMapFacilities),
      ]);
      if (signal.aborted) return;
      const facilities: FacilityMarker[] = [];
      for (const { assetId, code, label, location, facilityTypeCode, productCodes } of assets.items) {
        if (!location) continue;
        const coordinates: [number, number] = [location.longitudeDeg, location.latitudeDeg];
        if (inMapRegion(coordinates)) facilities.push({ id: assetId, code, label, kind: 'facility', coordinates, classification: { facilityTypeCode, productCodes } });
      }
      const features: RouteLines['features'] = [];
      let pointCount = 0;
      let partial = pipelines.failed || assets.failed;
      let limited = pipelines.limited || assets.limited;
      let missing = assets.items.length > facilities.length;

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
        features, facilities, pipelines: pipelines.items, assets: assets.items, partial, limited, missing,
        unavailable: pipelines.failed && assets.failed && !features.length && !facilities.length,
      });
    }
    void load();
    return () => controller.abort();
  }, [read, profile, attempt]);

  return {
    data: result?.profile === profile && result.attempt === attempt ? result.data : undefined,
    retry: () => setAttempt(current => current + 1),
  };
}

import { useMemo, useState } from 'react';

import type { Translate } from './i18n';
import { NetworkGisMap, type FacilityMarker, type RouteLines } from './NetworkGisMap';
import { geographicRouteLines, routeReference } from './NetworkMap';
import type { NetworkAsset, RouteGeometry } from './workspaceApi';

const renderPointLimit = 20_000;

export function NetworkSystemMap({ routes, assets, assetLink, selected, onSelect, eligible, failed, pending,
  listIncomplete, facilityIncomplete, t }: {
  routes: RouteGeometry[];
  assets: NetworkAsset[];
  assetLink: (id: string) => string;
  selected?: string;
  onSelect?: (id: string) => void;
  eligible: number;
  failed: number;
  pending: number;
  listIncomplete: boolean;
  facilityIncomplete: boolean;
  t: Translate;
}) {
  const [preview, setPreview] = useState(false);
  const markers = useMemo(() => {
    const result: FacilityMarker[] = [];
    for (const asset of assets) {
      const { facilityTypeCode, location } = asset;
      if (facilityTypeCode !== 'STATION' && facilityTypeCode !== 'TERMINAL') continue;
      if (!location || Math.abs(location.latitudeDeg) > 85.05112878) continue;
      result.push({
        id: asset.assetId, href: assetLink(asset.assetId), label: asset.label,
        kind: facilityTypeCode === 'STATION' ? 'station' : 'terminal',
        coordinates: [location.longitudeDeg, location.latitudeDeg],
      });
    }
    return result;
  }, [assets, assetLink]);
  const { lines, hasUnknown, displayed, unavailable, unreferenced, budget } = useMemo(() => {
    const features: RouteLines['features'] = [];
    let pointCount = 0, displayed = 0, unavailable = 0, unreferenced = 0, budget = 0;
    let hasUnknown = false;
    for (const route of routes) {
      const reference = routeReference(route);
      const lines = reference === 'unsupported' ? null : geographicRouteLines(route);
      if (!lines) { unavailable++; continue; }
      if (reference === 'unknown') {
        hasUnknown = true;
        if (!preview) { unreferenced++; continue; }
      }
      const size = lines.features.reduce((sum, feature) => sum + feature.geometry.coordinates.length, 0);
      if (pointCount + size > renderPointLimit) { budget++; continue; }
      pointCount += size;
      displayed++;
      features.push(...lines.features.map((feature, index) => ({
        ...feature, id: route.pipeline.pipelineId + ':' + feature.id,
        properties: { ...feature.properties, ...(index === 0 ? { label: route.pipeline.label } : {}) },
      })));
    }
    const lines: RouteLines = { type: 'FeatureCollection', features };
    return { lines, hasUnknown, displayed, unavailable, unreferenced, budget };
  }, [routes, preview]);

  const hasMap = lines.features.length > 0 || markers.length > 0;
  const eligibleFacilities = assets.filter(asset => ['STATION', 'TERMINAL'].includes(asset.facilityTypeCode)).length;
  if (!eligible && !eligibleFacilities && !hasMap) return null;
  return (
    <section className="panel system-map" aria-label={t('gisSystemMap')}>
      {hasUnknown && <div className="gis-reference">
        <p>{t(preview ? 'gisPreviewWarning' : 'gisUnknownReference')}</p>
        <button type="button" onClick={() => setPreview(!preview)}>{t(preview ? 'gisReset' : 'gisPreview')}</button>
      </div>}
      {eligible > 0 && <div className="gis-coverage" aria-label={t('gisSystemMap')}>
        <p>{t(listIncomplete ? 'gisDiscovered' : 'gisEligible')}: {eligible} · {t('gisDisplayed')}: {displayed} · {t('gisOmitted')}: {Math.max(0, eligible - displayed)}</p>
        <p>{t('gisPending')}: {pending} · {t('gisFailed')}: {failed} · {t('gisUnavailableRoutes')}: {unavailable} · {t('gisUnreferenced')}: {unreferenced} · {t('gisBudget')}: {budget}</p>
        {(unavailable > 0 || unreferenced > 0 || budget > 0) && <p>{t('gisSystemCoverage')}</p>}
      </div>}
      {eligibleFacilities > 0 && <p className="gis-coverage">{t('gisFacilities')}: {markers.length}/{eligibleFacilities}
        {facilityIncomplete ? ' · ' + t('gisFacilityPartial') : ''}</p>}
      {hasMap ? <NetworkGisMap route={lines} facilities={markers} selected={selected} onSelect={onSelect} t={t} />
        : <p>{t('gisNoGeographicFeatures')}</p>}
    </section>
  );
}

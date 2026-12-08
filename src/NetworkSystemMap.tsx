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
  const omitted = Math.max(0, eligible - displayed);
  const approximate = lines.features.some(feature => feature.properties.approximate);
  const coverage = displayed > 0 && (omitted > 0 || listIncomplete)
    ? t(listIncomplete ? 'gisLoadedCoverage' : 'gisRouteCoverage')
      .replace('{shown}', String(displayed)).replace('{total}', String(eligible))
    : '';
  const status = [
    coverage,
    pending > 0 ? t('gisLoadingRoutes') : '',
    eligible > 0 && displayed === 0 && pending === 0 ? t('gisNoRoutesShown') : '',
    unreferenced > 0 ? t(unreferenced === 1 ? 'gisCanPreviewOne' : 'gisCanPreviewRoutes')
      .replace('{count}', String(unreferenced)) : '',
    approximate ? t('gisApproximateVisible') : '',
    eligible === 0 && !hasMap ? t('gisNoFacilityLocations') : '',
  ].filter(Boolean).join(' ');
  const reasons = [
    [t('gisPending'), pending],
    [t('gisFailed'), failed],
    [t('gisUnavailableRoutes'), unavailable],
    [t('gisUnreferenced'), unreferenced],
    [t('gisBudget'), budget],
  ] as const;
  const eligibleFacilities = assets.filter(asset => ['STATION', 'TERMINAL'].includes(asset.facilityTypeCode)).length;
  if (!eligible && !eligibleFacilities && !hasMap) return null;
  return (
    <section className="panel system-map" aria-label={t('gisSystemMap')}>
      {(status || hasUnknown) && <div className="gis-reference gis-map-status">
        <p role="status">{status}</p>
        {hasUnknown && <button type="button" onClick={() => setPreview(!preview)}>
          {t(preview ? 'gisReset' : 'gisPreview')}
        </button>}
      </div>}
      <details className="gis-map-details">
        <summary>{t('gisMapDetails')}</summary>
        {eligible > 0 && <ul>
          <li>{t(listIncomplete ? 'gisDiscovered' : 'gisEligible')}: {eligible}</li>
          <li>{t('gisDisplayed')}: {displayed}</li>
          {omitted > 0 && <li>{t('gisOmitted')}: {omitted}</li>}
          {reasons.filter(([, count]) => count > 0).map(([label, count]) => (
            <li key={label}>{label}: {count}</li>
          ))}
        </ul>}
        {eligibleFacilities > 0 && <p>{t('gisFacilities')}: {markers.length}/{eligibleFacilities}
          {facilityIncomplete ? ' · ' + t('gisFacilityPartial') : ''}</p>}
        {hasUnknown && <p>{t('gisPreviewWarning')}</p>}
      </details>
      {hasMap && <NetworkGisMap route={lines} facilities={markers} selected={selected} onSelect={onSelect} t={t} />}
    </section>
  );
}

import { useMemo } from 'react';

import type { Translate } from './i18n';
import { NetworkGisMap, type FacilityMarker, type RouteLines } from './NetworkGisMap';
import { geographicRouteLines, routeReference } from './NetworkMap';
import { inMapRegion, regionalLinePositions } from './regionalMapCamera';
import type { NetworkAsset, RouteGeometry } from './workspaceApi';

const renderPointLimit = 20_000;

export function NetworkSystemMap({ routes, assets, assetLink, selected, selectedFacility, onInspectFacility, onSelect, eligible, failed, pending,
  listIncomplete, facilityIncomplete, company = false, t }: {
  company?: boolean;
  routes: RouteGeometry[];
  assets: NetworkAsset[];
  assetLink: (id: string) => string;
  selected?: string;
  selectedFacility?: string;
  onInspectFacility?: (href: string, id: string) => void;
  onSelect?: (id: string) => void;
  eligible: number;
  failed: number;
  pending: number;
  listIncomplete: boolean;
  facilityIncomplete: boolean;
  t: Translate;
}) {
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
  const { lines, displayed, unavailable, budget, outside, partialRegion } = useMemo(() => {
    const features: RouteLines['features'] = [];
    let pointCount = 0, displayed = 0, unavailable = 0, budget = 0, outside = 0, partialRegion = 0;
    for (const route of routes) {
      const reference = routeReference(route);
      const lines = reference === 'unsupported' ? null : geographicRouteLines(route);
      if (!lines) { unavailable++; continue; }
      const firstInRegion = lines.features.findIndex(({ geometry }) => regionalLinePositions(geometry.coordinates).length > 0);
      if (firstInRegion < 0) { outside++; continue; }
      const size = lines.features.reduce((sum, feature) => sum + feature.geometry.coordinates.length, 0);
      if (pointCount + size > renderPointLimit) { budget++; continue; }
      pointCount += size;
      displayed++;
      if (!lines.features.every(({ geometry }) => geometry.coordinates.every(inMapRegion))) partialRegion++;
      features.push(...lines.features.map((feature, index) => ({
        ...feature, id: route.pipeline.pipelineId + ':' + feature.id,
        properties: { ...feature.properties, ...(index === firstInRegion ? { label: route.pipeline.label } : {}) },
      })));
    }
    const lines: RouteLines = { type: 'FeatureCollection', features };
    return { lines, displayed, unavailable, budget, outside, partialRegion };
  }, [routes]);

  const regionalMarkers = useMemo(() => markers.filter(({ coordinates }) => inMapRegion(coordinates)), [markers]);
  const hasMap = lines.features.length > 0 || markers.length > 0 || outside > 0;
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
    approximate ? t('gisApproximateVisible') : '',
    eligible === 0 && !hasMap ? t('gisNoFacilityLocations') : '',
  ].filter(Boolean).join(' ');
  const reasons = [
    [t('gisPending'), pending],
    [t('gisFailed'), failed],
    [t('gisUnavailableRoutes'), unavailable],
    [t('gisBudget'), budget],
    [t('gisOutsideCameraRegion'), outside],
    [t('gisPartlyInsideCameraRegion'), partialRegion],
    [t('gisFacilitiesOutsideCameraRegion'), markers.length - regionalMarkers.length],
  ] as const;
  const eligibleFacilities = assets.filter(asset => ['STATION', 'TERMINAL'].includes(asset.facilityTypeCode)).length;
  if (!eligible && !eligibleFacilities && !hasMap) return null;
  return (
    <section className="panel system-map" aria-label={t(company ? 'companyRouteMap' : 'gisSystemMap')}>
      {status && <div className="gis-reference gis-map-status">
        <p role="status">{status}</p>
      </div>}
      <details className="gis-map-details">
        <summary>{t('gisMapDetails')}</summary>
        {eligible > 0 && <ul>
          <li>{t(listIncomplete ? 'gisDiscovered' : 'gisEligible')}: {eligible}</li>
          <li>{t('gisDisplayed')}: {displayed}</li>
          {omitted > 0 && <li>{t('gisOmitted')}: {omitted}</li>}
        </ul>}
        {reasons.some(([, count]) => count > 0) && <ul>
          {reasons.filter(([, count]) => count > 0).map(([label, count]) => (
            <li key={label}>{label}: {count}</li>
          ))}
        </ul>}
        {eligibleFacilities > 0 && <p>{t('gisFacilities')}: {regionalMarkers.length}/{eligibleFacilities}
          {facilityIncomplete ? ' · ' + t('gisFacilityPartial') : ''}</p>}
        {approximate && <p>{t('gisApproximateReference')}</p>}
      </details>
      {hasMap && <NetworkGisMap company={company} route={lines} facilities={regionalMarkers} selected={selected} selectedFacility={selectedFacility} onInspectFacility={onInspectFacility} onSelect={onSelect} t={t} />}
    </section>
  );
}

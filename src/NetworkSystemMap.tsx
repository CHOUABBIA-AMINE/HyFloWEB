import { useMemo, useState } from 'react';

import type { Translate } from './i18n';
import { NetworkGisMap, type FacilityMarker, type RouteLines } from './NetworkGisMap';
import { geographicRouteLines, routeReference } from './NetworkMap';
import type { NetworkAsset, RouteGeometry } from './workspaceApi';

const renderPointLimit = 20_000;

export function NetworkSystemMap({ routes, assets, assetLink, selected, onSelect, t }: {
  routes: RouteGeometry[];
  assets: NetworkAsset[];
  assetLink: (id: string) => string;
  selected?: string;
  onSelect?: (id: string) => void;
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
  const { lines, hasUnknown, incomplete } = useMemo(() => {
    const features: RouteLines['features'] = [];
    let pointCount = 0;
    let hasUnknown = false;
    let incomplete = false;
    for (const route of routes) {
      const reference = routeReference(route);
      const lines = reference === 'unsupported' ? null : geographicRouteLines(route);
      if (!lines) {
        incomplete = true;
        continue;
      }
      if (reference === 'unknown') {
        hasUnknown = true;
        if (!preview) {
          incomplete = true;
          continue;
        }
      }
      const size = lines.features.reduce((sum, feature) => sum + feature.geometry.coordinates.length, 0);
      if (pointCount + size > renderPointLimit) {
        incomplete = true;
        continue;
      }
      pointCount += size;
      features.push(...lines.features.map((feature, index) => index === 0 ? {
        ...feature, properties: { ...feature.properties, label: route.pipeline.label },
      } : feature));
    }
    const lines: RouteLines = { type: 'FeatureCollection', features };
    return { lines, hasUnknown, incomplete };
  }, [routes, preview]);

  const hasMap = lines.features.length > 0 || markers.length > 0;
  if (!hasMap && !hasUnknown && !(incomplete && onSelect)) return null;

  return (
    <section className="panel system-map" aria-label={t('gisSystemMap')}>
      {hasUnknown && (
        <div className="gis-reference">
          <p>{t(preview ? 'gisPreviewWarning' : 'gisUnknownReference')}</p>
          <button type="button" onClick={() => setPreview(!preview)}>{t(preview ? 'gisReset' : 'gisPreview')}</button>
        </div>
      )}
      {incomplete && onSelect && <p>{t('gisSystemCoverage')}</p>}
      {hasMap && (
        <>
          <ul className="gis-legend" aria-label={t('gisLegend')}>
            {lines.features.length > 0 && (
              <li><span className="gis-legend-line" aria-hidden="true" />{t('gisPipeline')}</li>
            )}
            {markers.some((marker) => marker.kind === 'station') && (
              <li><span className="gis-facility-symbol" aria-hidden="true" />{t('stations')}</li>
            )}
            {markers.some((marker) => marker.kind === 'terminal') && (
              <li><span className="gis-facility-symbol gis-facility-terminal" aria-hidden="true" />{t('terminals')}</li>
            )}
          </ul>
          <NetworkGisMap route={lines} facilities={markers} selected={selected} onSelect={onSelect} t={t} />
        </>
      )}
    </section>
  );
}

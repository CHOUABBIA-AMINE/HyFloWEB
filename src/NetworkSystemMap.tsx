import { useMemo, useState } from 'react';

import type { Translate } from './i18n';
import { NetworkGisMap, type RouteLines } from './NetworkGisMap';
import { geographicRouteLines, routeReference } from './NetworkMap';
import type { RouteGeometry } from './workspaceApi';

const renderPointLimit = 20_000;

export function NetworkSystemMap({ routes, selected, onSelect, t }: {
  routes: RouteGeometry[];
  selected?: string;
  onSelect: (id: string) => void;
  t: Translate;
}) {
  const [preview, setPreview] = useState(false);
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
      features.push(...lines.features);
    }
    const lines: RouteLines = { type: 'FeatureCollection', features };
    return { lines, hasUnknown, incomplete };
  }, [routes, preview]);

  return (
    <section className="panel system-map" aria-label={t('gisSystemMap')}>
      {hasUnknown && (
        <div className="gis-reference">
          <p>{t(preview ? 'gisPreviewWarning' : 'gisUnknownReference')}</p>
          <button type="button" onClick={() => setPreview(!preview)}>{t(preview ? 'gisReset' : 'gisPreview')}</button>
        </div>
      )}
      {incomplete && <p>{t('gisSystemCoverage')}</p>}
      {lines.features.length > 0 && (
        <NetworkGisMap route={lines} selected={selected} onSelect={onSelect} t={t} />
      )}
    </section>
  );
}

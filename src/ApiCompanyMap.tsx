import { useEffect, useMemo, useState } from 'react';
import { useOutletContext } from 'react-router';

import { CompanyMapLayers } from './CompanyMapLayers';
import { facilityVisible, layerChoices, pipelineVisible, pipelineWidth, productColor } from './companyMapLayerRules';
import type { AccountProfile } from './identityApi';
import { NetworkGisMap, type RouteLines } from './NetworkGisMap';
import type { WorkspaceContext } from './Shell';
import { useCompanyMap } from './useCompanyMap';

export const companyMapPath = '/network/map';
const emptyExclusions: ReadonlySet<string> = new Set();

export function ApiCompanyMap({ profile }: { profile: AccountProfile }) {
  const { readWorkspace, t, language } = useOutletContext<WorkspaceContext>();
  const { data, retry } = useCompanyMap(readWorkspace, profile);
  const [filters, setFilters] = useState<{ profile: AccountProfile; excluded: ReadonlySet<string> }>();
  const excluded = filters?.profile === profile && !data?.denied ? filters.excluded : emptyExclusions;
  useEffect(() => {
    if (data?.denied) setFilters(undefined);
  }, [data?.denied]);
  const choices = useMemo(() => layerChoices(data?.pipelines ?? [], data?.assets ?? []), [data]);
  const route = useMemo<RouteLines>(() => ({
    type: 'FeatureCollection',
    features: (data?.features ?? []).filter(({ properties }) =>
      pipelineVisible({ pipelineTypeCode: properties.pipelineTypeCode ?? null, productCode: properties.productCode ?? null }, excluded))
      .map(feature => ({ ...feature, properties: { ...feature.properties,
        routeColor: productColor(feature.properties.productCode ?? null),
        routeWidth: pipelineWidth(feature.properties.pipelineTypeCode ?? null),
      } })),
  }), [data, excluded]);
  const facilities = useMemo(() => (data?.facilities ?? []).filter(facility =>
    facility.classification !== undefined && facilityVisible(facility.classification, excluded)), [data, excluded]);
  function toggle(key: string, selected: boolean) {
    setFilters(current => {
      const next = new Set(current?.profile === profile ? current.excluded : emptyExclusions);
      if (selected) next.delete(key);
      else next.add(key);
      return { profile, excluded: next };
    });
  }
  const hasFeatures = !!(data && (data.features.length || data.facilities.length));
  const hasVisible = !!(route.features.length || facilities.length);
  const status = !data ? t('sharedMapLoading')
    : data.unavailable ? t('sharedMapUnavailable')
    : [
      data.partial ? t('sharedMapPartial') : '',
      data.limited ? t('sharedMapLimited') : '',
      data.missing ? t('sharedMapMissing') : '',
      !hasFeatures && !data.missing && !data.partial && !data.limited ? t('sharedMapEmpty') : '',
      hasFeatures && !hasVisible ? t('mapFilteredEmpty') : '',
      route.features.some(feature => feature.properties.approximate) ? t('gisApproximateVisible') : '',
    ].filter(Boolean).join(' ');
  // A locale change closes the transient layers panel without resetting its parent-owned filters.
  return (
    <section className="company-map-landing" aria-label={t('sharedMapTitle')}>
      <h1 className="sr-only">{t('sharedMapTitle')}</h1>
      <NetworkGisMap route={route} facilities={facilities} landing t={t}
        landingBasemapAvailable={!!data && !data.unavailable}
        landingControls={data && !data.unavailable && <CompanyMapLayers key={language} choices={choices} excluded={excluded}
          onToggle={toggle} onReset={() => setFilters({ profile, excluded: emptyExclusions })} t={t} />}>
        {status && <div className="company-map-status" role="status">
          {status}
          {(data?.unavailable || data?.partial) && <button type="button" onClick={retry}>{t('gisRetry')}</button>}
        </div>}
      </NetworkGisMap>
    </section>
  );
}

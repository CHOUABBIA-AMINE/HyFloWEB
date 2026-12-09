import { useEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext } from 'react-router';

import { CompanyMapAssetSearch } from './CompanyMapAssetSearch';
import { useCompanyMapSelection, type MapCandidate } from './useCompanyMapSelection';
import { CompanyMapLayers } from './CompanyMapLayers';
import { facilityVisible, layerChoices, pipelineVisible, pipelineWidth, productColor, statusPattern, type MapToolbarPanel } from './companyMapLayerRules';
import type { AccountProfile } from './identityApi';
import { NetworkGisMap, type RouteLines } from './NetworkGisMap';
import type { WorkspaceContext } from './Shell';
import { useCompanyMap } from './useCompanyMap';

export const companyMapPath = '/network/map';
const emptyExclusions: ReadonlySet<string> = new Set();

export function ApiCompanyMap({ profile }: { profile: AccountProfile }) {
  const { readWorkspace, operatingScopes, t, language } = useOutletContext<WorkspaceContext>();
  const { data, retry } = useCompanyMap(readWorkspace, profile);
  const [filters, setFilters] = useState<{ profile: AccountProfile; excluded: ReadonlySet<string> }>();
  const excluded = filters?.profile === profile && !data?.denied ? filters.excluded : emptyExclusions;
  useEffect(() => {
    if (data?.denied) setFilters(undefined);
  }, [data?.denied]);
  const [panel, setPanel] = useState<MapToolbarPanel | null>(null);
  useEffect(() => { setPanel(null); }, [language, profile, data]);
  const choices = useMemo(() => layerChoices(data?.pipelines ?? [], data?.assets ?? []), [data]);
  const route = useMemo<RouteLines>(() => ({
    type: 'FeatureCollection',
    features: (data?.features ?? []).filter(({ properties }) =>
      pipelineVisible({ pipelineTypeCode: properties.pipelineTypeCode ?? null, productCode: properties.productCode ?? null }, excluded))
      .map(feature => ({ ...feature, properties: { ...feature.properties,
        routeColor: productColor(feature.properties.productCode ?? null),
        routeWidth: pipelineWidth(feature.properties.pipelineTypeCode ?? null),
        statusPattern: statusPattern(feature.properties.operationalStatusCode),
      } })),
  }), [data, excluded]);
  const facilities = useMemo(() => (data?.facilities ?? []).filter(facility =>
    facility.classification !== undefined && facilityVisible(facility.classification, excluded)), [data, excluded]);
  const candidates = useMemo<MapCandidate[]>(() => {
    if (!data || data.unavailable) return [];
    const routes = new Set(data.features.map(feature => feature.properties.pipelineId));
    const markers = new Set(data.facilities.map(facility => facility.id));
    return [
      ...data.pipelines.map(row => ({ key: 'pipeline:' + row.pipelineId, kind: 'pipeline' as const,
        id: row.pipelineId, code: row.code, label: row.label, filtered: !pipelineVisible(row, excluded),
        mapped: routes.has(row.pipelineId), unlocated: false })),
      ...data.assets.map(row => ({ key: row.assetId, kind: 'facility' as const,
        id: row.assetId, code: row.code, label: row.label, filtered: !facilityVisible(row, excluded),
        mapped: markers.has(row.assetId), unlocated: row.location === null })),
    ];
  }, [data, excluded]);
  const admission = useCompanyMapSelection(profile, data, candidates, readWorkspace, operatingScopes);
  const [hit, setHit] = useState<{ data: typeof data; excluded: ReadonlySet<string>; keys: string[] }>();
  const origin = useRef<HTMLElement | null>(null);
  const overlap = useMemo(() => hit?.data === data && hit?.excluded === excluded ? hit.keys : [], [hit, data, excluded]);
  function dismiss(restoreFocus = true) {
    setHit(undefined);
    if (restoreFocus && origin.current?.isConnected) origin.current.focus();
    origin.current = null;
  }
  function selectHits(keys: string[], source: HTMLElement) {
    setPanel(null);
    dismiss(false);
    const visible = candidates.filter(item => keys.includes(item.key) && item.mapped && !item.filtered);
    if (!visible.length) return;
    admission.cancel();
    if (visible.length === 1) {
      void admission.open(visible[0].key);
    } else {
      origin.current = source;
      setHit({ data, excluded, keys: visible.map(item => item.key) });
    }
  }
  function togglePanel(next: MapToolbarPanel) {
    const wasChoosing = overlap.length > 0;
    dismiss(false);
    setPanel(current => wasChoosing && next === 'search' ? null : current === next ? null : next);
  }
  function closePanel() { setPanel(null); dismiss(false); }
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
        onLandingHit={selectHits} landingPanel={panel} onLandingPanelToggle={togglePanel} onLandingDismiss={closePanel}
        landingSearch={(center, ready) => data && !data.unavailable && <CompanyMapAssetSearch key={`asset-search:${language}`}
          candidates={candidates} overlap={overlap} dismiss={dismiss} onOpen={key => void admission.open(key)}
          expanded={panel === 'search'} onToggle={() => togglePanel('search')} onClose={() => setPanel(null)}
          onCenter={center} ready={ready} t={t} />}
        landingControls={data && !data.unavailable && <CompanyMapLayers key={`layers:${language}`} choices={choices} excluded={excluded} open={panel === 'layers'}
          onTogglePanel={() => togglePanel('layers')} onClose={() => setPanel(null)}
          onToggle={toggle} onReset={() => setFilters({ profile, excluded: emptyExclusions })} t={t} />}>
        {admission.status && data && !data.unavailable && <div className="company-map-status"
          role={admission.status === 'mapAdmissionPending' ? 'status' : 'alert'}>{t(admission.status)}</div>}
        {status && <div className="company-map-status" role="status">
          {status}
          {(data?.unavailable || data?.partial) && <button type="button" onClick={retry}>{t('gisRetry')}</button>}
        </div>}
      </NetworkGisMap>
    </section>
  );
}

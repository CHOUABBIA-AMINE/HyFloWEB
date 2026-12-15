import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useOutletContext } from 'react-router';

import { CompanyMapAssetSearch } from './CompanyMapAssetSearch';
import { useCompanyMapSelection, type MapCandidate } from './useCompanyMapSelection';
import { CompanyMapLayers } from './CompanyMapLayers';
import { defaultGeographicLayers, type GeographicLayers, facilityVisible, layerChoices, pipelineVisible, pipelineWidth, productColor, statusPattern, type MapToolbarPanel } from './companyMapLayerRules';
import type { AccountProfile } from './identityApi';
import { NetworkGisMap, type LandingCamera, type RouteLines } from './NetworkGisMap';
import type { WorkspaceContext } from './Shell';
import { useCompanyMap } from './useCompanyMap';

export const companyMapPath = '/network/map';
const emptyExclusions: ReadonlySet<string> = new Set();
const inventoryKeys = ['pipelineSystems', 'pipelines', 'stations', 'pumpingStations', 'compressionStations'] as const;

export function ApiCompanyMap({ profile }: { profile: AccountProfile }) {
  const { readWorkspace, t, language, readMapPresentation, saveMapPresentation, clearMapPresentation } = useOutletContext<WorkspaceContext>();
  const { data, retry, previouslyAvailable } = useCompanyMap(readWorkspace, profile, language);
  const [restore, setRestore] = useState(() => readMapPresentation?.());
  const camera = useRef<LandingCamera | undefined>(undefined);
  const [filters, setFilters] = useState<{ profile: AccountProfile; excluded: ReadonlySet<string>; geographic: GeographicLayers }>();
  const [panel, setPanel] = useState<MapToolbarPanel | null>(null);
  const feedbackId = useId();
  const admissionId = useId();
  useEffect(() => { setPanel(null); }, [language, profile, data]);
  const choices = useMemo(() => layerChoices(data?.unavailable ? [] : data?.pipelines ?? [], data?.unavailable ? [] : data?.assets ?? []), [data]);
  const authorized = !!data && !data.unavailable;
  const localFilters = filters?.profile === profile && !data?.denied ? filters : undefined;
  const savedExclusions = useMemo(() => restore && authorized
    ? new Set(choices.filter(choice => restore.excluded.has(choice.key)).map(choice => choice.key)) : emptyExclusions,
  [restore, authorized, choices]);
  const excluded = localFilters?.excluded ?? savedExclusions;
  const geographic = localFilters?.geographic ?? (authorized ? restore?.geographic : undefined) ?? defaultGeographicLayers;
  useEffect(() => {
    if (data?.denied) {
      setFilters(undefined);
      setRestore(undefined);
      clearMapPresentation?.();
    }
  }, [data?.denied, clearMapPresentation]);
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
  const currentLayers = useRef({ excluded, geographic });
  currentLayers.current = { excluded, geographic };
  const admission = useCompanyMapSelection(profile, data, candidates, readWorkspace, language,
    () => saveMapPresentation?.({ camera: camera.current, ...currentLayers.current }),
    () => clearMapPresentation?.());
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
  function toggle(keys: readonly string[], selected: boolean) {
    setFilters(() => {
      const next = new Set(excluded);
      for (const key of keys) {
        if (selected) next.delete(key); else next.add(key);
      }
      return { profile, excluded: next, geographic };
    });
  }
  function toggleGeographic(key: keyof GeographicLayers, selected: boolean) {
    setFilters({ profile, excluded, geographic: { ...geographic, [key]: selected } });
  }
  const hasFeatures = !!(data && (data.features.length || data.facilities.length));
  const hasVisible = !!(route.features.length || facilities.length);
  const mapStatus = !data ? t('sharedMapLoading')
    : data.unavailable ? t('sharedMapUnavailable')
    : [
      data.placeStatus === 'unavailable' ? t('mapPlacesUnavailable') : data.placeStatus === 'partial' ? t('mapPlacesPartial') : data.placeStatus === 'limited' ? t('mapPlacesLimited') : '',
      data.partial ? t('sharedMapPartial') : '',
      data.limited ? t('sharedMapLimited') : '',
      data.missing ? t('sharedMapMissing') : '',
      !hasFeatures && !data.missing && !data.partial && !data.limited ? t('sharedMapEmpty') : '',
      hasFeatures && !hasVisible ? t('mapFilteredEmpty') : '',
    ].filter(Boolean).join(' ');
  const status = [mapStatus, data && !data.inventory && !data.denied ? t('mapInventoryUnavailable') : ''].filter(Boolean).join(' ');
  const inventory = data?.inventory;
  const number = new Intl.NumberFormat(language);
  const admissionMessage = authorized && admission.status ? t(admission.status) : undefined;
  const canRetry = !!data && (data.unavailable || !data.inventory || data.partial || data.placeStatus !== 'ready');
  // A locale change closes the transient panel without resetting its parent-owned filters.
  return (
    <section className="company-map-landing" aria-label={t('sharedMapTitle')} onKeyDown={event => {
      if (event.key !== 'Escape' || (!panel && !overlap.length)) return;
      event.preventDefault();
      if (overlap.length) { setPanel(null); dismiss(); return; }
      const trigger = event.currentTarget.querySelector<HTMLElement>(`[data-map-tool="${panel}"]`);
      closePanel();
      trigger?.focus();
    }}>
      <h1 className="sr-only">{t('sharedMapTitle')}</h1>
      <section className="company-map-inventory" aria-label={t('mapInventoryTitle')}>
        {inventory ? <>
          <p>{t('reportingDay')} · <time dateTime={inventory.asOfDate}>{new Intl.DateTimeFormat(language, {
            dateStyle: 'medium', timeZone: 'UTC',
          }).format(new Date(inventory.asOfDate))}</time></p>
          <dl>{inventoryKeys.map(key => <div key={key}><dt>{t(key)}</dt><dd>{number.format(inventory[key])}</dd></div>)}</dl>
        </> : <p>{t(data ? 'mapInventoryUnavailable' : 'mapInventoryLoading')}</p>}
      </section>
      <NetworkGisMap route={route} facilities={facilities} landing t={t}
        places={data?.places} geographic={geographic}
        restoreCamera={authorized ? restore?.camera : undefined}
        captureCamera={authorized ? value => { camera.current = value; } : undefined}
        landingBasemapAvailable={data ? !data.unavailable : previouslyAvailable}
        onLandingHit={selectHits} landingPanel={panel} onLandingPanelToggle={togglePanel} onLandingDismiss={closePanel}
        landingSearch={(center, ready) => data && !data.unavailable && <CompanyMapAssetSearch key={`asset-search:${language}`}
          candidates={candidates} overlap={overlap} dismiss={dismiss} onOpen={key => void admission.open(key)}
          expanded={panel === 'search'} onToggle={() => togglePanel('search')} onClose={() => setPanel(null)}
          onCenter={center} ready={ready} feedback={admissionMessage} feedbackId={admissionMessage ? admissionId : undefined} t={t} />}
        landingControls={<CompanyMapLayers key={`layers:${language}`} choices={choices} excluded={excluded} open={panel === 'filters'}
          legendOpen={panel === 'legend'} available={authorized} feedbackId={status ? feedbackId : undefined}
          feedback={status && <div className="company-control-feedback"><p>{status}</p>{canRetry && <button type="button" onClick={retry}>{t('gisRetry')}</button>}</div>}
          onTogglePanel={() => togglePanel('filters')} onToggleLegend={() => togglePanel('legend')} onClose={() => setPanel(null)}
          geographic={geographic} onGeographic={toggleGeographic}
          onToggle={toggle} onReset={() => setFilters({ profile, excluded: emptyExclusions, geographic: defaultGeographicLayers })} t={t} />}>
        {admissionMessage && <div id={admissionId} className="sr-only" role={admission.status === 'mapAdmissionPending' ? 'status' : 'alert'}>{admissionMessage}</div>}
        {status && <div id={feedbackId} className="sr-only" role="status">{status}</div>}
      </NetworkGisMap>
    </section>
  );
}

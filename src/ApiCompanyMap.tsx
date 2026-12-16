import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext } from 'react-router';

import { CompanyMapAssetSearch } from './CompanyMapAssetSearch';
import { useCompanyMapSelection, type MapCandidate } from './useCompanyMapSelection';
import { CompanyMapLayers } from './CompanyMapLayers';
import { defaultGeographicLayers, type GeographicLayers, facilityVisible, layerChoices, pipelineVisible, pipelineWidth, productColor, statusPattern, type MapToolbarPanel } from './companyMapLayerRules';
import type { AccountProfile } from './identityApi';
import { NetworkGisMap, type LandingCamera, type LandingCameraCommand, type RouteLines } from './NetworkGisMap';
import type { WorkspaceContext } from './Shell';
import { useCompanyMap } from './useCompanyMap';
import { SymbolCatalogFeedback, useFacilityCatalog } from './FacilitySymbol';
import { useCompanyMapFocus } from './useCompanyMapFocus';

export const companyMapPath = '/network/map';
const emptyExclusions: ReadonlySet<string> = new Set();
const inventoryKeys = ['pipelineSystems', 'pipelines', 'stations', 'pumpingStations', 'compressionStations'] as const;

export function ApiCompanyMap({ profile }: { profile: AccountProfile }) {
  const { readWorkspace, t, language, readMapPresentation, saveMapPresentation, clearMapPresentation } = useOutletContext<WorkspaceContext>();
  const { data: admittedData, retry, previouslyAvailable } = useCompanyMap(readWorkspace, profile, language);
  const [restore, setRestore] = useState(() => readMapPresentation?.());
  const camera = useRef<LandingCamera | undefined>(undefined);
  const [filters, setFilters] = useState<{ profile: AccountProfile; excluded: ReadonlySet<string>; geographic: GeographicLayers }>();
  const [panel, setPanel] = useState<MapToolbarPanel | null>(null);
  const feedbackId = useId();
  const admissionId = useId();
  const focusContext = useMemo(() => ({ profile, data: admittedData, read: readWorkspace, language }),
    [profile, admittedData, readWorkspace, language]);
  const focusKeys = useMemo(() => new Set(admittedData && !admittedData.unavailable
    ? [...admittedData.pipelines.map(row => 'pipeline:' + row.pipelineId), ...admittedData.assets.map(row => row.assetId)] : []), [admittedData]);
  const [deniedAdmission, setDeniedAdmission] = useState<typeof admittedData>();
  const preFocus = useRef<{ context: typeof focusContext; camera?: LandingCamera } | undefined>(undefined);
  const reloadCamera = useRef<{ profile: AccountProfile; read: typeof readWorkspace; language: typeof language; camera: LandingCamera } | undefined>(undefined);
  const [cameraCommand, setCameraCommand] = useState<{ context: typeof focusContext; command: LandingCameraCommand }>();
  useLayoutEffect(() => {
    preFocus.current = undefined;
    const saved = reloadCamera.current;
    const sameContext = saved && saved.profile === profile && saved.read === readWorkspace && saved.language === language;
    if (!sameContext || admittedData) reloadCamera.current = undefined;
    setCameraCommand(sameContext && admittedData && !admittedData.unavailable
      ? { context: focusContext, command: { kind: 'restore', camera: saved.camera } } : undefined);
  }, [focusContext, admittedData, profile, language, readWorkspace]);
  useLayoutEffect(() => {
    if (deniedAdmission && admittedData !== deniedAdmission) setDeniedAdmission(undefined);
  }, [admittedData, deniedAdmission]);
  useLayoutEffect(() => { camera.current = undefined; }, [profile, language, readWorkspace]);

  function restoreFocusCamera() {
    const preceding = preFocus.current;
    preFocus.current = undefined;
    setCameraCommand(preceding?.context === focusContext && preceding.camera
      ? { context: focusContext, command: { kind: 'restore', camera: preceding.camera } } : undefined);
  }
  const focus = useCompanyMapFocus(focusContext, focusKeys, () => {
    if (preFocus.current?.context !== focusContext) preFocus.current = { context: focusContext, camera: camera.current };
    setCameraCommand({ context: focusContext, command: { kind: 'fit' } });
  }, denied => {
    if (denied) {
      setDeniedAdmission(admittedData);
      reloadCamera.current = undefined;
      preFocus.current = undefined;
      setCameraCommand(undefined);
      camera.current = undefined;
      setFilters(undefined);
      setRestore(undefined);
      clearMapPresentation?.();
      setPanel(null);
    } else {
      restoreFocusCamera();
      setPanel('search');
    }
  });
  const focusDenied = focus.denied || (!!admittedData && deniedAdmission === admittedData);
  const data = focusDenied ? undefined : admittedData;
  const {clear: clearSymbols, reset: resetSymbols} = useFacilityCatalog();
  useLayoutEffect(() => { if (focusDenied || data?.denied) clearSymbols(); }, [focusDenied, data?.denied, clearSymbols]);
  const focused = focus.result;
  const linked = useMemo(() => new Set(focused?.facilityIds ?? []), [focused]);
  function clearFocus() {
    focus.clear();
    restoreFocusCamera();
    dismiss(false);
  }
  function retryMap() {
    const saved = preFocus.current;
    reloadCamera.current = !focusDenied && saved?.context === focusContext && saved.camera
      ? { profile, read: readWorkspace, language, camera: saved.camera } : undefined;
    focus.clear();
    setDeniedAdmission(undefined);
    preFocus.current = undefined;
    setCameraCommand(undefined);
    dismiss(false);
    resetSymbols();
    retry();
  }
  useEffect(() => { setPanel(focusDenied ? 'filters' : null); }, [language, profile, data, focusDenied]);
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
      focused ? focused.assetId === 'pipeline:' + properties.pipelineId :
        pipelineVisible({ pipelineTypeCode: properties.pipelineTypeCode ?? null, productCode: properties.productCode ?? null }, excluded))
      .map(feature => ({ ...feature, properties: { ...feature.properties,
        routeColor: productColor(feature.properties.productCode ?? null),
        routeWidth: pipelineWidth(feature.properties.pipelineTypeCode ?? null),
        statusPattern: statusPattern(feature.properties.operationalStatusCode),
      } })),
  }), [data, excluded, focused]);
  const facilities = useMemo(() => (data?.facilities ?? []).filter(facility =>
    focused ? linked.has(facility.id) : facility.classification !== undefined && facilityVisible(facility.classification, excluded)),
    [data, excluded, focused, linked]);
  const candidates = useMemo<MapCandidate[]>(() => {
    if (!data || data.unavailable) return [];
    const routes = new Set(data.features.map(feature => feature.properties.pipelineId));
    const markers = new Set(data.facilities.map(facility => facility.id));
    return [
      ...data.pipelines.map(row => ({ key: 'pipeline:' + row.pipelineId, kind: 'pipeline' as const,
        id: row.pipelineId, code: row.code, label: row.label, filtered: focused ? focused.assetId !== 'pipeline:' + row.pipelineId : !pipelineVisible(row, excluded),
        mapped: routes.has(row.pipelineId), unlocated: false })),
      ...data.assets.map(row => ({ key: row.assetId, kind: 'facility' as const,
        id: row.assetId, code: row.code, label: row.label, filtered: focused ? !linked.has(row.assetId) : !facilityVisible(row, excluded),
        mapped: markers.has(row.assetId), unlocated: row.location === null })),
    ];
  }, [data, excluded, focused, linked]);
  const currentLayers = useRef({ excluded, geographic });
  currentLayers.current = { excluded, geographic };
  const admission = useCompanyMapSelection(profile, data, candidates, readWorkspace, language,
    () => {
      const saved = preFocus.current;
      const preceding = saved?.context === focusContext ? saved.camera : undefined;
      const navigationCamera = focused ? (preceding && { ...preceding, basemap: camera.current?.basemap ?? preceding.basemap }) : camera.current;
      saveMapPresentation?.({ camera: navigationCamera, ...currentLayers.current });
    },
    () => clearMapPresentation?.());
  const [hit, setHit] = useState<{ data: typeof data; excluded: ReadonlySet<string>; keys: string[] }>();
  const origin = useRef<HTMLElement | null>(null);
  const overlap = useMemo(() => hit?.data === data && hit?.excluded === excluded ? hit.keys : [], [hit, data, excluded]);
  function dismiss(restoreFocus = true) {
    setHit(undefined);
    if (restoreFocus && origin.current?.isConnected) origin.current.focus();
    origin.current = null;
  }
  function openAsset(key: string) {
    focus.cancelPending();
    void admission.open(key);
  }
  function filterAsset(key: string) {
    dismiss(false);
    admission.cancel();
    void focus.select(key);
  }
  function selectHits(keys: string[], source: HTMLElement) {
    setPanel(null);
    dismiss(false);
    const visible = candidates.filter(item => keys.includes(item.key) && item.mapped && !item.filtered);
    if (!visible.length) return;
    admission.cancel();
    if (visible.length === 1) {
      openAsset(visible[0].key);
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
  const focusIncomplete = !!focused && !!data && (data.partial || data.limited ||
    (focused.assetId.startsWith('pipeline:') && !route.features.length) || facilities.length !== linked.size);
  const focusMessage = focus.status ? t(focus.status) : focused ? [
    t('mapFocusActive'),
    focused.assetId.startsWith('pipeline:') && !focused.facilityIds.length ? t('mapFocusEmptyLinks') : '',
    focusIncomplete ? t('mapFocusIncomplete') : '',
  ].filter(Boolean).join(' ') : undefined;
  const mapStatus = focusDenied ? t('mapFocusDenied') : !data ? t('sharedMapLoading')
    : data.unavailable ? t('sharedMapUnavailable')
    : [
      data.placeStatus === 'unavailable' ? t('mapPlacesUnavailable') : data.placeStatus === 'partial' ? t('mapPlacesPartial') : data.placeStatus === 'limited' ? t('mapPlacesLimited') : '',
      data.partial ? t('sharedMapPartial') : '',
      data.limited ? t('sharedMapLimited') : '',
      data.missing ? t('sharedMapMissing') : '',
      !hasFeatures && !data.missing && !data.partial && !data.limited ? t('sharedMapEmpty') : '',
      !focused && hasFeatures && !hasVisible ? t('mapFilteredEmpty') : '',
    ].filter(Boolean).join(' ');
  const status = [mapStatus, data && !data.inventory && !data.denied ? t('mapInventoryUnavailable') : ''].filter(Boolean).join(' ');
  const inventory = data?.inventory;
  const number = new Intl.NumberFormat(language);
  const admissionMessage = authorized && admission.status ? t(admission.status) : undefined;
  const canRetry = focusDenied || !!data && (data.unavailable || !data.inventory || data.partial || data.placeStatus !== 'ready');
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
        </> : <p>{t(data || focusDenied ? 'mapInventoryUnavailable' : 'mapInventoryLoading')}</p>}
      </section>
      <NetworkGisMap route={route} facilities={facilities} landing t={t}
        places={data?.places} geographic={geographic}
        restoreCamera={authorized ? restore?.camera : undefined}
        focusActive={!!focused}
        cameraCommand={authorized && cameraCommand?.context === focusContext ? cameraCommand.command : undefined}
        captureCamera={authorized ? value => { camera.current = value; } : undefined}
        landingBasemapAvailable={!focusDenied && (data ? !data.unavailable : previouslyAvailable)}
        onLandingHit={selectHits} landingPanel={panel} onLandingPanelToggle={togglePanel} onLandingDismiss={closePanel}
        landingSearch={(center, ready) => data && !data.unavailable && <CompanyMapAssetSearch key={`asset-search:${language}`}
          candidates={candidates} overlap={overlap} dismiss={dismiss} onOpen={openAsset}
          focusKey={focused?.assetId} pendingKey={focus.pendingKey} focusMessage={focusMessage}
          focusError={focus.status === 'mapFocusUnavailable'} onFilter={filterAsset} onClear={clearFocus}
          expanded={panel === 'search'} onToggle={() => togglePanel('search')} onClose={() => setPanel(null)}
          onCenter={center} ready={ready} feedback={admissionMessage} feedbackId={admissionMessage ? admissionId : undefined} t={t} />}
        landingControls={<CompanyMapLayers key={`layers:${language}`} choices={choices} excluded={excluded} open={panel === 'filters'}
          legendOpen={panel === 'legend'} available={authorized} feedbackId={status ? feedbackId : undefined}
          feedback={status && <div className="company-control-feedback"><p>{status}</p>{canRetry && <button type="button" onClick={retryMap}>{t('gisRetry')}</button>}</div>}
          onTogglePanel={() => togglePanel('filters')} onToggleLegend={() => togglePanel('legend')} onClose={() => setPanel(null)}
          geographic={geographic} onGeographic={toggleGeographic}
          onToggle={toggle} onReset={() => setFilters({ profile, excluded: emptyExclusions, geographic: defaultGeographicLayers })} t={t} />}>
        {authorized && <SymbolCatalogFeedback t={t} refs={data?.assets.map(row => row.graphicalSymbolRef) ?? []} />}
        {admissionMessage && <div id={admissionId} className="sr-only" role={admission.status === 'mapAdmissionPending' ? 'status' : 'alert'}>{admissionMessage}</div>}
        {status && <div id={feedbackId} className="sr-only" role="status">{status}</div>}
      </NetworkGisMap>
    </section>
  );
}

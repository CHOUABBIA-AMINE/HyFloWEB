import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';

import { IdentityApiError } from './identityApi';
import type { Translate } from './i18n';
import { NetworkElevationProfile, SystemElevationProfiles } from './NetworkElevationProfile';
import { geographicRouteLines, routeReference } from './NetworkMap';
import { NetworkSystemMap } from './NetworkSystemMap';
import { useScopedSystemGeometry } from './useScopedSystemGeometry';
import { NetworkSchematic } from './NetworkSchematic';
import { useScopedRead } from './useScopedRead';
import {
  appendAssetPage, decodeAssetDetail, decodeAssetPage, decodeSchematic, decodeInventory,
  appendPipelinePage, decodePipelinePage, decodeRouteGeometry,
  facilityId, scopedPath, type PublishedRevision, type RouteGeometry,
} from './workspaceApi';
import { InventoryRow, OperatingScopeStatus, useWorkspace } from './Workspaces';

function assetLink(id: string) {
  return '/network/assets/' + encodeURIComponent(id);
}

const pipelineIdentifier = /^[1-9][0-9]*$/;

function pipelineLink(id: string) {
  return '/network/pipelines/' + encodeURIComponent(id);
}

function networkHistory(state: unknown) {
  if (!state || typeof state !== 'object' || !('scopeId' in state) || typeof state.scopeId !== 'string') return undefined;
  return {
    scopeId: state.scopeId,
    pipelineId: 'pipelineId' in state && typeof state.pipelineId === 'string' && pipelineIdentifier.test(state.pipelineId) ? state.pipelineId : undefined,
    systemFilter: 'systemFilter' in state && typeof state.systemFilter === 'string'
      && /^pipeline-system:[1-9][0-9]{0,18}$/.test(state.systemFilter) ? state.systemFilter : undefined,
    facility: 'facility' in state && typeof state.facility === 'string' && facilityId.test(state.facility) ? state.facility : undefined,
    profileMode: 'profileMode' in state && (state.profileMode === 'system' || state.profileMode === 'pipeline') ? state.profileMode : undefined,
    fromSchematic: 'fromSchematic' in state && state.fromSchematic === true,
  };
}

function pipelineHistory(state: unknown) {
  const context = networkHistory(state);
  return context?.pipelineId ? context : undefined;
}

function WorkspacePage({ title, children, mapFirst = false }: { title: string; children: ReactNode; mapFirst?: boolean }) {
  const { operatingScopes } = useWorkspace();
  const selected = operatingScopes?.selected;
  return (
    <div className={mapFirst ? "page page-wide network-map-page" : "page"}>
      <header className="page-header">
        {selected && <p className="page-context"><bdi>{selected.label}</bdi></p>}
        <h1>{title}</h1>
      </header>
      {selected ? children : <OperatingScopeStatus />}
    </div>
  );
}

function ReadStatus({ result, t }: {
  result: Pick<ReturnType<typeof useScopedRead>, 'loading' | 'failure' | 'retry'>;
  t: Translate;
}) {
  if (result.failure) return (
    <div className="scope-actions">
      <p role="alert">{t(result.failure)}</p>
      <button type="button" className="secondary" onClick={result.retry}>{t('retryScopes')}</button>
    </div>
  );
  return result.loading ? <p role="status">{t('workspaceReadLoading')}</p> : null;
}

function RevisionReference({ revision }: { revision: PublishedRevision | null }) {
  const { t, language } = useWorkspace();
  if (!revision) return <p className="network-reference">{t('noSystemPublication')}</p>;
  const number = new Intl.NumberFormat(language).format(revision.revisionNumber);
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' })
    .format(new Date(revision.publishedAt));
  return (
    <p className="network-reference">
      {t('systemPublication')} <bdi>{number}</bdi> · <time dateTime={revision.publishedAt}>{date}</time>
    </p>
  );
}

// A generic protected-read denial cannot distinguish revoked company authority
// from hidden resource existence. Invalidate the whole company selection.
function useNetworkRead() {
  const { operatingScopes, readWorkspace } = useWorkspace();
  const scope = operatingScopes?.selectedId;
  const invalidate = operatingScopes?.invalidateCompany;
  const guarded = useCallback(async (path: string, signal: AbortSignal) => {
    try {
      if (!readWorkspace) throw new Error('Workspace unavailable');
      return await readWorkspace(path, signal);
    } catch (error) {
      if (!signal.aborted && scope?.startsWith('company:') && error instanceof IdentityApiError &&
          [401, 403].includes(error.status)) invalidate?.(scope);
      throw error;
    }
  }, [readWorkspace, scope, invalidate]);
  return readWorkspace ? guarded : undefined;
}

function ContextReferences({ contexts }: { contexts: NonNullable<RouteGeometry['systemContexts']> }) {
  return <>{contexts.map(context => <div key={context.scopeId}>
    <p className="network-reference"><bdi>{context.label}</bdi></p>
    <RevisionReference revision={context.latestPublishedRevision} />
  </div>)}</>;
}

export function ApiOverview() {
  const { operatingScopes, readWorkspace, language, t } = useWorkspace();
  const selected = operatingScopes?.selected;
  const companyDenied = selected?.kind === 'company' && !selected.overviewInventory;
  const scopeId = companyDenied ? undefined : selected?.scopeId;
  const inventory = useScopedRead(readWorkspace, scopeId, scopedPath('/overview/inventory', scopeId), decodeInventory);
  const invalidate = operatingScopes?.invalidateCompany;
  useEffect(() => {
    if (selected?.kind === 'company' && inventory.failure === 'workspaceReadDenied') invalidate?.(selected.scopeId);
  }, [selected, inventory.failure, invalidate]);
  return (
    <WorkspacePage title={t('overview')}>
      {companyDenied ? <p role="alert">{t('companyOverviewDenied')}</p> : <>
        <ReadStatus result={inventory} t={t} />
        {inventory.value && <InventoryRow counts={inventory.value} asOfDate={inventory.value.asOfDate} language={language} t={t} />}
      </>}
      {selected?.kind === 'company' && selected.network &&
        <p><Link to="/network?view=map">{t('companyOpenMap')}</Link></p>}
    </WorkspacePage>
  );
}

export function CompanyNetworkUnavailable() {
  const { operatingScopes, t } = useWorkspace();
  const selected = operatingScopes?.selected;
  return <WorkspacePage title={t('network')}>
    <p role="alert">
      {t(selected?.kind === 'company' && selected.network ? 'companySystemOnly' : 'companyNetworkDenied')}
    </p>
    <Link to="/administration">{t('scopeRegister')}</Link>
    {selected?.kind === 'company' && selected.overviewInventory && <p><Link to="/overview">{t('overview')}</Link></p>}
  </WorkspacePage>;
}

export function ApiNetwork() {
  const { t, operatingScopes } = useWorkspace();
  const location = useLocation();
  const view = new URLSearchParams(location.search).get('view');
  const history = networkHistory(location.state);
  const context = history?.scopeId === operatingScopes?.selectedId ? history : undefined;
  const company = operatingScopes?.selected?.kind === 'company';
  const routeView = view === 'elevation' ? 'elevation' : view === 'schematic' && !company ? undefined : 'map';
  return (
    <WorkspacePage title={t('topology')} mapFirst={routeView === 'map'}>
      <nav className="network-views" aria-label={t('networkViews')}>
        {!company && <Link className="secondary" to="/network?view=schematic" state={context} aria-current={!routeView ? 'page' : undefined}>{t('networkSchematic')}</Link>}
        <Link className="secondary" to="/network?view=map" state={context} aria-current={routeView === 'map' ? 'page' : undefined}>{t('networkMap')}</Link>
        {(!company || context?.pipelineId) && <Link className="secondary" to="/network?view=elevation" state={context} aria-current={view === 'elevation' ? 'page' : undefined}>{t('networkElevation')}</Link>}
        <Link className="secondary" to="/network/assets">{t('table')}</Link>
      </nav>
      {company && routeView === 'elevation' && !context?.pipelineId ? <p>{t('companyChoosePipeline')} <Link to="/network?view=map">{t('networkMap')}</Link></p> :
        routeView ? <ApiNetworkRoute key={operatingScopes?.selectedId} view={routeView} /> : <ApiNetworkSchematic key={operatingScopes?.selectedId} />}
    </WorkspacePage>
  );
}

function ApiNetworkRoute({ view }: { view: 'map' | 'elevation' }) {
  const [discovery, setDiscovery] = useState(0);
  return <NetworkRoute key={discovery} view={view} rediscover={() => setDiscovery(value => value + 1)} />;
}

function NetworkRoute({ view, rediscover }: { view: 'map' | 'elevation'; rediscover: () => void }) {
  const { operatingScopes, language, t } = useWorkspace();
  const readWorkspace = useNetworkRead();
  const scopeId = operatingScopes?.selectedId;
  const company = operatingScopes?.selected?.kind === 'company';
  const navigate = useNavigate();
  const rawHistory = networkHistory(useLocation().state);
  const history = rawHistory?.scopeId === scopeId ? rawHistory : undefined;
  const pipelineId = history?.pipelineId;
  const requestedFacility = history?.facility;
  const requestedFilter = company ? history?.systemFilter : undefined;
  const selectPipeline = useCallback((id: string) => {
    void navigate('/network?view=' + view, {
      replace: true, state: { scopeId, pipelineId: id, systemFilter: requestedFilter, facility: requestedFacility, profileMode: view === 'elevation' ? 'pipeline' : undefined }, preventScrollReset: true,
    });
  }, [navigate, scopeId, view, requestedFilter, requestedFacility]);
  const [pipelineSearch, setPipelineSearch] = useState('');
  const path = (afterId?: string) => scopedPath('/network/pipelines', scopeId, afterId ? { afterId } : {});
  const page = useScopedRead(readWorkspace, scopeId, path(), decodePipelinePage, appendPipelinePage);
  const assetPath = view === 'map' ? scopedPath('/network/assets', scopeId) : undefined;
  const assetPage = useScopedRead(readWorkspace, scopeId, assetPath, decodeAssetPage, appendAssetPage);
  const assetCursor = assetPage.value?.nextAfterId;
  // The existing append decoders reject non-advancing cursors; retries keep
  // authorized earlier pages on recoverable failures and clear them on denial.
  useEffect(() => {
    if (assetCursor && !assetPage.loading && !assetPage.failure) {
      assetPage.more(scopedPath('/network/assets', scopeId, { afterId: assetCursor }));
    }
  });
  const allAssets = useMemo(() => [...new Map(
    assetPage.value?.items.map((item) => [item.assetId, item]),
  ).values()], [assetPage.value]);
  const mapAssetLink = useCallback((id: string) => assetLink(id) + (company && scopeId ? '?' + new URLSearchParams({ scopeId }) : ''), [company, scopeId]);
  const allItems = useMemo(() =>
    [...new Map(page.value?.items.map((item) => [item.pipelineId, item])).values()], [page.value]);
  const contexts = useMemo(() => [...new Map([...(page.value?.systemContexts ?? []), ...(assetPage.value?.systemContexts ?? [])].map(row => [row.scopeId, row])).values()], [page.value, assetPage.value]);
  const systemFilter = contexts.some(context => context.scopeId === requestedFilter) ? requestedFilter : undefined;
  const items = useMemo(() => allItems.filter(item => !systemFilter || item.systemScopeId === systemFilter), [allItems, systemFilter]);
  const mapAssets = useMemo(() => allAssets.filter(item => !systemFilter || item.systemScopeIds.includes(systemFilter)), [allAssets, systemFilter]);
  const membership = useMemo(() => Object.fromEntries(allItems.flatMap(item => item.systemScopeId ? [[item.pipelineId, item.systemScopeId]] : [])), [allItems]);
  const cursor = page.value?.nextAfterId;
  const [profilePage, setProfilePage] = useState(0);
  const [listDenied, setListDenied] = useState(false);
  const systemElevation = view === 'elevation' && !company;
  const solePipeline = !company && items.length === 1 && cursor === null ? items[0].pipelineId : undefined;
  const selected = pipelineId && items.some(item => item.pipelineId === pipelineId) ? pipelineId : solePipeline;
  const lookingForSelection = !!pipelineId && !selected && !!cursor && history?.profileMode !== 'system';
  const systemProfiles = systemElevation && (history?.profileMode === 'system' ||
    (history?.profileMode !== 'pipeline' && !selected && !lookingForSelection));
  useEffect(() => {
    if (systemElevation && page.failure === 'workspaceReadDenied') setListDenied(true);
    if ((view === 'map' || lookingForSelection) && cursor && !page.loading && !page.failure) page.more(path(cursor));
  });
  const profilePageIndex = Math.min(profilePage, Math.max(0, Math.ceil(allItems.length / 50) - 1));
  const profileItems = useMemo(() => allItems.slice(profilePageIndex * 50, (profilePageIndex + 1) * 50),
    [allItems, profilePageIndex]);
  const elevationSelection = view === 'elevation' ? selected : undefined;
  const activeIds = useMemo(() => {
    if (!page.value || listDenied || page.failure === 'workspaceReadDenied') return undefined;
    if (view === 'map') return !page.loading && (!cursor || page.failure)
      ? allItems.map(item => item.pipelineId) : undefined;
    if (systemProfiles) return profileItems.map(item => item.pipelineId);
    return elevationSelection ? [elevationSelection] : undefined;
  }, [page.value, page.loading, page.failure, listDenied, view, cursor, allItems, systemProfiles, profileItems, elevationSelection]);
  const system = useScopedSystemGeometry(readWorkspace, scopeId, activeIds, company ? membership : undefined, systemElevation);
  const systemRoutes = useMemo(() => (activeIds ?? []).flatMap(id => {
    const route = system.routes?.get(id)?.route;
    return route && (!company || !systemFilter || route.pipeline.systemScopeId === systemFilter) &&
      (!company || route.pipeline.systemScopeId === membership[id]) ? [route] : [];
  }), [activeIds, system.routes, company, systemFilter, membership]);
  const facility = mapAssets.some(asset => asset.assetId === requestedFacility) ? requestedFacility : undefined;
  function inspectFacility(href: string, id: string) {
    void navigate(href, { state: { scopeId, pipelineId: selected, systemFilter, facility: id } });
  }
  const systemResult = selected ? system.routes?.get(selected) : undefined;
  const query = view === 'map' ? pipelineSearch.trim().toLocaleLowerCase(language) : '';
  const matches = items.filter(item => [item.code, item.label].some(text =>
    text.toLocaleLowerCase(language).includes(query)));
  const selectedOutsideSearch = matches.some(item => item.pipelineId === selected)
    ? undefined : items.find(item => item.pipelineId === selected);
  const route = {
    value: systemResult?.route, failure: systemResult?.failure,
    loading: !!selected && !systemResult && (system.loading || page.loading || !activeIds),
    retry: system.retry,
  };
  const failures = items.map(item => item.pipelineId).filter(id => system.routes?.get(id)?.failure);
  const pending = Math.max(0, items.length - systemRoutes.length - failures.length);
  const partial = !!(page.failure || cursor || failures.length || pending);

  const blocked = listDenied || system.denied || (systemElevation && page.failure === 'workspaceReadDenied');
  if (blocked) return <ReadStatus result={{
    loading: false, failure: 'workspaceReadDenied', retry: () => {
      void navigate('/network?view=' + view, { replace: true, state: undefined });
      rediscover();
    },
  }} t={t} />;

  return (
    <>
      <ReadStatus result={page} t={t} />
      {page.value && !items.length && !page.loading && !page.failure && <p role="status">{t('mapNoPipelines')}</p>}
      {systemElevation && items.length > 0 && <div className="scope-actions" role="group" aria-label={t('networkElevation')}>
        <button type="button" className="secondary" aria-pressed={systemProfiles} onClick={() => {
          void navigate('/network?view=elevation', {
            replace: true, state: { ...history, scopeId, pipelineId: selected, profileMode: 'system' },
          });
        }}>{t('systemProfiles')}</button>
        <button type="button" className="secondary" aria-pressed={!systemProfiles} onClick={() => {
          void navigate('/network?view=elevation', {
            replace: true, state: { ...history, scopeId, pipelineId: selected, profileMode: 'pipeline' },
          });
        }}>{t('individualProfile')}</button>
      </div>}
      {(items.length > 0 || (company && view === 'map' && contexts.length > 0)) && (
        <div className="scope-actions map-picker">
          {company && view === 'map' && contexts.length > 0 && <label>{t('companySystemFilter')}
            <select value={systemFilter ?? ''} onChange={event => {
              const filter = event.target.value;
              const compatible = selected && (!filter || membership[selected] === filter);
              const matchingFacility = facility && mapAssets.some(asset => asset.assetId === facility
                && (!filter || asset.systemScopeIds.includes(filter)));
              void navigate('/network?view=map', { replace: true, preventScrollReset: true,
                state: { scopeId, pipelineId: compatible ? selected : undefined, systemFilter: filter,
                  facility: matchingFacility ? facility : undefined } });
            }}><option value="">{t('companyAllSystems')}</option>{contexts.map(row => <option key={row.scopeId} value={row.scopeId}>{row.label}</option>)}</select>
          </label>}
          {items.length > 0 && view === 'map' && (
            <label>
              {t('gisPipelineSearch')}
              <input type="search" maxLength={100} value={pipelineSearch} onChange={(event) => setPipelineSearch(event.target.value)} />
            </label>
          )}
          {items.length > 0 && <label>
            {t('mapPipeline')}
            <select value={selected ?? ''} onChange={(event) => selectPipeline(event.target.value)}>
              <option value="" disabled>{t('mapChoosePipeline')}</option>
              {selectedOutsideSearch && (
                <optgroup label={t('gisCurrentSelection')}>
                  <option value={selectedOutsideSearch.pipelineId}>{selectedOutsideSearch.label}</option>
                </optgroup>
              )}
              {matches.map((item) => <option value={item.pipelineId} key={item.pipelineId}>{item.label}</option>)}
            </select>
          </label>}
          {view === 'map' && selected && (
            <Link className="secondary" to={pipelineLink(selected)} state={{ scopeId, pipelineId: selected, systemFilter, facility }}>
              {t('pipelineInformation')}
            </Link>
          )}
          {view === 'elevation' && !systemProfiles && cursor && !page.failure && (
            <button type="button" className="secondary" disabled={page.loading} onClick={() => {
              const cursor = page.value?.nextAfterId;
              if (cursor) page.more(path(cursor));
            }}>{t('mapLoadPipelines')}</button>
          )}
        </div>
      )}
      {query && !page.loading && !page.failure && !matches.length && <p role="status">{t('gisNoPipelineMatch')}</p>}
      {query && cursor && <p>{t('gisSearchPartial')}</p>}
      {view === 'map' && items.length > 0 && partial && <p>{t('gisSystemPartial')}</p>}
      {view === 'map' && failures.length > 0 && !route.failure && (
        <button type="button" className="secondary" onClick={system.retry}>{t('retryScopes')}</button>
      )}
      {view === 'map' && <>
        {assetPage.loading && <p role="status">{t('gisFacilityLoading')}</p>}
        {assetPage.failure && (
          <div className="scope-actions">
            <p role="alert">{t(assetPage.failure === 'workspaceReadDenied' ? 'gisFacilityDenied' : 'gisFacilityUnavailable')}</p>
            <button type="button" className="secondary" onClick={assetPage.retry}>{t('gisRetryFacilities')}</button>
          </div>
        )}
        {!assetPage.loading && assetCursor && (
          <p role="status">{t('gisFacilityPartial')} <Link to="/network/assets">{t('table')}</Link></p>
        )}
        <NetworkSystemMap routes={systemRoutes} assets={mapAssets} assetLink={mapAssetLink} company={company}
          eligible={items.length} failed={failures.length} pending={pending}
          listIncomplete={!!cursor || !!page.failure || page.loading}
          facilityIncomplete={!!assetCursor || !!assetPage.failure || assetPage.loading}
          selected={selected} selectedFacility={facility} onInspectFacility={inspectFacility} onSelect={solePipeline ? undefined : selectPipeline} t={t} />
      </>}
      {systemProfiles && profileItems.length > 0 && <>
        <SystemElevationProfiles key={profilePageIndex} items={profileItems} geometry={system}
          discovered={allItems.length} listIncomplete={!!cursor || !!page.failure}
          onSelect={selectPipeline} language={language} t={t} />
        <div className="scope-actions">
          {profilePageIndex > 0 && <button type="button" className="secondary"
            onClick={() => setProfilePage(profilePageIndex - 1)}>{t('profilesPreviousPage')}</button>}
          {(cursor || allItems.length > (profilePageIndex + 1) * 50) && !page.failure &&
            <button type="button" className="secondary" disabled={page.loading || system.loading} onClick={() => {
              if (allItems.length <= (profilePageIndex + 1) * 50 && cursor) page.more(path(cursor));
              setProfilePage(profilePageIndex + 1);
            }}>{t('profilesNextPage')}</button>}
        </div>
      </>}
      {!systemProfiles && <ReadStatus result={route} t={t} />}
      {!systemProfiles && route.value && (view === 'map' ? (
        <details className="network-route-details" key={selected}>
          <summary>{t('gisRouteDetails')}</summary>
          {company ? <ContextReferences contexts={route.value.systemContexts ?? []} /> : <RevisionReference revision={route.value.latestPublishedRevision} />}
          <GeographicRouteDetails route={route.value} language={language} t={t} />
        </details>
      ) : <>
        {company ? <ContextReferences contexts={route.value.systemContexts ?? []} /> : <RevisionReference revision={route.value.latestPublishedRevision} />}
        <NetworkElevationProfile route={route.value} language={language} t={t} />
      </>)}
    </>
  );
}

export function ApiPipelineInformation() {
  const { operatingScopes, language, t } = useWorkspace();
  const readWorkspace = useNetworkRead();
  const { pipelineId } = useParams();
  const location = useLocation();
  const scopeId = operatingScopes?.selectedId;
  const history = pipelineHistory(location.state);
  const permittedContext = !history || (history.pipelineId === pipelineId && history.scopeId === scopeId);
  const valid = pipelineId !== undefined && pipelineIdentifier.test(pipelineId);
  // A scope switch can replace the browser URL before the route unmounts.
  const path = valid && permittedContext && location.pathname === window.location.pathname
    ? scopedPath(pipelineLink(pipelineId) + '/geometry', scopeId) : undefined;
  const decode = useCallback((value: unknown, expectedScope: string) =>
    decodeRouteGeometry(value, expectedScope, pipelineId ?? ''), [pipelineId]);
  const result = useScopedRead(readWorkspace, scopeId, path, decode);
  const info = result.value;
  const returnContext = info ? { ...history, scopeId, pipelineId: info.pipeline.pipelineId } : undefined;

  return (
    <WorkspacePage title={t('pipelineInformation')}>
      <nav className="network-views" aria-label={t('networkViews')}>
        <Link className="secondary" to="/network?view=map" state={returnContext}>{t(scopeId?.startsWith('company:') ? 'companyBackMap' : 'pipelineBackMap')}</Link>
        {info && <Link className="secondary" to="/network?view=elevation" state={returnContext}>{t('networkElevation')}</Link>}
      </nav>
      {(!valid || !permittedContext) && <p role="alert">{t('workspaceReadDenied')}</p>}
      <ReadStatus result={result} t={t} />
      {info && <>
        <section className="panel asset-detail">
          <p>{t('currentTopology')}</p>
          <dl className="record-fields">
            <div><dt>{t('reference')}</dt><dd><bdi>{info.pipeline.code}</bdi></dd></div>
            <div><dt>{t('elevationReference')}</dt><dd><bdi>{info.elevationReference ?? t('elevationUnknownReference')}</bdi></dd></div>
          </dl>
          {scopeId?.startsWith('company:') ? <ContextReferences contexts={info.systemContexts ?? []} /> : <RevisionReference revision={info.latestPublishedRevision} />}
        </section>
        <GeographicRouteDetails route={info} language={language} t={t} />
      </>}
    </WorkspacePage>
  );
}

function GeographicRouteDetails({ route, language, t }: {
  route: RouteGeometry; language: string; t: Translate;
}) {
  const reference = routeReference(route);
  const lines = geographicRouteLines(route);
  const number = new Intl.NumberFormat(language);
  return (
    <section className="panel network-map" aria-label={t('mapRoute')}>
      <h2><bdi>{route.pipeline.label}</bdi></h2>
      {route.asOfDate && route.pipeline.systemScopeId && <p className="network-reference">{t('currentTopology')} · <time dateTime={route.asOfDate}>{route.asOfDate}</time></p>}
      <p className="network-reference">{t('mapDatum')} <bdi>{route.horizontalReference ?? t('mapUnknownDatum')}</bdi></p>
      {reference === 'unsupported' || (!lines && route.segments.some(segment => segment.points.length > 1))
        ? <p role="status">{t('gisUnsupported')}</p>
        : !lines && <p role="status">{t('mapNoRoute')}</p>}
      {route.segments.length > 0 && <ul className="map-segments" aria-label={t('mapSegments')}>
        {route.segments.map(segment => <li key={segment.segmentId}>
          <bdi>{segment.label}</bdi>
          <span>{segment.points.some(point => point.latitudeDeg !== segment.points[0]?.latitudeDeg ||
            (point.longitudeDeg - segment.points[0]?.longitudeDeg) % 360 !== 0) ? t('mapDrawn') : t('mapGap')}
            {' · '}{number.format(segment.points.length)} {t('mapPoints')}</span>
        </li>)}
      </ul>}
    </section>
  );
}

function ApiNetworkSchematic() {
  const [generation, setGeneration] = useState(0);
  return <ConnectedSchematic key={generation} rediscover={() => setGeneration(value => value + 1)} />;
}

function ConnectedSchematic({ rediscover }: { rediscover: () => void }) {
  const { operatingScopes, readWorkspace, t } = useWorkspace();
  const scopeId = operatingScopes?.selectedId;
  const navigate = useNavigate();
  const rawHistory = networkHistory(useLocation().state);
  const history = rawHistory?.scopeId === scopeId ? rawHistory : undefined;
  const [accessLost, setAccessLost] = useState(false);
  const returnLink = useRef<HTMLAnchorElement>(null);
  const path = (afterId?: string) => scopedPath('/network/pipelines', scopeId, afterId ? { afterId } : {});
  const page = useScopedRead(readWorkspace, scopeId, accessLost ? undefined : path(), decodePipelinePage, appendPipelinePage);
  const candidate = history?.pipelineId;
  const requested = candidate && candidate.length <= 19 && BigInt(candidate) <= 9223372036854775807n
    ? candidate : undefined;
  const selected = page.value?.items.some(item => item.pipelineId === requested) ? requested : undefined;
  const cursor = page.value?.nextAfterId;
  const restoring = !!requested && !selected && (!page.value || !!cursor);
  const decode = useCallback((value: unknown, scope: string) => decodeSchematic(value, scope, selected), [selected]);
  const graph = useScopedRead(readWorkspace, scopeId, accessLost || page.failure === 'workspaceReadDenied' || restoring
    ? undefined : scopedPath('/network/schematic', scopeId, selected ? { pipelineId: selected } : {}), decode);
  const denied = accessLost || graph.failure === 'workspaceReadDenied' || page.failure === 'workspaceReadDenied';
  useEffect(() => {
    if (denied) setAccessLost(true);
    if (!denied && restoring && cursor && !page.loading && !page.failure) page.more(path(cursor));
  });
  const restoredFacility = history?.fromSchematic ? history.facility : undefined;
  const hasReturnedFacility = !!graph.value?.facilities.some(item => item.assetId === restoredFacility);
  useEffect(() => {
    if (!denied && restoredFacility && hasReturnedFacility) returnLink.current?.focus();
  }, [denied, restoredFacility, hasReturnedFacility, selected]);

  function choose(id: string) {
    if (id && !page.value?.items.some(item => item.pipelineId === id)) return;
    void navigate('/network?view=schematic', { replace: true, state: { scopeId, pipelineId: id || undefined }, preventScrollReset: true });
  }
  function facilityState(id: string) {
    return { scopeId, pipelineId: selected, facility: id, fromSchematic: true };
  }
  const nodes = new Map(graph.value?.nodes.map((node) => [node.nodeId, node]));
  function endpoint(id: string) {
    const node = nodes.get(id);
    if (!node) return null;
    return node.assetId
      ? <Link to={assetLink(node.assetId)} state={facilityState(node.assetId)} aria-current={history?.scopeId === scopeId && history?.facility === node.assetId ? 'true' : undefined}><bdi>{node.label}</bdi></Link>
      : <bdi>{node.label}</bdi>;
  }
  return (
    <div>
      {!denied && <div className="schematic-controls">
        <label>{t('schematicSelection')} <select value={selected ?? ''} disabled={!page.value || page.failure === 'workspaceReadDenied'}
          onChange={event => choose(event.target.value)}>
          <option value="">{t('systemScope')}</option>
          {page.value?.items.map(item => <option key={item.pipelineId} value={item.pipelineId}>{item.label}</option>)}
        </select></label>
        {page.value?.nextAfterId && <button type="button" className="secondary" disabled={page.loading}
          onClick={() => page.more(path(page.value?.nextAfterId ?? undefined))}>{t('mapLoadPipelines')}</button>}
      </div>}
      {denied ? <ReadStatus result={{ loading: false, failure: 'workspaceReadDenied', retry: () => { choose(''); rediscover(); } }} t={t} /> : <>
      {(page.failure || (restoring && page.loading)) && <ReadStatus result={page} t={t} />}
      <ReadStatus result={graph} t={t} />
      {graph.value && page.failure !== 'workspaceReadDenied' && <>
        <p className="network-reference">{t('currentTopology')}</p>
        <RevisionReference revision={graph.value.latestPublishedRevision} />
        {graph.value.connections.length === 0 && graph.value.endpointAttachments.length === 0 && <p role="status">{t('emptyNetwork')}</p>}
        {graph.value.connections.length > 0 && (
          <>
            <NetworkSchematic nodes={graph.value.nodes} connections={graph.value.connections} assetLink={assetLink} facilityState={facilityState} t={t} />
            <ul className="network-connections" aria-label={t('networkConnections')}>
              {graph.value.connections.map((edge) => (
                <li key={edge.connectionId} className="panel network-connection">
                  <span className="network-endpoint"><span>{t('connectionFrom')}</span>{endpoint(edge.from)}</span>
                  <span className="network-endpoint"><span>{t('connectionTo')}</span>{endpoint(edge.to)}</span>
                  <span className="network-edge-label"><bdi>{edge.code}</bdi> · <bdi>{edge.connectionTypeCode}</bdi> · <bdi>{edge.flowDirectionCode}</bdi></span>
                </li>
              ))}
            </ul>
          </>
        )}
        {graph.value.endpointAttachments.length > 0 && <section className="panel schematic-evidence">
          <h2>{t('schematicDeclarations')}</h2>
          <ul>{graph.value.endpointAttachments.map(row => <li key={row.pipelineId + ':' + row.role}>
            <bdi>{row.pipelineLabel}</bdi> · {t(row.role === 'DEPARTURE' ? 'schematicDeparture' : 'schematicArrival')} ·
            <Link to={assetLink(row.assetId)} state={facilityState(row.assetId)}><bdi>{graph.value?.facilities.find(item => item.assetId === row.assetId)?.label}</bdi></Link>
          </li>)}</ul>
        </section>}
        {graph.value.facilities.length > 0 && <section className="panel schematic-evidence">
          <h2>{t('schematicFacilities')}</h2>
          <ul>{graph.value.facilities.map(item => <li key={item.assetId}>
            <Link to={assetLink(item.assetId)} state={facilityState(item.assetId)}
              ref={item.assetId === restoredFacility ? returnLink : undefined}
              aria-current={item.assetId === restoredFacility ? 'true' : undefined}><bdi>{item.label}</bdi></Link> · <bdi>{item.code}</bdi> · <bdi>{item.facilityTypeCode}</bdi>
          </li>)}</ul>
        </section>}
      </>}
      </>}
    </div>
  );
}

export function ApiAssetRegister({ engineering = false }: { engineering?: boolean }) {
  const { operatingScopes, t } = useWorkspace();
  const readWorkspace = useNetworkRead();
  const scopeId = operatingScopes?.selectedId;
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const path = (afterId?: string) => scopedPath('/network/assets', scopeId, {
    ...(query ? { q: query } : {}),
    ...(afterId ? { afterId } : {}),
  });
  const page = useScopedRead(readWorkspace, scopeId, path(), decodeAssetPage, appendAssetPage);
  return (
    <WorkspacePage title={t(engineering ? 'engineering' : 'table')}>
      <form className="scope-actions network-search" onSubmit={(event) => {
        event.preventDefault();
        setQuery(draft.trim());
      }}>
        <label>{t('search')}
          <input type="search" maxLength={100} value={draft} onChange={(event) => setDraft(event.target.value)} />
        </label>
        <button type="submit" className="secondary">{t('submitAssetSearch')}</button>
      </form>
      <ReadStatus result={page} t={t} />
      {page.value && <>
        {!page.value.company && <RevisionReference revision={page.value.latestPublishedRevision} />}
        {page.value.items.length === 0 ? <p role="status">{t('nothing')}</p> : (
          <section className="panel table-scroll">
            <table>
              <thead><tr><th scope="col">{t('asset')}</th><th scope="col">{t('reference')}</th><th scope="col">{t('kind')}</th>{page.value.company && <><th scope="col">{t('companySystemFilter')}</th><th scope="col">{t('companyLocation')}</th></>}</tr></thead>
              <tbody>{page.value.items.map((item) => (
                <tr key={item.assetId}>
                  <th scope="row"><Link to={assetLink(item.assetId) + (page.value?.company && scopeId ? '?' + new URLSearchParams({ scopeId }) : '')}><bdi>{item.label}</bdi></Link></th>
                  <td><bdi>{item.code}</bdi></td><td><bdi>{item.facilityTypeCode}</bdi></td>
                  {page.value?.company && <><td>{page.value.systemContexts.filter(row => item.systemScopeIds.includes(row.scopeId)).map(row => <div key={row.scopeId}><bdi>{row.label}</bdi></div>)}</td><td>{item.location ? t('companyLocated') : t('companyUnlocated')}</td></>}
                </tr>
              ))}</tbody>
            </table>
          </section>
        )}
        {page.value.nextAfterId && !page.failure && (
          <div className="scope-actions">
            <button type="button" className="secondary" disabled={page.loading} onClick={() => {
              const cursor = page.value?.nextAfterId;
              if (cursor) page.more(path(cursor));
            }}>{t('loadMoreAssets')}</button>
          </div>
        )}
      </>}
    </WorkspacePage>
  );
}

export function ApiAssetDetail() {
  const { operatingScopes, t } = useWorkspace();
  const readWorkspace = useNetworkRead();
  const { id } = useParams();
  const location = useLocation();
  const scopeId = operatingScopes?.selectedId;
  const historyScope = new URLSearchParams(location.search).get('scopeId');
  const history = networkHistory(location.state);
  const matchesHistory = !history || (history.scopeId === scopeId && history.facility === id);
  const validId = id !== undefined && facilityId.test(id) && (!historyScope || historyScope === scopeId) && matchesHistory;
  // During navigation the browser can already have left the detail route.
  const path = validId && location.pathname === window.location.pathname
    ? scopedPath(assetLink(id), scopeId) : undefined;
  const decode = useAssetDecoder(id);
  const detail = useScopedRead(readWorkspace, scopeId, path, decode);
  const asset = detail.value?.asset;
  const returnContext = asset && history && matchesHistory ? history : undefined;
  const returnView = returnContext?.fromSchematic && !scopeId?.startsWith('company:') ? 'schematic' : 'map';
  return (
    <WorkspacePage title={asset?.label ?? t('asset')}>
      <p><Link to={'/network?view=' + returnView} state={returnContext}>{t(scopeId?.startsWith('company:') ? 'companyBackMap' : 'backNetwork')}</Link></p>
      {!validId && <p role="alert">{t('workspaceReadDenied')}</p>}
      <ReadStatus result={detail} t={t} />
      {detail.value && asset && <>
        {scopeId?.startsWith('company:') ? <ContextReferences contexts={detail.value.systemContexts} /> : <RevisionReference revision={detail.value.latestPublishedRevision} />}
        <section className="panel asset-detail">
          <dl className="record-fields">
            <div><dt>{t('reference')}</dt><dd><bdi>{asset.code}</bdi></dd></div>
            <div><dt>{t('kind')}</dt><dd><bdi>{asset.facilityTypeCode}</bdi></dd></div>
            {scopeId?.startsWith('company:') && <div><dt>{t('companyLocation')}</dt><dd>{asset.location ? t('companyLocated') : t('companyUnlocated')}</dd></div>}
          </dl>
        </section>
      </>}
    </WorkspacePage>
  );
}

function useAssetDecoder(id: string | undefined) {
  return useCallback((value: unknown, scopeId: string) => {
    const result = decodeAssetDetail(value, scopeId);
    if (result.asset.assetId !== id) throw new Error('Invalid HyFlo facility response');
    return result;
  }, [id]);
}

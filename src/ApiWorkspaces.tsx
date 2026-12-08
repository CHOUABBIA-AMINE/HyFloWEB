import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';

import type { Translate } from './i18n';
import { NetworkElevationProfile } from './NetworkElevationProfile';
import { geographicRouteLines, routeReference } from './NetworkMap';
import { NetworkSystemMap } from './NetworkSystemMap';
import { useScopedSystemGeometry } from './useScopedSystemGeometry';
import { NetworkSchematic } from './NetworkSchematic';
import { useScopedRead } from './useScopedRead';
import {
  appendAssetPage, decodeAssetDetail, decodeAssetPage, decodeGraph, decodeInventory,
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

function pipelineHistory(state: unknown) {
  if (!state || typeof state !== 'object' || !('pipelineId' in state) || !('scopeId' in state)
    || typeof state.pipelineId !== 'string' || !pipelineIdentifier.test(state.pipelineId)
    || typeof state.scopeId !== 'string') return undefined;
  return { pipelineId: state.pipelineId, scopeId: state.scopeId };
}

function WorkspacePage({ title, children }: { title: string; children: ReactNode }) {
  const { operatingScopes } = useWorkspace();
  const selected = operatingScopes?.selected;
  return (
    <div className="page">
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
        <p>{t('companyNetworkPending')}</p>}
    </WorkspacePage>
  );
}

export function CompanyNetworkUnavailable() {
  const { operatingScopes, t } = useWorkspace();
  const selected = operatingScopes?.selected;
  return <WorkspacePage title={t('network')}>
    <p role={selected?.kind === 'company' && selected.network ? 'status' : 'alert'}>
      {t(selected?.kind === 'company' && selected.network ? 'companyNetworkPending' : 'companyNetworkDenied')}
    </p>
    <Link to="/administration">{t('scopeRegister')}</Link>
    {selected?.kind === 'company' && selected.overviewInventory && <p><Link to="/overview">{t('overview')}</Link></p>}
  </WorkspacePage>;
}

export function ApiNetwork() {
  const { t, operatingScopes } = useWorkspace();
  const location = useLocation();
  const view = new URLSearchParams(location.search).get('view');
  const history = pipelineHistory(location.state);
  const context = history?.scopeId === operatingScopes?.selectedId ? history : undefined;
  const routeView = view === 'map' || view === 'elevation' ? view : undefined;
  return (
    <WorkspacePage title={t('topology')}>
      <nav className="network-views" aria-label={t('networkViews')}>
        <Link className="secondary" to="/network" aria-current={!routeView ? 'page' : undefined}>{t('networkSchematic')}</Link>
        <Link className="secondary" to="/network?view=map" state={context} aria-current={view === 'map' ? 'page' : undefined}>{t('networkMap')}</Link>
        <Link className="secondary" to="/network?view=elevation" state={context} aria-current={view === 'elevation' ? 'page' : undefined}>{t('networkElevation')}</Link>
        <Link className="secondary" to="/network/assets">{t('table')}</Link>
      </nav>
      {routeView ? <ApiNetworkRoute key={operatingScopes?.selectedId} view={routeView} /> : <ApiNetworkSchematic />}
    </WorkspacePage>
  );
}

function ApiNetworkRoute({ view }: { view: 'map' | 'elevation' }) {
  const { operatingScopes, readWorkspace, language, t } = useWorkspace();
  const scopeId = operatingScopes?.selectedId;
  const navigate = useNavigate();
  const history = pipelineHistory(useLocation().state);
  const pipelineId = history?.scopeId === scopeId ? history?.pipelineId : undefined;
  const selectPipeline = useCallback((id: string) => {
    void navigate('/network?view=' + view, { replace: true, state: { scopeId, pipelineId: id }, preventScrollReset: true });
  }, [navigate, scopeId, view]);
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
  const mapAssets = useMemo(() => [...new Map(
    assetPage.value?.items.map((item) => [item.assetId, item]),
  ).values()], [assetPage.value]);
  const items = useMemo(() =>
    [...new Map(page.value?.items.map((item) => [item.pipelineId, item])).values()], [page.value]);
  const cursor = page.value?.nextAfterId;
  const [mapStarted, setMapStarted] = useState(view === 'map');
  useEffect(() => {
    if (view === 'map') setMapStarted(true);
    const lookingForSelection = !!pipelineId && !items.some(item => item.pipelineId === pipelineId);
    if ((view === 'map' || lookingForSelection) && cursor && !page.loading && !page.failure) page.more(path(cursor));
  });
  // Start the initial geometry queue after the list settles; retain successful
  // geometries while recovering a failed continuation or switching to Elevation.
  const [queueIds, setQueueIds] = useState<string[]>();
  useEffect(() => {
    if (!page.value) {
      setQueueIds(undefined);
    } else if (mapStarted && !page.loading && (!cursor || page.failure)) {
      const ids = items.map(item => item.pipelineId);
      setQueueIds(previous => JSON.stringify(previous) === JSON.stringify(ids) ? previous : ids);
    }
  }, [mapStarted, page.value, page.loading, cursor, page.failure, items]);
  const activeIds = page.value ? queueIds : undefined;
  const system = useScopedSystemGeometry(readWorkspace, scopeId, activeIds);
  const systemRoutes = useMemo(() => (activeIds ?? []).flatMap(id => {
    const route = system.routes?.get(id)?.route;
    return route ? [route] : [];
  }), [activeIds, system.routes]);
  const solePipeline = items.length === 1 && cursor === null ? items[0].pipelineId : undefined;
  const selected = pipelineId && items.some(item => item.pipelineId === pipelineId) ? pipelineId : solePipeline;
  const systemResult = selected ? system.routes?.get(selected) : undefined;
  const included = !!selected && !!activeIds?.includes(selected);
  const useBatch = view === 'map' || included;
  const query = view === 'map' ? pipelineSearch.trim().toLocaleLowerCase(language) : '';
  const matches = items.filter(item => [item.code, item.label].some(text =>
    text.toLocaleLowerCase(language).includes(query)));
  const selectedOutsideSearch = matches.some(item => item.pipelineId === selected)
    ? undefined : items.find(item => item.pipelineId === selected);
  const decode = useCallback((value: unknown, expectedScope: string) =>
    decodeRouteGeometry(value, expectedScope, selected ?? ''), [selected]);
  const individual = useScopedRead(readWorkspace, scopeId, selected && !useBatch
    ? scopedPath('/network/pipelines/' + encodeURIComponent(selected) + '/geometry', scopeId)
    : undefined, decode);
  const route = useBatch ? {
    value: systemResult?.route, failure: systemResult?.failure,
    loading: !!selected && !systemResult && (system.loading || page.loading || !activeIds),
    retry: system.retry,
  } : individual;
  const failures = (activeIds ?? []).filter(id => system.routes?.get(id)?.failure);
  const pending = Math.max(0, items.length - systemRoutes.length - failures.length);
  const partial = !!(page.failure || cursor || failures.length || pending);

  return (
    <>
      <ReadStatus result={page} t={t} />
      {page.value && !items.length && !page.loading && !page.failure && <p role="status">{t('mapNoPipelines')}</p>}
      {items.length > 0 && (
        <div className="scope-actions map-picker">
          {view === 'map' && (
            <label>
              {t('gisPipelineSearch')}
              <input type="search" maxLength={100} value={pipelineSearch} onChange={(event) => setPipelineSearch(event.target.value)} />
            </label>
          )}
          <label>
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
          </label>
          {view === 'map' && selected && (
            <Link className="secondary" to={pipelineLink(selected)} state={{ scopeId, pipelineId: selected }}>
              {t('pipelineInformation')}
            </Link>
          )}
          {view === 'elevation' && cursor && !page.failure && (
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
        <NetworkSystemMap routes={systemRoutes} assets={mapAssets} assetLink={assetLink}
          eligible={items.length} failed={failures.length} pending={pending}
          listIncomplete={!!cursor || !!page.failure || page.loading}
          facilityIncomplete={!!assetCursor || !!assetPage.failure || assetPage.loading}
          selected={selected} onSelect={solePipeline ? undefined : selectPipeline} t={t} />
      </>}
      <ReadStatus result={route} t={t} />
      {route.value && <>
        <RevisionReference revision={route.value.latestPublishedRevision} />
        {view === 'map'
          ? <GeographicRouteDetails route={route.value} language={language} t={t} />
          : <NetworkElevationProfile route={route.value} language={language} t={t} />}
      </>}
    </>
  );
}

export function ApiPipelineInformation() {
  const { operatingScopes, readWorkspace, language, t } = useWorkspace();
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
  const returnContext = info ? { scopeId, pipelineId: info.pipeline.pipelineId } : undefined;

  return (
    <WorkspacePage title={t('pipelineInformation')}>
      <nav className="network-views" aria-label={t('networkViews')}>
        <Link className="secondary" to="/network?view=map" state={returnContext}>{t('pipelineBackMap')}</Link>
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
          <RevisionReference revision={info.latestPublishedRevision} />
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
  const { operatingScopes, readWorkspace, t } = useWorkspace();
  const scopeId = operatingScopes?.selectedId;
  const graph = useScopedRead(readWorkspace, scopeId, scopedPath('/network/graph', scopeId), decodeGraph);
  const nodes = new Map(graph.value?.nodes.map((node) => [node.nodeId, node]));
  function endpoint(id: string) {
    const node = nodes.get(id);
    if (!node) return null;
    return node.assetId ? <Link to={assetLink(node.assetId)}><bdi>{node.label}</bdi></Link> : <bdi>{node.label}</bdi>;
  }
  return (
    <>
      <ReadStatus result={graph} t={t} />
      {graph.value && <>
        <p className="network-reference">{t('currentTopology')}</p>
        <RevisionReference revision={graph.value.latestPublishedRevision} />
        {graph.value.connections.length === 0 ? <p role="status">{t('emptyNetwork')}</p> : (
          <>
            <NetworkSchematic nodes={graph.value.nodes} connections={graph.value.connections} assetLink={assetLink} t={t} />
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
      </>}
    </>
  );
}

export function ApiAssetRegister({ engineering = false }: { engineering?: boolean }) {
  const { operatingScopes, readWorkspace, t } = useWorkspace();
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
        <RevisionReference revision={page.value.latestPublishedRevision} />
        {page.value.items.length === 0 ? <p role="status">{t('nothing')}</p> : (
          <section className="panel table-scroll">
            <table>
              <thead><tr><th scope="col">{t('asset')}</th><th scope="col">{t('reference')}</th><th scope="col">{t('kind')}</th></tr></thead>
              <tbody>{page.value.items.map((item) => (
                <tr key={item.assetId}>
                  <th scope="row"><Link to={assetLink(item.assetId)}><bdi>{item.label}</bdi></Link></th>
                  <td><bdi>{item.code}</bdi></td><td><bdi>{item.facilityTypeCode}</bdi></td>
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
  const { operatingScopes, readWorkspace, t } = useWorkspace();
  const { id } = useParams();
  const location = useLocation();
  const scopeId = operatingScopes?.selectedId;
  const validId = id !== undefined && facilityId.test(id);
  // During navigation the browser can already have left the detail route.
  const path = validId && location.pathname === window.location.pathname
    ? scopedPath(assetLink(id), scopeId) : undefined;
  const decode = useAssetDecoder(id);
  const detail = useScopedRead(readWorkspace, scopeId, path, decode);
  const asset = detail.value?.asset;
  return (
    <WorkspacePage title={asset?.label ?? t('asset')}>
      <p><Link to="/network">{t('backNetwork')}</Link></p>
      {!validId && <p role="alert">{t('workspaceReadDenied')}</p>}
      <ReadStatus result={detail} t={t} />
      {detail.value && asset && <>
        <RevisionReference revision={detail.value.latestPublishedRevision} />
        <section className="panel asset-detail">
          <dl className="record-fields">
            <div><dt>{t('reference')}</dt><dd><bdi>{asset.code}</bdi></dd></div>
            <div><dt>{t('kind')}</dt><dd><bdi>{asset.facilityTypeCode}</bdi></dd></div>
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

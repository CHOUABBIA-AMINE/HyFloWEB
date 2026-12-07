import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router';

import type { Translate } from './i18n';
import { NetworkElevationProfile } from './NetworkElevationProfile';
import { NetworkMap } from './NetworkMap';
import { NetworkSystemMap } from './NetworkSystemMap';
import { systemRouteLimit, useScopedSystemGeometry } from './useScopedSystemGeometry';
import { NetworkSchematic } from './NetworkSchematic';
import { useScopedRead } from './useScopedRead';
import {
  appendAssetPage, decodeAssetDetail, decodeAssetPage, decodeGraph, decodeInventory,
  appendPipelinePage, decodePipelinePage, decodeRouteGeometry,
  facilityId, scopedPath, type PublishedRevision,
} from './workspaceApi';
import { InventoryRow, OperatingScopeStatus, useWorkspace } from './Workspaces';

function assetLink(id: string) {
  return '/network/assets/' + encodeURIComponent(id);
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
  const scopeId = operatingScopes?.selectedId;
  const inventory = useScopedRead(readWorkspace, scopeId, scopedPath('/overview/inventory', scopeId), decodeInventory);
  return (
    <WorkspacePage title={t('overview')}>
      <ReadStatus result={inventory} t={t} />
      {inventory.value && <InventoryRow counts={inventory.value} asOfDate={inventory.value.asOfDate} language={language} t={t} />}
    </WorkspacePage>
  );
}

export function ApiNetwork() {
  const { t } = useWorkspace();
  const view = new URLSearchParams(useLocation().search).get('view');
  const routeView = view === 'map' || view === 'elevation' ? view : undefined;
  return (
    <WorkspacePage title={t('topology')}>
      <nav className="network-views" aria-label={t('networkViews')}>
        <Link className="secondary" to="/network" aria-current={!routeView ? 'page' : undefined}>{t('networkSchematic')}</Link>
        <Link className="secondary" to="/network?view=map" aria-current={view === 'map' ? 'page' : undefined}>{t('networkMap')}</Link>
        <Link className="secondary" to="/network?view=elevation" aria-current={view === 'elevation' ? 'page' : undefined}>{t('networkElevation')}</Link>
        <Link className="secondary" to="/network/assets">{t('table')}</Link>
      </nav>
      {routeView ? <ApiNetworkRoute view={routeView} /> : <ApiNetworkSchematic />}
    </WorkspacePage>
  );
}

function ApiNetworkRoute({ view }: { view: 'map' | 'elevation' }) {
  const { operatingScopes, readWorkspace, language, t } = useWorkspace();
  const scopeId = operatingScopes?.selectedId;
  const [pipelineId, setPipelineId] = useState('');
  const [pipelineSearch, setPipelineSearch] = useState('');
  const path = (afterId?: string) => scopedPath('/network/pipelines', scopeId, afterId ? { afterId } : {});
  const page = useScopedRead(readWorkspace, scopeId, path(), decodePipelinePage, appendPipelinePage);
  const assetPath = view === 'map' ? scopedPath('/network/assets', scopeId) : undefined;
  const assetPage = useScopedRead(readWorkspace, scopeId, assetPath, decodeAssetPage, appendAssetPage);
  const assetCursor = assetPage.value?.nextAfterId;
  const followedAssetCursor = useRef(false);
  useEffect(() => {
    if (!assetPath) {
      followedAssetCursor.current = false;
    } else if (assetCursor && !assetPage.loading && !assetPage.failure && !followedAssetCursor.current) {
      followedAssetCursor.current = true;
      assetPage.more(scopedPath('/network/assets', scopeId, { afterId: assetCursor }));
    }
  });
  const mapAssets = useMemo(() => [...new Map(
    assetPage.value?.items.map((item) => [item.assetId, item]),
  ).values()], [assetPage.value]);
  const items = useMemo(() =>
    [...new Map(page.value?.items.map((item) => [item.pipelineId, item])).values()], [page.value]);
  const [overviewIds, setOverviewIds] = useState<string[]>();
  const followedCursor = useRef(false);
  const cursor = page.value?.nextAfterId;
  useEffect(() => {
    if (view !== 'map' || overviewIds || !page.value || page.loading) return;
    if (cursor && !followedCursor.current && !page.failure) {
      followedCursor.current = true;
      page.more(path(cursor));
      return;
    }
    setOverviewIds(items.slice(0, systemRouteLimit).map((item) => item.pipelineId));
  });

  const system = useScopedSystemGeometry(readWorkspace, scopeId, page.value ? overviewIds : undefined);
  const systemRoutes = useMemo(() => system.loading ? [] : (overviewIds ?? []).flatMap((id) => {
    const route = system.routes?.get(id)?.route;
    return route ? [route] : [];
  }), [overviewIds, system.loading, system.routes]);
  const solePipeline = items.length === 1 && cursor === null ? items[0].pipelineId : undefined;
  const selected = items.some((item) => item.pipelineId === pipelineId) ? pipelineId : solePipeline;
  const systemResult = selected ? system.routes?.get(selected) : undefined;
  const included = !!selected && !!overviewIds?.includes(selected);
  const useBatch = included || (view === 'map' && !overviewIds);
  const waitingForBatch = view === 'map' && !!selected && !included && system.loading;
  const query = view === 'map' ? pipelineSearch.trim().toLocaleLowerCase(language) : '';
  const matches = items.filter((item) => [item.code, item.label].some((text) =>
    text.toLocaleLowerCase(language).includes(query)));
  const selectedOutsideSearch = matches.some((item) => item.pipelineId === selected)
    ? undefined : items.find((item) => item.pipelineId === selected);
  const decode = useCallback((value: unknown, expectedScope: string) =>
    decodeRouteGeometry(value, expectedScope, selected ?? ''), [selected]);
  const individual = useScopedRead(readWorkspace, scopeId, selected && (!page.failure || page.value) &&
    !useBatch && !waitingForBatch && !systemResult?.route
    ? scopedPath('/network/pipelines/' + encodeURIComponent(selected) + '/geometry', scopeId)
    : undefined, decode);
  const route = useBatch ? {
    value: systemResult?.route,
    failure: systemResult?.failure,
    loading: !!selected && !systemResult && (system.loading || !overviewIds),
    retry: system.retry,
  } : { ...individual, loading: individual.loading || waitingForBatch, value: systemResult?.route ?? individual.value };
  const extraRoute = included ? undefined : route.value;
  const systemVisible = view === 'map' && !!overviewIds?.length && !solePipeline;
  const batchFailed = !!overviewIds?.some((id) => !!system.routes?.get(id)?.failure);
  const partial = !!(page.failure || cursor || items.length > (overviewIds?.length ?? systemRouteLimit) || batchFailed);

  return (
    <>
      <ReadStatus result={{ ...page, retry: () => {
        if (view === 'map') {
          if (!page.value) followedCursor.current = false;
          setOverviewIds(undefined);
        }
        page.retry();
      } }} t={t} />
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
            <select value={selected ?? ''} onChange={(event) => setPipelineId(event.target.value)}>
              <option value="" disabled>{t('mapChoosePipeline')}</option>
              {selectedOutsideSearch && (
                <optgroup label={t('gisCurrentSelection')}>
                  <option value={selectedOutsideSearch.pipelineId}>{selectedOutsideSearch.label}</option>
                </optgroup>
              )}
              {matches.map((item) => <option value={item.pipelineId} key={item.pipelineId}>{item.label}</option>)}
            </select>
          </label>
          {cursor && !page.failure && (
            <button type="button" className="secondary" disabled={page.loading} onClick={() => {
              const cursor = page.value?.nextAfterId;
              if (cursor) page.more(path(cursor));
            }}>{t('mapLoadPipelines')}</button>
          )}
        </div>
      )}
      {query && !page.loading && !page.failure && !matches.length && <p role="status">{t('gisNoPipelineMatch')}</p>}
      {query && cursor && !page.loading && <p>{t('gisSearchPartial')}</p>}
      {systemVisible && <>
        {system.loading && !route.loading && <p role="status">{t('workspaceReadLoading')}</p>}
        {partial && <p>{t('gisSystemPartial')}{batchFailed && !route.failure && (
          <> <button type="button" className="secondary" onClick={system.retry}>{t('retryScopes')}</button></>
        )}</p>}
      </>}
      {view === 'map' && <>
        {assetPage.loading && <p role="status">{t('gisFacilityLoading')}</p>}
        {assetPage.failure && (
          <div className="scope-actions">
            <p role="alert">{t(assetPage.failure === 'workspaceReadDenied' ? 'gisFacilityDenied' : 'gisFacilityUnavailable')}</p>
            <button type="button" className="secondary" onClick={() => {
              if (!assetPage.value) followedAssetCursor.current = false;
              assetPage.retry();
            }}>{t('gisRetryFacilities')}</button>
          </div>
        )}
        {!assetPage.loading && assetCursor && (followedAssetCursor.current || assetPage.failure) && (
          <p role="status">{t('gisFacilityPartial')} <Link to="/network/assets">{t('table')}</Link></p>
        )}
        <NetworkSystemMap routes={systemRoutes} extraRoute={extraRoute} assets={mapAssets} assetLink={assetLink}
          selected={selected} onSelect={solePipeline ? undefined : setPipelineId} t={t} />
      </>}
      <ReadStatus result={route} t={t} />
      {route.value && <>
        <RevisionReference revision={route.value.latestPublishedRevision} />
        {view === 'map'
          ? <NetworkMap key={JSON.stringify([scopeId, selected])} route={route.value} language={language} t={t} localOnly />
          : <NetworkElevationProfile route={route.value} language={language} t={t} />}
      </>}
    </>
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

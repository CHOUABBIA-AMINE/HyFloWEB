import { assetWorkspaceRoute, registerReturn } from './assetWorkspaceRoutes';
import { TopologyManagement } from '../../modules/topology/management/TopologyManagement';
import { registerId } from '../../shared/presentation/registerPage';
import * as topologyOwner from '../../modules/topology/management/topologyManagementApi';
import * as facilityOwner from '../../modules/assets/facility/facilityManagementApi';
import { companyPermissions, managementProfile } from '../../modules/organization/organizationApi';
import { FacilityWorkspace, type FacilityTab } from './FacilityWorkspace';
import { FacilityPhysicalDiagram } from '../../modules/assets/facility/FacilityPhysicalDiagram';
import { FacilityComposition } from '../../modules/assets/facility/FacilityComposition';
import { FacilityManagement } from '../../modules/assets/facility/FacilityManagement';
import { PipelineSystemWorkspace, pipelineSystemLink, type PipelineSystemTab } from './PipelineSystemWorkspace';
import { PipelineWorkspace } from './PipelineWorkspace';
import { WorkspaceLayout as WorkspacePage } from '../../components/workspace/WorkspaceLayout';
import { InformationFields, InformationSection, InformationLimitsTable } from '../../components/workspace/InformationFields';
import { engineeringDisplay } from '../../shared/presentation/engineeringDisplay';
import { SystemPhysicalDiagram } from '../../modules/topology/diagram/SystemPhysicalDiagram';
import { PipelinePhysicalDiagram } from '../../modules/topology/diagram/PipelinePhysicalDiagram';
import { FacilitySymbol, useFacilityCatalog } from '../../features/facility-symbols/FacilitySymbol';
import { referenceKey } from '../../features/facility-symbols/facilitySymbols';
import { productLabel } from '../../modules/topology/map/companyMapLayerRules';
import { PipelineSegmentInspector } from '../../modules/topology/diagram/PipelineSegmentInspector';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';

import type { Language, Message, Translate } from '../../shared/i18n/i18n';
import { NetworkElevationProfile, SystemElevationProfiles, CombinedSystemElevationProfiles } from '../../modules/topology/elevation/NetworkElevationProfile';
import { geographicRouteLines, routeReference } from '../../modules/topology/map/NetworkMap';
import { NetworkSystemMap } from '../../modules/topology/map/NetworkSystemMap';
import { useScopedSystemGeometry } from '../../modules/topology/elevation/useScopedSystemGeometry';
import { NetworkSchematic } from '../../modules/topology/diagram/NetworkSchematic';
import { useScopedRead } from '../../shared/hooks/useScopedRead';
import {
  appendAssetPage, decodeAssetPage, decodeSchematic,
  appendPipelinePage, decodePipelinePage, decodeRouteGeometry,
  facilityId, scopedPath, type PublishedRevision, type RouteGeometry, type WorkspaceRouteGeometry,
  appendWorkspacePage, decodeWorkspaceAsset, decodeWorkspaceContexts, decodeWorkspaceGeometry,
  decodeWorkspaceInventory, workspaceAssetPath, workspaceContextId, workspaceGeometryPath, workspacePagePath,
  decodeWorkspaceAlarms, decodeWorkspaceComposition, workspaceAlarmsPath, workspaceCompositionPath, workspaceSchematicPath,
  workspacePlacementsPath, readMeasuredPlacement, type MeasuredPlacement,
} from './workspaceApi';
import { InventoryRow, useWorkspace } from './Workspaces';

function assetLink(id: string) {
  return '/network/assets/' + encodeURIComponent(id);
}

const pipelineIdentifier = /^[1-9][0-9]*$/;

function pipelineLink(id: string) {
  return '/network/pipelines/' + encodeURIComponent(id);
}

// History state is untrusted input and carries navigation hints only.
// An explicit return contract also preserves the literal types after decoding.
type NetworkHistory = {
  scopeId: string;
  systemWorkspace: boolean;
  registerOrigin?: string;
  originView?: Extract<PipelineSystemTab, 'map' | 'pipelines' | 'schematic'>;
  pipelineId?: string;
  systemFilter?: string;
  facility?: string;
  profileMode?: 'system' | 'pipeline';
  fromSchematic: boolean;
  assetRegister?: '/network/assets' | '/engineering';
};

function networkHistory(state: unknown): NetworkHistory | undefined {
  if (!state || typeof state !== 'object' || !('scopeId' in state) || typeof state.scopeId !== 'string') return undefined;
  return {
    scopeId: state.scopeId,
    systemWorkspace: 'systemWorkspace' in state && state.systemWorkspace === true,
    registerOrigin: registerReturn(state, 'systems'),
    originView: 'originView' in state && (state.originView === 'map' || state.originView === 'pipelines' || state.originView === 'schematic')
      ? state.originView : undefined,
    pipelineId: 'pipelineId' in state && typeof state.pipelineId === 'string' && pipelineIdentifier.test(state.pipelineId) ? state.pipelineId : undefined,
    systemFilter: 'systemFilter' in state && typeof state.systemFilter === 'string'
      && /^pipeline-system:[1-9][0-9]{0,18}$/.test(state.systemFilter) ? state.systemFilter : undefined,
    facility: 'facility' in state && typeof state.facility === 'string' && facilityId.test(state.facility) ? state.facility : undefined,
    profileMode: 'profileMode' in state && (state.profileMode === 'system' || state.profileMode === 'pipeline') ? state.profileMode : undefined,
    fromSchematic: 'fromSchematic' in state && state.fromSchematic === true,
    assetRegister: 'assetRegister' in state && (state.assetRegister === '/network/assets' || state.assetRegister === '/engineering')
      ? state.assetRegister : undefined,
  };
}

function pipelineHistory(state: unknown) {
  const context = networkHistory(state);
  return context?.pipelineId ? context : undefined;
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

function contextFromQuery(search: string): string | null | undefined {
  const values = new URLSearchParams(search).getAll('context');
  if (!values.length) return undefined;
  if (values.length !== 1) return null;
  try { return workspaceContextId(values[0]); } catch { return null; }
}

function resourceLink(path: string, context: string, view?: string) {
  return path + '?' + new URLSearchParams({ context, ...(view ? { view } : {}) });
}

function networkLink(context: string, view: string) {
  return resourceLink('/network', context, view);
}

// A route-origin flag affects only navigation. The receiving workspace must
// independently admit the resource and verify the returned owning scope.
function contextualLink(scopeId: string, view: PipelineSystemTab, canonical = false) {
  return canonical && /^pipeline-system:[1-9][0-9]{0,18}$/.test(scopeId)
    ? pipelineSystemLink(scopeId, view) : networkLink(scopeId, view);
}

function useWorkspacePage<T extends { items: { contextId: string; label: string }[]; nextAfterId: string | null }>(
  path: '/workspace/network/contexts' | '/workspace/overview/inventory',
  decode: (value: unknown) => T,
  append: (previous: T, next: T) => T,
) {
  const { readWorkspace } = useWorkspace();
  const result = useScopedRead(readWorkspace, path, workspacePagePath(path), decode, append);
  return { ...result, loadMore: () => {
    const cursor = result.value?.nextAfterId;
    if (cursor) result.more(workspacePagePath(path, cursor));
  } };
}

const decodeContextPage = (value: unknown) => decodeWorkspaceContexts(value);
const decodeInventoryPage = (value: unknown) => decodeWorkspaceInventory(value);

function ResourceDirectory({ path, engineering = false }: { path: string; engineering?: boolean }) {
  const { t } = useWorkspace();
  const result = useWorkspacePage('/workspace/network/contexts', decodeContextPage, appendWorkspacePage);
  const items = (result.value?.items ?? []).filter(item => !engineering || item.contextId.startsWith('pipeline-system:'));
  return <>
    <ReadStatus result={result} t={t} />
    {result.value && (!items.length && !result.value.nextAfterId ? <p role="status">{t('workspaceNoResources')}</p> :
      <ul className="panel workspace-resource-list" aria-label={t('workspaceResources')}>
        {items.map(item => <li key={item.contextId}>
          <Link to={resourceLink(path, item.contextId, path === '/network' && item.contextId.startsWith('company:') ? 'map' : undefined)}>
            <bdi>{item.label}</bdi>
          </Link>
          <span>{t(item.contextId.startsWith('company:') ? 'companyScope' : 'systemScope')}</span>
        </li>)}
      </ul>)}
    {result.value?.nextAfterId && !result.failure && <button type="button" className="secondary"
      disabled={result.loading} onClick={result.loadMore}>{t('workspaceMoreResources')}</button>}
  </>;
}

function ContextReferences({ contexts }: { contexts: NonNullable<RouteGeometry['systemContexts']> }) {
  return <>{contexts.map(context => <div key={context.scopeId}>
    <p className="network-reference"><bdi>{context.label}</bdi></p>
    <RevisionReference revision={context.latestPublishedRevision} />
  </div>)}</>;
}

export function ApiOverview() {
  const { language, t } = useWorkspace();
  const result = useWorkspacePage('/workspace/overview/inventory', decodeInventoryPage, appendWorkspacePage);
  return (
    <WorkspacePage title={t('overview')} hideTitle>
      <ReadStatus result={result} t={t} />
      {result.value && !result.value.items.length && <p role="status">{t('workspaceNoResources')}</p>}
      <div className="workspace-inventory-blocks">
        {result.value?.items.map(block => <InventoryRow key={block.contextId} heading={block.label}
          counts={block} language={language} t={t} />)}
      </div>
      {result.value?.nextAfterId && !result.failure && <button type="button" className="secondary"
        disabled={result.loading} onClick={result.loadMore}>{t('workspaceMoreResources')}</button>}
    </WorkspacePage>
  );
}

export function ApiNetwork() {
  const { t } = useWorkspace();
  const location = useLocation();
  const scopeId = contextFromQuery(location.search);
  if (!scopeId) return <WorkspacePage title={t('topology')}>
    {scopeId === null ? <p role="alert">{t('workspaceReadDenied')}</p> : <ResourceDirectory path="/network" />}
    <p><Link to="/network/map">{t('sharedMapTitle')}</Link></p>
  </WorkspacePage>;
  const view = new URLSearchParams(location.search).get('view');
  const history = networkHistory(location.state);
  const context = history?.scopeId === scopeId ? history : undefined;
  const company = scopeId.startsWith('company:');
  if (!company) return <AdmittedPipelineSystem key={scopeId} scopeId={scopeId} view={view} state={context} />;
  const routeView = view === 'elevation' ? 'elevation' : view === 'map' || company ? 'map' : undefined;
  return (
    <WorkspacePage title={t('topology')} mapFirst={routeView === 'map'}>
      <nav className="network-views" aria-label={t('networkViews')}>
        {!company && <Link className="secondary" to={networkLink(scopeId, 'schematic')} state={context} aria-current={!routeView ? 'page' : undefined}>{t('networkSchematic')}</Link>}
        <Link className="secondary" to={networkLink(scopeId, 'map')} state={context} aria-current={routeView === 'map' ? 'page' : undefined}>{t('networkMap')}</Link>
        {(!company || context?.pipelineId) && <Link className="secondary" to={networkLink(scopeId, 'elevation')} state={context} aria-current={view === 'elevation' ? 'page' : undefined}>{t('networkElevation')}</Link>}
        <Link className="secondary" to={resourceLink('/network/assets', scopeId)}>{t('table')}</Link>
        <Link className="secondary" to="/network">{t('workspaceResources')}</Link>
      </nav>
      {company && routeView === 'elevation' && !context?.pipelineId ? <p>{t('companyChoosePipeline')} <Link to={networkLink(scopeId, 'map')}>{t('networkMap')}</Link></p> :
        routeView ? <ApiNetworkRoute key={scopeId} scopeId={scopeId} view={routeView} /> : <ApiNetworkSchematic key={scopeId} scopeId={scopeId} />}
    </WorkspacePage>
  );
}

// Resolve the operational locator through the admitted context directory, not
// through a numeric management identifier or navigation state.
function AdmittedPipelineSystem({ scopeId, view, state }: {
  scopeId: string; view: string | null; state?: ReturnType<typeof networkHistory>;
}) {
  const { t } = useWorkspace();
  const directory = useWorkspacePage('/workspace/network/contexts', decodeContextPage, appendWorkspacePage);
  const admitted = directory.value?.items.find(item => item.contextId === scopeId);
  const cursor = directory.value?.nextAfterId;
  useEffect(() => {
    if (!admitted && cursor && !directory.loading && !directory.failure) directory.loadMore();
  });
  const tab: PipelineSystemTab = view === null ? 'information' :
    (['information', 'pipelines', 'facilities', 'nodes', 'connections', 'elevation', 'schematic', 'map'] as const)
      .find(item => item === view) ?? 'information';
  if (!admitted || directory.failure) return <PipelineSystemWorkspace t={t}
    admission={{ kind: 'unavailable', status: <>
      <ReadStatus result={directory} t={t} />
      {!directory.failure && (directory.loading || cursor) && <p role="status">{t('workspaceReadLoading')}</p>}
      {!directory.loading && !directory.failure && !cursor && <p role="alert">{t('workspaceReadDenied')}</p>}
      <Link to="/network">{t('workspaceResources')}</Link>
    </> }} tab={tab} availableTabs={[]} navigation={[]} guard={() => true} />;
  return <PipelineSystemWorkspace legacy t={t} admission={{ kind: 'admitted', scopeId, name: admitted.label }}
    tab={tab} availableTabs={['information', 'pipelines', 'elevation', 'schematic', 'map']} state={state}
    navigation={[{ to: '/network/map', label: 'sharedMapTitle' }, { to: '/network', label: 'workspaceResources' },
      { to: resourceLink('/network/assets', scopeId), label: 'table' }]}
    guard={() => true}>
    {tab === 'information' && <section className="panel asset-detail" aria-label={t('factSummary')}>
      <h2>{t('factSummary')}</h2>
      <InformationFields missing={t('netUnknown')} fields={[{ key: 'name', label: t('netName'), value: admitted.label }]} />
    </section>}
    {tab === 'pipelines' && <SystemPipelineMembers scopeId={scopeId} />}
    {(tab === 'map' || tab === 'elevation') && <ApiNetworkRoute key={scopeId} scopeId={scopeId} view={tab} />}
    {tab === 'schematic' && <ApiNetworkSchematic key={scopeId} scopeId={scopeId} />}
  </PipelineSystemWorkspace>;
}


export function ApiCanonicalPipelineSystem() {
  const { id } = useParams(), location = useLocation();
  const { t, readWorkspace, language, profile } = useWorkspace();
  const raw = id?.startsWith('pipeline-system:') ? id.slice('pipeline-system:'.length) : undefined;
  let systemId: string | undefined;
  try { if (raw) systemId = registerId(raw); } catch { /* invalid locator */ }
  const read = useMemo(() => readWorkspace ? (path:string, signal:AbortSignal)=>readWorkspace(path,signal,language) : undefined,[readWorkspace,language,profile]);
  const actor = useScopedRead(read,profile?.username,'/me/profile',managementProfile);
  const company = actor.value?.userTypeCode === 'HUMAN' && actor.value.username === profile?.username ? String(actor.value.companyId) : undefined;
  const permissionDecode = useCallback((value:unknown)=>companyPermissions(value,Number(company)),[company]);
  const permissions = useScopedRead(read,company,company ? '/me/permissions?companyId='+company:undefined,permissionDecode);
  const allowed = permissions.value?.includes('topology.read') && !permissions.failure && !permissions.loading;
  const decode = useCallback((value:unknown)=>topologyOwner.record(value,'systems',{},undefined,systemId),[systemId]);
  const result = useScopedRead(read,company && systemId ? company+':'+systemId : undefined,allowed && company && systemId ? topologyOwner.scoped(topologyOwner.path('systems',{},systemId),company):undefined,decode);
  const view = new URLSearchParams(location.search).get('view');
  const tab: PipelineSystemTab = (['information','pipelines','facilities','nodes','connections','elevation','schematic','map'] as const).find(item=>item===view) ?? 'information';
  const guard = useRef<()=>boolean>(()=>true);
  const origin = registerReturn(location.state,'systems') ?? '/network/pipeline-systems';
  if (!result.value || result.failure || !id || !systemId) return <PipelineSystemWorkspace t={t} admission={{kind:'unavailable',status:<>
    <Link to={origin}>{t('orgBackToRecords')}</Link><ReadStatus result={actor.failure || actor.loading ? actor : permissions.failure || permissions.loading ? permissions : result} t={t}/>
    {!result.loading && !actor.loading && !permissions.loading && !permissions.failure && !actor.failure && !result.failure && <p role="alert">{t('workspaceReadDenied')}</p>}
  </>}} tab={tab} availableTabs={[]} navigation={[]} guard={()=>true}/>;
  if (tab === 'nodes' || tab === 'connections') return <Navigate replace to={'/management/network-records?'+new URLSearchParams({systemId,section:tab})} state={location.state}/>;
  const name = result.value.values['name'+language[0].toUpperCase()+language.slice(1)] || result.value.values.nameEn || result.value.values.nameFr || result.value.values.nameAr || result.value.values.code;
  return <PipelineSystemWorkspace t={t} admission={{kind:'admitted',scopeId:id,name}} tab={tab}
    availableTabs={['information','pipelines','facilities','elevation','schematic','map']} state={location.state}
    navigation={[{to:origin,label:'orgBackToRecords'},{to:'/network/map',label:'sharedMapTitle'},{to:'/management/network-records?'+new URLSearchParams({systemId,section:'nodes'}),state:location.state,label:'systemNodeRecords'},{to:'/management/network-records?'+new URLSearchParams({systemId,section:'connections'}),state:location.state,label:'systemConnectionRecords'}]} guard={()=>guard.current()}>
    {(tab==='information'||tab==='facilities') && <TopologyManagement key={systemId+':'+tab} directSystemId={systemId} directSystemSection={tab==='information'?undefined:tab} draftGuard={guard} onAcknowledged={result.revalidateAdmitted} />}
    {tab==='pipelines' && <SystemPipelineMembers scopeId={id} canonical/>}
    {(tab==='map'||tab==='elevation') && <ApiNetworkRoute key={id} scopeId={id} view={tab} canonical/>}
    {tab==='schematic' && company && <CanonicalSystemDiagram key={id} scopeId={id} company={company} facilityReadable={Boolean(permissions.value?.includes('facility.read'))}/>}
  </PipelineSystemWorkspace>;
}

function CanonicalSystemDiagram({scopeId,company,facilityReadable}:{scopeId:string;company:string;facilityReadable:boolean}){
  const {readWorkspace,t,language,profile}=useWorkspace();
  const location=useLocation();
  const read=useMemo(()=>readWorkspace?(path:string,signal:AbortSignal)=>readWorkspace(path,signal,language):undefined,[readWorkspace,language,profile]);
  const page=useScopedRead(read,scopeId,scopedPath('/network/pipelines',scopeId),decodePipelinePage,appendPipelinePage);
  const cursor=page.value?.nextAfterId;
  useEffect(()=>{if(cursor&&!page.loading&&!page.failure)page.more(scopedPath('/network/pipelines',scopeId,{afterId:cursor}));});
  const ids=useMemo(()=>page.value&&!cursor&&!page.failure&&!page.loading?page.value.items.map(item=>item.pipelineId):undefined,[page.value,cursor,page.failure,page.loading]);
  const geometry=useScopedSystemGeometry(read,scopeId,ids,undefined,true,language);
  const decode=useCallback((value:unknown,scope:string)=>decodeSchematic(value,scope),[]);
  const graph=useScopedRead(read,scopeId,scopedPath('/network/schematic',scopeId),decode);
  if(geometry.denied||page.failure==='workspaceReadDenied'||graph.failure==='workspaceReadDenied')return <p role="alert">{t('workspaceReadDenied')}</p>;
  const routes=(ids??[]).flatMap(id=>{const route=geometry.routes?.get(id)?.workspaceRoute;return route?[route]:[];});
  return <><ReadStatus result={page} t={t}/><ReadStatus result={graph} t={t}/>
    {geometry.loading&&<p role="status">{t('workspaceReadLoading')}</p>}
    {ids?.some(id=>geometry.routes?.get(id)?.failure)&&<p role="alert">{t('workspaceReadUnavailable')} <button type="button" onClick={geometry.retry}>{t('retry')}</button></p>}
    {graph.value&&!graph.failure&&ids&&!geometry.loading&&<SystemPhysicalDiagram routes={routes} graph={graph.value} read={facilityReadable?read:undefined} company={company}
      scopeId={scopeId} t={t} language={language} registerOrigin={registerReturn(location.state,'systems')}/>}
  </>;
}

function SystemPipelineMembers({ scopeId, canonical = false }: { scopeId: string; canonical?: boolean }) {
  const { readWorkspace, t } = useWorkspace();
  const location = useLocation();
  const registerOrigin = canonical ? registerReturn(location.state, 'systems') : undefined;
  const path = scopedPath('/network/pipelines', scopeId);
  const page = useScopedRead(readWorkspace, scopeId, path, decodePipelinePage, appendPipelinePage);
  return <section className="panel asset-detail" aria-label={t('netPipelines')}>
    <h2>{t('netPipelines')}</h2>
    <ReadStatus result={page} t={t} />
    {page.value && !page.failure && <ul className="workspace-resource-list system-member-list">
      {page.value.items.map(item => <li key={item.pipelineId}><bdi>{item.code}</bdi><Link to={pipelineLink(item.pipelineId)}
        state={{ scopeId, pipelineId: item.pipelineId, systemWorkspace: canonical, originView: canonical ? 'pipelines' : undefined, registerOrigin }}><bdi>{item.label}</bdi></Link></li>)}
    </ul>}
    {page.value?.nextAfterId && !page.failure && <button type="button" className="secondary" disabled={page.loading}
      onClick={() => page.more(scopedPath('/network/pipelines', scopeId, { afterId: page.value!.nextAfterId! }))}>{t('mapLoadPipelines')}</button>}
  </section>;
}

function ApiNetworkRoute({ view, scopeId, canonical = false }: { view: 'map' | 'elevation'; scopeId: string; canonical?: boolean }) {
  const [discovery, setDiscovery] = useState(0);
  return <NetworkRoute key={discovery} scopeId={scopeId} view={view} canonical={canonical} rediscover={() => setDiscovery(value => value + 1)} />;
}

function CanonicalCombinedProfiles(props: Parameters<typeof CombinedSystemElevationProfiles>[0]) {
  const {readWorkspace,profile,language}=useWorkspace();
  const routes=useMemo(()=>props.items.flatMap(item=>{
    const route=props.geometry.routes?.get(item.pipelineId)?.workspaceRoute;
    return route?[route]:[];
  }),[props.items,props.geometry.routes]);
  const read=useCallback(async (_path:string,signal:AbortSignal)=>{
    if(!readWorkspace||!profile)throw new Error('Missing admitted session');
    const placements=new Map<string,MeasuredPlacement>();
    // Stop on denied read; no placement-dependent content from a stale or partial authorization.
    for(const route of routes){
      signal.throwIfAborted();
      placements.set(route.pipeline.pipelineId,await readMeasuredPlacement(readWorkspace,signal,route,profile.username,language));
    }
    return placements;
  },[routes,readWorkspace,profile,language]);
  const decode=useCallback((value:unknown)=>value as ReadonlyMap<string,MeasuredPlacement>,[]);
  const scope=routes[0]?.pipeline.systemScopeId;
  const result=useScopedRead(readWorkspace&&profile?read:undefined,scope,
    scope&&!props.geometry.loading&&!props.listIncomplete?workspacePlacementsPath(routes[0].pipeline.pipelineId):undefined,decode);
  if(result.failure==='workspaceReadDenied')return <p role="alert">{props.t('workspaceReadDenied')}</p>;
  if(result.loading)return <p role="status">{props.t('workspaceReadLoading')}</p>;
  if(result.failure)return <div className="scope-actions"><p role="alert">{props.t(result.failure)}</p><button type="button" onClick={result.retry}>{props.t('retry')}</button></div>;
  return <CombinedSystemElevationProfiles {...props} placements={result.value}/>;
}

function NetworkRoute({ view, scopeId, rediscover, canonical }: { view: 'map' | 'elevation'; scopeId: string; rediscover: () => void; canonical: boolean }) {
  const { readWorkspace, language, t } = useWorkspace();
  const company = scopeId.startsWith('company:');
  const navigate = useNavigate();
  const location = useLocation();
  const registerOrigin = canonical ? registerReturn(location.state, 'systems') : undefined;
  const rawHistory = networkHistory(location.state);
  const history = rawHistory?.scopeId === scopeId ? rawHistory : undefined;
  const pipelineId = history?.pipelineId;
  const requestedFacility = history?.facility;
  const requestedFilter = company ? history?.systemFilter : undefined;
  const selectPipeline = useCallback((id: string) => {
    void navigate(contextualLink(scopeId, view, canonical), {
      replace: true, state: { scopeId, registerOrigin, pipelineId: id, systemFilter: requestedFilter, facility: requestedFacility, profileMode: view === 'elevation' ? 'pipeline' : undefined }, preventScrollReset: true,
    });
  }, [navigate, scopeId, view, canonical, registerOrigin, requestedFilter, requestedFacility]);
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
  const mapAssetLink = assetLink;
  const allItems = useMemo(() =>
    [...new Map(page.value?.items.map((item) => [item.pipelineId, item])).values()], [page.value]);
  const contexts = useMemo(() => [...new Map([...(page.value?.systemContexts ?? []), ...(assetPage.value?.systemContexts ?? [])].map(row => [row.scopeId, row])).values()], [page.value, assetPage.value]);
  const systemFilter = contexts.some(context => context.scopeId === requestedFilter) ? requestedFilter : undefined;
  const items = useMemo(() => allItems.filter(item => !systemFilter || item.systemScopeId === systemFilter), [allItems, systemFilter]);
  const mapAssets = useMemo(() => allAssets.filter(item => !systemFilter || item.systemScopeIds.includes(systemFilter)), [allAssets, systemFilter]);
  const membership = useMemo(() => Object.fromEntries(allItems.flatMap(item => item.systemScopeId ? [[item.pipelineId, item.systemScopeId]] : [])), [allItems]);
  const cursor = page.value?.nextAfterId;
  const [profilePage,setProfilePage]=useState(0);
  const [listDenied, setListDenied] = useState(false);
  const systemElevation = view === 'elevation' && !company;
  const solePipeline = !company && items.length === 1 && cursor === null ? items[0].pipelineId : undefined;
  const selected = pipelineId && items.some(item => item.pipelineId === pipelineId) ? pipelineId : solePipeline;
  const lookingForSelection = !!pipelineId && !selected && !!cursor && history?.profileMode !== 'system';
  const systemProfiles = systemElevation && (canonical && history?.profileMode !== 'pipeline' || history?.profileMode === 'system' ||
    (history?.profileMode !== 'pipeline' && !selected && !lookingForSelection));
  useEffect(() => {
    if (systemElevation && page.failure === 'workspaceReadDenied') setListDenied(true);
    if ((view === 'map' || lookingForSelection || (canonical&&systemProfiles)) && cursor && !page.loading && !page.failure) page.more(path(cursor));
  });
  const profilePageIndex=Math.min(profilePage,Math.max(0,Math.ceil(allItems.length/50)-1));
  const profileItems=useMemo(()=>canonical?allItems:allItems.slice(profilePageIndex*50,(profilePageIndex+1)*50),[canonical,allItems,profilePageIndex]);
  const elevationSelection = view === 'elevation' ? selected : undefined;
  const activeIds = useMemo(() => {
    if (!page.value || listDenied || page.failure === 'workspaceReadDenied') return undefined;
    if (view === 'map') return !page.loading && (!cursor || page.failure)
      ? allItems.map(item => item.pipelineId) : undefined;
    if (systemProfiles) return !canonical || (!page.loading && (!cursor || page.failure)) ? profileItems.map(item => item.pipelineId) : undefined;
    return elevationSelection ? [elevationSelection] : undefined;
  }, [page.value, page.loading, page.failure, listDenied, view, cursor, allItems, systemProfiles, profileItems, elevationSelection, canonical]);
  const system = useScopedSystemGeometry(readWorkspace, scopeId, activeIds, company ? membership : undefined, systemElevation, canonical && systemProfiles ? language : undefined);
  const systemRoutes = useMemo(() => (activeIds ?? []).flatMap(id => {
    const route = system.routes?.get(id)?.route;
    return route && (!company || !systemFilter || route.pipeline.systemScopeId === systemFilter) &&
      (!company || route.pipeline.systemScopeId === membership[id]) ? [route] : [];
  }), [activeIds, system.routes, company, systemFilter, membership]);
  const facility = mapAssets.some(asset => asset.assetId === requestedFacility) ? requestedFacility : undefined;
  function inspectFacility(href: string, id: string) {
    void navigate(href, { state: { scopeId, registerOrigin, pipelineId: selected, systemFilter, facility: id, systemWorkspace: canonical, originView: 'map' } });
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

  const CombinedProfiles=canonical?CanonicalCombinedProfiles:SystemElevationProfiles;
  const blocked = listDenied || system.denied || page.failure === 'workspaceReadDenied' ||
    (company && assetPage.failure === 'workspaceReadDenied');
  if (blocked) return <ReadStatus result={{
    loading: false, failure: 'workspaceReadDenied', retry: () => {
      void navigate(contextualLink(scopeId, view, canonical), { replace: true, state: registerOrigin ? {registerOrigin} : undefined });
      rediscover();
    },
  }} t={t} />;

  return (
    <>
      <ReadStatus result={page} t={t} />
      {page.value && !items.length && !page.loading && !page.failure && <p role="status">{t('mapNoPipelines')}</p>}
      {systemElevation && !canonical && items.length > 0 && <div className="scope-actions" role="group" aria-label={t('networkElevation')}>
        <button type="button" className="secondary" aria-pressed={systemProfiles} onClick={() => {
          void navigate(contextualLink(scopeId, 'elevation', canonical), {
            replace: true, state: { ...history, scopeId, registerOrigin, pipelineId: selected, profileMode: 'system' },
          });
        }}>{t('systemProfiles')}</button>
        <button type="button" className="secondary" aria-pressed={!systemProfiles} onClick={() => {
          void navigate(contextualLink(scopeId, 'elevation', canonical), {
            replace: true, state: { ...history, scopeId, registerOrigin, pipelineId: selected, profileMode: 'pipeline' },
          });
        }}>{t('individualProfile')}</button>
      </div>}
      {(!canonical || !systemProfiles) && (items.length > 0 || (company && view === 'map' && contexts.length > 0)) && (
        <div className="scope-actions map-picker">
          {company && view === 'map' && contexts.length > 0 && <label>{t('companySystemFilter')}
            <select value={systemFilter ?? ''} onChange={event => {
              const filter = event.target.value;
              const compatible = selected && (!filter || membership[selected] === filter);
              const matchingFacility = facility && mapAssets.some(asset => asset.assetId === facility
                && (!filter || asset.systemScopeIds.includes(filter)));
              void navigate(contextualLink(scopeId, 'map', canonical), { replace: true, preventScrollReset: true,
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
            <Link className="secondary" to={pipelineLink(selected)} state={{ scopeId, registerOrigin, pipelineId: selected, systemFilter, facility, systemWorkspace: canonical, originView: 'map' }}>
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
        <CombinedProfiles key={canonical?scopeId:profilePageIndex} items={profileItems} geometry={system}
          discovered={allItems.length} listIncomplete={!!cursor || !!page.failure}
          onSelect={selectPipeline} language={language} t={t} />
        {!canonical&&<div className="scope-actions">
          {profilePageIndex > 0 && <button type="button" className="secondary"
            onClick={() => setProfilePage(profilePageIndex - 1)}>{t('profilesPreviousPage')}</button>}
          {(cursor || allItems.length > (profilePageIndex + 1) * 50) && !page.failure &&
            <button type="button" className="secondary" disabled={page.loading || system.loading} onClick={() => {
              if (allItems.length <= (profilePageIndex + 1) * 50 && cursor) page.more(path(cursor));
              setProfilePage(profilePageIndex + 1);
            }}>{t('profilesNextPage')}</button>}
        </div>}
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

const pipelineTabs = ['information', 'alarms', 'elevation', 'schematic', 'segments', 'coordinates', 'facilities', 'suppliers'] as const;

function catalogText(value: { code: string; label: string } | null) {
  return value && (value.code === value.label ? value.label : value.label + ' · ' + value.code);
}

function productName(code: string, t: Translate) {
  const label = productLabel(code, t);
  const suffix = ' (' + code + ')';
  return label.endsWith(suffix) ? label.slice(0, -suffix.length) : label;
}

function assetValue(value: string | number | null, language: Language, t: Translate, unit?: string) {
  if (value === null) return t('assetNotRecorded');
  return typeof value === 'number' ? new Intl.NumberFormat(language, { maximumFractionDigits: 12 }).format(value) + (unit ? ' ' + unit : '') : value;
}

function AssetFields({ fields, language, t }: {
  fields: [Message, string | number | null, string?][]; language: Language; t: Translate;
}) {
  return <InformationFields missing={t('assetNotRecorded')} fields={fields.map(([label, value, unit]) =>
    ({ key: label, label: t(label), value: assetValue(value, language, t, unit) }))} />;
}

function FactGroup({ title, fields, children }: {
  title: Message; fields?: Parameters<typeof AssetFields>[0]['fields']; children?: ReactNode;
}) {
  const { language, t } = useWorkspace();
  return <InformationSection heading={t(title)}>
    {children}
    {fields && <AssetFields language={language} t={t} fields={fields} />}
  </InformationSection>;
}

function useAssetDenial(base: ReturnType<typeof useScopedRead>, readKey: string) {
  const { clearMapPresentation } = useWorkspace();
  const {clear:clearSymbols,reset:resetSymbols}=useFacilityCatalog();
  const [denied, setDenied] = useState<string>();
  const onDenied = useCallback(() => {
    setDenied(readKey);
    clearMapPresentation?.();
    clearSymbols();
  }, [clearMapPresentation, readKey, clearSymbols]);
  const deniedBase = base.failure === 'workspaceReadDenied';
  useLayoutEffect(() => { if (deniedBase) {clearMapPresentation?.();clearSymbols();} }, [clearMapPresentation, deniedBase,clearSymbols]);
  return { blocked: denied === readKey, onDenied, retry: () => { setDenied(undefined); resetSymbols(); base.retry(); } };
}

function AssetTabStatus({ result, onDenied }: {
  result: Pick<ReturnType<typeof useScopedRead>, 'failure' | 'loading' | 'retry'>; onDenied: () => void;
}) {
  const { t } = useWorkspace();
  const denied = result.failure === 'workspaceReadDenied';
  useLayoutEffect(() => { if (denied) onDenied(); }, [denied, onDenied]);
  return <ReadStatus result={result} t={t} />;
}

function AssetAlarmTab({ id, facility, onDenied }: { id: string; facility: boolean; onDenied: () => void }) {
  const { readWorkspace, language, t } = useWorkspace();
  const [cursor, setCursor] = useState<string | null>(null);
  const decode = useCallback((value: unknown) => decodeWorkspaceAlarms(value, id, facility, cursor), [id, facility, cursor]);
  const result = useScopedRead(readWorkspace, id, workspaceAlarmsPath(id, language, facility, cursor), decode);
  const dateFormat = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });
  return <section className="panel asset-tab-content" aria-label={t('assetAlarms')}>
    <AssetTabStatus result={result} onDenied={onDenied} />
    {result.value && <>
      {result.value.items.length === 0 && <p role="status">{t('assetAlarmsEmpty')}</p>}
      <ul className="asset-records">{result.value.items.map(item => <li key={item.alarmId}>
        <h3><bdi>{item.alarmNumber} · {item.title}</bdi></h3>
        <AssetFields language={language} t={t} fields={[
          ['kind', catalogText(item.type)], ['assetSeverity', catalogText(item.severity)],
          ['assetStatus', catalogText(item.status) ?? t('assetUnknownStatus')],
          ['assetRaised', dateFormat.format(new Date(item.raisedAt)) + ' UTC'],
          ['assetDetected', dateFormat.format(new Date(item.firstDetectedAt)) + ' UTC'],
          ['assetAlarmRevision', item.topologyRevisionId],
        ]} />
      </li>)}</ul>
      {result.value.nextAfterId && <button type="button" className="secondary" onClick={() => setCursor(result.value?.nextAfterId ?? null)}>{t('assetNextAlarms')}</button>}
    </>}
    {cursor && result.failure !== 'workspaceReadDenied' && <button type="button" className="secondary" onClick={() => setCursor(null)}>{t('assetFirstPage')}</button>}
  </section>;
}

function AssetCompositionTab({ id, onDenied, facilitiesManaged = false, equipmentManaged = false }: { id: string; onDenied: () => void; facilitiesManaged?: boolean; equipmentManaged?: boolean }) {
  const { readWorkspace, language, t } = useWorkspace();
  const [child, setChild] = useState<string | null>(null);
  const [equipment, setEquipment] = useState<string | null>(null);
  const decode = useCallback((value: unknown) => decodeWorkspaceComposition(value, id, child, equipment), [id, child, equipment]);
  const result = useScopedRead(readWorkspace, id, workspaceCompositionPath(id, language, child, equipment), decode);
  const contents = result.value;
  return <section className="asset-tab-content" aria-label={t('assetComposition')}>
    <AssetTabStatus result={result} onDenied={onDenied} />
    {contents && <>
      {!facilitiesManaged && <section className="panel"><h2>{t('assetChildren')}</h2>
        {contents.children.items.length === 0 && <p>{t('assetNoChildren')}</p>}
        <ul className="asset-records">{contents.children.items.map(item => <li key={item.assetId}>
          <Link to={assetLink(item.assetId)}><FacilitySymbol reference={item.graphicalSymbolRef}/><bdi>{item.label} · {item.code}</bdi></Link>
          <AssetFields language={language} t={t} fields={[[ 'kind', catalogText(item.facilityType)], ['assetStatus', catalogText(item.assetStatus)]]} />
        </li>)}</ul>
        {contents.children.nextAfterId && <button type="button" className="secondary" onClick={() => setChild(contents.children.nextAfterId)}>{t('assetNextChildren')}</button>}
        {child && <button type="button" className="secondary" onClick={() => setChild(null)}>{t('assetFirstPage')}</button>}
      </section>}
      {!equipmentManaged && <section className="panel"><h2>{t('assetEquipment')}</h2>
        {contents.equipment.items.length === 0 && <p>{t('assetNoEquipment')}</p>}
        <ul className="asset-records">{contents.equipment.items.map(item => <li key={item.installationId}>
          <h3><bdi>{item.label} · {item.code}</bdi></h3>
          <AssetFields language={language} t={t} fields={[
            ['kind', catalogText(item.equipmentType)], ['assetStatus', catalogText(item.assetStatus)],
            ['assetModel', item.modelLabel + ' · ' + item.modelCode], ['assetInstalled', item.installationDate],
            ['assetCommissioned', item.commissioningDate],
          ]} />
        </li>)}</ul>
        {contents.equipment.nextAfterId && <button type="button" className="secondary" onClick={() => setEquipment(contents.equipment.nextAfterId)}>{t('assetNextEquipment')}</button>}
        {equipment && <button type="button" className="secondary" onClick={() => setEquipment(null)}>{t('assetFirstPage')}</button>}
      </section>}
    </>}
  </section>;
}

function useMeasuredPlacement(route: WorkspaceRouteGeometry, selectedGraph: ReturnType<typeof decodeSchematic> | undefined, enabled: boolean) {
  const { readWorkspace, profile, language } = useWorkspace();
  const read = useCallback((_path: string, signal: AbortSignal) => {
    if (!readWorkspace || !profile) throw new Error('Missing admitted session');
    return readMeasuredPlacement(readWorkspace, signal, route, profile.username, language, selectedGraph);
  }, [readWorkspace, profile, language, route, selectedGraph]);
  // The read returns an already admitted local projection, never raw transport data.
  const decode = useCallback((value: unknown) => value as MeasuredPlacement, []);
  const id = route.pipeline.pipelineId;
  return useScopedRead(enabled && readWorkspace && profile ? read : undefined, id,
    enabled ? workspacePlacementsPath(id) : undefined, decode);
}

function MeasuredPlacementFeedback({ result, onDenied, suppressQualityWarnings = false }: {
  result: ReturnType<typeof useMeasuredPlacement>; onDenied: () => void; suppressQualityWarnings?: boolean;
}) {
  const { t } = useWorkspace();
  const denied = result.failure === 'workspaceReadDenied';
  useLayoutEffect(() => { if (denied) onDenied(); }, [denied, onDenied]);
  if (denied) return null;
  if (result.loading) return <p role="status">{t('workspaceReadLoading')}</p>;
  const unavailable = result.failure === 'workspaceReadUnavailable';
  const malformed = result.value?.kind === 'malformed';
  const projection = result.value?.kind === 'ready' ? result.value.projection : undefined;
  const partial = projection && (projection.rejectedConnectionIds.length || projection.unplacedSegmentIds.length || projection.partialSegmentIds.length);
  const message = unavailable ? 'branchUnavailable' : suppressQualityWarnings ? undefined
    : malformed ? 'branchMalformed' : partial ? 'branchPartial' : undefined;
  return message ? <div className="branch-feedback" aria-live="polite"><p>{t(message)}</p>
    <button type="button" className="secondary" onClick={result.retry}>{t('branchRetry')}</button>
  </div> : null;
}

function SelectedElevation({ route, onDenied }: { route: WorkspaceRouteGeometry; onDenied: () => void }) {
  const { readWorkspace, language, t } = useWorkspace();
  const id = route.pipeline.pipelineId;
  const system = route.pipeline.systemScopeId!;
  const decode = useCallback((value: unknown) => decodeSchematic(value, system, id), [system, id, language]);
  const catalogue = useScopedRead(readWorkspace, id, workspaceSchematicPath(id), decode);
  const graph = catalogue.value;
  const result = useMeasuredPlacement(route, graph, !!graph);
  // Segment endpoint references are independently admitted by geometry, but
  // their facility type is not part of that contract. Resolve missing types
  // through the existing protected asset detail endpoint, once per asset.
  const readSegmentFacilities = useCallback(async (_path: string, signal: AbortSignal) => {
    if (!readWorkspace || !graph || graph.asOfDate !== route.asOfDate) throw new Error('Missing matching catalogue');
    const facilities = new Map(graph.facilities.map(facility => [facility.assetId, facility]));
    const endpoints = new Set(route.segmentDetails.flatMap(detail =>
      [detail.departureFacility?.assetId, detail.arrivalFacility?.assetId].filter((assetId): assetId is string => !!assetId)));
    for (const assetId of endpoints) {
      if (facilities.has(assetId)) continue;
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const detail = decodeWorkspaceAsset(await readWorkspace(workspaceAssetPath(assetId, language), signal), assetId);
      if (detail.asOfDate !== route.asOfDate || !detail.asset.systemScopeIds.includes(system)) throw new Error('Mismatched facility context');
      facilities.set(assetId, { assetId, code: detail.asset.code, label: detail.asset.label,
        facilityTypeCode: detail.asset.facilityTypeCode, markerKind: detail.information.markerKind,
        graphicalSymbolRef: detail.asset.graphicalSymbolRef });
    }
    return [...facilities.values()];
  }, [readWorkspace, graph, route, language, system]);
  const decodeFacilities = useCallback((value: unknown) => value as NonNullable<typeof graph>['facilities'], []);
  const endpointCatalogue = useScopedRead(graph && !result.loading && result.failure !== 'workspaceReadDenied' ? readSegmentFacilities : undefined,
    id, graph && !result.loading && result.failure !== 'workspaceReadDenied' ? workspaceSchematicPath(id) : undefined, decodeFacilities);
  const facilities = endpointCatalogue.value;
  return <>
    <AssetTabStatus result={catalogue} onDenied={onDenied} />
    <MeasuredPlacementFeedback result={result} onDenied={onDenied} suppressQualityWarnings />
    <AssetTabStatus result={endpointCatalogue} onDenied={onDenied} />
    {graph && !endpointCatalogue.loading && !endpointCatalogue.failure && facilities && !catalogue.loading && !catalogue.failure && !result.loading && result.failure !== 'workspaceReadDenied' && <NetworkElevationProfile route={route} language={language} t={t} pipelineDetail facilities={facilities}
      placement={result.value?.kind === 'ready' ? result.value : undefined} />}
  </>;
}

function SelectedSchematic({ id, system, route, onDenied, evidence, returnContext, guard }: {
  id: string; system: string; route: WorkspaceRouteGeometry; onDenied: () => void;
  evidence: boolean; returnContext: ReturnType<typeof pipelineHistory>; guard: () => boolean;
}) {
  const { readWorkspace, t, language } = useWorkspace();
  const decode = useCallback((value: unknown) => decodeSchematic(value, system, id), [id, system, language]);
  const result = useScopedRead(readWorkspace, id, workspaceSchematicPath(id), decode);
  const graph = result.value;
  const placement = useMeasuredPlacement(route, graph, !evidence && !!graph);
  const location = useLocation();
  const admitted = useMemo(() => new Set(route.segmentDetails.map(row => row.segmentId)), [route]);
  const [segment, setSegment] = useState<string | undefined>(() => {
    const state: unknown = location.state;
    if (!state || typeof state !== 'object' || !('schematicSelection' in state)) return undefined;
    const selection = state.schematicSelection;
    if (!selection || typeof selection !== 'object') return undefined;
    if (!('pipelineId' in selection) || selection.pipelineId !== id ||
        !('system' in selection) || selection.system !== system ||
        !('asOfDate' in selection) || selection.asOfDate !== route.asOfDate ||
        !('language' in selection) || selection.language !== language ||
        !('segmentId' in selection) || typeof selection.segmentId !== 'string' ||
        !admitted.has(selection.segmentId)) return undefined;
    return selection.segmentId;
  });
  const state = { ...returnContext, schematicSelection: segment === undefined ? undefined : {
    pipelineId: id, system, asOfDate: route.asOfDate, language, segmentId: segment,
  } };
  const schematicPath = pipelineLink(id) + '/schematic';
  return <>
    <AssetTabStatus result={result} onDenied={onDenied} />
    {graph && <>
      {!evidence ? <>
        <MeasuredPlacementFeedback result={placement} onDenied={onDenied} />
        {!placement.loading && placement.failure !== 'workspaceReadDenied' && <PipelinePhysicalDiagram route={route} graph={graph} t={t} language={language}
          placement={placement.value?.kind === 'ready' ? placement.value : undefined}
          selectedSegmentId={segment} onSelect={setSegment} assetLink={assetLink} guard={guard} />}
      </> : <>
      <Link className="pipeline-evidence-link" to={schematicPath} state={state}>{t('returnPhysicalSchematic')}</Link>
      <details className="engineering-evidence"><summary>{t('readEvidence')}</summary>
        <p>{t('currentTopology')} · {t('graphDate')} <bdi>{graph.asOfDate}</bdi> · {t('physicalDate')} <bdi>{route.asOfDate}</bdi></p>
        <RevisionReference revision={graph.latestPublishedRevision} />
      </details>
      {graph.nodes.length > 0 && <NetworkSchematic graph={graph}
        match={edge => edge.pipelineId === route.pipeline.pipelineId && graph.asOfDate === route.asOfDate
          && edge.segmentId && admitted.has(edge.segmentId) ? edge.segmentId : undefined}
        onSegment={setSegment} assetLink={assetLink} facilityState={facility => ({ facility, fromSchematic: false })} t={t} />}
      {!graph.nodes.length && !graph.endpointAttachments.length && <p role="status">{t('emptyNetwork')}</p>}
      {graph.endpointAttachments.length > 0 && <section className="panel schematic-evidence">
        <h2>{t('schematicDeclarations')}</h2>
        <ul>{graph.endpointAttachments.map(row => <li key={row.role}>
          {t(row.role === 'DEPARTURE' ? 'schematicDeparture' : 'schematicArrival')} ·
          <Link to={assetLink(row.assetId)}><bdi>{graph.facilities.find(item => item.assetId === row.assetId)?.label}</bdi></Link>
        </li>)}</ul>
      </section>}
      <PipelineSegmentInspector compact route={route} language={language} t={t} assetLink={assetLink}
        selectedSegmentId={segment} onSelect={setSegment} />
      </>}
    </>}
  </>;
}

// Independent engineering admission does not confer operational network access.
// Resolve the current actor and company, then ask the owning API for the exact ID.
function useIndependentOwnerDetail<T>(enabled: boolean, resource: string | undefined, endpoint: string | undefined,
  permission: string, decode: (raw: unknown, id: string) => T) {
  const { readWorkspace, language, profile } = useWorkspace();
  const read = useMemo(() => readWorkspace ? (path: string, signal: AbortSignal) => readWorkspace(path, signal, language) : undefined,
    [readWorkspace, language, profile]);
  const actor = useScopedRead(read, enabled ? profile?.username : undefined, enabled ? '/me/profile' : undefined, managementProfile);
  const company = actor.value?.userTypeCode === 'HUMAN' && actor.value.username === profile?.username && !actor.failure && !actor.loading
    ? String(actor.value.companyId) : undefined;
  const permissionDecode = useCallback((raw: unknown) => companyPermissions(raw, Number(company)), [company]);
  const permissions = useScopedRead(read, company, company ? '/me/permissions?companyId=' + company : undefined, permissionDecode);
  const allowed = Boolean(permissions.value?.includes(permission) && !permissions.loading && !permissions.failure);
  const result = useScopedRead(read, resource, enabled && allowed && company && endpoint
    ? topologyOwner.scoped(endpoint, company) : undefined, decode);
  return { ...result, loading: actor.loading || permissions.loading || result.loading };
}

export function ApiPipelineInformation({ tab = 'information', evidence = false }: { tab?: typeof pipelineTabs[number]; evidence?: boolean }) {
  const context = useWorkspace();
  const { readWorkspace, language, t } = context;
  const { pipelineId } = useParams();
  const location = useLocation();
  const history = pipelineHistory(location.state);
  const path = validResourcePath(pipelineId, id => workspaceGeometryPath(id, language));
  const decode = useCallback((value: unknown, id: string) => decodeWorkspaceGeometry(value, id), [location.key]);
  const result = useScopedRead(readWorkspace, pipelineId, path, decode);
  const { blocked, onDenied, retry } = useAssetDenial(result, location.key + language);
  const info = blocked || result.failure ? undefined : result.value;
  const independentMode = !blocked && result.failure === 'workspaceReadDenied';
  const ownerId = validResourcePath(pipelineId, registerId);
  const owner = useIndependentOwnerDetail(independentMode && Boolean(ownerId), ownerId,
    ownerId ? '/topology/pipelines/' + ownerId : undefined, topologyOwner.readPermission, topologyOwner.independentPipelineRecord);
  const independent = owner.failure ? undefined : owner.value;
  const system = info?.pipeline.systemScopeId ?? (independent ? 'pipeline-system:' + independent.systemId : undefined);
  const returnContext = info && system && history?.scopeId === system && history.pipelineId === pipelineId ? history : undefined;
  const recorded = info?.information;
  const display = (value: string | number | null, unit?: string) => engineeringDisplay(value, language, t, unit);

  const pipelineTitle = info?.pipeline.label;
  const ownerTab = ['information','segments','coordinates','facilities','suppliers'].includes(tab);
  const refresh = () => { if (independentMode) owner.revalidateAdmitted(); else retry(); };

  return <PipelineWorkspace title={pipelineTitle} independentMode={independentMode} independentAdmission={Boolean(independent)} key={pipelineId + ':' + language} context={context} pipelineId={pipelineId}
    system={system} state={location.state} mapState={returnContext}
    mapLink={returnContext ? contextualLink(returnContext.scopeId, returnContext.systemWorkspace ? returnContext.originView ?? 'map' : 'map', returnContext.systemWorkspace) : '/network/map'}
    mapReturnLabel={returnContext?.systemWorkspace && returnContext.originView === 'pipelines' ? 'orgBackToRecords' :
      returnContext?.systemWorkspace && returnContext.originView === 'schematic' ? 'backNetwork' : undefined}
    elevationLink={info && system && history?.pipelineId === pipelineId ? contextualLink(system, 'elevation', returnContext?.systemWorkspace) : undefined}
    tab={tab} infoPresent={Boolean(info && pipelineId)} loading={result.loading || owner.loading} failed={Boolean(result.failure || blocked)}
    retry={refresh} readStatus={<>{!path && <p role="alert">{t('workspaceReadDenied')}</p>}
      {owner.loading && !independent ? <p role="status">{t('workspaceReadLoading')}</p> :
        !(independent && ownerTab) && <ReadStatus result={blocked ? { loading: false, failure: 'workspaceReadDenied', retry } : result} t={t} />}</>}
    render={(section, guard, endpoints) => info && pipelineId && <>
      {tab === 'information' && recorded && <>
        <div className="asset-groups pipeline-information">
          <FactGroup title="factSummary">
            {section(['profile', 'status', 'lifecycle'], (editors,parent,ownerValue) => <InformationFields className="pipeline-summary-fields" missing={t('assetNotRecorded')} editors={editors} fields={[
            { key: 'pipelineSystem', label: t('systemScope'), value: parent },
            { key: 'code', label: t('netCode'), value: info.pipeline.code },
            { key: 'name', label: t('netName'), value: info.pipeline.label },
            { key: 'ownerOrganizationUnitId', label: t('netOwnerOrganizationUnitId'), value: ownerValue },
            { key: 'pipelineTypeId', label: t('kind'), value: recorded.pipelineType.label },
            { key: 'operationalStatusId', label: t('assetStatus'), value: recorded.operationalStatus.label },
            { key: 'product', label: t('product'), value: recorded.productCode && productName(recorded.productCode, t) },
            { key: 'installationDate', label: t('assetInstalled'), value: recorded.installationDate },
            { key: 'commissioningDate', label: t('assetCommissioned'), value: recorded.commissioningDate },
            { key: 'decommissioningDate', label: t('netDecommissioningDate'), value: recorded.decommissioningDate },
            { key: 'retirementDate', label: t('netRetirementDate'), value: recorded.retirementDate },
          ]} />)}
          </FactGroup>
          <FactGroup title="factPhysical">
            {section(['technical'], editors => <InformationFields missing={t('assetNotRecorded')} editors={editors} fields={[
              { key: 'lengthKm', label: t('assetLength'), value: display(recorded.lengthKm, 'km') },
              { key: 'nominalConstructionMaterial', label: t('assetMaterial'), value: recorded.nominalConstructionMaterial },
              { key: 'nominalDiameter', label: t('assetDiameter'), value: display(recorded.nominalDiameter) },
              { key: 'nominalThickness', label: t('assetThickness'), value: display(recorded.nominalThickness) },
              { key: 'nominalRoughness', label: t('assetRoughness'), value: display(recorded.nominalRoughness) },
            ]} />, 'physical')}
          </FactGroup>
          <InformationSection heading={t('pipelineLimits')} className="pipeline-limits">
            {section(['technical'], editors => <InformationLimitsTable heading={t('pipelineLimits')} item={t('limitItem')} design={t('factDesign')} operating={t('limitOperating')} rows={([
                ['limitMaxPressure', recorded.designMaxPressureBarAbsolute, recorded.operatingMaxPressureBarAbsolute, t('assetBarAbsolute')],
                ['limitMinPressure', recorded.designMinPressureBarAbsolute, recorded.operatingMinPressureBarAbsolute, t('assetBarAbsolute')],
                ['limitCapacity', recorded.designCapacity, recorded.operatingCapacity, 'm³/h'],
              ] satisfies [Message, number | null, number | null, string][]).map(([label, design, operating, unit])=>({
                key:label,label:t(label),
                design:editors[label === 'limitMaxPressure' ? 'designMaxPressureBarAbsolute' : label === 'limitMinPressure' ? 'designMinPressureBarAbsolute' : 'designCapacity'] ?? <bdi>{display(design, unit)}</bdi>,
                operating:editors[label === 'limitMaxPressure' ? 'operatingMaxPressureBarAbsolute' : label === 'limitMinPressure' ? 'operatingMinPressureBarAbsolute' : 'operatingCapacity'] ?? <bdi>{display(operating, unit)}</bdi>,
              }))}/>)}
          </InformationSection>
          {endpoints}
        </div>
      </>}
      {tab === 'information' && !recorded && endpoints && <div className="asset-groups pipeline-information">{endpoints}</div>}
      {tab === 'elevation' && <SelectedElevation key={location.key + language + pipelineId} route={info} onDenied={onDenied} />}
      {tab === 'schematic' && system && <SelectedSchematic key={location.key + language + pipelineId} route={info} id={pipelineId} system={system} onDenied={onDenied} evidence={evidence} returnContext={returnContext} guard={guard} />}
      {tab === 'alarms' && <p role="status">{t('assetAlarms')}</p>}
    </>} />;
}

function RouteCoverage({ route, t }: { route: RouteGeometry; t: Translate }) {
  const reference = routeReference(route);
  const lines = geographicRouteLines(route);
  if (reference === 'unsupported' || (!lines && route.segments.some(segment => segment.points.length > 1))) {
    return <p role="status">{t('gisUnsupported')}</p>;
  }
  return lines ? null : <p role="status">{t('mapNoRoute')}</p>;
}

function GeographicRouteDetails({ route, language, t }: {
  route: RouteGeometry; language: string; t: Translate;
}) {
  const number = new Intl.NumberFormat(language);
  return (
    <section className="panel network-map" aria-label={t('mapRoute')}>
      <h2><bdi>{route.pipeline.label}</bdi></h2>
      {route.asOfDate && route.pipeline.systemScopeId && <p className="network-reference">{t('currentTopology')} · <time dateTime={route.asOfDate}>{route.asOfDate}</time></p>}
      <p className="network-reference">{t('mapDatum')} <bdi>{route.horizontalReference ?? t('mapUnknownDatum')}</bdi></p>
      <RouteCoverage route={route} t={t} />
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

function ApiNetworkSchematic({ scopeId, canonical = false }: { scopeId: string; canonical?: boolean }) {
  const [generation, setGeneration] = useState(0);
  return <ConnectedSchematic key={generation} scopeId={scopeId} canonical={canonical} rediscover={() => setGeneration(value => value + 1)} />;
}

function ConnectedSchematic({ scopeId, rediscover, canonical }: { scopeId: string; rediscover: () => void; canonical: boolean }) {
  const { readWorkspace, t, language } = useWorkspace();
  const navigate = useNavigate();
  const location = useLocation();
  const registerOrigin = canonical ? registerReturn(location.state, 'systems') : undefined;
  const rawHistory = networkHistory(location.state);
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
  const decode = useCallback((value: unknown, scope: string) => decodeSchematic(value, scope, selected), [selected, language]);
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
    void navigate(contextualLink(scopeId, 'schematic', canonical), { replace: true, state: { scopeId, registerOrigin, pipelineId: id || undefined }, preventScrollReset: true });
  }
  function facilityState(id: string) {
    return { scopeId, registerOrigin, pipelineId: selected, facility: id, fromSchematic: true, systemWorkspace: canonical, originView: 'schematic' };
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
        <p className="network-reference">{t('currentTopology')} · {t('graphDate')} <bdi>{graph.value.asOfDate}</bdi></p>
        <RevisionReference revision={graph.value.latestPublishedRevision} />
        {selected && <p><Link to={pipelineLink(selected) + '/schematic'} state={{ scopeId, registerOrigin, pipelineId: selected, systemWorkspace: canonical, originView: 'schematic' }}>
          {t('graphInspect')}
        </Link></p>}
        {!graph.value.nodes.length && !graph.value.endpointAttachments.length && <p role="status">{t('emptyNetwork')}</p>}
        {graph.value.nodes.length > 0 && <NetworkSchematic key={scopeId + ':' + selected + ':' + language}
          graph={graph.value} endpoint={endpoint} assetLink={assetLink} facilityState={facilityState} t={t} />}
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
              aria-current={item.assetId === restoredFacility ? 'true' : undefined}><FacilitySymbol reference={item.graphicalSymbolRef} kind={item.markerKind}/><bdi>{item.label}</bdi></Link> · <bdi>{item.code}</bdi> · <bdi>{item.facilityTypeCode}</bdi>
          </li>)}</ul>
        </section>}
      </>}
      </>}
    </div>
  );
}

export function ApiAssetRegister({ engineering = false }: { engineering?: boolean }) {
  const { t } = useWorkspace();
  const scopeId = contextFromQuery(useLocation().search);
  const title = t(engineering ? 'engineering' : 'table');
  if (!scopeId || (engineering && scopeId.startsWith('company:'))) {
    return <WorkspacePage title={title}>
      {scopeId === null || scopeId ? <p role="alert">{t('workspaceReadDenied')}</p> :
        <ResourceDirectory path={engineering ? '/engineering' : '/network/assets'} engineering={engineering} />}
    </WorkspacePage>;
  }
  return <ScopedAssetRegister key={scopeId} scopeId={scopeId} title={title} register={engineering ? '/engineering' : '/network/assets'} />;
}

function ScopedAssetRegister({ scopeId, title, register }: {
  scopeId: string; title: string; register: '/engineering' | '/network/assets';
}) {
  const { readWorkspace, t } = useWorkspace();
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const path = (afterId?: string) => scopedPath('/network/assets', scopeId, {
    ...(query ? { q: query } : {}),
    ...(afterId ? { afterId } : {}),
  });
  const page = useScopedRead(readWorkspace, scopeId, path(), decodeAssetPage, appendAssetPage);
  return (
    <WorkspacePage title={title}>
      <div className="scope-actions"><Link to={register === '/engineering' ? '/network/assets' : '/engineering'}>{t(register === '/engineering' ? 'table' : 'engineering')}</Link></div>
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
                  <th scope="row"><Link to={assetLink(item.assetId)} state={{ scopeId, facility: item.assetId, assetRegister: register }}><FacilitySymbol reference={item.graphicalSymbolRef}/><bdi>{item.label}</bdi></Link></th>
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

function validResourcePath(id: string | undefined, build: (id: string) => string) {
  if (id === undefined) return undefined;
  try { return build(id); } catch { return undefined; }
}

export function ApiAssetDetail({ tab = 'information' }: { tab?: FacilityTab }) {
  const { readWorkspace, language, t } = useWorkspace();
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [compositionRevision, setCompositionRevision] = useState(0);
  const compositionScope = `${id}:${location.pathname}:${language}`;
  const [compositionFallback, setCompositionFallback] = useState<string>();
  const onOperationalFallback = useCallback((allowed: boolean) => {
    setCompositionFallback(allowed ? compositionScope : undefined);
  }, [compositionScope]);
  const [equipmentFallback, setEquipmentFallback] = useState<string>();
  const onEquipmentFallback = useCallback((allowed: boolean) => {
    setEquipmentFallback(allowed ? compositionScope : undefined);
  }, [compositionScope]);
  const history = networkHistory(location.state);
  const path = validResourcePath(id, id => workspaceAssetPath(id, language));
  const decode = useCallback((value: unknown, id: string) => decodeWorkspaceAsset(value, id), [location.pathname]);
  const result = useScopedRead(readWorkspace, id, path, decode);
  const { blocked, onDenied, retry } = useAssetDenial(result, location.key + language);
  const draftGuard = useRef<() => boolean>(() => true);
  // Only suppress duplicate operational fields after independently authorized
  // facility-owner detail readback, never from route identity or map state.
  const [ownerRead, setOwnerRead] = useState<{ assetId: string; admitted: boolean }>();
  const onOwnerRead = useCallback((admitted: boolean) => {
    if (!id) return;
    setOwnerRead(previous => previous?.assetId === id && previous.admitted === admitted
      ? previous : { assetId: id, admitted });
  }, [id]);

  const detail = blocked || result.failure ? undefined : result.value;
  const asset = detail?.asset;
  const ownerId = id && facilityId.test(id) ? validResourcePath(id.slice('facility:'.length), registerId) : undefined;
  const independentMode = !blocked && result.failure === 'workspaceReadDenied';
  const owner = useIndependentOwnerDetail(independentMode && Boolean(ownerId), ownerId,
    ownerId ? facilityOwner.path(ownerId) : undefined, facilityOwner.readPermission, facilityOwner.detail);
  const independent = owner.failure ? undefined : owner.value;
  const refreshOwner = () => { if (independentMode) owner.revalidateAdmitted(); else result.retry(); };
  const refreshAssociation = () => { if (independentMode) owner.revalidateAdmitted(); else result.revalidateAdmitted(); };
  const returnContext = history?.facility === id && history && asset?.systemScopeIds.includes(history.scopeId) ? history : undefined;
  const registerOrigin = registerReturn(location.state, 'facilities');
  const returnPath = registerOrigin ?? (returnContext
    ? returnContext.assetRegister
      ? resourceLink(returnContext.assetRegister, returnContext.scopeId)
      : contextualLink(returnContext.scopeId, returnContext.fromSchematic ? 'schematic' : 'map', returnContext.systemWorkspace)
    : independent ? '/network/facilities' : '/network/map');
  const status = <>
    {!path && <p role="alert">{t('workspaceReadDenied')}</p>}
    {owner.loading && !independent ? <p role="status">{t('workspaceReadLoading')}</p> :
      !independent && <ReadStatus result={blocked ? { loading: false, failure: 'workspaceReadDenied', retry } : result} t={t} />}
  </>;
  if ((!asset && !independent) || !id) return <FacilityWorkspace t={t} tab={tab}
    admission={{ kind: 'unavailable', status: <><p><Link to={registerOrigin ?? '/network/map'}>{t(registerOrigin ? 'orgBackToRecords' : 'backNetwork')}</Link></p>{status}</> }}
    availableTabs={[]} navigation={[]} guard={() => true} render={() => null}/>;
  // Owner-only admission does not mount operational alarm/composition projections.
  return <FacilityWorkspace t={t} tab={tab} admission={{ kind: 'admitted', assetId: id, name: asset?.label ?? independent!.name, status }}
    availableTabs={asset ? ['information', 'composition', ...(ownerId ? ['schematic' as const] : []), 'alarms'] : ['information', 'composition', 'schematic']} state={registerOrigin ? location.state : returnContext}
    navigation={[{ to: returnPath, state: returnContext, label: registerOrigin || independent ? 'orgBackToRecords' : 'backNetwork' }]}
    guard={() => draftGuard.current()} render={active => <>
      {active === 'information' && <div className="facility-information">
        {/* Keep independently authorized operational facts available if the owner
            record is denied or missing; never duplicate them once it is admitted. */}
        {detail && asset && (!ownerId || ownerRead?.assetId !== id || !ownerRead.admitted) &&
          <section className="facility-information-section facility-operational-fallback"
            aria-label={t('factSummary')} data-facility-fallback>
            <div className="facility-section-heading">
              <h2>{t('factSummary')}</h2>
              <FacilitySymbol reference={referenceKey(asset.graphicalSymbolRef)===referenceKey(detail.information.graphicalSymbolRef)?asset.graphicalSymbolRef:undefined}
                kind={detail.information.markerKind} />
            </div>
            <AssetFields language={language} t={t} fields={[
              ['kind', detail.information.facilityTypeLabel],
              ['assetStatus', detail.information.assetStatus.label],
              ['assetNominalCapacity', detail.information.nominalCapacity, 'm³/h'],
              ['assetInstalled', detail.information.installationDate],
              ['assetCommissioned', detail.information.commissioningDate],
              ['companyLocation', t(asset.location ? 'companyLocated' : 'companyUnlocated')],
            ]} />
          </section>}
        {ownerId && <FacilityManagement key={ownerId + ':' + language}
          embedded={{ facilityId: ownerId, draftGuard, onAdmittedRead: onOwnerRead,
            onAcknowledged: refreshOwner, onAssociationChanged: refreshAssociation }} />}
      </div>}
      {active === 'alarms' && detail && <AssetAlarmTab key={id + language} id={id} facility onDenied={onDenied} />}
      {active === 'schematic' && ownerId && <FacilityPhysicalDiagram facilityId={ownerId} onOpenEquipment={equipmentId => { if (pipelineIdentifier.test(equipmentId)) void navigate(assetWorkspaceRoute('equipment', equipmentId), {state:{facilityOrigin:ownerId,facilityReturnState:registerOrigin ? {registerOrigin} : returnContext}}); }} />}
      {active === 'composition' && <>
        {ownerId && <FacilityComposition key={ownerId + ':' + language}
          facilityId={ownerId} draftGuard={draftGuard} onOperationalFallback={detail ? onOperationalFallback : undefined} onEquipmentFallback={detail ? onEquipmentFallback : undefined}
          onOpenFacility={childId => { if (pipelineIdentifier.test(childId)) void navigate(assetLink('facility:' + childId)); }}
          onOpenEquipment={equipmentId => { if (pipelineIdentifier.test(equipmentId)) void navigate(assetWorkspaceRoute('equipment', equipmentId), {state:{facilityOrigin:ownerId,facilityReturnState:registerOrigin ? {registerOrigin} : returnContext}}); }}
          onChanged={() => { setCompositionRevision(value => value + 1); refreshAssociation(); }} />}
        {detail && <AssetCompositionTab key={id + ':' + language + ':' + compositionRevision} id={id}
          facilitiesManaged={Boolean(ownerId) && compositionFallback !== compositionScope}
          equipmentManaged={Boolean(ownerId) && equipmentFallback !== compositionScope} onDenied={onDenied} />}
      </>}
    </>}/>;
}

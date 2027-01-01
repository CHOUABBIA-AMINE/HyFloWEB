import { PipelineSystemsRegisterPage } from '../modules/topology/management/PipelineSystemsRegisterPage';
import { PipelinesRegisterPage } from '../modules/topology/management/PipelinesRegisterPage';
import { FacilitiesRegisterPage } from '../modules/assets/facility/FacilitiesRegisterPage';
import { EquipmentRegisterPage } from '../modules/assets/equipment/EquipmentRegisterPage';
import { EquipmentWorkspace } from '../processes/workspace/EquipmentWorkspace';
import { assetWorkspaceRoute, assetCreationRoute, assetRegisterRoute, registerReturn, type AssetRegisterKind } from '../processes/workspace/assetWorkspaceRoutes';
import { ApiOperations } from '../processes/operations/ApiOperations';
import { TopologyManagement } from '../modules/topology/management/TopologyManagement';
import { EquipmentManagement } from '../modules/assets/equipment/EquipmentManagement';
import { FacilityManagement } from '../modules/assets/facility/FacilityManagement';
import { GraphicalSymbolManagement } from '../features/facility-symbols/GraphicalSymbolManagement';
import { PartyManagement } from '../modules/party/PartyManagement';
import { IdentityManagement } from '../modules/identity/IdentityManagement';
import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useOutletContext } from 'react-router';

import { ApiCompanyMap, companyMapPath } from '../processes/company-map/ApiCompanyMap';
import { demoOperator } from '../demo/demo';
import { languages, translator, type Language, type Translate } from '../shared/i18n/i18n';
import { LoginPage } from './auth/LoginPage';
import { ApiAssetDetail, ApiAssetRegister, ApiNetwork, ApiOverview, ApiPipelineInformation, ApiCanonicalPipelineSystem } from '../processes/workspace/ApiWorkspaces';
import { OrganizationManagement } from '../modules/organization/OrganizationManagement';
import { Shell, type WorkspaceContext } from '../shell/Shell';
import { WorkspaceLayout } from '../components/workspace/WorkspaceLayout';
import { registerId } from '../shared/presentation/registerPage';
import { useApiSession } from './auth/useApiSession';
import { IdentityApiError } from '../api/client/identityApi';
import { ApiScopeRegister, AssetRecord, DemoNetworkRegister, DemoRegisterDetail, Engineering, Missing, Network, Operations, Overview, Profile, ScopeRegister, Updates, Work } from '../processes/workspace/Workspaces';

const demoMode = import.meta.env.VITE_HYFLO_AUTH !== 'api';

const sessionKey = 'hyflow-demo-session';
const localeKey = 'hyflow-locale';
const scopeKey = 'hyflow-demo-scope';

function readPreference(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function storePreference(key: string, value: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // The current view still works when browser storage is unavailable.
  }
}

class RuntimeBoundary extends Component<{ children: ReactNode; t: Translate }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="standalone">
        <h1>{this.props.t('runtimeProblem')}</h1>
        <button className="primary" onClick={() => window.location.reload()}>{this.props.t('retry')}</button>
      </main>
    );
  }
}


/** Old deep links carry only a locator; canonical admission still determines access. */
function RetiredNetworkRedirect() {
  const { state } = useLocation();
  const context = state && typeof state === 'object' ? state.topologyRegister : undefined;
  let destination = '/network/pipeline-systems';
  if (context && typeof context === 'object') {
    try {
      const systemId = registerId(context.systemId);
      destination = assetWorkspaceRoute('systems', systemId);
      if (state.topologyLegacy === true && context.pipelineId != null)
        destination = assetWorkspaceRoute('pipelines', registerId(context.pipelineId));
    } catch { /* do not use an invalid legacy locator */ }
  }
  return <Navigate to={destination} replace />;
}

/** Retain the unique topology record operations, not a parallel asset register. */
function SystemEngineeringRecords() {
  const { t } = useOutletContext<WorkspaceContext>();
  const location = useLocation();
  const guard = useRef<() => boolean>(() => true);
  const params = new URLSearchParams(location.search);
  const section = params.get('section');
  let id: string | undefined;
  try { id = registerId(params.get('systemId')); } catch { /* invalid locator */ }
  if (!id || (section !== 'nodes' && section !== 'connections')) return <Navigate to="/network/pipeline-systems" replace />;
  const origin = registerReturn(location.state, 'systems');
  return <WorkspaceLayout title={t(section === 'nodes' ? 'systemNodeRecords' : 'systemConnectionRecords')}>
    <nav className="network-views"><Link className="secondary" to={assetWorkspaceRoute('systems', id)} state={origin ? { registerOrigin: origin } : undefined}
      onClick={event => { if (!guard.current()) event.preventDefault(); }}>{t('navPipelineSystems')}</Link></nav>
    <TopologyManagement key={id+':'+section} directSystemId={id} directSystemSection={section} draftGuard={guard} />
  </WorkspaceLayout>;
}

export function App() {
  const [demoEntered, setDemoEntered] = useState(() => demoMode && readPreference(sessionKey) === 'entered');
  const api = useApiSession();
  const entered = demoMode ? demoEntered : Boolean(api.profile);
  const [language, setLanguage] = useState<Language>(
    () => languages.find((option) => option === readPreference(localeKey)) ?? 'en',
  );
  const location = useLocation();
  const navigate = useNavigate();
  const t = translator(language);
  const created = (kind:AssetRegisterKind,id:string) => {
    const origin = registerReturn(location.state,kind);
    void navigate(assetWorkspaceRoute(kind,id),{replace:true,state:origin ? {registerOrigin:origin} : undefined});
  };

  const cancelCreate = (kind: AssetRegisterKind) => { void navigate(registerReturn(location.state, kind) ?? assetRegisterRoute(kind), {replace:true}); };

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
    storePreference(localeKey, language);
  }, [language]);

  useEffect(() => { storePreference(scopeKey, null); }, []);

  const landingPath = demoMode ? '/overview' : companyMapPath;
  const returnTo = (location.state as { returnTo?: unknown } | null)?.returnTo;
  const entryDestination = typeof returnTo === 'string' && returnTo.startsWith('/') &&
    !returnTo.startsWith('//') && !returnTo.includes('\\') ? returnTo : landingPath;

  async function enter(username: string, password: string) {
    if (!demoMode) {
      try {
        await api.signIn(username, password);
      } catch (error) {
        if (error instanceof IdentityApiError && error.status === 429) return 'loginRateLimited';
        if (error instanceof IdentityApiError && [400, 401].includes(error.status)) return 'loginRejected';
        return 'loginUnavailable';
      }
    } else {
      if (username !== demoOperator.username || password !== demoOperator.password) return 'invalidLogin';
      storePreference(sessionKey, 'entered');
      setDemoEntered(true);
    }
  }

  const signOut = () => {
    if (demoMode) {
      storePreference(sessionKey, null);
      storePreference(scopeKey, null);
      setDemoEntered(false);
    } else {
      void api.signOut();
    }
    void navigate('/login', { replace: true });
  };

  return (
    <RuntimeBoundary t={t}>
      <Routes>
        <Route path="/login" element={entered ? <Navigate to={entryDestination} replace /> : (
          <LoginPage language={language} onLanguage={setLanguage} onSignIn={enter} demoMode={demoMode} closing={api.closing} notice={api.notice} t={t} />
        )} />
        <Route element={entered ? (
          <Shell language={language} onLanguage={setLanguage} onSignOut={signOut} demoMode={demoMode} readScopes={api.readOperatingScopes} readCompanyScopes={api.readCompanyOperatingScopes} profile={api.profile} readWorkspace={demoMode ? undefined : api.readWorkspace} commandWorkspace={demoMode ? undefined : api.commandWorkspace} t={t} />
        ) : <Navigate to="/login" replace state={{ returnTo: location.pathname + location.search + location.hash }} />}>
          <Route index element={<Navigate to={landingPath} replace />} />
          <Route path={companyMapPath} element={demoMode ? <Network mapDemo /> : api.profile ? <ApiCompanyMap profile={api.profile} /> : <Missing />} />
          <Route path="overview" element={demoMode ? <Overview /> : <ApiOverview />} />
          <Route path="administration" element={demoMode ? <ScopeRegister /> : <ApiScopeRegister />} />
          <Route path="profile" element={<Profile account={api.profile} />} />
          <Route path="network" element={demoMode ? <Network /> : <ApiNetwork />} />
          <Route path="network/pipeline-systems" element={demoMode ? <DemoNetworkRegister kind="systems" /> : <PipelineSystemsRegisterPage details={id=>assetWorkspaceRoute("systems",id)} create={()=>assetCreationRoute("systems")} />} />
          <Route path="network/pipelines" element={demoMode ? <DemoNetworkRegister kind="pipelines" /> : <PipelinesRegisterPage details={id=>assetWorkspaceRoute("pipelines",id)} create={()=>assetCreationRoute("pipelines")} />} />
          <Route path="network/facilities" element={demoMode ? <DemoNetworkRegister kind="facilities" /> : <FacilitiesRegisterPage details={id=>assetWorkspaceRoute("facilities",id)} create={()=>assetCreationRoute("facilities")} />} />
          <Route path="network/equipment" element={demoMode ? <DemoNetworkRegister kind="equipment" /> : <EquipmentRegisterPage details={id=>assetWorkspaceRoute("equipment",id)} create={()=>assetCreationRoute("equipment")} />} />
          <Route path="network/pipeline-systems/:id" element={demoMode ? <DemoRegisterDetail kind="systems" /> : <ApiCanonicalPipelineSystem />} />
          <Route path="network/equipment/:id" element={demoMode ? <DemoRegisterDetail kind="equipment" /> : <EquipmentWorkspace />} />
          {demoMode && <>
            <Route path="network/pipelines/:pipelineId" element={<DemoRegisterDetail kind="pipelines" />} />
            <Route path="management/facilities" element={<Navigate to="/network/facilities" replace />} />
            <Route path="management/equipment" element={<Navigate to="/network/equipment" replace />} />
            <Route path="management/network" element={<Navigate to="/network/pipeline-systems" replace />} />
          </>}
          {!demoMode && <>
            <Route path="network/pipeline-systems/new" element={<TopologyManagement key="create-system" createKind="systems" onRegisterCreated={created} onCancelCreate={()=>cancelCreate("systems")} />} />
            <Route path="network/pipelines/new" element={<TopologyManagement key="create-pipeline" createKind="pipelines" onRegisterCreated={created} onCancelCreate={()=>cancelCreate("pipelines")} />} />
            <Route path="network/facilities/new" element={<FacilityManagement standaloneCreate onRegisterCreated={id=>created("facilities",id)} onCancelCreate={()=>cancelCreate("facilities")} />} />
            <Route path="network/equipment/new" element={<EquipmentManagement standaloneCreate onRegisterCreated={id=>created("equipment",id)} onBack={()=>cancelCreate("equipment")} />} />
            <Route path="management" element={<OrganizationManagement />} />
            <Route path="management/parties" element={<PartyManagement />} />
            <Route path="management/network-records" element={<SystemEngineeringRecords />} />
            <Route path="management/network" element={<RetiredNetworkRedirect />} />
            <Route path="management/facilities" element={<Navigate to="/network/facilities" replace />} />
            <Route path="management/facility-classifications" element={<FacilityManagement referencesOnly/>} />
            <Route path="management/equipment-references" element={<EquipmentManagement referencesOnly/>} />
            <Route path="management/facility-symbols" element={<GraphicalSymbolManagement />} />
            <Route path="management/equipment" element={<Navigate to="/network/equipment" replace />} />
            <Route path="management/identity" element={<IdentityManagement />} />
            <Route path="network/pipelines/:pipelineId" element={<ApiPipelineInformation />} />
            <Route path="network/pipelines/:pipelineId/segments" element={<ApiPipelineInformation tab="segments" />} />
            <Route path="network/pipelines/:pipelineId/coordinates" element={<Navigate to={{ pathname: "../segments", search: location.search, hash: location.hash }} relative="path" replace state={location.state} />} />
            <Route path="network/pipelines/:pipelineId/facilities" element={<ApiPipelineInformation tab="facilities" />} />
            <Route path="network/pipelines/:pipelineId/suppliers" element={<ApiPipelineInformation tab="suppliers" />} />
            <Route path="network/pipelines/:pipelineId/alarms" element={<Navigate to=".." relative="path" replace state={location.state} />} />
            <Route path="network/pipelines/:pipelineId/elevation" element={<ApiPipelineInformation tab="elevation" />} />
            <Route path="network/pipelines/:pipelineId/schematic" element={<ApiPipelineInformation tab="schematic" />} />
            <Route path="network/pipelines/:pipelineId/schematic/evidence" element={<ApiPipelineInformation tab="schematic" evidence />} />
            <Route path="network/assets/:id/alarms" element={<ApiAssetDetail tab="alarms" />} />
            <Route path="network/assets/:id/composition" element={<ApiAssetDetail tab="composition" />} />
            <Route path="network/assets/:id/schematic" element={<ApiAssetDetail tab="schematic" />} />
          </>}
          <Route path="network/assets" element={demoMode ? <Network assetsOnly /> : <ApiAssetRegister />} />
          <Route path="network/assets/:id" element={demoMode ? <AssetRecord /> : <ApiAssetDetail />} />
          <Route path="engineering" element={demoMode ? <Engineering /> : <ApiAssetRegister engineering />} />
          <Route path="operations" element={demoMode ? <Operations /> : <ApiOperations />} />
          {demoMode && <>
            <Route path="work" element={<Work />} />
            <Route path="notifications" element={<Updates />} />
          </>}
          <Route path="*" element={<Missing />} />
        </Route>
      </Routes>
    </RuntimeBoundary>
  );
}

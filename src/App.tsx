import { Component, useEffect, useState, type ReactNode } from 'react';
import { matchPath, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';

import { ApiCompanyMap, companyMapPath } from './ApiCompanyMap';
import { demoOperator, scopes } from './demo';
import { languages, translator, type Language, type Translate } from './i18n';
import { LoginPage } from './LoginPage';
import { ApiAssetDetail, ApiAssetRegister, ApiNetwork, ApiOverview, ApiPipelineInformation, CompanyNetworkUnavailable } from './ApiWorkspaces';
import { Shell } from './Shell';
import { useApiSession } from './useApiSession';
import { useOperatingScopes } from './useOperatingScopes';
import { IdentityApiError } from './identityApi';
import { ApiScopeRegister, AssetRecord, Engineering, Missing, Network, Operations, Overview, Profile, ScopeRegister, Updates, Work } from './Workspaces';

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

export function App() {
  const [demoEntered, setDemoEntered] = useState(() => demoMode && readPreference(sessionKey) === 'entered');
  const api = useApiSession();
  const operatingScopes = useOperatingScopes(demoMode ? undefined : api.profile, api.readOperatingScopes, api.readCompanyOperatingScopes);
  const entered = demoMode ? demoEntered : Boolean(api.profile);
  const [language, setLanguage] = useState<Language>(
    () => languages.find((option) => option === readPreference(localeKey)) ?? 'en',
  );
  const [scopeId, setScopeId] = useState(() =>
    scopes.find((option) => option.id === readPreference(scopeKey))?.id ?? scopes[0].id,
  );
  const scope = scopes.find((item) => item.id === scopeId) ?? scopes[0];
  const location = useLocation();
  const navigate = useNavigate();
  const t = translator(language);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
    storePreference(localeKey, language);
  }, [language]);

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
      setScopeId(scopes[0].id);
    } else {
      void api.signOut();
    }
    void navigate('/login', { replace: true });
  };

  const guardNetwork = (child: ReactNode, engineering = false) => operatingScopes.selected?.kind === 'company' &&
    (!operatingScopes.selected.network || engineering) ? <CompanyNetworkUnavailable /> : child;

  const changeScope = (id: string) => {
    if (!demoMode) {
      if (id === operatingScopes.selectedId || !operatingScopes.items.some(item => item.scopeId === id)) return;
      if (matchPath(companyMapPath, location.pathname)) {
        operatingScopes.select(id);
        return;
      }
      if (id.startsWith('company:') && (location.pathname.startsWith('/network') || location.pathname === '/engineering')) {
        void navigate('/overview', { replace: true });
      } else if (operatingScopes.selectedId && (matchPath('/network/pipelines/:pipelineId', window.location.pathname) ||
        (operatingScopes.selectedId.startsWith('company:') && location.pathname === '/network'))) {
        void navigate('/network?view=map', { replace: true });
      } else if (matchPath('/network/assets/:id', window.location.pathname)) {
        void navigate('/network', { replace: true });
      }
      operatingScopes.select(id);
      return;
    }
    if (!scopes.some((item) => item.id === id) || id === scopeId) return;
    storePreference(scopeKey, id);
    setScopeId(id);
    // BrowserRouter updates history before React commits the next route.
    if (matchPath('/network/assets/:id', window.location.pathname)) {
      void navigate('/network', { replace: true });
    }
  };

  return (
    <RuntimeBoundary t={t}>
      <Routes>
        <Route path="/login" element={entered ? <Navigate to={entryDestination} replace /> : (
          <LoginPage language={language} onLanguage={setLanguage} onSignIn={enter} demoMode={demoMode} closing={api.closing} notice={api.notice} t={t} />
        )} />
        <Route element={entered ? (
          <Shell language={language} onLanguage={setLanguage} onScope={changeScope} onSignOut={signOut} demoScope={demoMode ? scope : undefined} operatingScopes={demoMode ? undefined : operatingScopes} profile={api.profile} readWorkspace={demoMode ? undefined : api.readWorkspace} t={t} />
        ) : <Navigate to="/login" replace state={{ returnTo: location.pathname + location.search + location.hash }} />}>
          <Route index element={<Navigate to={landingPath} replace />} />
          {!demoMode && api.profile && <Route path={companyMapPath} element={<ApiCompanyMap profile={api.profile} />} />}
          <Route path="overview" element={demoMode ? <Overview /> : <ApiOverview />} />
          <Route path="administration" element={demoMode ? <ScopeRegister /> : <ApiScopeRegister />} />
          <Route path="profile" element={<Profile account={api.profile} />} />
          <Route path="network" element={demoMode ? <Network /> : guardNetwork(<ApiNetwork />)} />
          {!demoMode && <Route path="network/pipelines/:pipelineId" element={guardNetwork(<ApiPipelineInformation />)} />}
          <Route path="network/assets" element={demoMode ? <Network assetsOnly /> : guardNetwork(<ApiAssetRegister />)} />
          <Route path="network/assets/:id" element={demoMode ? <AssetRecord /> : guardNetwork(<ApiAssetDetail />)} />
          <Route path="engineering" element={demoMode ? <Engineering /> : guardNetwork(<ApiAssetRegister engineering />, true)} />
          {demoMode && <>
            <Route path="operations" element={<Operations />} />
            <Route path="work" element={<Work />} />
            <Route path="notifications" element={<Updates />} />
          </>}
          <Route path="*" element={<Missing />} />
        </Route>
      </Routes>
    </RuntimeBoundary>
  );
}

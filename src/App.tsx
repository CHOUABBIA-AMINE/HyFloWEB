import { Component, useEffect, useState, type ReactNode } from 'react';
import { matchPath, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';

import { scopes } from './demo';
import { languages, translator, type Language, type Translate } from './i18n';
import { Brand, LanguagePicker, Shell } from './Shell';
import { AssetRecord, Engineering, Missing, Network, Operations, Overview, ScopeRegister, Updates, Work } from './Workspaces';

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
  const [entered, setEntered] = useState(() => readPreference(sessionKey) === 'entered');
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

  const returnTo = (location.state as { returnTo?: unknown } | null)?.returnTo;
  const entryDestination = typeof returnTo === 'string' && returnTo.startsWith('/') &&
    !returnTo.startsWith('//') && !returnTo.includes('\\') ? returnTo : '/overview';

  const enter = () => {
    storePreference(sessionKey, 'entered');
    setEntered(true);
  };

  const signOut = () => {
    storePreference(sessionKey, null);
    storePreference(scopeKey, null);
    setEntered(false);
    setScopeId(scopes[0].id);
    void navigate('/login', { replace: true });
  };

  const changeScope = (id: string) => {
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
          <main className="entry">
            <div className="entry-toolbar"><Brand /><LanguagePicker language={language} onChange={setLanguage} t={t} /></div>
            <div className="entry-panel">
              <span className="demo-label">{t('demo')}</span>
              <h1>{t('caption')}</h1>
              <p>{t('demoIntro')}</p>
              <button className="primary" onClick={enter}>{t('signIn')}</button>
            </div>
          </main>
        )} />
        <Route element={entered ? (
          <Shell language={language} onLanguage={setLanguage} onScope={changeScope} onSignOut={signOut} scope={scope} t={t} />
        ) : <Navigate to="/login" replace state={{ returnTo: location.pathname + location.search + location.hash }} />}>
          <Route index element={<Navigate to="/overview" replace />} />
          <Route path="overview" element={<Overview />} />
          <Route path="network" element={<Network />} />
          <Route path="network/assets/:id" element={<AssetRecord />} />
          <Route path="operations" element={<Operations />} />
          <Route path="engineering" element={<Engineering />} />
          <Route path="work" element={<Work />} />
          <Route path="notifications" element={<Updates />} />
          <Route path="administration" element={<ScopeRegister />} />
          <Route path="*" element={<Missing />} />
        </Route>
      </Routes>
    </RuntimeBoundary>
  );
}

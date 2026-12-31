import ExpandMore from '@mui/icons-material/ExpandMore';
import NotificationsNone from '@mui/icons-material/NotificationsNone';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';

import type { LandingCamera } from '../modules/topology/map/NetworkGisMap';
import type { GeographicLayers } from '../modules/topology/map/companyMapLayerRules';
import type { AccountProfile, ApiCommand } from '../api/client/identityApi';
import { Dialog } from '../components/feedback/Dialog';
import { FacilitySymbolProvider } from '../features/facility-symbols/FacilitySymbol';
import { languages, type Language, type Translate } from '../shared/i18n/i18n';
import { useScopedRead } from '../shared/hooks/useScopedRead';

import { activeGroup, Navigation } from './Navigation';
import { ProfileMenu } from './ProfileMenu';
import type { ReadScopes } from '../features/operating-context/useOperatingScopes';

export type MapPresentation = { camera?: LandingCamera; excluded: ReadonlySet<string>; geographic: GeographicLayers };

export interface WorkspaceContext {
  demoMode: boolean;
  mapPresentationEpoch?: number;
  readMapPresentation?: () => MapPresentation | undefined;
  saveMapPresentation?: (value: MapPresentation) => void;
  clearMapPresentation?: () => void;
  profile?: AccountProfile;
  readWorkspace?: (path: string, signal: AbortSignal, language?: Language) => Promise<unknown>;
  commandWorkspace?: (command: ApiCommand, signal: AbortSignal, language: Language) => Promise<unknown>;
  readScopes: ReadScopes;
  readCompanyScopes: ReadScopes;
  t: Translate;
  language: Language;
}

export function Brand() {
  return <img className="brand" src={import.meta.env.BASE_URL + 'images/logo.png'} width="760" height="320" alt="HyFlo" />;
}

export function LanguagePicker({ language, onChange, t }: {
  language: Language;
  onChange: (language: Language) => void;
  t: Translate;
}) {
  return (
    <label className="picker language-picker">
      <span className="sr-only">{t('language')}</span>
      <select value={language} onChange={(event) => {
        const next = languages.find((option) => option === event.target.value);
        if (next) onChange(next);
      }}>
        {languages.map((option) => <option key={option} value={option}>{option.toUpperCase()}</option>)}
      </select>
      <ExpandMore fontSize="small" />
    </label>
  );
}

// Navigation consumes only the admission fields, not organization records.
function admissionRecord(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid navigation admission');
  return raw as Record<string, unknown>;
}

function navigationActor(raw: unknown) {
  const row = admissionRecord(raw);
  if (typeof row.companyId !== 'number' || !Number.isSafeInteger(row.companyId) || row.companyId <= 0 ||
      typeof row.userId !== 'number' || !Number.isSafeInteger(row.userId) || row.userId <= 0 ||
      typeof row.username !== 'string' || typeof row.userTypeCode !== 'string') throw new Error('Invalid navigation actor');
  return { companyId: row.companyId, username: row.username, userTypeCode: row.userTypeCode };
}

// Match the application's sessionStorage presentation preference convention.
// Store only the sidebar width mode, never actor, scope or permission data.
const sidebarPreferenceKey = 'hyflow-sidebar-collapsed';

function readSidebarPreference(): boolean {
  try {
    return sessionStorage.getItem(sidebarPreferenceKey) === 'true';
  } catch {
    return false;
  }
}

function storeSidebarPreference(collapsed: boolean): void {
  try {
    sessionStorage.setItem(sidebarPreferenceKey, String(collapsed));
  } catch {
    // Navigation remains usable when browser storage is unavailable.
  }
}

export function Shell({ language, onLanguage, onSignOut, demoMode, readScopes, readCompanyScopes, readWorkspace, commandWorkspace, profile, t }: WorkspaceContext & {
  onLanguage: (value: Language) => void;
  onSignOut: () => void;
}) {
  const location = useLocation();
  const mapPresentation = useRef<{ profile: AccountProfile; value: MapPresentation } | undefined>(undefined);
  const mapCompany = useRef<{ profile: AccountProfile; id: number } | undefined>(undefined);
  const [mapPresentationEpoch, setMapPresentationEpoch] = useState(0);
  const mapActorDenied = useRef(false);
  const readMapPresentation = useCallback(() => mapPresentation.current?.profile === profile
    ? mapPresentation.current?.value : undefined, [profile]);
  const saveMapPresentation = useCallback((value: MapPresentation) => {
    if (profile && !mapActorDenied.current) mapPresentation.current = { profile, value };
  }, [profile]);
  const clearMapPresentation = useCallback(() => { mapPresentation.current = undefined; }, []);
  useLayoutEffect(() => {
    if (mapPresentation.current?.profile !== profile) clearMapPresentation();
  }, [profile, clearMapPresentation]);
  const sessionRead = useMemo(() => profile && readWorkspace
    ? (path: string, signal: AbortSignal, locale?: Language) => readWorkspace(path, signal, locale) : undefined, [profile, readWorkspace]);
  // Re-admit on navigation and session changes. Never persist permission snapshots.
  // Admission requests must carry the selected UI language, like other workspace reads.
  const navigationRead = useMemo(() => sessionRead
    ? (path: string, signal: AbortSignal) => sessionRead(path, signal, language) : undefined, [sessionRead, language]);
  const admissionKey = !demoMode && profile ? JSON.stringify([profile.username, location.key]) : undefined;
  const actor = useScopedRead(demoMode ? undefined : navigationRead, admissionKey,
    admissionKey ? '/me/profile' : undefined, navigationActor);
  const company = !actor.loading && !actor.failure && actor.value?.username === profile?.username &&
    actor.value?.userTypeCode === 'HUMAN' ? actor.value.companyId : undefined;
  // The account profile is session-bound; the independent navigation actor
  // supplies the current company. On an observed company change, discard
  // the snapshot and reset only the company map, never an active editor.
  useLayoutEffect(() => {
    if (!profile) { mapCompany.current = undefined; mapActorDenied.current = false; return; }
    const previous = mapCompany.current;
    if (company !== undefined) {
      mapActorDenied.current = false;
      mapCompany.current = { profile, id: company };
      if (previous?.profile === profile && previous.id !== company) {
        clearMapPresentation();
        setMapPresentationEpoch(value => value + 1);
      }
    } else if (actor.failure === 'workspaceReadDenied') {
      mapActorDenied.current = true;
      clearMapPresentation();
    }
  }, [profile, company, actor.failure, clearMapPresentation]);
  const decodePermissions = useCallback((raw: unknown) => {
    const row = admissionRecord(raw);
    if (row.companyId !== company || !Array.isArray(row.permissionCodes) ||
        !row.permissionCodes.every((code: unknown) => typeof code === 'string' && code.trim().length > 0)) {
      throw new Error('Invalid navigation permissions');
    }
    return row.permissionCodes as string[];
  }, [company]);
  const access = useScopedRead(navigationRead, company === undefined ? undefined : admissionKey,
    company === undefined ? undefined : '/me/permissions?companyId=' + company, decodePermissions);
  const permissions = !access.loading && !access.failure ? access.value : undefined;
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 760px)').matches);
  const [collapsed, setCollapsed] = useState(readSidebarPreference);
  useEffect(() => { storeSidebarPreference(collapsed); }, [collapsed]);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [menu, setMenu] = useState<{ routeKey: string; pathname: string; id?: string }>();
  // A disclosure override belongs to one exact history entry and pathname.
  const expanded = menu?.routeKey === location.key && menu.pathname === location.pathname
    ? menu.id : activeGroup(location.pathname, demoMode);
  // Returning via browser history must not restore a previously closed disclosure.
  useLayoutEffect(() => { setMenu(undefined); }, [location.key, location.pathname]);
  const navigateFromMenu = () => {
    setMenu(undefined);
    setNavigationOpen(false);
  };

  const toggleGroup = (id: string) => {
    if (!mobile && collapsed) {
      setCollapsed(false);
      setMenu({ routeKey: location.key, pathname: location.pathname, id });
    } else {
      setMenu({ routeKey: location.key, pathname: location.pathname, id: expanded === id ? undefined : id });
    }
  };

  useEffect(() => {
    const media = matchMedia('(max-width: 760px)');
    const update = () => {
      setMobile(media.matches);
      setNavigationOpen(false);
    };
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    document.getElementById('workspace')?.focus();
  }, [location.pathname]);

  const toggleNavigation = () => {
    if (mobile) setNavigationOpen((open) => !open);
    else setCollapsed((current) => !current);
  };

  return (
    <div className={collapsed ? 'shell collapsed' : 'shell'}>
      <a className="skip-link" href="#workspace" onClick={(event) => {
        event.preventDefault();
        document.getElementById('workspace')?.focus();
      }}>{t('skip')}</a>
      <header className="topbar">
        <div className="topbar-start">
          <button type="button" className="icon-button" onClick={toggleNavigation} aria-label={t('menu')}
            title={mobile ? t('menu') : t(collapsed ? 'navExpandSidebar' : 'navCollapseSidebar')}
            aria-expanded={mobile ? navigationOpen : !collapsed} aria-controls={mobile ? undefined : 'desktop-nav'}>
            <img className="sidebar-toggle-mark" src={import.meta.env.BASE_URL + 'images/favicon_64x64.png'} width="30" height="30" alt="" />
          </button>
          <Brand />
        </div>
        <div className="topbar-controls">
          {demoMode && <span className="demo-label">{t('demo')}</span>}
          <LanguagePicker language={language} onChange={onLanguage} t={t} />
          {demoMode && <NavLink className="icon-button notification-shortcut" to="/notifications" aria-label={t('notification')}><NotificationsNone /></NavLink>}
          <ProfileMenu username={profile?.username} t={t} rtl={language === 'ar'} onSignOut={onSignOut} />
        </div>
      </header>
      <aside className="sidebar" id="desktop-nav"><Navigation demoMode={demoMode} permissions={permissions} t={t} expanded={collapsed ? undefined : expanded} onToggle={toggleGroup} onNavigate={navigateFromMenu} /></aside>
      <main id="workspace" tabIndex={-1} className="workspace">
        <FacilitySymbolProvider read={demoMode ? undefined : sessionRead} scope={location.pathname + location.search + ':' + location.key + ':' + language}>
          <Outlet context={{ demoMode, profile, readScopes, readCompanyScopes, readWorkspace: sessionRead, commandWorkspace, mapPresentationEpoch, readMapPresentation, saveMapPresentation, clearMapPresentation, t, language } satisfies WorkspaceContext} />
        </FacilitySymbolProvider>
      </main>
      {navigationOpen && mobile && (
        <Dialog title={t('workspace')} onClose={() => setNavigationOpen(false)} placement="start" t={t}>
          <div className="mobile-nav"><Navigation demoMode={demoMode} permissions={permissions} t={t} expanded={expanded} onToggle={toggleGroup} onNavigate={navigateFromMenu} /></div>
        </Dialog>
      )}

    </div>
  );
}

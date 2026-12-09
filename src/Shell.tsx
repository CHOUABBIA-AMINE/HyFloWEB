import ExpandMore from '@mui/icons-material/ExpandMore';
import NotificationsNone from '@mui/icons-material/NotificationsNone';
import { useEffect, useState } from 'react';
import { matchPath, NavLink, Outlet, useLocation } from 'react-router';

import type { AccountProfile } from './identityApi';
import { scopes, type DemoScope } from './demo';
import { Dialog } from './Dialog';
import { languages, type Language, type Translate } from './i18n';

import { companyMapPath } from './ApiCompanyMap';
import { activeGroup, Navigation } from './Navigation';
import { ProfileMenu } from './ProfileMenu';
import type { useOperatingScopes } from './useOperatingScopes';

export interface WorkspaceContext {
  demoScope?: DemoScope;
  readWorkspace?: (path: string, signal: AbortSignal) => Promise<unknown>;
  operatingScopes?: ReturnType<typeof useOperatingScopes>;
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

export function Shell({ language, onLanguage, onScope, onSignOut, demoScope, operatingScopes, readWorkspace, profile, t }: WorkspaceContext & {
  onLanguage: (value: Language) => void;
  profile?: AccountProfile;
  onScope: (id: string) => void;
  onSignOut: () => void;
}) {
  const demoMode = demoScope !== undefined;
  const location = useLocation();
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 760px)').matches);
  const [collapsed, setCollapsed] = useState(false);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [menu, setMenu] = useState<{ routeKey: string; id?: string }>();
  const expanded = menu?.routeKey === location.key ? menu.id : activeGroup(location.pathname);

  const toggleGroup = (id: string) => {
    if (!mobile && collapsed) {
      setCollapsed(false);
      setMenu({ routeKey: location.key, id });
    } else {
      setMenu({ routeKey: location.key, id: expanded === id ? undefined : id });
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
            aria-expanded={mobile ? navigationOpen : !collapsed} aria-controls={mobile ? undefined : 'desktop-nav'}>
            <img className="sidebar-toggle-mark" src={import.meta.env.BASE_URL + 'images/favicon_64x64.png'} width="30" height="30" alt="" />
          </button>
          <Brand />
        </div>
        <div className="topbar-controls">
          {demoMode && <span className="demo-label">{t('demo')}</span>}
          {(demoScope || (operatingScopes && operatingScopes.items.length > 0)) && (
            <label className="picker scope-picker">
              <span className="sr-only">{t('scope')}</span>
              <select value={demoScope?.id ?? operatingScopes?.selectedId ?? ''} onChange={(event) => onScope(event.target.value)}>
                {demoScope ? scopes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>) : <>
                  <option value="" disabled>{t('chooseScope')}</option>
                  {(['system', 'company'] as const).map(kind => {
                    const items = operatingScopes?.items.filter(item => item.kind === kind) ?? [];
                    return items.length > 0 && <optgroup key={kind} label={t(kind === 'company' ? 'companyScope' : 'systemScope')}>
                      {items.map(item => <option key={item.scopeId} value={item.scopeId}>{item.label}</option>)}
                    </optgroup>;
                  })}
                </>}
              </select>
              <ExpandMore fontSize="small" />
            </label>
          )}
          <LanguagePicker language={language} onChange={onLanguage} t={t} />
          {demoMode && <NavLink className="icon-button notification-shortcut" to="/notifications" aria-label={t('notification')}><NotificationsNone /></NavLink>}
          <ProfileMenu username={profile?.username} t={t} rtl={language === 'ar'} onSignOut={onSignOut} />
        </div>
      </header>
      <aside className="sidebar" id="desktop-nav"><Navigation demoMode={demoMode} hasScope={Boolean(operatingScopes?.selectedId)} companyScope={operatingScopes?.selected?.kind === 'company'} companyNetwork={operatingScopes?.selected?.kind === 'company' && operatingScopes.selected.network} companyOverview={operatingScopes?.selected?.kind === 'company' && operatingScopes.selected.overviewInventory} t={t} expanded={collapsed ? undefined : expanded} onToggle={toggleGroup} /></aside>
      <main id="workspace" tabIndex={-1} className="workspace">
        <Outlet key={matchPath(companyMapPath, location.pathname) ? companyMapPath : demoScope?.id ?? operatingScopes?.selectedId} context={{ demoScope, operatingScopes, readWorkspace, t, language } satisfies WorkspaceContext} />
      </main>
      {navigationOpen && mobile && (
        <Dialog title={t('workspace')} onClose={() => setNavigationOpen(false)} placement="start" t={t}>
          <div className="mobile-nav"><Navigation demoMode={demoMode} hasScope={Boolean(operatingScopes?.selectedId)} companyScope={operatingScopes?.selected?.kind === 'company'} companyNetwork={operatingScopes?.selected?.kind === 'company' && operatingScopes.selected.network} companyOverview={operatingScopes?.selected?.kind === 'company' && operatingScopes.selected.overviewInventory} t={t} expanded={expanded} onToggle={toggleGroup} onNavigate={() => setNavigationOpen(false)} /></div>
        </Dialog>
      )}

    </div>
  );
}

import { Bell, ChevronDown, ClipboardList, Gauge, LayoutDashboard, Menu, Network as NetworkIcon, Settings2, Waves, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';

import { scopes, type DemoScope } from './demo';
import { Dialog } from './Dialog';
import { languages, type Language, type Translate } from './i18n';

const destinations = [
  { path: '/overview', label: 'overview', icon: LayoutDashboard },
  { path: '/network', label: 'network', icon: NetworkIcon },
  { path: '/operations', label: 'operations', icon: Gauge },
  { path: '/engineering', label: 'engineering', icon: Wrench },
  { path: '/work', label: 'work', icon: ClipboardList },
  { path: '/notifications', label: 'notification', icon: Bell },
  { path: '/administration', label: 'admin', icon: Settings2 },
] as const;

export interface WorkspaceContext {
  scope: DemoScope;
  t: Translate;
  language: Language;
}

export function Brand() {
  return <span className="brand"><span className="brand-symbol"><Waves size={21} /></span>HyFlo<span className="brand-web">WEB</span></span>;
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
      <ChevronDown size={13} />
    </label>
  );
}

function Navigation({ t, onNavigate }: { t: Translate; onNavigate?: () => void }) {
  return (
    <nav className="navigation" aria-label={t('workspace')}>
      <p className="nav-label">{t('workspace')}</p>
      {destinations.map(({ path, label, icon: Icon }) => (
        <NavLink className="nav-item" key={path} to={path} onClick={onNavigate} aria-label={t(label)} title={t(label)}>
          <Icon size={19} aria-hidden="true" /><span>{t(label)}</span>
        </NavLink>
      ))}
    </nav>
  );
}

export function Shell({ language, onLanguage, onScope, onSignOut, scope, t }: WorkspaceContext & {
  onLanguage: (value: Language) => void;
  onScope: (id: string) => void;
  onSignOut: () => void;
}) {
  const location = useLocation();
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 760px)').matches);
  const [collapsed, setCollapsed] = useState(false);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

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
            aria-expanded={mobile ? navigationOpen : !collapsed} aria-controls={mobile ? undefined : 'desktop-nav'}><Menu size={21} /></button>
          <Brand />
        </div>
        <div className="topbar-controls">
          <span className="demo-label">{t('demo')}</span>
          <label className="picker scope-picker">
            <span className="sr-only">{t('scope')}</span>
            <select value={scope.id} onChange={(event) => onScope(event.target.value)}>
              {scopes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <ChevronDown size={14} />
          </label>
          <LanguagePicker language={language} onChange={onLanguage} t={t} />
          <NavLink className="icon-button notification-shortcut" to="/notifications" aria-label={t('notification')}><Bell size={19} /></NavLink>
          <button type="button" className="avatar" onClick={() => setAccountOpen(true)} aria-label={t('account')} aria-haspopup="dialog"><span aria-hidden="true">DO</span></button>
        </div>
      </header>
      <aside className="sidebar" id="desktop-nav"><Navigation t={t} /></aside>
      <main id="workspace" tabIndex={-1} className="workspace">
        <Outlet key={scope.id} context={{ scope, t, language } satisfies WorkspaceContext} />
      </main>
      {navigationOpen && mobile && (
        <Dialog title={t('workspace')} onClose={() => setNavigationOpen(false)} placement="start" t={t}>
          <div className="mobile-nav"><Navigation t={t} onNavigate={() => setNavigationOpen(false)} /></div>
        </Dialog>
      )}
      {accountOpen && (
        <Dialog title={t('account')} onClose={() => setAccountOpen(false)} placement="center" t={t}>
          <div className="account-panel">
            <p className="account-name">{t('demoIdentity')}</p>
            <p>{t('about')} · {t('version')}</p>
            <button type="button" className="secondary" onClick={onSignOut}>{t('signOut')}</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

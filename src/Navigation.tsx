import AccountTree from '@mui/icons-material/AccountTree';
import Assignment from '@mui/icons-material/Assignment';
import Engineering from '@mui/icons-material/Engineering';
import ExpandMore from '@mui/icons-material/ExpandMore';
import FactCheck from '@mui/icons-material/FactCheck';
import MapIcon from '@mui/icons-material/Map';
import Insights from '@mui/icons-material/Insights';
import Notifications from '@mui/icons-material/Notifications';
import People from '@mui/icons-material/People';
import Speed from '@mui/icons-material/Speed';
import { useId, type ComponentType } from 'react';
import { matchPath, NavLink, useLocation } from 'react-router';

import { companyMapPath } from './ApiCompanyMap';
import type { Message, Translate } from './i18n';

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
type Destination = { path: string; label: Message; icon: Icon; end?: boolean };
type Group = { id: string; label: Message; icon: Icon; children: readonly Destination[] };

const entries: readonly (Destination | Group)[] = [
  { path: '/overview', label: 'overview', icon: Speed },
  { id: 'network', label: 'network', icon: AccountTree, children: [
    { path: '/network', label: 'topology', icon: AccountTree, end: true },
    { path: '/network/assets', label: 'table', icon: FactCheck },
  ] },
  { path: '/operations', label: 'operations', icon: Insights },
  { path: '/engineering', label: 'engineering', icon: Engineering },
  { id: 'work', label: 'work', icon: Assignment, children: [
    { path: '/work', label: 'tasks', icon: Assignment },
    { path: '/notifications', label: 'notification', icon: Notifications },
  ] },
  { path: '/administration', label: 'admin', icon: People },
];

const apiEntries: readonly (Destination | Group)[] = [
  { path: companyMapPath, label: 'sharedMapTitle', icon: MapIcon, end: true },
  { path: '/overview', label: 'overview', icon: Speed },
  { id: 'network', label: 'network', icon: AccountTree, children: [
    { path: '/network', label: 'topology', icon: AccountTree, end: true },
    { path: '/network/assets', label: 'table', icon: FactCheck },
  ] },
  { path: '/engineering', label: 'engineering', icon: Engineering },
  { path: '/administration', label: 'scopeRegister', icon: People },
];

export function activeGroup(pathname: string) {
  return entries.find((entry): entry is Group => 'children' in entry && entry.children.some(
    ({ path, end }) => matchPath({ path, end: end ?? false }, pathname),
  ))?.id;
}

export function Navigation({ demoMode, hasScope, companyScope, companyOverview, companyNetwork, t, expanded, onToggle, onNavigate }: {
  demoMode: boolean;
  hasScope: boolean;
  companyScope?: boolean;
  companyOverview?: boolean;
  companyNetwork?: boolean;
  t: Translate;
  expanded?: string;
  onToggle: (id: string) => void;
  onNavigate?: () => void;
}) {
  const menuId = useId();
  const onLanding = !!matchPath(companyMapPath, useLocation().pathname);
  const visibleEntries = demoMode ? entries : apiEntries.filter((entry) =>
    entry.label === 'sharedMapTitle' || entry.label === 'scopeRegister' ||
    (companyScope ? ((companyOverview || onLanding) && entry.label === 'overview') ||
      (companyNetwork && entry.label === 'network') : hasScope || entry.label === 'overview'));
  function destination({ path, label, icon: ItemIcon, end }: Destination) {
    return (
      <NavLink key={path} className="nav-item" to={path} end={end} onClick={onNavigate} aria-label={t(label)} title={t(label)}>
        <ItemIcon className="nav-icon" aria-hidden /><span>{t(label)}</span>
      </NavLink>
    );
  }

  return (
    <nav className="navigation" aria-label={t('workspace')}>
      <p className="nav-label">{t('workspace')}</p>
      {visibleEntries.map((entry) => {
        if ('path' in entry) return destination(entry);
        const { id, icon: GroupIcon, label, children } = entry;
        const open = expanded === id;
        const controls = menuId + '-' + id;
        return (
          <div key={id}>
            <button type="button" className="nav-item nav-group" aria-expanded={open} aria-controls={controls}
              aria-label={t(label)} title={t(label)} onClick={() => onToggle(id)}>
              <GroupIcon className="nav-icon" aria-hidden /><span>{t(label)}</span><ExpandMore className="nav-chevron" aria-hidden />
            </button>
            <div className="nav-children" id={controls} hidden={!open}>{children.map(item => destination(companyScope && item.path === '/network' ? { ...item, path: '/network', label: 'networkMap' } : item))}</div>
          </div>
        );
      })}
    </nav>
  );
}

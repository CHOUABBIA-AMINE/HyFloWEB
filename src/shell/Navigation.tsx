import Apartment from '@mui/icons-material/Apartment';
import Badge from '@mui/icons-material/Badge';
import Business from '@mui/icons-material/Business';
import Build from '@mui/icons-material/Build';
import Factory from '@mui/icons-material/Factory';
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
import { matchPath, NavLink } from 'react-router';

import { companyMapPath } from '../processes/company-map/ApiCompanyMap';
import type { Message, Translate } from '../shared/i18n/i18n';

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
  { path: '/operations', label: 'operations', icon: Insights },
  { path: '/engineering', label: 'engineering', icon: Engineering },
  { id: 'management', label: 'management', icon: People, children: [
    { path: '/management', label: 'managementOrg', icon: Apartment, end: true },
    { path: '/management/identity', label: 'managementAccess', icon: Badge, end: true },
    { path: '/management/parties', label: 'managementParties', icon: Business, end: true },
    { path: '/management/facilities', label: 'managementFacilities', icon: Factory, end: true },
    { path: '/management/facility-symbols', label: 'symbolManagement', icon: Factory, end: true },
    { path: '/management/network', label: 'managementNetwork', icon: AccountTree, end: true },
    { path: '/management/equipment', label: 'managementEquipment', icon: Build, end: true },
  ] },
  { path: '/administration', label: 'scopeRegister', icon: People },
];

export function activeGroup(pathname: string, demoMode: boolean) {
  return (demoMode ? entries : apiEntries).find((entry): entry is Group => 'children' in entry && entry.children.some(
    ({ path, end }) => matchPath({ path, end: end ?? false }, pathname),
  ))?.id;
}

export function Navigation({ demoMode, t, expanded, onToggle, onNavigate }: {
  demoMode: boolean;
  t: Translate;
  expanded?: string;
  onToggle: (id: string) => void;
  onNavigate?: () => void;
}) {
  const menuId = useId();
  const visibleEntries = demoMode ? entries : apiEntries;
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
          <div key={id} data-group={id}>
            <button type="button" className="nav-item nav-group" aria-expanded={open} aria-controls={controls}
              aria-label={t(label)} title={t(label)} onClick={() => onToggle(id)}>
              <GroupIcon className="nav-icon" aria-hidden /><span>{t(label)}</span><ExpandMore className="nav-chevron" aria-hidden />
            </button>
            <div className="nav-children" id={controls} hidden={!open}>{children.map(destination)}</div>
          </div>
        );
      })}
    </nav>
  );
}

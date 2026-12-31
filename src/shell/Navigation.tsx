import Apartment from '@mui/icons-material/Apartment';
import Badge from '@mui/icons-material/Badge';
import Business from '@mui/icons-material/Business';
import Build from '@mui/icons-material/Build';
import Factory from '@mui/icons-material/Factory';
import AccountTree from '@mui/icons-material/AccountTree';
import Assignment from '@mui/icons-material/Assignment';
import Engineering from '@mui/icons-material/Engineering';
import ExpandMore from '@mui/icons-material/ExpandMore';
import LinearScale from '@mui/icons-material/LinearScale';
import MapIcon from '@mui/icons-material/Map';
import Insights from '@mui/icons-material/Insights';
import Notifications from '@mui/icons-material/Notifications';
import People from '@mui/icons-material/People';
import Speed from '@mui/icons-material/Speed';
import { useId, type ComponentType } from 'react';
import { Link, matchPath, NavLink, useLocation } from 'react-router';

import { companyMapPath } from '../processes/company-map/ApiCompanyMap';
import type { Message, Translate } from '../shared/i18n/i18n';

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
type Destination = { path: string; label: Message; icon: Icon; end?: boolean; anyPermission?: readonly string[] };
type Reserved = { label: Message; icon: Icon };
type Group = { id: string; label: Message; icon: Icon; children: readonly Destination[]; reserved?: readonly Reserved[] };

const entries: readonly (Destination | Group)[] = [
  { path: '/overview', label: 'overview', icon: Speed, end: true },
  { id: 'network', label: 'navNetwork', icon: AccountTree, children: [
    { path: companyMapPath, label: 'navMap', icon: MapIcon, end: true },
    { path: '/network/pipeline-systems', label: 'navPipelineSystems', icon: AccountTree },
    { path: '/network/pipelines', label: 'navPipelines', icon: LinearScale },
    { path: '/network/facilities', label: 'navFacilities', icon: Factory, end: true },
    { path: '/network/equipment', label: 'navEquipment', icon: Build },
  ] },
  { id: 'monitoring', label: 'navMonitoring', icon: Insights, children: [
    { path: '/work', label: 'navMyTasks', icon: Assignment },
    { path: '/notifications', label: 'notification', icon: Notifications },
  ] },
  { id: 'operations', label: 'navOperations', icon: Assignment, children: [{ path: '/operations', label: 'operations', icon: Insights }] },
  { id: 'digital-twin', label: 'navDigitalTwin', icon: Insights, children: [] },
  { id: 'simulation', label: 'navSimulation', icon: Engineering, children: [] },
  { id: 'administration', label: 'navAdministration', icon: Badge, children: [{ path: '/administration', label: 'admin', icon: People }] },
  { path: '/profile', label: 'navMyAccount', icon: People },
];

// Company permissions are supplied by the session owner; independent route
// admission remains authoritative and must not be inferred from company grants.
const apiEntries: readonly (Destination | Group)[] = [
  { path: '/overview', label: 'overview', icon: Speed, end: true },
  { id: 'network', label: 'navNetwork', icon: AccountTree, children: [
    { path: companyMapPath, label: 'navMap', icon: MapIcon, end: true },
    { path: '/network/pipeline-systems', label: 'navPipelineSystems', icon: AccountTree, anyPermission: ['topology.read'] },
    { path: '/network/pipelines', label: 'navPipelines', icon: LinearScale, anyPermission: ['topology.read'] },
    { path: '/network/facilities', label: 'navFacilities', icon: Factory, end: true, anyPermission: ['facility.read'] },
    { path: '/network/equipment', label: 'navEquipment', icon: Build, anyPermission: ['equipment.read'] },
  ] },
  { id: 'monitoring', label: 'navMonitoring', icon: Insights, reserved: [
    { label: 'alarms', icon: Notifications },
    { label: 'navMyTasks', icon: Assignment },
    { label: 'notification', icon: Notifications },
  ], children: [
    { path: '/operations', label: 'navObservations', icon: Insights, anyPermission: ['telemetry.read', 'telemetry.capture'] },
  ] },
  // Permanent headings disclose no protected records or grants.
  { id: 'operations', label: 'navOperations', icon: Assignment, children: [] },
  { id: 'digital-twin', label: 'navDigitalTwin', icon: Insights, children: [] },
  { id: 'simulation', label: 'navSimulation', icon: Engineering, children: [] },
  { id: 'administration', label: 'navAdministration', icon: Badge, children: [
    { path: '/management', label: 'managementOrg', icon: Apartment, end: true },
    { path: '/management/parties', label: 'managementParties', icon: Business, end: true },
    { path: '/management/facility-classifications', label: 'facCategories', icon: Factory, anyPermission:['facility.read'] },
    { path: '/management/equipment-references', label: 'equipmentReferences', icon: Build, anyPermission:['equipment.read'] },
    { path: '/management/facility-symbols', label: 'symbolManagement', icon: Factory, end: true },
    { path: '/management/identity', label: 'managementAccess', icon: Badge, end: true },
    { path: '/administration', label: 'scopeRegister', icon: People },
  ] },
  { path: '/profile', label: 'navMyAccount', icon: People },
];

function admittedEntries(demoMode: boolean, permissions?: readonly string[]): readonly (Destination | Group)[] {
  if (demoMode) return entries;
  const admitted = (entry: Destination) => !entry.anyPermission ||
    entry.anyPermission.some(permission => permissions?.includes(permission) === true);
  return apiEntries.flatMap<Destination | Group>(entry => {
    if ('path' in entry) return admitted(entry) ? [entry] : [];
    const children = entry.children.filter(admitted);
    return [{ ...entry, children }];
  });
}

export function activeGroup(pathname: string, demoMode: boolean) {
  // Compatibility redirects and unique topology records belong to Network.
  if (pathname === '/overview' || pathname === '/engineering' || (pathname === '/management/network' || pathname === '/management/network-records')
      || pathname === '/network' || pathname === '/management/facilities' || pathname === '/management/equipment' || matchPath({ path: '/network/assets', end: false }, pathname)) return 'network';
  return (demoMode ? entries : apiEntries).find((entry): entry is Group => 'children' in entry && entry.children.some(
    ({ path, end }) => matchPath({ path, end: end ?? false }, pathname),
  ))?.id;
}

export function Navigation({ demoMode, t, expanded, onToggle, onNavigate, permissions }: {
  demoMode: boolean;
  t: Translate;
  expanded?: string;
  permissions?: readonly string[];
  onToggle: (id: string) => void;
  onNavigate?: () => void;
}) {
  const menuId = useId();
  const { pathname } = useLocation();
  const visibleEntries = admittedEntries(demoMode, permissions);
  function destination({ path, label, icon: ItemIcon, end }: Destination) {
    const contextualActive = !demoMode && (
      path === '/network/facilities' && (pathname === '/management/facilities' ||
        pathname === '/network/facilities/new' || /^\/network\/assets\/facility(?:%3a|:)[1-9][0-9]*(?:\/|$)/i.test(pathname)) ||
      path === '/network/pipeline-systems' && pathname === '/management/network-records'
    );
    const content = <><ItemIcon className="nav-icon" aria-hidden /><span>{t(label)}</span></>;
    // NavLink itself only sets aria-current for its literal destination.
    // A known contextual alias is still the same sidebar entry.
    if (contextualActive) return <Link key={path} className="nav-item active" to={path}
      onClick={onNavigate} aria-current="page" aria-label={t(label)} title={t(label)}>{content}</Link>;
    return <NavLink key={path} className={() => "nav-item"} to={path} end={end} onClick={onNavigate}
      aria-label={t(label)} title={t(label)}>{content}</NavLink>;
  }

  return (
    <nav className="navigation" aria-label={t('navMain')}>
      {visibleEntries.map((entry) => {
        if ('path' in entry) return destination(entry);
        const { id, icon: GroupIcon, label, children, reserved = [] } = entry;
        const available = children.length > 0 || reserved.length > 0;
        const open = available && expanded === id;
        const controls = menuId + '-' + id;
        return (
          <div key={id} data-group={id}>
            <button type="button" className="nav-item nav-group" aria-expanded={open} aria-controls={controls}
              aria-label={t(label)} title={t(label)} disabled={!available} onClick={() => onToggle(id)}>
              <GroupIcon className="nav-icon" aria-hidden /><span>{t(label)}</span><ExpandMore className="nav-chevron" aria-hidden />
            </button>
            <div className="nav-children" id={controls} hidden={!open}>{children.map(destination)}{reserved.map(({ label: reservedLabel, icon: ReservedIcon }) => (
              <button key={reservedLabel} type="button" className="nav-item" disabled aria-label={t(reservedLabel)} title={t(reservedLabel)}>
                <ReservedIcon className="nav-icon" aria-hidden /><span>{t(reservedLabel)}</span>
              </button>
            ))}</div>
          </div>
        );
      })}
    </nav>
  );
}

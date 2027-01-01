import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { WorkspaceLayout } from '../../components/workspace/WorkspaceLayout';
import { WorkspaceTabs } from '../../components/workspace/WorkspaceTabs';
import type { Message, Translate } from '../../shared/i18n/i18n';

export type FacilityTab = 'information' | 'composition' | 'schematic' | 'alarms';
const tabs: readonly [FacilityTab, Message][] = [
  ['information', 'assetInformation'],
  ['composition', 'assetComposition'],
  ['schematic', 'assetSchematic'],
  ['alarms', 'assetAlarms'],
];

type Admission =
  | { kind: 'unavailable'; status: ReactNode }
  | { kind: 'admitted'; assetId: string; name: string; status?: ReactNode };
type Navigation = { to: string; label: Message; state?: unknown };

export function facilityLink(assetId: string, tab: FacilityTab = 'information') {
  return '/network/assets/' + encodeURIComponent(assetId) +
    (tab === 'information' ? '' : '/' + tab);
}

/** Presentation only. The caller establishes current operational admission,
 * resolves management identity independently and owns mutation/readback guards.
 * Neither navigation state nor a map marker grants authority. */
export function FacilityWorkspace({ t, admission, tab, availableTabs, state,
  navigation, guard, render }: {
  t: Translate;
  admission: Admission;
  tab: FacilityTab;
  availableTabs: readonly FacilityTab[];
  state?: unknown;
  navigation: readonly Navigation[];
  guard: () => boolean;
  render: (tab: FacilityTab) => ReactNode;
}) {
  if (admission.kind !== 'admitted') {
    return <WorkspaceLayout title={t('asset')}>{admission.status}</WorkspaceLayout>;
  }
  const enabled = new Set(availableTabs);
  const links = tabs.map(([key, label]) => ({
    label: t(label), to: facilityLink(admission.assetId, key), state,
    active: key === tab && enabled.has(key), disabled: !enabled.has(key),
  }));
  // Follow the accepted Pipeline Workspace order: disabled telemetry before alarms.
  const orderedTabs = [...links.slice(0, 3), {
    label: t('assetTelemetry'), to: facilityLink(admission.assetId) + '/telemetry',
    active: false, disabled: true,
  }, ...links.slice(3)];
  return <WorkspaceLayout title={admission.name}>
    <div className="facility-workspace">
      <nav className="network-views" aria-label={t('networkViews')}>
        {navigation.map(item => <Link key={item.to + ':' + item.label}
          className="secondary" to={item.to} state={item.state}
          onClick={event => { if (!guard()) event.preventDefault(); }}>
          {t(item.label)}
        </Link>)}
      </nav>
      <WorkspaceTabs label={t('assetViews')} guard={guard} tabs={orderedTabs} />
      {admission.status}
      {enabled.has(tab) ? render(tab) : <p role="alert">{t('workspaceReadDenied')}</p>}
    </div>
  </WorkspaceLayout>;
}

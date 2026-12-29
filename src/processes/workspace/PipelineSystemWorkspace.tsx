import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { WorkspaceLayout } from '../../components/workspace/WorkspaceLayout';
import { WorkspaceTabs } from '../../components/workspace/WorkspaceTabs';
import { InformationFields } from '../../components/workspace/InformationFields';
import type { Message, Translate } from '../../shared/i18n/i18n';

export type PipelineSystemTab = 'information' | 'pipelines' | 'facilities' | 'nodes' | 'connections' | 'elevation' | 'schematic' | 'map';
const tabs: readonly [PipelineSystemTab, Message][] = [
  ['information', 'assetInformation'], ['pipelines', 'netPipelines'],
  ['facilities', 'netFacilities'], ['nodes', 'netNodes'], ['connections', 'netConnections'],
  ['elevation', 'assetElevation'], ['schematic', 'assetSchematic'], ['map', 'networkMap'],
];

type Navigation = { to: string; state?: unknown; label: Message };
type Field = { key: string; label: string; value: ReactNode };
export type SystemInformationSection = {
  id: string;
  heading: string;
  fields: Field[];
  editors?: Readonly<Partial<Record<string, ReactNode>>>;
  controls?: ReactNode;
};

type Admission =
  | { kind: 'unavailable'; status: ReactNode }
  | { kind: 'admitted'; scopeId: string; name: string; status?: ReactNode };

export function pipelineSystemLink(scopeId: string, tab: PipelineSystemTab = 'information') {
  return '/network/pipeline-systems/' + encodeURIComponent(scopeId) + '?' + new URLSearchParams({ view: tab });
}

/** Presentation only. The caller must establish current system admission and
 * supply owner-module editors, guarded navigation and authoritative readback.
 * Navigation state is never an authorization or identity source. */
export function PipelineSystemWorkspace({ t, admission, tab, availableTabs, state, navigation,
  guard, sections, children, legacy = false }: {
  t: Translate;
  admission: Admission;
  tab: PipelineSystemTab;
  availableTabs: readonly PipelineSystemTab[];
  state?: unknown;
  navigation: readonly Navigation[];
  guard: () => boolean;
  sections?: readonly SystemInformationSection[];
  legacy?: boolean;
  children?: ReactNode;
}) {
  if (admission.kind !== 'admitted' || !admission.scopeId.startsWith('pipeline-system:')) {
    return <WorkspaceLayout title={t('systemScope')}>
      {admission.kind === 'unavailable' ? admission.status : <p role="alert">{t('workspaceReadDenied')}</p>}
    </WorkspaceLayout>;
  }
  const enabled = new Set(availableTabs);
  return <WorkspaceLayout title={admission.name} mapFirst={tab === 'map'}>
    <div className="pipeline-system-workspace">
      <div className="pipeline-system-navigation">
      <nav className="network-views" aria-label={t('networkViews')}>
        {navigation.map(item => <Link key={item.to + ':' + item.label} className="secondary"
          to={item.to} state={item.state} onClick={event => { if (!guard()) event.preventDefault(); }}>
          {t(item.label)}
        </Link>)}
      </nav>
      <WorkspaceTabs label={t('assetViews')} guard={guard} tabs={tabs.map(([key, label]) => ({
        label: t(label), to: legacy ? '/network?' + new URLSearchParams({ context: admission.scopeId, view: key }) : pipelineSystemLink(admission.scopeId, key), state,
        active: tab === key && enabled.has(key), disabled: !enabled.has(key),
      }))} />
      </div>
      {admission.status}
      {!enabled.has(tab) ? <p role="alert">{t('workspaceReadDenied')}</p> : <>
        {tab === 'information' && sections && <div className="asset-groups pipeline-system-information">
          {sections.map(section => <section key={section.id} className="panel asset-detail" aria-label={section.heading}>
            <h2>{section.heading}</h2>
            {section.controls}
            <InformationFields fields={section.fields} editors={section.editors} missing={t('netUnknown')} />
          </section>)}
        </div>}
        {children}
      </>}
    </div>
  </WorkspaceLayout>;
}

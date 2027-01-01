import { pipelineSystemLink } from './PipelineSystemWorkspace';
import { registerReturn } from './assetWorkspaceRoutes';
import { Directory } from '../../modules/topology/management/TopologyManagement';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { WorkspaceLayout } from '../../components/workspace/WorkspaceLayout';
import { WorkspaceTabs } from '../../components/workspace/WorkspaceTabs';
import { InformationFields } from '../../components/workspace/InformationFields';
import { usePipelineOwner, label } from '../../modules/topology/management/PipelineEditor';
import type { Action } from '../../modules/topology/management/topologyManagementApi';
import type { Message } from '../../shared/i18n/i18n';
import type { WorkspaceContext } from '../../shell/Shell';

type Origin = { systemId: string; pipelineId: string; after?: string; search?: string; register?: 'pipelines' };
const valid = (id: unknown): id is string => typeof id === 'string' &&
  /^[1-9][0-9]{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n;
function registerOrigin(state: unknown, pipelineId?: string): Origin | undefined {
  if (!state || typeof state !== 'object' || !('topologyRegister' in state)) return;
  const value = state.topologyRegister;
  if (!value || typeof value !== 'object' || !('systemId' in value) || !('pipelineId' in value) ||
      !valid(value.systemId) || value.pipelineId !== pipelineId || !valid(value.pipelineId)) return;
  return { systemId: value.systemId, pipelineId: value.pipelineId,
    after: 'after' in value && (value.after === '0' || valid(value.after)) ? value.after : undefined,
    search: 'search' in value && typeof value.search === 'string' ? value.search.slice(0, 160) : undefined,
    register: 'register' in value && value.register === 'pipelines' ? 'pipelines' : undefined };
}
type Editors = Readonly<Record<string, ReactNode>>;
export type PipelineControls = (actions: Action[], content: (editors: Editors, parent?: ReactNode, ownerValue?: ReactNode) => ReactNode, sectionId?: string) => ReactNode;
export function PipelineWorkspace({ context, pipelineId, system, state, mapState, mapLink, mapReturnLabel, elevationLink, tab,
  infoPresent, loading, failed, retry, readStatus, render, title, independentMode = false, independentAdmission = false }: {
  context: WorkspaceContext; pipelineId?: string; system?: string; state: unknown; mapState: unknown;
  mapLink: string; mapReturnLabel?: Message; elevationLink?: string; tab: 'information' | 'alarms' | 'elevation' | 'schematic' | 'segments' | 'coordinates' | 'facilities' | 'suppliers';
  title?: string; independentMode?: boolean; independentAdmission?: boolean;
  infoPresent: boolean; loading: boolean; failed: boolean; retry: () => void; readStatus: ReactNode;
  render: (section: PipelineControls, guard: () => boolean, endpoints: ReactNode) => ReactNode;
}) {
  const { t, language, demoMode, readWorkspace, commandWorkspace } = context;
  const origin = registerOrigin(state, pipelineId);
  const pageOrigin = registerReturn(state, "pipelines");
  // Accepted workspaceGeometry contract identifies the owning system as pipeline-system:<id>.
  const locator = system?.startsWith('pipeline-system:') ? system.slice('pipeline-system:'.length) : undefined;
  const systemId = valid(locator) ? locator : !infoPresent && !independentMode && origin ? origin.systemId : undefined;
  const [acknowledged, setAcknowledged] = useState(false);
  const owner = usePipelineOwner({ read: demoMode ? undefined : readWorkspace, send: commandWorkspace,
    language, t, systemId, pipelineId: valid(pipelineId) ? pipelineId : undefined,
    onAcknowledged: () => { setAcknowledged(true); retry(); } });
  const guard = () => owner.guard();
  const returnState = origin && (!locator || locator === origin.systemId) ? { topologyRegister: origin } : undefined;
  const stateForTabs = pageOrigin ? { registerOrigin:pageOrigin } : returnState ?? mapState;
  const selected = state && typeof state === 'object' && 'engineeringSelection' in state ? state.engineeringSelection : undefined;
  const selectedSegment = selected && typeof selected === 'object' && 'pipelineId' in selected && selected.pipelineId === pipelineId && 'segmentId' in selected && valid(selected.segmentId) ? selected.segmentId : undefined;
  // Legacy coordinate URLs resolve to the same admitted segment workspace.
  const engineeringTab = tab === 'coordinates' ? 'segments' : tab;
  const row = owner.row;
  const admittedOrigin = returnState && row && origin?.systemId === systemId;
  const independentlyAdmitted = Boolean(independentAdmission && row && !owner.readFailure);
  const savedPending = acknowledged && (loading || owner.loading || !owner.verified);
  const parent = !owner.readFailure && owner.system && row && systemId ? <Link to={pipelineSystemLink('pipeline-system:'+systemId)} onClick={event=>{if(!guard())event.preventDefault();}}>{owner.system.values.code}</Link> : null;
  const ownerValue = row?.refs.ownerOrganizationUnitId?.label || row?.refs.ownerOrganizationUnitId?.code || row?.values.ownerOrganizationUnitId || null;
  const ownerFields = (actions: Action[], editors: Editors = {}) => <InformationFields className={actions.includes('lifecycle')?'pipeline-summary-fields':undefined} editors={editors} missing={t('netUnknown')} fields={row && actions.includes('lifecycle') ? [
    {key:'pipelineSystem',label:t('systemScope'),value:parent},
    ...['code','name','ownerOrganizationUnitId','pipelineTypeId','operationalStatusId','product','installationDate','commissioningDate','decommissioningDate','retirementDate'].map(key=>({key,label:key==='product'?t('product'):label(t,key),value:key==='product'?(owner.system?.refs.productId?.label || owner.system?.refs.productId?.code || null):row.refs[key]?.label || row.refs[key]?.code || row.values[key] || null}))
  ] : row ?
    Object.entries(row.values).filter(([key]) => actions.some(action => {
      const fields: Partial<Record<Action, string[]>> = { profile: ['code', 'name', 'pipelineTypeId'], status: ['operationalStatusId'],
        lifecycle: ['installationDate','commissioningDate','decommissioningDate','retirementDate'], ownership: ['ownerOrganizationUnitId'], endpoints: ['departureFacilityId','arrivalFacilityId'],
        technical: ['nominalDiameter','nominalThickness','nominalRoughness','nominalConstructionMaterial','lengthKm',
          'designMaxPressureBarAbsolute','designMinPressureBarAbsolute','operatingMaxPressureBarAbsolute','operatingMinPressureBarAbsolute','designCapacity','operatingCapacity'] };
      return fields[action]?.includes(key);
    })).flatMap(([key,value]) => [{ key, label: label(t,key), value: row.refs[key]?.label || (row.refs[key] ? row.refs[key].code : value) || null }, ...(key==='code'?[{key:'pipelineSystem',label:t('systemScope'),value:parent}]:[])]) : []} />;
  const [activeSection, setActiveSection] = useState<string>();
  const section: PipelineControls = (requestedActions, content, sectionId) => {
    const summary = requestedActions.includes('profile') && requestedActions.includes('status');
    const actions: Action[] = summary ? [...new Set<Action>([...requestedActions, 'ownership'])] : requestedActions;
    const id = sectionId ?? (summary ? 'summary' : 'technical');
    const editing = owner.edit && activeSection === id && actions.includes(owner.edit.action);
    const body = (editors: Editors) => content(editors, parent, ownerValue);
    if (editing && owner.edit) return owner.renderEditor(owner.edit.action, body, actions);
    const actionLabel = actions.map(action => label(t, action)).join(' / ');
    return <>
      {owner.writable && <div className="pipeline-edit-actions">
        <button type="button" aria-label={actionLabel} title={actionLabel}
          data-section-edit={id}
          disabled={owner.writePending || savedPending || Boolean(owner.edit)}
          onClick={() => { setAcknowledged(false); setActiveSection(id); owner.begin(actions[0]); }}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m16 3 5 5-12 12-6 1 1-6Z"/><path d="m13 6 5 5"/>
          </svg>
        </button>
      </div>}
      {body({})}
    </>;
  };
  const base = '/network/pipelines/' + encodeURIComponent(pipelineId ?? '');
  const tabs = ([['information','assetInformation'],['segments','netSegments'],['elevation','assetElevation'],['schematic','assetSchematic'],['alarms','assetAlarms']] as const)
    .filter(([key]) => key === 'segments' ? Boolean(row && owner.admitted) : infoPresent || independentlyAdmitted || key === 'information' || (key === 'alarms' && Boolean(admittedOrigin))).map(([key,message]) => ({
      label: t(message), to: base + (key === 'information' ? '' : '/' + key), active: key === engineeringTab, state: stateForTabs, disabled: key === 'alarms' || (!infoPresent && (key === 'elevation' || key === 'schematic')),
    }));
  const endpoints = row && <section className="panel asset-detail pipeline-endpoints" aria-label={t('netEndpoints')}>
    <h2>{t('netEndpoints')}</h2>
    {section(['endpoints'], editors => <div className="pipeline-endpoint-columns">{ownerFields(['endpoints'], editors)}</div>, 'endpoints')}
  </section>;
  return <WorkspaceLayout title={title ?? (independentlyAdmitted ? row?.values.name : undefined) ?? t('pipelineInformation')}>
    <div className={engineeringTab === 'segments' ? 'pipeline-workspace pipeline-segment-workspace' : 'pipeline-workspace'}>
      <nav className="network-views" aria-label={t('networkViews')}>
        <Link className="secondary" to={pageOrigin ?? (returnState ? origin?.register === 'pipelines' ? '/network/pipelines' : '/network/pipeline-systems' : independentlyAdmitted ? '/network/pipelines' : mapLink)} state={returnState ?? mapState}
          onClick={e => { if (!guard()) e.preventDefault(); }}>{t(pageOrigin || returnState || independentlyAdmitted ? 'orgBackToRecords' : mapReturnLabel ?? 'pipelineBackMap')}</Link>
        {engineeringTab==='segments' && row && <Link className="secondary" to={base+'/suppliers'} state={stateForTabs} onClick={event=>{if(!guard())event.preventDefault();}}>{t('netSuppliers')}</Link>}
        {engineeringTab==='suppliers' && <Link className="secondary" to={base+'/segments'} state={stateForTabs} onClick={event=>{if(!guard())event.preventDefault();}}>{t('netSegments')}</Link>}
        {elevationLink && <Link className="secondary" to={elevationLink} state={mapState ?? { scopeId: system, pipelineId }}
          onClick={e => { if (!guard()) e.preventDefault(); }}>{t('networkElevation')}</Link>}

      </nav>
      {readStatus}
      {acknowledged && (owner.loading || loading ? <p role="status">{t('workspaceReadLoading')}</p> :
        owner.verified && (infoPresent && !failed || independentlyAdmitted) ? <p role="status" data-saved={owner.receipt?.resourceId}>{t('orgSaved')}</p> :
          <p role="alert">{t('pipelineProjectionUnavailable')} <button type="button" onClick={() => { setAcknowledged(false); owner.reset(); retry(); }}>{t('orgRefresh')}</button></p>)}
      {owner.failure && <p role="alert">{t(owner.failure)} <button type="button" onClick={owner.reset}>{t('orgRefresh')}</button></p>}
      {row && <span className="pipeline-owner-version" data-owner-version={owner.system?.version} data-owner-ack={owner.verified ? owner.receipt?.resourceId : undefined} />}
      {owner.system?.revisionBlocked && <p role="note">{t('netFrozen')}</p>}
      {(infoPresent || admittedOrigin || independentlyAdmitted) && <WorkspaceTabs label={t('assetViews')} tabs={[...tabs.filter(item => item.to !== base + '/alarms'), { label: t('assetTelemetry'), to: base + '/telemetry', active: false, disabled: true }, ...tabs.filter(item => item.to === base + '/alarms')]} guard={guard} />}
      {tab === 'information' && row && !infoPresent && !loading && (!independentMode || independentlyAdmitted) && <section className="panel asset-detail">
        <h2>{row.values.name}</h2>
        {section(['profile','status','lifecycle'], editors => ownerFields(['profile','status','lifecycle'], editors))}
        {section(['technical'], editors => ownerFields(['technical'], editors))}
      </section>}
      {infoPresent && render(section, guard, endpoints)}
      {tab === 'information' && row && !infoPresent && (!independentMode || independentlyAdmitted) && <div className="asset-groups pipeline-information">{endpoints}</div>}
      {(['segments','coordinates','facilities','suppliers'] as string[]).includes(tab) && (row && owner.scope && systemId && pipelineId && !owner.failure ? <>
        {tab === 'facilities' && <p>{t('netSystems')} · {owner.system?.values.code}</p>}
        <Directory key={engineeringTab + ':' + systemId + ':' + pipelineId + ':' + (engineeringTab === 'segments' ? selectedSegment ?? '' : '')}
          {...owner.scope} embedded={{
            view: { kind: engineeringTab as 'segments' | 'facilities' | 'suppliers', systemId,
              pipelineId: engineeringTab === 'facilities' ? undefined : pipelineId,
              segmentId: engineeringTab === 'segments' ? selectedSegment : undefined,
              detail: engineeringTab === 'segments' && Boolean(selectedSegment) },
            // Directory verifies the command readback and refreshes the selected segment.
            // Geometry is read afresh on entry; do not unmount the active editor to refresh an inactive projection.
            onAcknowledged: () => { context.clearMapPresentation?.(); },
            onDirty: owner.setDirty, guard,
          }} />
      </> : <p role="status">{t(owner.loading ? 'workspaceReadLoading' : 'workspaceReadDenied')}</p>)}
      {tab === 'information' && owner.admitted && owner.readFailure && <p role="status">{t(owner.readFailure)}</p>}
    </div>
  </WorkspaceLayout>;
}

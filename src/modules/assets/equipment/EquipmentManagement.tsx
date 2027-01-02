import { PageSizeSelector, usePageSize, sizedPath, type PageSizeControl } from '../../../components/register/PageSizeSelector';
import Autocomplete from '@mui/material/Autocomplete';
import TextField from '@mui/material/TextField';
import { WorkspaceLayout } from '../../../components/workspace/WorkspaceLayout';
import { InformationFields } from '../../../components/workspace/InformationFields';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ManagementCommand, ManagementDetail, ManagementPage, ManagementRegister, ManagementWorkspace, ManagementToolbar, ManagementSection } from '../../../shell/ManagementLayout';
import { useLocation, useNavigate, useOutletContext } from 'react-router';
import type { Message, Translate } from '../../../shared/i18n/i18n';
import { IdentityApiError } from '../../../api/client/identityApi';
import type { WorkspaceContext } from '../../../shell/Shell';
import { companyPermissions, managementProfile, withQuery } from '../../organization/organizationApi';
import { useScopedRead } from '../../../shared/hooks/useScopedRead';
import * as api from './equipmentManagementApi';

type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type CreationOrigin = { companyId: string; facilityId: string };
function creationOrigin(state: unknown): CreationOrigin | undefined {
  if (!state || typeof state !== 'object' || !('facilityEquipmentCreate' in state)) return;
  const origin = state.facilityEquipmentCreate;
  if (!origin || typeof origin !== 'object' || !('companyId' in origin) || !('facilityId' in origin)) return;
  try { return { companyId: api.id(origin.companyId), facilityId: api.id(origin.facilityId) }; } catch { return; }
}
type Scope = { directId?: string; onBack?:()=>void; standaloneCreate?:boolean; onRegisterCreated?:(id:string)=>void; portDraft: boolean; setPortDraft: (value: boolean) => void; installationWritable: boolean; returnFromCreate?: (equipmentId?: string) => void; read: Read; send?: WorkspaceContext['commandWorkspace']; company: string; t: Translate; language: WorkspaceContext['language']; stop: (message: Message) => void; writable: boolean; writePending: boolean; setWritePending: (value: boolean) => void };
const labels: Record<api.Action, Message> = { create: 'orgCreate', profile: 'netProfile', ownership: 'facOwnership', status: 'netStatus',
  lifecycle: 'facLifecycle', install: 'eqInstall', commission: 'eqCommission', remove: 'eqRemove', attribute: 'eqAddValue', supersede: 'eqSupersede', end: 'eqEnd' };
const profileDecode = (raw: unknown) => managementProfile(raw);
const display = (ref: api.Reference | null, id: string | null, t: Translate) => ref ? ref.code + ' · ' + ref.label + (ref.active === false ? ' · ' + t('netInactive') : '') + ' · #' + ref.id : id ? '#' + id : null;
const detailKey = (row: api.Detail) => row.equipmentId;
const lookupKey = (row: api.Lookup) => row.id;
function EquipmentInformationSection({heading,actions,children}:{heading:string;actions?:ReactNode;children:ReactNode}) {
  return <section className="panel asset-detail canonical-information-section" aria-label={heading}>
    <div className="management-toolbar-line"><h2>{heading}</h2>{actions}</div>{children}
  </section>;
}
function Values({ values, t }: { values: [Message, string | boolean | null][]; t: Translate }) {
  return <dl className="org-values">{values.map(([key, value]) => <div key={key}><dt>{t(key)}</dt><dd>{value === null ? t('netUnknown') : typeof value === 'boolean' ? t(value ? 'eqTrue' : 'eqFalse') : value}</dd></div>)}</dl>;
}
function Pager({ after, next, move, t, paging, disabled = false }: { paging: PageSizeControl; after: string; next: string | null; move: (value: string) => void; t: Translate; disabled?: boolean }) {
  return <div className="org-actions"><PageSizeSelector {...paging} t={t} disabled={disabled}/>{after !== '0' && <button type="button" disabled={disabled} onClick={() => move('0')}>{t('orgFirst')}</button>}
    {next && <button type="button" disabled={disabled} onClick={() => move(next)}>{t('orgNext')}</button>}</div>;
}
function useFailure(scope: Scope, failure?: 'workspaceReadDenied' | 'workspaceReadUnavailable') {
  const { stop } = scope;
  useLayoutEffect(() => { if (failure) stop(failure); }, [failure, stop]);
}
export function EquipmentManagement({directId,onBack,onRegisterCreated,standaloneCreate,referencesOnly}: {directId?:string;onBack?:()=>void;onRegisterCreated?:(id:string)=>void;standaloneCreate?:boolean;referencesOnly?:boolean} = {}) {
  const location = useLocation();
  const navigate = useNavigate();
  const origin = creationOrigin(location.state);
  const { readWorkspace, commandWorkspace, language, t, profile, demoMode } = useOutletContext<WorkspaceContext>();
  const read = useMemo<Read | undefined>(() => !demoMode && readWorkspace ? (path, signal) => readWorkspace(path, signal, language) : undefined, [readWorkspace, language, demoMode]);
  const [revision, refresh] = useState(0);
  const [failure, setFailure] = useState<Message>();
  const [writePending, setWritePending] = useState(false);
  const [portDraft, setPortDraft] = useState(false);
  const uncertain = useRef(false);
  const stop = useCallback((note: Message) => {
    if (note === 'orgCommandUnknown') uncertain.current = true;
    setFailure(note);
  }, []);
  const actor = useScopedRead(read, 'equipment-profile:' + revision, '/me/profile', profileDecode);
  useLayoutEffect(() => {
    setFailure(uncertain.current ? 'orgCommandUnknown' : undefined);
    setWritePending(false); setPortDraft(false);
  }, [read, profile]);
  const returnFromCreate = origin && !actor.loading && actor.value && String(actor.value.companyId) === origin.companyId
    ? (equipmentId?: string) => { void navigate('/network/assets/' + encodeURIComponent('facility:' + origin.facilityId) + '/composition', {
        replace: true, state: equipmentId ? { facilityEquipmentReturn: { ...origin, equipmentId } } : undefined,
      }); } : undefined;
  const createPage = standaloneCreate || location.state?.registerCreate === 'equipment';
  const refreshButton = <button disabled={writePending || portDraft} onClick={() => { uncertain.current = false; setFailure(undefined); refresh(v => v + 1); }}>{t('orgRefresh')}</button>;
  const content = origin && actor.value && !actor.loading && String(actor.value.companyId) !== origin.companyId ? <p role="alert">{t('workspaceReadDenied')}</p> : failure || actor.failure ? <p role="alert">{t((failure || actor.failure)!)}</p> : actor.value && !actor.loading && read ?
      actor.value.userTypeCode === 'HUMAN' ? <Admission key={actor.value.userId + ':' + actor.value.companyId + ':' + language + ':' + revision}
        {...{ read, t, language, stop, writePending, setWritePending, portDraft, setPortDraft }} send={commandWorkspace} company={actor.value.companyId} returnFromCreate={returnFromCreate} directId={directId} onBack={onBack} standaloneCreate={createPage} onRegisterCreated={onRegisterCreated} referencesOnly={referencesOnly} /> : <p role="alert">{t('orgHumanOnly')}</p>
      : <p role="status">{t(actor.loading ? 'workspaceReadLoading' : 'workspaceReadDenied')}</p>;
  if (directId || standaloneCreate) {
    if (failure || actor.failure || !actor.value || actor.loading || !read || actor.value.userTypeCode !== 'HUMAN' ||
        (origin && String(actor.value.companyId) !== origin.companyId))
      return <WorkspaceLayout title={t(directId ? 'eqTitle' : 'orgCreate')}>{refreshButton}{content}</WorkspaceLayout>;
    return <>{content}</>;
  }
  return <ManagementPage area={t('management')} title={t('eqTitle')} className="equipment-management management-enterprise" hint={t('eqHint')} actions={refreshButton}>{content}</ManagementPage>;
}
function Admission({ company, ...props }: Omit<Scope, 'company' | 'writable' | 'installationWritable'> & { company: number;referencesOnly?:boolean }) {
  const decode = useCallback((raw: unknown) => companyPermissions(raw, company), [company]);
  const state = useScopedRead(props.read, String(company), withQuery('/me/permissions', { companyId: company }), decode);
  const admissionStatus = (message: Message, loading = false) => {
    const status = <p role={loading ? 'status' : 'alert'}>{props.t(message)}</p>;
    return props.directId || props.standaloneCreate ? <WorkspaceLayout title={props.t('eqTitle')}>{status}</WorkspaceLayout> : status;
  };
  if (state.failure || state.value && !state.value.includes(api.readPermission)) return admissionStatus(state.failure ?? 'workspaceReadDenied');
  if (!state.value || state.loading) return admissionStatus('workspaceReadLoading', true);
  const writable = Boolean(props.send && state.value.includes(api.managePermission));
  const scope = { ...props, company: String(company), writable,
    installationWritable: Boolean(props.send && state.value.includes(api.installationManagePermission)) };
  if (props.standaloneCreate && !writable) return admissionStatus('workspaceReadDenied');
  if (props.returnFromCreate) return writable
    ? <Directory {...scope} />
    : <><p role="alert">{props.t('workspaceReadDenied')}</p><button type="button" onClick={() => props.returnFromCreate?.()}>{props.t('orgCancel')}</button></>;
  if(props.directId || props.standaloneCreate) return <Directory {...scope}/>;
  if(props.referencesOnly)return <Types {...scope}/>;
  return <EquipmentTabs {...scope} />;
}
const tabs = ['eqTab', 'facTypes'] as const;
type Tab = typeof tabs[number];

function EquipmentTabs(scope: Scope) {
  const { t, language, writePending, portDraft } = scope;
  const [tab, setTab] = useState<Tab>('eqTab');
  const [focused, setFocused] = useState<number>();
  const tabList = useRef<HTMLDivElement>(null);
  const activeIndex = tabs.indexOf(tab);
  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const key = event.key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    const delta = (key === 'ArrowRight' ? 1 : -1) * (language === 'ar' ? -1 : 1);
    const next = key === 'Home' ? 0 : key === 'End' ? tabs.length - 1 : (index + delta + tabs.length) % tabs.length;
    setFocused(next);
    tabList.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  return <>
    <div className="eq-primary-tabs" role="tablist" aria-label={t('eqTitle')} ref={tabList}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined); }}>
      {tabs.map((item, index) => <button type="button" key={item} role="tab" id={'eq-tab-' + item}
        aria-controls={'eq-panel-' + item} aria-selected={tab === item} tabIndex={(focused ?? activeIndex) === index ? 0 : -1}
        disabled={writePending || portDraft} onFocus={() => setFocused(index)} onKeyDown={event => moveTab(event, index)}
        onClick={() => { if (!writePending && !portDraft) setTab(item); }}>{t(item)}</button>)}
    </div>
    {tabs.map(item => <section key={item} id={'eq-panel-' + item} role="tabpanel" aria-labelledby={'eq-tab-' + item} hidden={tab !== item}>
      {tab === item && (item === 'eqTab' ? <Directory {...scope} /> : <Types {...scope} />)}
    </section>)}
  </>;
}

function useCatalogPage(scope: Scope, catalog: api.Catalog, after: string, query: api.Query = {}, domain?: string | null, limit = 100) {
  const { read, company } = scope;
  const { equipmentTypeId, equipmentAttributeDefinitionId } = query;
  const decode = useCallback((raw: unknown) => api.page(raw,
    item => api.lookupRow(item, catalog, { equipmentTypeId, equipmentAttributeDefinitionId }, domain), lookupKey, after),
    [catalog, equipmentTypeId, equipmentAttributeDefinitionId, domain, after]);
  const state = useScopedRead(read, company + ':' + catalog, sizedPath(api.lookupPath(catalog, company, after, query), limit), decode);
  useFailure(scope, state.failure);
  return state;
}
function CatalogRows({ scope, catalog, parent }: { scope: Scope; catalog: 'models' | 'definitions' | 'units'; parent: api.Lookup }) {
  const { t } = scope;
  const [after, move] = useState('0');
  const paging = usePageSize();
  const [search, setSearch] = useState('');
  const [definition, setDefinition] = useState<api.Lookup>();
  const query: api.Query = catalog === 'units' ? { equipmentAttributeDefinitionId: parent.id }
    : { equipmentTypeId: parent.id, ...(catalog === 'models' ? { search: search || undefined } : {}) };
  const state = useCatalogPage(scope, catalog, after, query, catalog === 'units' ? parent.measurementDomainId : undefined, paging.size);
  const title = catalog === 'models' ? 'eqModels' : catalog === 'definitions' ? 'eqDefinitions' : 'eqUnits';
  return <section className="eq-catalog-rows" aria-label={t(title)}>
    <ManagementToolbar title={t(title)}>
      {catalog === 'models' && <form className="org-actions" onSubmit={event => {
        event.preventDefault(); move('0'); setSearch(String(new FormData(event.currentTarget).get('search')).trim());
      }}><label>{t('orgSearch')}<input name="search" defaultValue={search} maxLength={160}/></label><button>{t('orgSearch')}</button></form>}
    </ManagementToolbar>
    {state.value ? <>
      <ManagementRegister>{state.value.items.map(item => <li key={item.id} data-catalog-record={item.id}>
        <strong>{item.code} · {item.label}</strong>
        <Values t={t} values={catalog === 'models' ? [
          ['orgId', item.id], ['eqModelNumber', item.modelNumber], ['eqManufacturer', item.manufacturerPartyId && '#' + item.manufacturerPartyId],
          ['orgStatus', item.active === null ? null : item.active],
        ] : catalog === 'definitions' ? [
          ['orgId', item.id], ['eqValueType', item.valueType], ['eqRequired', item.required], ['eqDomain', item.measurementDomainId],
        ] : [['orgId', item.id], ['eqDomain', item.measurementDomainId], ['eqUnitSymbol', item.measurementUnitSymbol]]} />
        {catalog === 'definitions' && item.valueType === 'NUMERIC' && <button type="button" data-definition-record={item.id}
          aria-pressed={definition?.id === item.id} onClick={() => setDefinition(definition?.id === item.id ? undefined : item)}>{t('eqUnits')}</button>}
      </li>)}</ManagementRegister>
      {!state.value.items.length && <p>{t('orgEmpty')}</p>}
      <Pager paging={{size:paging.size,resize:size=>{setDefinition(undefined);move("0");paging.resize(size);}}} {...{ after, t }} next={state.value.nextAfterId} move={value => { setDefinition(undefined); move(value); }} />
      {definition && catalog === 'definitions' && <CatalogRows key={definition.id} scope={scope} catalog="units" parent={definition} />}
    </> : <p role="status">{t('workspaceReadLoading')}</p>}
  </section>;
}
function Types(scope: Scope) {
  const { t } = scope;
  const [after, move] = useState('0');
  const paging = usePageSize();
  const [selected, select] = useState<api.Lookup>();
  const [section, open] = useState<'models' | 'definitions'>();
  const state = useCatalogPage(scope, 'equipment-types', after, {}, undefined, paging.size);
  const master = useRef<HTMLElement>(null), inspector = useRef<HTMLElement>(null);
  const focusPane = useRef<'register' | 'detail' | undefined>(undefined);
  useLayoutEffect(() => {
    if (focusPane.current) (focusPane.current === 'register' ? master : inspector).current?.focus();
    focusPane.current = undefined;
  }, [selected]);
  function choose(value?: api.Lookup) {
    open(undefined); focusPane.current = value ? 'detail' : 'register'; select(value);
  }
  return <div className="eq-workspace" data-eq-selected={Boolean(selected)}>
    <ManagementWorkspace registerLabel={t('eqTypeRegister')} detailLabel={t('eqTypeDetails')} registerRef={master} detailRef={inspector}
      register={<>
        <ManagementToolbar title={t('facTypes')} />
        <p className="management-hint">{t('eqTypeScope')}</p>
        {state.value ? <>
          <ManagementRegister className="eq-register">{state.value.items.map(item => <li key={item.id} data-type-record={item.id}>
            <button type="button" aria-pressed={selected?.id === item.id} onClick={() => choose(item)}>{item.code} · {item.label}</button>
          </li>)}</ManagementRegister>
          {!state.value.items.length && <p>{t('orgEmpty')}</p>}
          <Pager paging={{size:paging.size,resize:size=>{choose();move("0");paging.resize(size);}}} {...{ after, t }} next={state.value.nextAfterId} move={value => { choose(); move(value); }} />
        </> : <p role="status">{t('workspaceReadLoading')}</p>}
      </>}
      detail={selected ? <>
        <button type="button" className="eq-back" onClick={() => choose()}>{t('eqBackTypes')}</button>
        <ManagementDetail as="article"><h2>{selected.code} · {selected.label}</h2>
          <Values t={t} values={[[ 'orgId', selected.id ], ['orgStatus', selected.active]]} />
        </ManagementDetail>
        <div className="org-actions eq-context">
          <button type="button" data-type-section="models" aria-pressed={section === 'models'} onClick={() => open('models')}>{t('eqModels')}</button>
          <button type="button" data-type-section="definitions" aria-pressed={section === 'definitions'} onClick={() => open('definitions')}>{t('eqDefinitions')}</button>
        </div>
        {section && <CatalogRows key={selected.id + ':' + section} {...{ scope }} catalog={section} parent={selected} />}
      </> : <p>{t('orgSelectRecord')}</p>}
    />
  </div>;
}
function Directory(scope: Scope) {
  const location = useLocation();
  const { read, company, t, writable, stop, writePending } = scope;
  const [search, setSearch] = useState('');
  const [after, move] = useState('0');
  const paging = usePageSize();
  const [childAfter, moveChild] = useState('0');
  const [selected, select] = useState<string | undefined>(() => {
    if (scope.directId) return scope.directId;
    if (scope.returnFromCreate) return undefined;
    try { return api.id(location.state?.facilityEquipmentDetail); } catch { return undefined; }
  });
  const [section, open] = useState<api.Section | 'ports'>();
  const { portDraft: portEditing, setPortDraft: setPortEditing } = scope;
  useLayoutEffect(() => () => setPortEditing(false), [setPortEditing]);
  const [revision, refresh] = useState(0);
  const [edit, setEdit] = useState<api.Edit | undefined>(() => (scope.returnFromCreate || scope.standaloneCreate && writable) ? { action: 'create' } : undefined);
  const [saved, setSaved] = useState<api.Ack>();
  const [conflict, setConflict] = useState(false);
  const master = useRef<HTMLElement>(null), inspector = useRef<HTMLElement>(null);
  const focusPane = useRef<'register' | 'detail' | undefined>(undefined);
  const listDecode = useCallback((raw: unknown) => api.page(raw, api.detail, detailKey, after), [after]);
  const list = useScopedRead(read, company + ':' + revision, scope.directId || scope.standaloneCreate ? undefined : sizedPath(api.scoped(api.root, company, { afterId: after, search: search || undefined }), paging.size), listDecode);
  const detailDecode = useCallback((raw: unknown) => api.detail(raw, selected), [selected]);
  const detail = useScopedRead(read, company + ':' + revision, selected && api.scoped(api.path(selected), company), detailDecode);
  useFailure(scope, list.failure); useFailure(scope, detail.failure);
  const row = detail.value;
  useLayoutEffect(() => {
    if (saved && row && (saved.equipmentId !== row.equipmentId || row.version !== saved.version)) stop('orgCommandUnknown');
  }, [saved, row, stop]);
  useLayoutEffect(() => {
    if (focusPane.current) (focusPane.current === 'register' ? master : inspector).current?.focus();
    focusPane.current = undefined;
  }, [selected, edit]);
  function navigate(id?: string, tab?: api.Section | 'ports') {
    if (writePending || portEditing || ((scope.directId || scope.standaloneCreate) && edit && !window.confirm(t('pipelineDiscard')))) return;
    if(scope.directId && !id) {scope.onBack?.();return;}
    setEdit(undefined); setSaved(undefined); setConflict(false);
    if (id !== selected) focusPane.current = id ? 'detail' : 'register';
    select(id); open(tab); moveChild('0');
  }
  function start(value: api.Edit) {
    if (writePending || portEditing || (scope.directId && edit) || !(api.writePermission(value.action) === api.installationManagePermission ? scope.installationWritable : writable)) return;
    setSaved(undefined); setConflict(false); setEdit(value); if (!selected) focusPane.current = 'detail';
  }
  function turnPage(value: string) {
    if (writePending || portEditing) return;
    navigate(); move(value);
  }
  function turnChild(value: string) {
    if (writePending || (scope.directId && edit && !window.confirm(t('pipelineDiscard')))) return false;
    setEdit(undefined); setSaved(undefined); moveChild(value); return true;
  }
  function done(ack: api.Ack) {
    if (edit?.action === 'create' && scope.returnFromCreate) { scope.returnFromCreate(ack.equipmentId); return; }
    if (edit?.action === 'create' && scope.standaloneCreate && scope.onRegisterCreated) {scope.onRegisterCreated(ack.equipmentId);return;}
    setEdit(undefined); setSaved(ack); setConflict(false); select(ack.equipmentId); moveChild('0'); refresh(v => v + 1);
  }
  function stale() { setEdit(undefined); setSaved(undefined); setConflict(true); moveChild('0'); refresh(v => v + 1); }
  const close = () => {
    if (writePending) return;
    if (scope.returnFromCreate) { scope.returnFromCreate(); return; }
    if(scope.standaloneCreate&&scope.onBack){scope.onBack();return;}
    if (!selected) focusPane.current = 'register';
    setEdit(undefined);
  };
  const form = edit && (api.writePermission(edit.action) === api.installationManagePermission ? scope.installationWritable : writable) && (edit.action === 'create' || row) &&
    <Editor key={edit.action + ':' + row?.version + ':' + (edit.child && api.childKey(edit.child))} {...{ scope, edit, row, done, stale, close }} />;
  const register = <>
    <ManagementToolbar title={t('eqTab')} actions={writable && !selected && list.value &&
      <button type="button" className="management-create" data-action="create" disabled={writePending || portEditing} onClick={() => start({ action: 'create' })}>{t('orgCreate')}</button>}>
      <form className="org-actions" onSubmit={event => {
        event.preventDefault(); if (writePending || portEditing) return; navigate(); move('0'); setSearch(String(new FormData(event.currentTarget).get('search')).trim());
      }}>
        <label>{t('orgSearch')}<input name="search" defaultValue={search} maxLength={160} disabled={writePending || portEditing} /></label><button disabled={writePending || portEditing}>{t('orgSearch')}</button>
      </form>
    </ManagementToolbar>
    {list.value ? <>
      <ManagementRegister className="eq-register">{list.value.items.map(item => <li key={item.equipmentId} data-equipment-record={item.equipmentId}>
        <button type="button" aria-pressed={selected === item.equipmentId} disabled={writePending || portEditing} onClick={() => navigate(item.equipmentId)}>{item.code} · {item.name}</button>
        <span>{display(item.equipmentType, item.equipmentTypeId, t)} · {display(item.assetStatus, item.assetStatusId, t)}</span>
      </li>)}</ManagementRegister>
      {!list.value.items.length && <p>{t('orgEmpty')}</p>}
      <Pager paging={{size:paging.size,resize:size=>{turnPage("0");paging.resize(size);}}} {...{ after, t }} move={turnPage} next={list.value.nextAfterId} disabled={writePending || portEditing} />
    </> : <p role="status">{t('workspaceReadLoading')}</p>}
  </>;
  const content = !selected ? (form || (conflict ? <p role="alert">{t('facConflict')}</p> : <p>{t('orgSelectRecord')}</p>)) : <>
    <button type="button" className="eq-back" disabled={writePending || portEditing} onClick={() => navigate()}>{t('eqBack')}</button>
    {conflict && <p role="alert">{t('facConflict')}</p>}
    {row ? <>
      {saved && row.version === saved.version && <p role="status" data-saved={saved.resourceId}>{t('orgSaved')}</p>}
      <ManagementDetail as="article"><h2>{row.code} · {row.name}</h2>
        <ManagementSection title={t('eqIdentification')}><Values t={t} values={[
          ['orgId', row.equipmentId], ['facVersion', row.version], ['eqType', display(row.equipmentType, row.equipmentTypeId, t)],
          ['eqModel', display(row.equipmentModel, row.equipmentModelId, t)], ['eqManufacturer', display(row.manufacturer, row.manufacturerPartyId, t)],
          ['eqModelNumber', row.modelNumber], ['eqSerial', row.serialNumber], ['eqBatch', row.batchNumber], ['eqManufactured', row.manufacturingDate],
        ]} /></ManagementSection>
        <ManagementSection title={t('eqOwnershipLifecycle')}><Values t={t} values={[
          ['facDecommissioned', row.decommissioningDate], ['facRetired', row.retirementDate], ['facOwner', display(row.ownerOrganizationUnit, row.ownerOrganizationUnitId, t)],
          ['orgStatus', display(row.assetStatus, row.assetStatusId, t)],
        ]} /></ManagementSection>
        {writable && <div className="org-actions">{(['profile','ownership','status','lifecycle'] as const).map(action =>
          <button key={action} data-action={action} disabled={writePending || portEditing} onClick={() => { open(undefined); moveChild('0'); start({ action }); }}>{t(labels[action])}</button>)}</div>}
      </ManagementDetail>
      {!section && form}
      <div className="org-actions eq-context">{(['installations','attributes','ports'] as const).map(tab =>
        <button key={tab} data-section={tab} aria-pressed={tab === section} disabled={writePending || portEditing} onClick={() => navigate(selected, tab)}>{t(tab === 'installations' ? 'eqInstallations' : tab === 'ports' ? 'eqPorts' : 'eqAttributes')}</button>)}</div>
      {section === 'ports' && <Ports key={row.equipmentId + ':' + row.version} {...{ scope, row, done, stale }} after={childAfter} move={turnChild} editing={portEditing} setEditing={setPortEditing} />}
      {section && section !== 'ports' && <History key={section + ':' + revision + ':' + row.version} {...{ scope, section, row, start, form }} after={childAfter} move={turnChild} />}
    </> : <p role="status">{t('workspaceReadLoading')}</p>}
  </>;
  if (scope.standaloneCreate) return <WorkspaceLayout title={t('orgCreate') + ' · ' + t('eqTitle')}>
    <div className="equipment-management equipment-canonical-workspace asset-creation-workspace">
      <section className="canonical-information">{conflict && <p role="alert">{t('facConflict')}</p>}{form ?? (conflict ? <button type="button" onClick={()=>start({action:'create'})}>{t('orgCreate')}</button> : <p role="status">{t('workspaceReadLoading')}</p>)}</section>
    </div>
  </WorkspaceLayout>;
  if (scope.directId) {
    const reference = (ref: api.Reference | null) => ref?.label ?? null;
    const info = (heading: Message, action: api.Action, fields: [string, Message, string | null][]) =>
      <EquipmentInformationSection heading={t(heading)} actions={writable && !edit && <button type="button" className="workspace-icon-action" data-action={action} aria-label={t(labels[action])} title={t(labels[action])}
          disabled={writePending || portEditing || detail.loading} onClick={()=>start({action})}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m16 3 5 5-12 12-6 1 1-6Z"/><path d="m13 6 5 5"/></svg></button>}>
        {edit?.action === action ? form : <InformationFields missing={t('netUnknown')} fields={fields.map(([key,label,value])=>({key,label:t(label),value}))}/>}
      </EquipmentInformationSection>;
    const choices = [[undefined,'assetInformation'],['attributes','eqAttributes'],['installations','eqInstallations'],['ports','eqPorts']] as const;
    return <WorkspaceLayout title={row?.name ?? t('eqTitle')}>
      <div className="equipment-management equipment-canonical-workspace">
        {row && <nav className="asset-tabs" aria-label={t('assetViews')}>{choices.map(([key,label])=>
          <button type="button" key={label} data-section={key} aria-current={section===key?'page':undefined} disabled={writePending || portEditing} onClick={()=>{if(section!==key) navigate(selected,key);}}>{t(label)}</button>)}
          <button type="button" disabled>{t('assetTelemetry')}</button><button type="button" disabled>{t('assetAlarms')}</button>
        </nav>}
        {conflict && <p role="alert">{t('facConflict')}</p>}
        {row ? <>
          {saved && row.version===saved.version && <p role="status" data-saved={saved.resourceId}>{t('orgSaved')}</p>}
          {!section && <div className="canonical-information">
            {info('factSummary','profile',[
              ['code','orgCode',row.code],['name','netName',row.name],['serialNumber','eqSerial',row.serialNumber],['batchNumber','eqBatch',row.batchNumber],['manufacturingDate','eqManufactured',row.manufacturingDate],
              ['equipmentType','eqType',reference(row.equipmentType)],['equipmentModel','eqModel',reference(row.equipmentModel)],['manufacturer','eqManufacturer',reference(row.manufacturer)],['modelNumber','eqModelNumber',row.modelNumber],
            ])}
            {info('facOwnershipSection','ownership',[['ownerOrganizationUnit','facOwner',reference(row.ownerOrganizationUnit)]])}
            {info('orgStatus','status',[['assetStatus','orgStatus',reference(row.assetStatus)]])}
            {info('facLifecycleSection','lifecycle',[['decommissioningDate','facDecommissioned',row.decommissioningDate],['retirementDate','facRetired',row.retirementDate]])}
          </div>}
          {section==='ports' && <section className="panel asset-detail"><Ports key={row.equipmentId+':'+row.version} {...{scope,row,done,stale}} after={childAfter} move={turnChild} editing={portEditing} setEditing={setPortEditing}/></section>}
          {section && section!=='ports' && <section className="panel asset-detail"><History key={section+':'+revision+':'+row.version} {...{scope,section,row,start,form}} after={childAfter} move={turnChild}/></section>}
        </> : <p role="status">{t('workspaceReadLoading')}</p>}
      </div>
    </WorkspaceLayout>;
  }
  if (scope.returnFromCreate) return <>{form || <button type="button" disabled={writePending || portEditing} onClick={close}>{t('orgCancel')}</button>}</>;
  return <div className="eq-workspace" data-eq-selected={Boolean(selected || edit)}>
    <ManagementWorkspace registerLabel={t('eqRegister')} detailLabel={t('eqDetails')} registerRef={master} detailRef={inspector} register={register} detail={content} />
  </div>;
}
function Ports({ scope, row, after, move, editing, setEditing, done, stale }: {
  scope: Scope; row: api.Detail; after: string; move: (value: string) => boolean;
  editing: boolean; setEditing: (value: boolean) => void; done: (ack: api.Ack) => void; stale: () => void;
}) {
  const { t, read, company, send, language, stop, writePending, setWritePending } = scope;
  const paging = usePageSize();
  const decode = useCallback((raw: unknown) => api.portPage(raw, row.equipmentId, after, row.version), [row.equipmentId, row.version, after]);
  const state = useScopedRead(read, company + ':' + row.version, sizedPath(api.portsPath(row.equipmentId, company, after), paging.size), decode);
  useFailure(scope, state.failure);
  const [error, setError] = useState<Message>();
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => {
    if (pending.current) { pending.current.abort(); setWritePending(false); stop('orgCommandUnknown'); }
  }, [setWritePending, stop]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scope.writable || !send || !editing || pending.current || state.loading || !state.value) return;
    const form = new FormData(event.currentTarget);
    const data: api.PortCreate = { code: String(form.get('code') ?? '').trim().toUpperCase(),
      direction: String(form.get('direction')) as api.PortDirection,
      compatibilityKey: String(form.get('compatibilityKey') ?? '').trim().toUpperCase(),
      required: form.get('required') === 'on', expectedVersion: row.version, reason: String(form.get('reason') ?? '').trim() };
    let command;
    try { command = api.portCreateCommand(company, row, data); } catch { setError('orgInvalid'); return; }
    const request = new AbortController(); pending.current = request; setWritePending(true); setError(undefined);
    let acknowledged = false;
    try {
      const ack = api.acknowledgePortCreate(await send(command, request.signal, language), row);
      acknowledged = true;
      const current = api.detail(await read(api.scoped(api.path(row.equipmentId), company), request.signal, language), row.equipmentId);
      if (current.version !== ack.version) throw new Error('Port version changed');
      let cursor = '0';
      for (;;) {
        request.signal.throwIfAborted();
        const page = api.portPage(await read(api.portsPath(row.equipmentId, company, cursor), request.signal, language), row.equipmentId, cursor, ack.version);
        const port = page.items.find(item => item.portId === ack.resourceId);
        if (port) {
          if (!api.confirmPortReadback(ack, current, port, data)) throw new Error('Port readback mismatch');
          break;
        }
        if (!page.nextAfterId) throw new Error('Port readback missing');
        cursor = page.nextAfterId;
      }
      if (!request.signal.aborted) { pending.current = null; setEditing(false); done(ack); }
    } catch (err) {
      if (request.signal.aborted) return;
      const status = err instanceof IdentityApiError ? err.status : 0;
      if (!acknowledged && status === 400) setError('orgInvalid');
      else if (!acknowledged && status === 409) { setEditing(false); stale(); }
      else { setEditing(false); stop(status === 401 ? 'orgCommandSession' : status === 403 ? 'workspaceReadDenied' : 'orgCommandUnknown'); }
    } finally { pending.current = null; if (!request.signal.aborted) setWritePending(false); }
  }
  return <section aria-label={t('eqPorts')}>
    <ManagementToolbar title={t('eqPorts')} actions={scope.writable && !editing && state.value && !state.loading &&
      <button type="button" data-action="port-create" disabled={writePending} onClick={() => { setError(undefined); setEditing(true); }}>{t('orgCreate')}</button>} />
    {editing && <ManagementCommand onSubmit={submit} aria-label={t('eqPortCreate')}>
      <div className="org-actions"><button type="submit" disabled={writePending || state.loading}>{t('orgSave')}</button><button type="button" disabled={writePending} onClick={() => { setError(undefined); setEditing(false); }}>{t('orgCancel')}</button></div>
      <fieldset className="org-fields" disabled={writePending}>
        <label>{t('orgCode')}<input name="code" required maxLength={64} pattern="[A-Za-z][A-Za-z0-9_.-]{0,63}" /></label>
        <label>{t('eqPortDirection')}<select name="direction" required><option value="INLET">{t('eqPortInlet')}</option><option value="OUTLET">{t('eqPortOutlet')}</option></select></label>
        <label>{t('eqPortCompatibility')}<input name="compatibilityKey" required maxLength={64} pattern="[A-Za-z][A-Za-z0-9_.-]{0,63}" /></label>
        <label><input type="checkbox" name="required" />{t('eqRequired')}</label>
        <label>{t('orgReason')}<textarea name="reason" required maxLength={255}/></label>
      </fieldset>{error && <p role="alert">{t(error)}</p>}
    </ManagementCommand>}
    {state.loading && <p role="status">{t('workspaceReadLoading')}</p>}
    {state.value && !state.failure && <><ManagementRegister className="eq-history">{state.value.items.map(port => <li key={port.portId} data-port-record={port.portId}>
      <strong>{port.code}</strong><Values t={t} values={[[ 'eqPortDirection', t(port.direction === 'INLET' ? 'eqPortInlet' : 'eqPortOutlet') ], ['eqPortCompatibility', port.compatibilityKey], ['eqRequired', port.required]]}/>
    </li>)}</ManagementRegister>{!state.value.items.length && <p>{t('orgEmpty')}</p>}<Pager paging={{size:paging.size,resize:size=>{if(move("0"))paging.resize(size);}}} {...{ after, move, t }} next={state.value.nextAfterId} disabled={editing || writePending || state.loading}/></>}
  </section>;
}
function History({ scope, section, row, after, move, start, form }: {
  scope: Scope; section: api.Section; row: api.Detail; after: string; move: (value: string) => boolean; start: (edit: api.Edit) => void; form: React.ReactNode;
}) {
  const { t, writable, read, company, writePending } = scope;
  const paging = usePageSize();
  const decode = useCallback((raw: unknown) => api.childPage(raw, section, row, after), [section, row, after]);
  const result = useScopedRead(read, company + ':' + row.version, sizedPath(api.scoped(api.path(row.equipmentId) + '/' + section, company, { afterId: after }), paging.size), decode);
  useFailure(scope, result.failure);
  if (!result.value) return <p role="status">{t('workspaceReadLoading')}</p>;
  const action = section === 'installations' ? 'install' : 'attribute';
  return <section aria-label={t(section === 'installations' ? 'eqInstallations' : 'eqAttributes')}>
    {(section === 'installations' ? scope.installationWritable : writable) && <button data-action={action} disabled={writePending} onClick={() => start({ action })}>{t(labels[action])}</button>}{form}
    <ManagementRegister className="eq-history">{result.value.items.map(child => <li key={api.childKey(child)} data-record={api.childKey(child)}>
      <strong>#{api.childKey(child)}</strong>
      {'installationId' in child ? <>
        <Values t={t} values={[
          ['facInstalled', child.installationDate], ['facCommissioned', child.commissioningDate], ['eqRemoved', child.removalDate],
          ['netFacilityId', display(child.facility, child.facilityId, t)], ['netSystems', display(child.system, child.systemId, t)],
          ['netPipelineId', display(child.pipeline, child.pipelineId, t)], ['netPipelineSegmentId', display(child.segment, child.pipelineSegmentId, t)],
          ['eqInstaller', display(child.installerParty, child.installerPartyId, t)], ['eqEvidence', child.evidenceFileId],
        ]} />
        {child.revisionBlocked && <p role="note">{t('eqFrozen')}</p>}
        {scope.installationWritable && <div className="org-actions">
          {!child.commissioningDate && (!child.removalDate || child.removalDate > new Date().toISOString().slice(0, 10)) &&
            <button data-action="commission" disabled={writePending} onClick={() => start({ action: 'commission', child })}>{t(labels.commission)}</button>}
          {!child.removalDate && <button data-action="remove" disabled={writePending} onClick={() => start({ action: 'remove', child })}>{t(labels.remove)}</button>}
        </div>}
      </> : <>
        <Values t={t} values={[
          ['eqDefinition', display(child.equipmentAttributeDefinition, child.equipmentAttributeDefinitionId, t)],
          ['eqValueType', child.valueType], ['eqRequired', child.required], ['eqDomain', child.measurementDomainId],
          ['eqValue', child.numericValue ?? child.textValue ?? child.booleanValue ?? child.dateValue],
          ['eqUnit', display(child.measurementUnit, child.measurementUnitId, t)], ['eqFrom', child.effectiveFrom], ['eqTo', child.effectiveTo],
        ]} />
        {writable && !child.effectiveTo && <div className="org-actions">
          {child.equipmentAttributeDefinition?.active === true && <button data-action="supersede" disabled={writePending} onClick={() => start({ action: 'supersede', child })}>{t(labels.supersede)}</button>}
          <button data-action="end" disabled={writePending} onClick={() => start({ action: 'end', child })}>{t(labels.end)}</button>
        </div>}
      </>}
    </li>)}</ManagementRegister>
    {!result.value.items.length && <p>{t('orgEmpty')}</p>}<Pager paging={{size:paging.size,resize:size=>{if(move("0"))paging.resize(size);}}} {...{ after, move, t }} next={result.value.nextAfterId} disabled={writePending} />
  </section>;
}
function Choice({ scope, catalog, name, label, query = {}, domain, optional = false, initial, filter, change }: {
  scope: Scope; catalog: api.Catalog; name: string; label: Message; query?: api.Query; domain?: string | null; optional?: boolean;
  initial?: { id: string; label: string }; filter?: (row: api.Lookup) => boolean; change?: (row?: api.Lookup) => void;
}) {
  const { t, company, read } = scope;
  const [after, move] = useState('0');
  const paging = usePageSize();
  const [search, setSearch] = useState('');
  const [selected, select] = useState<{ id: string; label: string } | undefined>(initial);
  const { equipmentTypeId, equipmentAttributeDefinitionId, systemId, pipelineId } = query;
  const decode = useCallback((raw: unknown) => api.page(raw, item => api.lookupRow(item, catalog, { equipmentTypeId, equipmentAttributeDefinitionId, systemId, pipelineId }, domain), lookupKey, after),
    [catalog, equipmentTypeId, equipmentAttributeDefinitionId, systemId, pipelineId, domain, after]);
  const data = useScopedRead(read, company, sizedPath(api.lookupPath(catalog, company, after, { ...query, search: api.searchable(catalog) ? search || undefined : undefined }), paging.size), decode);
  useFailure(scope, data.failure);
  const options = data.value?.items.filter(item => !filter || filter(item)) ?? [];
  const describe = (item: api.Lookup) => [item.code, item.label, item.modelNumber, item.manufacturerPartyId && '#' + item.manufacturerPartyId, item.valueType, item.required && t('eqRequired'), item.measurementUnitSymbol, item.revisionBlocked && t('eqFrozen')].filter(Boolean).join(' · ');
  if (scope.directId || scope.standaloneCreate) {
    const choices = options.map(item=>({id:item.id,label:item.label,active:item.active}));
    const admitted = selected && !choices.some(item=>item.id===selected.id) ? [{...selected,active:null},...choices] : choices;
    return <div className="workspace-reference-choice" aria-busy={data.loading}>
      <label>{t(label)}</label><input type="hidden" name={name} value={selected?.id??''}/>
      <Autocomplete<{id:string;label:string;active:boolean|null}> options={admitted} fullWidth value={selected ? admitted.find(item=>item.id===selected.id)??null:null}
        loading={data.loading} getOptionLabel={item=>item.label} isOptionEqualToValue={(a,b)=>a.id===b.id}
        renderOption={(props,item)=>{const {key,...rest}=props;return <li key={key} {...rest} data-choice-id={item.id}>{item.label}</li>;}}
        getOptionDisabled={item=>item.active===false} filterOptions={rows=>api.searchable(catalog)?rows:rows.filter(item=>item.label.toLocaleLowerCase().includes(search.toLocaleLowerCase()))}
        onInputChange={(_,value,reason)=>{if(reason==='input'||reason==='clear'){setSearch(value.slice(0,160));move('0');}}}
        onChange={(_,item)=>{const option=options.find(row=>row.id===item?.id); if(item&&!option)return;select(item??undefined);change?.(option);setSearch('');move('0');}}
        renderInput={params=><TextField {...params} fullWidth size="small" placeholder={t('orgChoose')} required={!optional&&!selected} slotProps={{...params.slotProps,htmlInput:{...params.slotProps.htmlInput,'aria-label':t(label),maxLength:160}}}/>}/>
      {data.value && <Pager paging={{size:paging.size,resize:size=>{move("0");paging.resize(size);}}} {...{after,move,t}} next={data.value?.nextAfterId??null}/>}
    </div>;
  }
  return <fieldset className="org-selector"><legend>{t(label)}</legend>
    {api.searchable(catalog) && <label>{t('orgSearch')}<input type="search" maxLength={160} onChange={event => { setSearch(event.target.value.trim()); move('0'); }} /></label>}
    <label>{t(label)}<select name={name} required={!optional} value={selected?.id ?? ''} onChange={event => {
      const option = options.find(item => item.id === event.target.value);
      select(option && { id: option.id, label: describe(option) }); change?.(option);
    }}>
      <option value="" disabled={!optional}>{t('orgChoose')}</option>
      {selected && !options.some(row => row.id === selected.id) && <option value={selected.id}>{selected.label}</option>}
      {options.map(item => <option key={item.id} value={item.id}>{describe(item)}</option>)}
    </select></label>
    {data.value ? <Pager paging={{size:paging.size,resize:size=>{move("0");paging.resize(size);}}} {...{ after, move, t }} next={data.value.nextAfterId} /> : <span role="status" aria-busy="true">{t('workspaceReadLoading')}</span>}
  </fieldset>;
}
const recorded = (id: string, ref: api.Reference | null, t: Translate) => ({ id, label: display(ref, id, t)! });
function equivalent(key: string, expected: unknown, actual: unknown) {
  if (key === 'code' && typeof expected === 'string') return expected.toUpperCase() === actual;
  if (key === 'numericValue' && typeof expected === 'string' && typeof actual === 'string') {
    const normalized = (v: string) => { const [n, f = ''] = v.split('.'); return BigInt(n) * 1000000n + BigInt((f + '000000').slice(0, 6)) * (n.startsWith('-') ? -1n : 1n); };
    return normalized(expected) === normalized(actual);
  }
  if (['effectiveFrom','effectiveTo'].includes(key) && typeof expected === 'string' && typeof actual === 'string') {
    const canonical = (v: string) => { const [whole, fraction = ''] = v.slice(0, -1).split('.'); return whole + '.' + fraction.padEnd(6, '0'); };
    return canonical(expected) === canonical(actual);
  }
  return expected === actual;
}
async function verify(scope: Scope, ack: api.Ack, edit: api.Edit, body: object, signal: AbortSignal, previous?: api.Detail) {
  const { read, company } = scope;
  const row = api.detail(await read(api.scoped(api.path(ack.equipmentId), company), signal, scope.language), ack.equipmentId);
  if (row.version !== ack.version || previous && (row.code !== previous.code || row.equipmentModelId !== previous.equipmentModelId)) throw new Error('Equipment changed before verification');
  const fields = Object.entries(body).filter(([key]) => key !== 'reason' && key !== 'expectedVersion');
  const check = (record: object) => { for (const [key, value] of fields) if (!equivalent(key, value, (record as Record<string, unknown>)[key])) throw new Error('Equipment readback mismatch'); };
  if (['create','profile','ownership','status','lifecycle'].includes(edit.action)) { check(row); return; }
  const section = ['install','commission','remove'].includes(edit.action) ? 'installations' : 'attributes';
  let after = '0', found = false, predecessor = edit.action !== 'supersede';
  do {
    signal.throwIfAborted();
    const result = api.childPage(await read(api.scoped(api.path(row.equipmentId) + '/' + section, company, { afterId: after }), signal, scope.language), section, row, after);
    for (const child of result.items) {
      if (api.childKey(child) === ack.resourceId) {
        check(child);
        if (edit.action === 'supersede' && (!('valueId' in child) || !edit.child || !('valueId' in edit.child) || child.equipmentAttributeDefinitionId !== edit.child.equipmentAttributeDefinitionId)) throw new Error('Unexpected successor definition');
        found = true;
      }
      if (edit.action === 'supersede' && edit.child && 'valueId' in child && 'valueId' in edit.child && child.valueId === edit.child.valueId) {
        predecessor = equivalent('effectiveTo', (body as Record<string, unknown>).effectiveFrom, child.effectiveTo) &&
          (['numericValue','textValue','booleanValue','dateValue','measurementUnitId','equipmentAttributeDefinitionId','effectiveFrom'] as const).every(key => child[key] === (edit.child as api.Attribute)[key]);
      }
    }
    if (found && predecessor) return;
    after = result.nextAfterId ?? '';
  } while (after && !signal.aborted);
  throw new Error('Equipment child readback missing');
}
function Editor({ scope, edit, row, close, done, stale }: { scope: Scope; edit: api.Edit; row?: api.Detail; close: () => void; done: (ack: api.Ack) => void; stale: () => void }) {
  const { t, send, company, language, stop, setWritePending } = scope;
  const { action, child } = edit;
  const canonical = Boolean(scope.directId || scope.standaloneCreate);
  const [choices, setChoices] = useState<api.Selections>({});
  const choose = (key: keyof api.Selections, reset: (keyof api.Selections)[] = []) => (value?: api.Lookup) =>
    setChoices(prev => ({ ...prev, ...Object.fromEntries(reset.map(k => [k, undefined])), [key]: value }));
  const [mode, setMode] = useState('facility');
  const [busy, setBusy] = useState(false);
  const [confirmed, confirm] = useState(false);
  const [error, setError] = useState<Message>();
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => {
    if (pending.current) { pending.current.abort(); setWritePending(false); stop('orgCommandUnknown'); }
  }, [setWritePending, stop]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(api.writePermission(action) === api.installationManagePermission ? scope.installationWritable : scope.writable) || pending.current || !send || (!canonical && !confirmed) || event.currentTarget.querySelector('[aria-busy="true"]')) return;
    let command;
    try { command = api.command(edit, new FormData(event.currentTarget), company, row, choices); }
    catch { setError('orgInvalid'); return; }
    const request = new AbortController(); pending.current = request; setBusy(true); setWritePending(true); setError(undefined);
    let acknowledged = false;
    try {
      const raw = await send(command, request.signal, language);
      if (request.signal.aborted) return;
      const ack = api.acknowledge(raw, edit, row); acknowledged = true;
      await verify(scope, ack, edit, command.body as object, request.signal, row);
      if (!request.signal.aborted) { pending.current = null; done(ack); }
    } catch (err) {
      if (request.signal.aborted) return;
      const status = err instanceof IdentityApiError ? err.status : 0;
      if (!acknowledged && status === 400) { confirm(false); setError('orgInvalid'); }
      else if (!acknowledged && status === 409) stale();
      else stop(status === 401 ? 'orgCommandSession' : status === 403 ? 'workspaceReadDenied' : status === 503 ? 'partyUnavailable' : 'orgCommandUnknown');
    } finally { pending.current = null; if (!request.signal.aborted) { setBusy(false); setWritePending(false); } }
  }
  const field = (name: string, label: Message, initial?: string | null, required = false, maxLength = 160, type = 'text') =>
    <label>{t(label)}<input {...{ name, required, maxLength, type }} defaultValue={initial ?? ''} /></label>;
  const def = action === 'attribute' ? choices.definition : child && 'valueId' in child ? child : undefined;
  const defId = def && ('id' in def ? def.id : def.equipmentAttributeDefinitionId);
  const valueType = def?.valueType;
  const invalid = (!canonical && !confirmed) || action === 'create' && !choices.model || action === 'attribute' && !defId ||
    action === 'install' && (mode !== 'facility' && !choices.segment || mode !== 'segment' && !choices.facility) ||
    (action === 'attribute' || action === 'supersede') && valueType === 'NUMERIC' && !choices.unit;
  const controls = <div className="org-actions workspace-editor-actions">
    <button type="submit" className={canonical ? "workspace-icon-action" : undefined} aria-label={t('orgSubmit')} title={t('orgSubmit')} disabled={Boolean(invalid)}>{canonical ? <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m5 12 4 4L19 6"/></svg>:t('orgSubmit')}</button>
    <button type="button" className={canonical ? "workspace-icon-action" : undefined} aria-label={t('orgCancel')} title={t('orgCancel')} onClick={close}>{canonical ? <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 6 12 12M18 6 6 18"/></svg>:t('orgCancel')}</button>
  </div>;
  return <ManagementCommand aria-label={t(labels[action])} onSubmit={submit} autoComplete="off" onChange={event => {
    if (!(event.target instanceof HTMLInputElement && event.target.type === 'checkbox')) confirm(false);
  }}>
    <fieldset className={scope.standaloneCreate?"workspace-create-sections":"org-fields"} disabled={busy}>{!canonical && <legend>{t(labels[action])}{child && ' #' + api.childKey(child)}</legend>}{canonical && controls}
      {scope.standaloneCreate && action==='create' ? <div className="canonical-information">
        <EquipmentInformationSection heading={t('factSummary')}>
          <div className="org-fields">
            {field('code','orgCode',null,true,64)}
            {field('name','netName',null,true)}
            {field('serialNumber','eqSerial')}{field('batchNumber','eqBatch')}
            {field('manufacturingDate','eqManufactured',null,false,10,'date')}
            <Choice {...{scope}} catalog="equipment-types" name="equipmentTypeId" label="eqType" change={choose('type',['model'])}/>
            {choices.type && <Choice key={choices.type.id} {...{scope}} catalog="models" name="equipmentModelId" label="eqModel" query={{equipmentTypeId:choices.type.id}} change={choose('model')}/>}
            <label>{t('eqManufacturer')}<input readOnly value={t('netUnknown')}/></label>
            <label>{t('eqModelNumber')}<input readOnly value={choices.model?.modelNumber??t('netUnknown')}/></label>
          </div>
        </EquipmentInformationSection>
        <EquipmentInformationSection heading={t('facOwnershipSection')}><Choice {...{scope}} catalog="owners" name="ownerOrganizationUnitId" label="facOwner"/>
        </EquipmentInformationSection>
        <EquipmentInformationSection heading={t('orgStatus')}><Choice {...{scope}} catalog="asset-statuses" name="assetStatusId" label="orgStatus"/>
        </EquipmentInformationSection>
        <EquipmentInformationSection heading={t('facLifecycleSection')}><div className="org-fields">
            {field('decommissioningDate','facDecommissioned',null,false,10,'date')}{field('retirementDate','facRetired',null,false,10,'date')}
          </div>
        </EquipmentInformationSection>
      </div> : <>
      {action === 'create' && <>
        {field('code','orgCode',null,true,64)}
        <Choice {...{ scope }} catalog="equipment-types" name="equipmentTypeId" label="eqType" change={choose('type',['model'])} />
        {choices.type && <Choice key={choices.type.id} {...{ scope }} catalog="models" name="equipmentModelId" label="eqModel" query={{ equipmentTypeId: choices.type.id }} change={choose('model')} />}
      </>}
      {(action === 'create' || action === 'profile') && <>
        {field('name','netName',row?.name,true)}{field('serialNumber','eqSerial',row?.serialNumber)}{field('batchNumber','eqBatch',row?.batchNumber)}
        {field('manufacturingDate','eqManufactured',row?.manufacturingDate,false,10,'date')}
      </>}
      {(action === 'create' || action === 'ownership') && <Choice {...{ scope }} catalog="owners" name="ownerOrganizationUnitId" label="facOwner" initial={row && recorded(row.ownerOrganizationUnitId,row.ownerOrganizationUnit,t)} />}
      {(action === 'create' || action === 'status') && <Choice {...{ scope }} catalog="asset-statuses" name="assetStatusId" label="orgStatus" initial={row && recorded(row.assetStatusId,row.assetStatus,t)} />}
      {(action === 'create' || action === 'lifecycle') && <>
        {field('decommissioningDate','facDecommissioned',row?.decommissioningDate,false,10,'date')}{field('retirementDate','facRetired',row?.retirementDate,false,10,'date')}
      </>}
      </>}
      {action === 'install' && <>
        {field('installationDate','facInstalled',null,true,10,'date')}{field('commissioningDate','facCommissioned',null,false,10,'date')}{field('removalDate','eqRemoved',null,false,10,'date')}
        <label>{t('eqPlacement')}<select name="mode" value={mode} onChange={event => { setMode(event.target.value); setChoices({}); }}>
          <option value="facility">{t('netFacilityId')}</option><option value="segment">{t('netPipelineSegmentId')}</option><option value="dual">{t('eqDual')}</option>
        </select></label>
        {mode !== 'facility' && <>
          <Choice key={mode} {...{ scope }} catalog="systems" name="systemId" label="netSystems" change={choose('system',['pipeline','segment','facility'])} />
          {choices.system && <Choice key={choices.system.id} {...{ scope }} catalog="pipelines" name="pipelineId" label="netPipelineId" query={{ systemId: choices.system.id }} change={choose('pipeline',['segment','facility'])} />}
          {choices.system && choices.pipeline && <Choice key={choices.system.id + ':' + choices.pipeline.id} {...{ scope }} catalog="segments" name="pipelineSegmentId" label="netPipelineSegmentId" query={{ systemId: choices.system.id, pipelineId: choices.pipeline.id }} change={choose('segment',['facility'])} />}
          {choices.system?.revisionBlocked && <p role="note">{t('eqFrozen')}</p>}
        </>}
        {(mode === 'facility' || mode === 'dual' && choices.segment) && <Choice key={mode + ':' + choices.segment?.id} {...{ scope }} catalog="facilities" name="facilityId" label="netFacilityId"
          filter={mode === 'dual' ? item => [choices.segment?.departureFacilityId,choices.segment?.arrivalFacilityId].includes(item.id) : undefined} change={choose('facility')} />}
        <Choice {...{ scope }} catalog="parties" name="installerPartyId" label="eqInstaller" optional />
      </>}
      {action === 'commission' && field('commissioningDate','facCommissioned',null,true,10,'date')}
      {action === 'remove' && field('removalDate','eqRemoved',null,true,10,'date')}
      {action === 'attribute' && row && <Choice {...{ scope }} catalog="definitions" name="equipmentAttributeDefinitionId" label="eqDefinition" query={{ equipmentTypeId: row.equipmentTypeId }} change={choose('definition',['unit'])} />}
      {(action === 'attribute' || action === 'supersede') && defId && <div className="org-fields" key={defId}>
        <p>{valueType} {def?.required && t('eqRequired')}</p>
        {valueType === 'NUMERIC' && <>
          {field('numericValue','eqValue',null,true,21)}
          <Choice {...{ scope }} catalog="units" name="measurementUnitId" label="eqUnit" query={{ equipmentAttributeDefinitionId: defId }} domain={def?.measurementDomainId} change={choose('unit')} />
        </>}
        {valueType === 'TEXT' && field('textValue','eqValue',null,true,1000)}
        {valueType === 'BOOLEAN' && <label>{t('eqValue')}<select name="booleanValue" required defaultValue=""><option value="" disabled>{t('orgChoose')}</option><option value="true">{t('eqTrue')}</option><option value="false">{t('eqFalse')}</option></select></label>}
        {valueType === 'DATE' && field('dateValue','eqValue',null,true,10,'date')}
        {field('effectiveFrom','eqFrom',null,true,27)}{field('effectiveTo','eqTo',null,false,27)}<p>{t('eqUtc')}</p>
      </div>}
      {action === 'end' && <>{field('effectiveTo','eqTo',null,true,27)}<p>{t('eqUtc')}</p></>}
      {canonical ? <textarea className="workspace-editor-reason" aria-label={t('orgReason')} placeholder={t('orgReason')} name="reason" required maxLength={255} rows={3}/> : <>
        {field('reason','orgReason',null,true,255)}<label><input type="checkbox" required checked={confirmed} onChange={event => confirm(event.target.checked)} />{t('partyConfirm')}</label>{controls}
      </>}
    </fieldset>{error && <p role="alert">{t(error)}</p>}
  </ManagementCommand>;
}

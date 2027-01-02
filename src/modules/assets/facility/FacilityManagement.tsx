import { PageSizeSelector, usePageSize, sizedPath, type PageSizeControl } from '../../../components/register/PageSizeSelector';
import { WorkspaceLayout } from '../../../components/workspace/WorkspaceLayout';
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ManagementCommand, ManagementDetail, ManagementPage, ManagementRegister, ManagementWorkspace } from '../../../shell/ManagementLayout';
import { Link, useLocation, useOutletContext } from 'react-router';
import { FacilitySymbol } from '../../../features/facility-symbols/FacilitySymbol';
import type { Message, Translate } from '../../../shared/i18n/i18n';
import { IdentityApiError } from '../../../api/client/identityApi';
import type { WorkspaceContext } from '../../../shell/Shell';
import { companyPermissions, managementProfile, withQuery, type Decoder } from '../../organization/organizationApi';
import { useScopedRead } from '../../../shared/hooks/useScopedRead';
import * as api from './facilityManagementApi';
import { FacilityReferenceAutocomplete } from './FacilityReferenceAutocomplete';
import { FacilitySystemAssociations } from './FacilitySystemAssociations';
import './facilityManagement.css';

type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type Send = NonNullable<WorkspaceContext['commandWorkspace']>;
export type FacilityManagementEmbedding = {
  /** Independently resolved management identity; never an operational asset ID by inference. */
  facilityId: string;
  draftGuard: { current: () => boolean };
  onAcknowledged?: (facilityId: string, version: string) => void;
  onAdmittedRead?: (readable: boolean) => void;
  onAssociationChanged?: () => void;
};
type FacilityManagementProps = {
  embedded?: FacilityManagementEmbedding;
  onOpenFacility?: (facilityId: string) => void;
  onRegisterCreated?: (facilityId:string)=>void;
  standaloneCreate?: boolean;
  referencesOnly?: boolean;
  onCancelCreate?: () => void;
};
type Scope = FacilityManagementProps & { markReferenceDirty?: () => void; read: Read; send?: Send; company: string; t: Translate; language: WorkspaceContext['language']; stop: (message: Message) => void; writable: boolean; systemReadable: boolean; systemWritable: boolean; setWritePending: (pending: boolean) => void; draftGuard: { current: () => boolean } };
type Edit = { action: api.Action; association?: api.Association; section?: 'summary' | 'lifecycle' };
const labels: Record<api.Action, Message> = {
  create: 'orgCreate', profile: 'orgAmend', ownership: 'facOwnership', status: 'partyChange', parent: 'facParent',
  lifecycle: 'facLifecycle', location: 'facLocation', product: 'facLinkProduct', party: 'facLinkParty',
  'unlink-product': 'facUnlink', 'unlink-party': 'facUnlink',
};
const facilityKey = (row: api.Summary) => row.facilityId;
const lookupKey = (row: api.Lookup) => row.id;
const associationKey = (row: api.Association) => row.associationId;
const display = (ref: api.Lookup, t: Translate) => ref.label?.trim() || t('facLabelUnavailable');
const referenceLabel = (id: string | null | undefined, label: string | null | undefined, t: Translate) => id ? label?.trim() || t('facLabelUnavailable') : null;
const recordedUnit = (code: string | null, t: Translate) => code === api.capacityUnitCode ? 'm³/h' : code ? t('facUnitUnavailable') : '';

function Values({ fields, t, missing = '—', className = '' }: { fields: [Message, string | number | null | undefined][]; t: Translate; missing?: string; className?: string }) {
  return <dl className={'fac-values ' + className}>{fields.map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd><bdi>{value ?? missing}</bdi></dd></div>)}</dl>;
}
function FacilityInformationSection({sectionKey, heading, actions, children}: {sectionKey:string; heading:string; actions?:ReactNode; children:ReactNode}) {
  return <section className="fac-section" data-fac-section={sectionKey} aria-label={heading}>
    <div className="fac-section-heading"><h2>{heading}</h2>{actions}</div>{children}
  </section>;
}
function EditButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return <button type="button" className="fac-edit-button" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m16 3 5 5-12 12-6 1 1-6Z"/><path d="m13 6 5 5"/>
    </svg>
  </button>;
}
const profileDecode = (value: unknown) => managementProfile(value);

function useRows<T>(scope: Scope, url: string | undefined, decode: Decoder<T>, key: (row: T) => string, after: string,
  args: Record<string, string | undefined> = {}, revision = 0, limit = 100) {
  const parse = useCallback((raw: unknown) => api.page(raw, decode, key, after), [decode, key, after]);
  const state = useScopedRead(scope.read, scope.company + ':' + revision, url && sizedPath(api.scoped(url, scope.company, { ...args, afterId: after }), limit), parse);
  const { stop } = scope;
  useLayoutEffect(() => { if (state.failure) stop(state.failure); }, [state.failure, stop]);
  return state.value;
}

function Pager({ after, next, move, t, disabled = false, previous, paging }: { paging: PageSizeControl; after: string; next: string | null; move: (cursor: string) => void; t: Translate; disabled?: boolean; previous?: string }) {
  return <div className="org-actions">
    <PageSizeSelector {...paging} t={t} disabled={disabled}/>
    {after !== '0' && <button type="button" disabled={disabled} onClick={() => move(previous ?? '0')}>{t(previous === undefined ? 'orgFirst' : 'facPreviousPage')}</button>}
    {next && <button type="button" disabled={disabled} onClick={() => move(next)}>{t('orgNext')}</button>}
  </div>;
}

export function FacilityManagement({ embedded, onOpenFacility, onRegisterCreated, standaloneCreate, onCancelCreate, referencesOnly }: FacilityManagementProps = {}) {
  const { readWorkspace, commandWorkspace, language, t, profile, demoMode } = useOutletContext<WorkspaceContext>();
  const read = useMemo<Read | undefined>(() => !demoMode && readWorkspace ?
    ((path, signal) => readWorkspace(path, signal, language)) : undefined, [readWorkspace, language, demoMode]);
  const [revision, refresh] = useState(0);
  const [failure, setFailure] = useState<Message>();
  const [writePending, setWritePending] = useState(false);
  const localGuard = useRef<() => boolean>(() => true);
  const draftGuard = embedded?.draftGuard ?? localGuard;
  const stop = useCallback((note: Message) => setFailure(note), []);
  useLayoutEffect(() => { setFailure(undefined); setWritePending(false); }, [read, profile]);
  const actor = useScopedRead(read, 'facility-profile:' + revision, '/me/profile', profileDecode);
  const content = failure || actor.failure ? <p role="alert">{t((failure || actor.failure)!)}</p>
      : actor.value && read ? actor.value.userTypeCode === 'HUMAN'
        ? <Admission key={actor.value.userId + ':' + actor.value.companyId + ':' + language + ':' + revision + ':' + (embedded?.facilityId ?? 'register')}
          {...{ read, t, language, stop, setWritePending, draftGuard, embedded, onOpenFacility, onRegisterCreated, standaloneCreate, onCancelCreate, referencesOnly }} send={commandWorkspace} company={actor.value.companyId} />
        : <p role="alert">{t('orgHumanOnly')}</p>
      : actor.loading ? <p role="status">{t('workspaceReadLoading')}</p> : <p>{t('workspaceReadDenied')}</p>;
  const refreshButton = <button disabled={writePending} onClick={() => { if (draftGuard.current()) { setFailure(undefined); refresh(v => v + 1); } }}>{t('orgRefresh')}</button>;
  if (standaloneCreate) return <WorkspaceLayout title={t('facNewFacility')}>
    <div className="facility-workspace"><div className="facility-management facility-management-embedded asset-creation-workspace">
      {content}{failure && refreshButton}
    </div></div>
  </WorkspaceLayout>;
  if (embedded) return <section className="facility-management facility-management-embedded" aria-label={t('facDetails')}>{content}{failure && refreshButton}</section>;
  return <ManagementPage area={t('management')} title={t('facFacilities')} className="facility-management management-enterprise" hint={t('facHint')}
    actions={<div className="org-actions"><Link to="/management/facility-symbols" aria-disabled={writePending} onClick={event => { if (writePending || !draftGuard.current()) event.preventDefault(); }}>{t('symbolManagement')}</Link>{refreshButton}</div>}>{content}</ManagementPage>;
}

function Admission({ company, ...props }: Omit<Scope, 'company' | 'writable' | 'systemReadable' | 'systemWritable'> & { company: number }) {
  const decode = useCallback((raw: unknown) => companyPermissions(raw, company), [company]);
  const state = useScopedRead(props.read, String(company), withQuery('/me/permissions', { companyId: company }), decode);
  if (state.failure || state.value && !state.value.includes(api.readPermission))
    return <p role="alert">{props.t(state.failure ?? 'workspaceReadDenied')}</p>;
  if (!state.value) return <p role="status">{props.t('workspaceReadLoading')}</p>;
  if (props.standaloneCreate && !(props.send && state.value.includes(api.managePermission))) return <p role="alert">{props.t('workspaceReadDenied')}</p>;
  if(props.referencesOnly){
    const scope={...props,company:String(company),writable:Boolean(props.send&&state.value.includes(api.managePermission)),systemReadable:state.value.includes('topology.read'),systemWritable:Boolean(props.send&&state.value.includes('topology.manage'))};
    return <><Classification scope={scope} tab="facCategories"/><Classification scope={scope} tab="facTypes"/></>;
  }
  return <Directory {...props} company={String(company)} writable={Boolean(props.send && state.value.includes(api.managePermission))}
    systemReadable={state.value.includes('topology.read')} systemWritable={Boolean(props.send && state.value.includes('topology.manage'))} />;
}

const tabs = ['facTab', 'facCategories', 'facTypes'] as const;
type Tab = typeof tabs[number];
type Ack = { facilityId: string; version: string; associationId: string | null; code?: string; action: api.Action };

function categoryText(ref: api.Lookup, t: Translate) {
  if (!ref.categoryId) return t('facUnclassified');
  return ref.categoryLabel?.trim() || t('facLabelUnavailable');
}

function Classification({ scope, tab }: { scope: Scope; tab: 'facCategories' | 'facTypes' }) {
  const { t, read, company, stop } = scope;
  const [after, move] = useState('0');
  const paging = usePageSize();
  const decode = useCallback((raw: unknown) => {
    const page = api.page(raw, api.lookup, lookupKey, after);
    const categories = new Map<string, api.Lookup>();
    for (const type of page.items) {
      if (type.active === false || !type.code || !type.label) throw new Error('Invalid active facility type');
      if (!type.categoryId) continue;
      const prior = categories.get(type.categoryId);
      if (prior && (prior.categoryCode !== type.categoryCode || prior.categoryLabel !== type.categoryLabel))
        throw new Error('Inconsistent category reference');
      categories.set(type.categoryId, type);
    }
    return { ...page, categories: [...categories.values()] };
  }, [after]);
  const state = useScopedRead(read, company + ':' + tab,
    sizedPath(api.scoped(api.root + '/lookups/facility-types', company, { afterId: after }), paging.size), decode);
  useLayoutEffect(() => { if (state.failure) stop(state.failure); }, [state.failure, stop]);
  const page = state.value;
  return <section className="facility-catalog" aria-label={t(tab)}>
    <h3>{t(tab)}</h3>
    <p>{t(tab === 'facCategories' ? 'facCategoryScope' : 'facTypeScope')}</p>
    {!page ? <p role="status">{t('workspaceReadLoading')}</p> : <>
      {tab === 'facCategories' ? <>
        <ManagementRegister>{page.categories.map(type => <li key={type.categoryId!}>
          <strong title={type.categoryCode ?? undefined}>{categoryText(type, t)}</strong>
        </li>)}</ManagementRegister>
        {!page.categories.length && <p>{t('orgEmpty')}</p>}
        {page.items.some(type => !type.categoryId) && <p>{t('facUnclassified')}</p>}
      </> : <>
        <ManagementRegister>{page.items.map(type => <li key={type.id}>
          <strong><FacilitySymbol reference={type.graphicalSymbolRef} kind={type.markerKind}/>{display(type, t)}</strong>
          <span>{categoryText(type, t)} · {t(type.station === true ? 'facStationYes' : type.station === false ? 'facStationNo' : 'facStationUnknown')}</span>
        </li>)}</ManagementRegister>
        {!page.items.length && <p>{t('orgEmpty')}</p>}
      </>}
      <Pager paging={{size:paging.size,resize:size=>{move("0");paging.resize(size);}}} {...{ after, move, t }} next={page.nextAfterId} />
    </>}
  </section>;
}

function Directory(scope: Scope) {
  const { read, company, t, stop, writable, language, setWritePending } = scope;
  const [search, setSearch] = useState('');
  const [after, move] = useState('0');
  const paging = usePageSize();
  const [history, setHistory] = useState<string[]>([]);
  const [childAfter, moveChild] = useState('0');
  const childPaging = usePageSize();
  const [childHistory, setChildHistory] = useState<string[]>([]);
  const childPositions = useRef<Record<api.Section, { after: string; history: string[] }>>({ products: { after: '0', history: [] }, parties: { after: '0', history: [] } });
  const dirty = useRef(false);
  const [systemDraft, setSystemEditing] = useState(false);
  const [connectionEditing, setConnectionEditing] = useState(false);
  const systemEditing = systemDraft || connectionEditing;
  const [selected, select] = useState<string | undefined>(scope.embedded?.facilityId);
  const [section, open] = useState<api.Section>();
  const [tab, setTab] = useState<Tab>('facTab');
  const [revision, refresh] = useState(0);
  const location = useLocation();
  const [edit, setEdit] = useState<Edit | undefined>(()=>!scope.embedded && writable && (scope.standaloneCreate || location.state?.registerCreate === 'facilities') ? {action:'create'} : undefined);
  const [ack, setAck] = useState<Ack>();
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<Message>();
  const editorId = useId();
  const [busy, setBusy] = useState(false);
  const markBusy = useCallback((value: boolean) => { setBusy(value); setWritePending(value); }, [setWritePending]);
  useLayoutEffect(() => () => setWritePending(false), [setWritePending]);
  const tabId = useId();
  const tabList = useRef<HTMLDivElement>(null);
  const master = useRef<HTMLElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const focusPane = useRef<'register' | 'detail' | undefined>(undefined);
  const [focusedTab, setFocusedTab] = useState<number>();
  const activeIndex = tabs.indexOf(tab);
  const list = useRows(scope, !scope.embedded && !scope.standaloneCreate && tab === 'facTab' ? api.root : undefined, api.summary, facilityKey, after, { search }, revision, paging.size);
  const decode = useCallback((raw: unknown) => api.detail(raw, selected!), [selected]);
  const detail = useScopedRead(read, company + ':' + revision, tab === 'facTab' && selected ? api.scoped(api.path(selected), company) : undefined, decode);
  useLayoutEffect(() => { if (detail.failure) stop(detail.failure); }, [detail.failure, stop]);
  const row = detail.value;
  // The caller may suppress duplicate operational projection fields only after
  // this independently admitted owner record has passed its exact-ID decoder.
  const onAdmittedRead = scope.embedded?.onAdmittedRead;
  const ownerAdmitted = Boolean(row && scope.embedded && row.facilityId === scope.embedded.facilityId);
  useLayoutEffect(() => {
    onAdmittedRead?.(ownerAdmitted);
    return () => onAdmittedRead?.(false);
  }, [onAdmittedRead, ownerAdmitted]);
  const decodeChild = useMemo(() => api.child(section ?? 'products', selected ?? ''), [section, selected]);
  const children = useRows(scope, row && section ? api.path(row.facilityId) + '/' + section : undefined,
    decodeChild, associationKey, childAfter, {}, revision, childPaging.size);
  const matches = Boolean(ack && row && ack.facilityId === row.facilityId && BigInt(row.version) >= BigInt(ack.version) && (!ack.code || ack.code === row.code));
  const contradictoryChild = Boolean(ack?.action.startsWith('unlink-') && children?.items.some(item => item.associationId === ack.associationId));
  const saved = matches && (!ack?.associationId || Boolean(children && !contradictoryChild));
  const notified = useRef<Ack | undefined>(undefined);
  useLayoutEffect(() => {
    if (saved && ack && notified.current !== ack) {
      notified.current = ack;
      scope.embedded?.onAcknowledged?.(ack.facilityId, ack.version);
      if(ack.action==='create' && (scope.standaloneCreate || location.state?.registerCreate==='facilities'))scope.onRegisterCreated?.(ack.facilityId);
    }
  }, [saved, ack, scope.embedded]);
  useLayoutEffect(() => { if (ack && row && (!matches || contradictoryChild)) stop('orgCommandUnknown'); }, [ack, row, matches, contradictoryChild, stop]);
  useLayoutEffect(() => {
    if (focusPane.current === 'detail') inspector.current?.focus();
    else if (focusPane.current === 'register') master.current?.focus();
    focusPane.current = undefined;
  });
  function mayDiscard() {
    if (busy || systemEditing || ((scope.standaloneCreate || scope.embedded) && Boolean(ack && !saved))) return false;
    if (dirty.current && !window.confirm(t('facDiscardDraft'))) return false;
    dirty.current = false;
    return true;
  }
  useLayoutEffect(() => {
    scope.draftGuard.current = mayDiscard;
    return () => { scope.draftGuard.current = () => true; };
  });
  function reset() {
    dirty.current = false;
    setEdit(undefined); setAck(undefined); setConflict(false); open(undefined); moveChild('0'); setChildHistory([]);
    childPositions.current = { products: { after: '0', history: [] }, parties: { after: '0', history: [] } };
  }
  function navigate(id?: string, cursor = after) {
    if (!mayDiscard()) return false;
    reset(); select(id); move(cursor); focusPane.current = id ? 'detail' : 'register';
    return true;
  }
  function pageMove(cursor: string) {
    if (!navigate(undefined, cursor)) return;
    setHistory(items => cursor === items.at(-1) ? items.slice(0, -1) : [...items, after]);
  }
  function activate(next: Tab) {
    if (next === tab || !mayDiscard()) return;
    reset(); select(undefined); setTab(next); move('0'); setHistory([]);
  }
  function activateChild(child: api.Section) {
    if (section === child || !mayDiscard()) return;
    if (section) childPositions.current[section] = { after: childAfter, history: childHistory };
    setEdit(undefined); setAck(undefined); setConflict(false); open(child);
    moveChild(childPositions.current[child].after); setChildHistory(childPositions.current[child].history);
  }
  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (busy) return;
    const step = language === 'ar' ? -1 : 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : event.key === 'ArrowRight' ? (index + step + tabs.length) % tabs.length
      : event.key === 'ArrowLeft' ? (index - step + tabs.length) % tabs.length : undefined;
    if (next === undefined) return;
    event.preventDefault();
    tabList.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  function begin(next: Edit) {
    if (systemEditing || !mayDiscard()) return;
    if (!['product', 'party', 'unlink-product', 'unlink-party'].includes(next.action)) open(undefined);
    setAck(undefined); setConflict(false); setNotice(undefined); setEdit(next);
  }
  function done(result: Ack) {
    dirty.current = false;
    setEdit(undefined); select(result.facilityId); moveChild('0'); setChildHistory([]); refresh(v => v + 1); setAck(result); setConflict(false);
    if (result.action === 'create') focusPane.current = 'detail';
  }
  function stale() { dirty.current = false; setEdit(undefined); setAck(undefined); setConflict(true); refresh(v => v + 1); }
  function closeEditor() { if (scope.embedded ? !busy : mayDiscard()) { dirty.current = false; setEdit(undefined); focusPane.current = selected ? 'detail' : 'register'; } }
  function unchanged() { closeEditor(); setNotice('facSectionUnchanged'); }
  const headingControls = <div className="org-actions pipeline-inline-actions fac-command-actions">
    <button type="submit" form={editorId} aria-label={t('orgSubmit')} title={t('orgSubmit')} disabled={busy}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m5 12 4 4L19 6"/></svg>
    </button>
    <button type="button" aria-label={t('orgCancel')} title={t('orgCancel')} disabled={busy} onClick={closeEditor}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 6 12 12M18 6 6 18"/></svg>
    </button>
  </div>;
  const form = writable && edit && (edit.action === 'create' || row) && <Editor key={edit.action + ':' + row?.version + ':' + edit.association?.associationId}
    {...{ scope, edit, row, done, stale, unchanged, editorId }} setBusy={markBusy} markDirty={() => { dirty.current = true; }} close={() => { if (scope.embedded ? !busy : mayDiscard()) { if(scope.standaloneCreate){scope.onCancelCreate?.();return;} dirty.current = false; setEdit(undefined); focusPane.current = selected ? 'detail' : 'register'; } }} />;
  const register = <>
    <div className="fac-register-tools">
      {writable && list && <button type="button" disabled={busy} onClick={() => {
        if (navigate()) { begin({ action: 'create' }); focusPane.current = 'detail'; }
      }}>{t('facNewFacility')}</button>}
      <form className="org-actions facility-search" onSubmit={event => {
        event.preventDefault(); if (busy) return;
        if (navigate(undefined, '0')) { setHistory([]); setSearch(String(new FormData(event.currentTarget).get('search')).trim()); }
      }}>
        <input name="search" type="search" aria-label={t('orgSearch')} placeholder={t('facSearch')} defaultValue={search} maxLength={160} disabled={busy} />
        <button disabled={busy}>{t('orgSearch')}</button>
      </form>
    </div>
    {list ? <>
      <ManagementRegister className="facility-register">{list.items.map(item => <li key={item.facilityId}>
        <button type="button" title={item.code} disabled={busy} aria-pressed={item.facilityId === selected} onClick={() => { if (scope.onOpenFacility) { if (mayDiscard()) scope.onOpenFacility(item.facilityId); } else navigate(item.facilityId); }}>{item.name}</button>
        {list.items.filter(other => other.name === item.name).length > 1 && <small className="fac-disambiguator">{t('orgCode')}: {item.code}</small>}
      </li>)}</ManagementRegister>
      {!list.items.length && <p>{t('orgEmpty')}</p>}
      <Pager paging={{size:paging.size,resize:size=>{if(navigate(undefined,"0")){setHistory([]);paging.resize(size);}}}} {...{ after, t }} disabled={busy} next={list.nextAfterId} previous={history.at(-1)} move={pageMove} />
    </> : <p role="status">{t('workspaceReadLoading')}</p>}
  </>;
  type EmbeddedFields = [Message, string | number | null | undefined][];
  const embeddedSection = (key: string, heading: Message, action: api.Action, fields: EmbeddedFields, group?: Edit['section']) => {
    const active = edit?.action === action && edit.section === group;
    return <FacilityInformationSection sectionKey={key} heading={t(heading)} actions={active ? headingControls : writable && <EditButton label={t(labels[action])} disabled={busy || systemEditing || Boolean(edit) || Boolean(ack && !saved)} onClick={() => begin({ action, section: group })}/>}>
      {active ? form : <Values t={t} missing={t('netUnknown')} fields={fields}/>}
    </FacilityInformationSection>;
  };
  const embeddedAssociations = (['products', 'parties'] as const).map(child =>
    <section key={child} className="fac-section fac-associations" data-fac-section={child}>
      <div className="fac-section-heading fac-association-section-heading">
        <h2><button type="button" aria-expanded={section === child} disabled={busy || Boolean(ack && !saved)} onClick={() => {
          if (section !== child) activateChild(child);
          else if (mayDiscard()) { setEdit(undefined); setAck(undefined); open(undefined); }
        }}>{section === child ? '▾' : '▸'} {t(child === 'products' ? 'mapProducts' : 'facPartner')}</button></h2>
        {section === child && writable && (edit?.action === (child === 'products' ? 'product' : 'party') ? headingControls :
          <button type="button" className="fac-edit-button" disabled={busy || systemEditing || Boolean(edit) || Boolean(ack && !saved)}
            aria-label={t(labels[child === 'products' ? 'product' : 'party'])} title={t(labels[child === 'products' ? 'product' : 'party'])}
            onClick={() => begin({ action: child === 'products' ? 'product' : 'party' })}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 5v14M5 12h14"/></svg>
          </button>)}
      </div>
      {section === child && <Children paging={{size:childPaging.size,resize:size=>{if(mayDiscard()){setEdit(undefined);setAck(undefined);moveChild("0");setChildHistory([]);childPositions.current={products:{after:"0",history:[]},parties:{after:"0",history:[]}};childPaging.resize(size);}}}} {...{ scope, section: child, form }} activeEdit={edit} after={childAfter} result={children}
        blocked={busy || Boolean(ack && !saved)} previous={childHistory.at(-1)}
        move={cursor => { if (!mayDiscard()) return; setEdit(undefined); setAck(undefined);
          setChildHistory(items => cursor === items.at(-1) ? items.slice(0, -1) : [...items, childAfter]); moveChild(cursor); }} edit={begin} />}
    </section>);
  const content = <>
    {!scope.embedded && (selected || edit?.action === 'create') && <button type="button" disabled={busy} onClick={() => navigate()}>{t('facBack')}</button>}
    {notice && <p role="status">{t(notice)}</p>}
    {conflict && <p role="alert">{t('facConflict')}</p>}
    {!selected ? (edit?.action === 'create' ? form : <p>{t('orgSelectRecord')}</p>) : row ? <>
      {saved && <p role="status">{t('orgSaved')}</p>}
      {saved && ack?.associationId && ack.action !== 'unlink-product' && ack.action !== 'unlink-party' &&
        !children?.items.some(item => item.associationId === ack.associationId) && <p>{t('facLinkPage')}</p>}
      {ack && !saved && <p role="status">{t('workspaceReadLoading')}</p>}
      {scope.embedded ? <>
        <ManagementDetail as="article">
          {embeddedSection('summary', 'factSummary', 'profile', [
            ['facType', display(row.facilityType, t)], ['orgCode', row.code], ['facName', row.name],
            ['facOwner', referenceLabel(row.ownerOrganizationUnitId, row.ownerLabel, t)],
            ['facManager', referenceLabel(row.managerOrganizationUnitId, row.managerLabel, t)],
            ['orgParent', referenceLabel(row.parentFacilityId, row.parentLabel, t)],
            ['facSupplier', referenceLabel(row.supplierPartyId, row.supplierLabel, t)],
            ['orgStatus', display(row.assetStatus, t)],
            ['assetNominalCapacity', row.nominalCapacity ? [row.nominalCapacity, recordedUnit(row.capacityUnitCode, t)].filter(Boolean).join(' ') : null],
          ], 'summary')}
          {embeddedSection('lifecycle', 'facWorkspaceLifecycle', 'lifecycle', [
            ['facInstalled', row.installationDate], ['facCommissioned', row.commissioningDate],
            ['facDecommissioned', row.decommissioningDate], ['facRetired', row.retirementDate],
          ], 'lifecycle')}
          <section className="fac-section" data-fac-section="location" aria-label={t('facLocationSection')}>
            <div className="fac-section-heading"><h2>{t('facLocationSection')}</h2>
              {edit?.action === 'location' ? headingControls : writable && <EditButton label={t(labels.location)}
                disabled={busy || systemEditing || Boolean(edit) || Boolean(ack && !saved)} onClick={() => begin({ action: 'location' })}/>}
            </div>
            {edit?.action === 'location' ? form : <LocationValues scope={scope} row={row}/>}
          </section>
          {embeddedAssociations}
          <FacilitySystemAssociations facilityId={row.facilityId} company={company} t={t} language={language}
            read={read} send={scope.send} readable={scope.systemReadable} writable={scope.systemWritable}
            disabled={busy || connectionEditing || Boolean(edit) || Boolean(ack && !saved)} setPending={markBusy}
            onDirty={dirtyValue => { dirty.current = dirtyValue; }} onEditingChange={setSystemEditing}
            onFinished={scope.embedded?.onAssociationChanged} />
          <ConnectedFacilities scope={scope} row={row} disabled={busy || detail.loading || systemDraft || Boolean(edit) || Boolean(ack && !saved)}
            setPending={markBusy} onEditingChange={setConnectionEditing} onFinished={() => { detail.revalidateAdmitted(); scope.embedded?.onAssociationChanged?.(); }} />
        </ManagementDetail>
      </> : <>
      <ManagementDetail as="article">
        <header className="fac-record-header">
          {!scope.embedded && <h2><FacilitySymbol reference={row.facilityType.graphicalSymbolRef} kind={row.facilityType.markerKind}/>{row.name}</h2>}
          {edit?.action !== 'status' && <div className="fac-status-line"><span className="fac-status">{display(row.assetStatus, t)}</span>
            {writable && <EditButton label={t(labels.status)} disabled={busy || Boolean(ack && !saved)} onClick={() => begin({ action: 'status' })}/>}</div>}
        </header>
        {edit?.action === 'status' && <section className="fac-section">{form}</section>}
        <section className="fac-section" data-fac-section="profile">
          <div className="fac-section-heading"><h3>{t('facProfileSection')}</h3>
            {writable && edit?.action !== 'profile' && <EditButton label={t(labels.profile)} disabled={busy || Boolean(ack && !saved)} onClick={() => begin({ action: 'profile' })}/>}</div>
          {edit?.action === 'profile' ? form : <>
            <Values t={t} fields={[
              ['facType', display(row.facilityType, t)], ['facCategory', categoryText(row.facilityType, t)],
              ['assetNominalCapacity', row.nominalCapacity ? [row.nominalCapacity, recordedUnit(row.capacityUnitCode, t)].filter(Boolean).join(' ') : null],
              ['facInstalled', row.installationDate], ['facCommissioned', row.commissioningDate],
              ['facManager', referenceLabel(row.managerOrganizationUnitId, row.managerLabel, t)],
              ['facSupplier', referenceLabel(row.supplierPartyId, row.supplierLabel, t)],
            ]}/>
          </>}
        </section>
        {([
          ['ownership', 'facOwnershipSection', [['facOwner', referenceLabel(row.ownerOrganizationUnitId, row.ownerLabel, t)]]],
          ['parent', 'facHierarchySection', [['orgParent', referenceLabel(row.parentFacilityId, row.parentLabel, t)]]],
          ['lifecycle', 'facLifecycleSection', [['facDecommissioned', row.decommissioningDate], ['facRetired', row.retirementDate]]],
          ['location', 'facLocationSection', [
            ['facLocationName', row.location?.[language === 'ar' ? 'nameAr' : language === 'fr' ? 'nameFr' : 'nameEn'] || row.location?.nameEn || row.location?.nameFr || row.location?.nameAr],
            ['facLatitude', row.location?.latitudeDeg], ['facLongitude', row.location?.longitudeDeg], ['elevationAxis', row.location?.elevationM],
            ['partyLocality', row.location?.localityId ? t('facLabelUnavailable') : null],
          ]],
        ] as [api.Action, Message, [Message, string | number | null | undefined][]][]).map(([action, heading, fields]) =>
          <section className="fac-section" key={action} data-fac-section={action}>
            <div className="fac-section-heading"><h3>{t(heading)}</h3>
              {writable && edit?.action !== action && <EditButton label={t(labels[action])} disabled={busy || Boolean(ack && !saved)} onClick={() => begin({ action })}/>}</div>
            {edit?.action === action ? form : <Values t={t} fields={fields}/>}
          </section>)}
        <details className="fac-technical"><summary>{t('facTechnicalDetails')}</summary>
          <Values t={t} fields={[
            ['orgCode', row.code], ['orgId', row.facilityId], ['facVersion', row.version],
            ['companyLocation', row.locationId], ['facLocalityIdentifier', row.location?.localityId],
            ['facTypeIdentifier', row.facilityType.id], ['facStatusIdentifier', row.assetStatus.id],
            ['facOwnerIdentifier', row.ownerOrganizationUnitId], ['facManagerIdentifier', row.managerOrganizationUnitId],
            ['facSupplierIdentifier', row.supplierPartyId], ['facParentIdentifier', row.parentFacilityId],
          ]}/>
        </details>
      </ManagementDetail>
      <div className="org-actions">{(['products', 'parties'] as const).map(child =>
        <button type="button" key={child} disabled={busy || Boolean(ack && !saved)} aria-pressed={section === child} onClick={() => {
          activateChild(child);
        }}>{t(child === 'products' ? 'mapProducts' : 'partyParties')}</button>)}</div>
      {section && <Children paging={{size:childPaging.size,resize:size=>{if(mayDiscard()){setEdit(undefined);setAck(undefined);moveChild("0");setChildHistory([]);childPositions.current={products:{after:"0",history:[]},parties:{after:"0",history:[]}};childPaging.resize(size);}}}} {...{ scope, section, form }} after={childAfter} result={children}
        blocked={busy || Boolean(ack && !saved)} previous={childHistory.at(-1)} move={cursor => { if (!mayDiscard()) return; setEdit(undefined); setAck(undefined); setChildHistory(items => cursor === items.at(-1) ? items.slice(0, -1) : [...items, childAfter]); moveChild(cursor); }} edit={begin} />}
      </>}
    </> : <p role="status">{t('workspaceReadLoading')}</p>}
  </>;
  if (scope.standaloneCreate) return <section className="canonical-information">{conflict && <p role="alert">{t('facConflict')}</p>}{form ?? (conflict ? <button type="button" onClick={()=>begin({action:'create'})}>{t('orgCreate')}</button> : <p role="status">{t('workspaceReadLoading')}</p>)}</section>;
  if (scope.embedded) return <section className="facility-embedded-detail" ref={inspector} tabIndex={-1}>{content}</section>;
  return <>
    <div className="facility-tabs" role="tablist" aria-label={t('facFacilities')} ref={tabList}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedTab(undefined); }}>
      {tabs.map((key, index) => <button type="button" key={key} role="tab" id={tabId + '-' + key}
        aria-controls={tabId + '-panel-' + key} aria-selected={index === activeIndex} disabled={busy}
        tabIndex={index === (focusedTab ?? activeIndex) ? 0 : -1}
        onFocus={() => setFocusedTab(index)} onKeyDown={event => moveTab(event, index)}
        onClick={() => activate(key)}>{t(key)}</button>)}
    </div>
    {tabs.map(key => <section key={key} role="tabpanel" id={tabId + '-panel-' + key}
      aria-labelledby={tabId + '-' + key} hidden={key !== tab} tabIndex={0}>
      {key === tab && (key === 'facTab' ? <div className="facility-workspace" data-facility-selected={Boolean(selected || edit?.action === 'create')}>
        <ManagementWorkspace registerLabel={t('facTab')} detailLabel={t('facDetails')}
          registerRef={master} detailRef={inspector} register={register} detail={content} />
      </div> : <Classification scope={scope} tab={key} />)}
    </section>)}
  </>;
}


/** Read reference labels only after the facility detail has been independently admitted.
 * The detail exposes localityId, not location code or country. Resolve the locality
 * by its exact cursor, then its country; never display an ID as a human label. */
function LocationValues({ scope, row }: { scope: Scope; row: api.Detail }) {
  const localityId = row.location?.localityId;
  const localityAfter = localityId ? (BigInt(localityId) - 1n).toString() : '0';
  const decodeLocality = useCallback((raw: unknown) => api.page(raw, api.lookup, lookupKey, localityAfter), [localityAfter]);
  const locality = useScopedRead(scope.read, scope.company, localityId ? api.scoped(api.root + '/lookups/localities', scope.company, { afterId: localityAfter }) : undefined, decodeLocality);
  const matchedLocality = locality.value?.items.find(item => item.id === localityId);
  const countryId = matchedLocality?.countryId;
  const countryAfter = countryId ? (BigInt(countryId) - 1n).toString() : '0';
  const decodeCountry = useCallback((raw: unknown) => api.page(raw, api.lookup, lookupKey, countryAfter), [countryAfter]);
  const country = useScopedRead(scope.read, scope.company, countryId ? api.scoped(api.root + '/lookups/countries', scope.company, { afterId: countryAfter }) : undefined, decodeCountry);
  useLayoutEffect(() => { if (locality.failure) scope.stop(locality.failure); }, [locality.failure, scope.stop]);
  useLayoutEffect(() => { if (country.failure) scope.stop(country.failure); }, [country.failure, scope.stop]);
  const preferredName = row.location?.[scope.language === 'ar' ? 'nameAr' : scope.language === 'fr' ? 'nameFr' : 'nameEn'];
  return <Values t={scope.t} missing={scope.t('netUnknown')} className="fac-location-values" fields={[
    ['facLocationName', preferredName || row.location?.nameEn || row.location?.nameFr || row.location?.nameAr],
    ['partyCountry', country.value?.items.find(item => item.id === countryId)?.label],
    ['partyLocality', matchedLocality?.label],
    ['facLatitude', row.location?.latitudeDeg], ['facLongitude', row.location?.longitudeDeg],
    ['elevationAxis', row.location?.elevationM],
  ]}/>;
}

function Children({ scope, section, after, result, move, edit, form, blocked, previous, activeEdit, paging }: {
  scope: Scope; section: api.Section; after: string; paging: PageSizeControl;
  result?: { items: api.Association[]; nextAfterId: string | null };
  move: (cursor: string) => void; edit: (value: Edit) => void; form: React.ReactNode; blocked: boolean; previous?: string; activeEdit?: Edit;
}) {
  const { t, writable } = scope;
  if (!result) return <p role="status">{t('workspaceReadLoading')}</p>;
  const action = section === 'products' ? 'product' : 'party';
  const inline = Boolean(scope.embedded);
  if (!inline) return <section aria-label={t(section === 'products' ? 'mapProducts' : 'partyParties')}>
    {writable && <button type="button" disabled={blocked} onClick={() => edit({ action })}>{t(labels[action])}</button>}
    {form}
    <ManagementRegister className="facility-children">{result.items.map(item => <li key={item.associationId}>
      <span>{'product' in item ? display(item.product, t) : display(item.party, t) + ' · ' + display(item.partyRole, t)}</span>
      {writable && <button type="button" disabled={blocked} onClick={() => edit({ action: 'product' in item ? 'unlink-product' : 'unlink-party', association: item })}>{t('facUnlink')}</button>}
    </li>)}</ManagementRegister>
    {!result.items.length && <p>{t('orgEmpty')}</p>}
    <Pager paging={paging} {...{ after, move, t }} disabled={blocked} next={result.nextAfterId} previous={previous} />
  </section>;
  return <div className="coordinate-inline-register fac-association-register">
    <div className={'coordinate-inline-row coordinate-inline-heading fac-association-row' + (section === 'parties' ? ' fac-party-row' : '')}>
      <span>{t(section === 'products' ? 'mapProducts' : 'facPartner')}</span>
      {section === 'parties' && <span>{t('partyRole')}</span>}
      <span aria-hidden="true" />
      <span aria-hidden="true" />
    </div>
    {form && activeEdit?.action === action && <div className="fac-association-inline-form fac-association-create-row">{form}</div>}
    {result.items.map(item => {
      const deleting = activeEdit?.association?.associationId === item.associationId &&
        (activeEdit?.action === 'unlink-product' || activeEdit?.action === 'unlink-party');
      return <div key={item.associationId} data-record={item.associationId}>
        <div className={'coordinate-inline-row fac-association-row' + (section === 'parties' ? ' fac-party-row' : '') + (deleting ? ' fac-association-delete-row' : '')}>
          <span>{'product' in item ? display(item.product, t) : display(item.party, t)}</span>
          {section === 'parties' && <span>{'partyRole' in item ? display(item.partyRole, t) : '—'}</span>}
          {deleting ? form : <>
            <span aria-hidden="true" />
            {writable ? <button type="button" className="fac-edit-button" disabled={blocked || Boolean(activeEdit)} aria-label={t('facUnlink')} title={t('facUnlink')} onClick={() => edit({ action: 'product' in item ? 'unlink-product' : 'unlink-party', association: item })}>
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m4 7 16 0M10 7V5h4v2M7 7l1 13h8l1-13"/></svg>
            </button> : <span/>}
          </>}
        </div>
      </div>;
    })}
    {!result.items.length && <p>{t('orgEmpty')}</p>}
    <Pager paging={paging} {...{ after, move, t }} disabled={blocked} next={result.nextAfterId} previous={previous} />
  </div>;
}

type Option = { id: string; label: string };
function LegacyChoice({ scope, catalog, name, label, optional = false, initial, country, exclude, change, hideLabel = false }: {
  scope: Scope; catalog: api.Catalog | 'facilities'; name: string; label: Message; optional?: boolean;
  initial?: Option; country?: string; exclude?: string; change?: (value?: string) => void; hideLabel?: boolean;
}) {
  const { t } = scope;
  const [after, move] = useState('0');
  const paging = usePageSize();
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState(initial);
  const searchable = ['facilities', 'owners', 'parties'].includes(catalog);
  const decode = useMemo<Decoder<Option>>(() => raw => {
    if (catalog === 'facilities') {
      const row = api.summary(raw);
      return { id: row.facilityId, label: row.name };
    }
    const row = api.lookup(raw);
    if (row.active === false || !row.code || !row.label || (catalog === 'localities' && country && row.countryId !== country))
      throw new Error('Invalid facility lookup');
    return { id: row.id, label: display(row, t) };
  }, [catalog, country, t]);
  const key = useCallback((row: Option) => row.id, []);
  const data = useRows(scope, catalog === 'facilities' ? api.root : api.root + '/lookups/' + catalog, decode, key, after,
    { search: searchable ? search : undefined, countryId: country }, 0, paging.size);
  const options = data?.items.filter(item => item.id !== exclude) ?? [];
  const selectId = useId();
  return <fieldset className="org-selector fac-choice">
    {!hideLabel && <label htmlFor={selectId}>{t(label)}</label>}
    <div className="fac-choice-controls">
    {searchable && <input type="search" aria-label={t('orgSearch') + ': ' + t(label)} placeholder={t('orgSearch')} maxLength={160} onChange={event => { setSearch(event.target.value.trim()); move('0'); }} />}
    <select id={selectId} name={name} aria-label={t(label)} required={!optional} value={chosen?.id ?? ''} onChange={event => {
      const option = options.find(item => item.id === event.target.value);
      setChosen(option); change?.(option?.id);
    }}>
      <option value="" disabled={!optional}>{t('orgChoose')}</option>
      {chosen && !options.some(item => item.id === chosen.id) && <option value={chosen.id}>{chosen.label}</option>}
      {options.map(item => <option key={item.id} value={item.id}>{item.label}{options.filter(other => other.label === item.label).length > 1 ? ' (' + t('orgId') + ': ' + item.id + ')' : ''}</option>)}
    </select>
    {data ? <Pager paging={{size:paging.size,resize:size=>{move("0");paging.resize(size);}}} {...{ after, move, t }} next={data.nextAfterId} /> : <span aria-busy="true" role="status">{t('workspaceReadLoading')}</span>}
    </div>
  </fieldset>;
}
function Choice(props: Parameters<typeof LegacyChoice>[0]) {
  const { scope, catalog, name, label, initial, optional, country, exclude, change, hideLabel = false } = props;
  const [value, setValue] = useState<Option | null>(initial ?? null);
  useLayoutEffect(() => { setValue(initial ?? null); }, [initial?.id]);
  if (!(scope.embedded || scope.standaloneCreate) || !['owners', 'parties', 'countries', 'localities', 'facilities', ...(scope.standaloneCreate ? ['facility-types', 'asset-statuses'] : [])].includes(catalog)) return <LegacyChoice {...props}/>;
  return <div className={'fac-choice fac-field-' + name}>{!hideLabel && <label htmlFor={'fac-reference-' + name}>{scope.t(label)}</label>}<FacilityReferenceAutocomplete
    read={scope.read} company={scope.company} t={scope.t} stop={scope.stop}
    catalog={catalog as 'owners' | 'parties' | 'countries' | 'localities' | 'facilities' | 'facility-types' | 'asset-statuses'}
    {...{ name, label, value, country, exclude }} inputId={'fac-reference-' + name} required={!optional}
    onChange={next => { scope.markReferenceDirty?.(); setValue(next); change?.(next?.id); }}/></div>;
}
const recorded = (t: Translate, id?: string | null, label?: string | null): Option | undefined => id ? { id, label: label?.trim() || t('facLabelUnavailable') } : undefined;
function Editor({ scope, edit, row, close, done, stale, unchanged, editorId, setBusy: setWorkspaceBusy, markDirty }: {
  scope: Scope; edit: Edit; row?: api.Detail; close: () => void; done: (result: Ack) => void; stale: () => void; unchanged: () => void; editorId: string; setBusy: (busy: boolean) => void; markDirty: () => void;
}) {
  const { t, send, read, company, language, stop } = scope;
  const { action, association } = edit;
  const [mode, setMode] = useState('REPLACE');
  const [source, setSource] = useState<string>();
  const [country, setCountry] = useState<string>();
  const [countryChanged, markCountryChanged] = useState(false);
  const localityIdForEdit = action === 'location' ? row?.location?.localityId : undefined;
  const localityCursor = localityIdForEdit ? (BigInt(localityIdForEdit) - 1n).toString() : '0';
  const decodeEditingLocality = useCallback((raw: unknown) => api.page(raw, api.lookup, lookupKey, localityCursor), [localityCursor]);
  const editingLocality = useScopedRead(read, company, localityIdForEdit ? api.scoped(api.root + '/lookups/localities', company, { afterId: localityCursor }) : undefined, decodeEditingLocality);
  const initialCountryId = editingLocality.value?.items.find(item => item.id === localityIdForEdit)?.countryId;
  useLayoutEffect(() => { if (!countryChanged && initialCountryId) setCountry(initialCountryId); }, [countryChanged, initialCountryId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Message>();
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  const decodeSource = useCallback((raw: unknown) => api.detail(raw, source!), [source]);
  const point = useScopedRead(read, company, mode === 'ASSIGN' && source ? api.scoped(api.path(source), company) : undefined, decodeSource);
  useLayoutEffect(() => { if (point.failure) stop(point.failure); }, [point.failure, stop]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action === 'location' && mode === 'ASSIGN' && !point.value?.locationId) return;
    if (pending.current || !send || event.currentTarget.querySelector('[aria-busy="true"]')) return;
    let command: ReturnType<typeof api.command> | undefined;
    let plan: api.SectionStep[] | undefined;
    try {
      const data = new FormData(event.currentTarget);
      if (edit.section && row) plan = api.sectionPlan(edit.section, data, company, row);
      else command = api.command(action, data, company, row, association, point.value);
    }
    catch { setError('orgInvalid'); return; }
    if (plan?.length === 0) { unchanged(); return; }
    const controller = new AbortController();
    pending.current = controller; setBusy(true); setWorkspaceBusy(true); setError(undefined);
    try {
      if (plan && row) {
        const result = await api.saveSection(plan, row, request => send(request, controller.signal, language),
          () => read(api.scoped(api.path(row.facilityId), company), controller.signal), controller.signal);
        if (!controller.signal.aborted) done({ facilityId: result.row.facilityId, version: result.row.version, associationId: null, action });
        return;
      }
      if (!command) throw new Error('Missing facility command');
      const raw = await send(command, controller.signal, language);
      if (!controller.signal.aborted) {
        const result = api.acknowledge(raw, action, row, association);
        const code = action === 'create' ? (command.body as { code: string }).code.toUpperCase() : undefined;
        done({ ...result, code, action });
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof api.SectionSaveError) {
        const cause = err.original;
        if (cause instanceof IdentityApiError && cause.status === 409 && !err.acknowledged.length) stale();
        else stop(err.acknowledged.length ? 'facSectionSavePartial' : 'facSectionSaveInterrupted');
        return;
      }
      const status = err instanceof IdentityApiError ? err.status : 0;
      if (status === 400) setError('orgInvalid');
      else if (status === 409) stale();
      else stop(status === 401 ? 'orgCommandSession' : status === 403 ? 'workspaceReadDenied' : status === 503 ? 'partyUnavailable' : 'orgCommandUnknown');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) { setBusy(false); setWorkspaceBusy(false); }
    }
  }
  const field = (name: string, label: Message, value?: string | number | null, required = false, maxLength = 160, type = 'text', unit = '') =>
    <label className={'fac-field fac-field-' + name}>{t(label)}{unit ? ' (' + unit + ')' : ''}<input aria-label={t(label)} {...{ name, required, maxLength, type }} defaultValue={value ?? ''} /></label>;
  const editorScope = { ...scope, markReferenceDirty: markDirty };
  const choice = (catalog: api.Catalog | 'facilities', name: string, label: Message, initial?: Option, optional = false, exclude?: string, hideLabel = false) =>
    <Choice {...{ scope: editorScope, catalog, name, label, initial, optional, exclude, hideLabel }} />;
  const profile = action === 'create' || action === 'profile';
  const summarySection = edit.section === 'summary';
  const lifecycleSection = edit.section === 'lifecycle';
  const canonical = Boolean(scope.embedded || scope.standaloneCreate);
  const controls = <div className={canonical ? 'org-actions pipeline-inline-actions fac-command-actions' : 'org-actions fac-command-actions'}>
    <button type="submit" aria-label={t('orgSubmit')} title={t('orgSubmit')} disabled={action === 'location' && mode === 'ASSIGN' && !point.value?.locationId}>
      {canonical ? <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m5 12 4 4L19 6"/></svg> : t('orgSubmit')}
    </button>
    <button type="button" aria-label={t('orgCancel')} title={t('orgCancel')} onClick={close}>
      {canonical ? <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 6 12 12M18 6 6 18"/></svg> : t('orgCancel')}
    </button>
  </div>;
  return <ManagementCommand id={editorId} aria-label={t(labels[action])} onSubmit={submit} onChange={markDirty} autoComplete="off">
    <fieldset disabled={busy} className={scope.embedded ? "org-fields pipeline-inline-fields fac-inline-fields" + (summarySection ? " fac-summary-inline-fields" : lifecycleSection ? " fac-lifecycle-fields" : action === 'location' ? " fac-location-inline-fields" : action === 'product' || action === 'party' ? " fac-association-inline-fields" : "") : scope.standaloneCreate ? "workspace-create-sections" : "org-fields"}>

      {scope.standaloneCreate && action==='create' ? <>
        {controls}
        <FacilityInformationSection sectionKey="summary" heading={t('factSummary')}>
          <div className="org-fields pipeline-inline-fields fac-inline-fields fac-summary-inline-fields">
            {choice('facility-types','facilityTypeId','facType')}
            {field('code','orgCode',null,true,64)}
            {field('name','facName',null,true)}
            {choice('owners','ownerOrganizationUnitId','facOwner')}
            {choice('owners','managerOrganizationUnitId','facManager',undefined,true)}
            {choice('facilities','parentFacilityId','orgParent',undefined,true)}
            {choice('parties','supplierPartyId','facSupplier',undefined,true)}
            {choice('asset-statuses','assetStatusId','orgStatus')}
            {field('nominalCapacity','assetNominalCapacity',null,false,20,'text',recordedUnit(api.capacityUnitCode,t))}
          </div>
        </FacilityInformationSection>
        <FacilityInformationSection sectionKey="lifecycle" heading={t('facWorkspaceLifecycle')}>
          <div className="org-fields pipeline-inline-fields fac-inline-fields fac-lifecycle-fields">
            {field('installationDate','facInstalled',null,false,10,'date')}
            {field('commissioningDate','facCommissioned',null,false,10,'date')}
            <label>{t('facDecommissioned')}<input readOnly value={t('netUnknown')}/></label>
            <label>{t('facRetired')}<input readOnly value={t('netUnknown')}/></label>
          </div>
        </FacilityInformationSection>
        <FacilityInformationSection sectionKey="location" heading={t('facLocationSection')}>
          <p>{t('netUnknown')}</p>
        </FacilityInformationSection>
      </> : <>
      {action === 'create' && field('code', 'orgCode', null, true, 64)}
      {summarySection && <>
        {choice('facility-types', 'facilityTypeId', 'facType', row && recorded(t, row.facilityType.id, display(row.facilityType, t)))}
        <label className="fac-field fac-field-code">{t('orgCode')}<input aria-label={t('orgCode')} value={row?.code ?? ''} readOnly /></label>
        {field('name', 'facName', row?.name, true)}
        {choice('owners', 'ownerOrganizationUnitId', 'facOwner', recorded(t, row?.ownerOrganizationUnitId, row?.ownerLabel))}
        {choice('owners', 'managerOrganizationUnitId', 'facManager', recorded(t, row?.managerOrganizationUnitId, row?.managerLabel), true)}
        {choice('facilities', 'parentFacilityId', 'orgParent', recorded(t, row?.parentFacilityId, row?.parentLabel), true, row?.facilityId)}
        {choice('parties', 'supplierPartyId', 'facSupplier', recorded(t, row?.supplierPartyId, row?.supplierLabel), true)}
        {choice('asset-statuses', 'assetStatusId', 'orgStatus', row && recorded(t, row.assetStatus.id, display(row.assetStatus, t)))}
        {field('nominalCapacity', 'assetNominalCapacity', row?.nominalCapacity, false, 20, 'text', recordedUnit(row?.capacityUnitCode ?? null, t))}
      </>}
      {profile && !summarySection && <>
        {field('name', 'facName', row?.name, true)}
        {field('nominalCapacity', 'assetNominalCapacity', row?.nominalCapacity, false, 20, 'text', recordedUnit(action === 'create' ? api.capacityUnitCode : row?.capacityUnitCode ?? null, t))}
        {!summarySection && field('installationDate', 'facInstalled', row?.installationDate, false, 10, 'date')}
        {!summarySection && field('commissioningDate', 'facCommissioned', row?.commissioningDate, false, 10, 'date')}
        {choice('owners', 'managerOrganizationUnitId', 'facManager', recorded(t, row?.managerOrganizationUnitId, row?.managerLabel), true)}
        {choice('parties', 'supplierPartyId', 'facSupplier', recorded(t, row?.supplierPartyId, row?.supplierLabel), true)}
        {choice('facility-types', 'facilityTypeId', 'facType', row && recorded(t, row.facilityType.id, display(row.facilityType, t)))}
      </>}
      {(action === 'create' || action === 'ownership') && choice('owners', 'ownerOrganizationUnitId', 'facOwner', recorded(t, row?.ownerOrganizationUnitId, row?.ownerLabel))}
      {(action === 'create' || action === 'status') && choice('asset-statuses', 'assetStatusId', 'orgStatus', row && recorded(t, row.assetStatus.id, display(row.assetStatus, t)))}
      {(action === 'create' || action === 'parent') && choice('facilities', 'parentFacilityId', 'orgParent', recorded(t, row?.parentFacilityId, row?.parentLabel), true, row?.facilityId)}
      {action === 'lifecycle' && <>
        {lifecycleSection && field('installationDate', 'facInstalled', row?.installationDate, false, 10, 'date')}
        {lifecycleSection && field('commissioningDate', 'facCommissioned', row?.commissioningDate, false, 10, 'date')}
        {field('decommissioningDate', 'facDecommissioned', row?.decommissioningDate, false, 10, 'date')}
        {field('retirementDate', 'facRetired', row?.retirementDate, false, 10, 'date')}
      </>}
      </>}
      {action === 'location' && <>
        <label className="fac-location-operation">{t('facLocationMode')}<select name="mode" value={mode} onChange={event => { setMode(event.target.value); setSource(undefined); setCountry(undefined); markCountryChanged(true); }}>
          <option value="REPLACE">{t('facReplace')}</option><option value="ASSIGN">{t('facAssign')}</option><option value="CLEAR">{t('facClear')}</option>
        </select></label>
        {mode === 'ASSIGN' && <>
          <Choice scope={editorScope} catalog="facilities" name="sourceFacilityId" label="facSource" change={setSource} exclude={row?.facilityId} />
          {point.loading && <span aria-busy="true">{t('workspaceReadLoading')}</span>}
          {point.value && <p>{t('facLatitude')}: {point.value.location?.latitudeDeg ?? '—'}, {t('facLongitude')}: {point.value.location?.longitudeDeg ?? '—'}</p>}
        </>}
        {mode === 'REPLACE' && <>
          <label className="fac-field fac-field-locationCode">{t('facLocationCode')}<input value={t('netUnknown')} readOnly aria-label={t('facLocationCode')}/></label>
          {field('nameAr', 'orgNameAr', row?.location?.nameAr, false, 120)}
          {field('nameFr', 'orgNameFr', row?.location?.nameFr, false, 120)}
          {field('nameEn', 'orgNameEn', row?.location?.nameEn, false, 120)}
          <Choice scope={editorScope} catalog="countries" name="countryId" label="partyCountry" optional initial={recorded(t, country)} change={next => { if (next !== country) { setCountry(next); markCountryChanged(true); } }} />
          <Choice key={country ?? 'all'} scope={editorScope} catalog="localities" name="localityId" label="partyLocality" optional country={country}
            initial={countryChanged ? undefined : recorded(t, row?.location?.localityId)} />
          {field('latitudeDeg', 'facLatitude', row?.location?.latitudeDeg, true)}
          {field('longitudeDeg', 'facLongitude', row?.location?.longitudeDeg, true)}
          {field('elevationM', 'elevationAxis', row?.location?.elevationM)}
          <p className="fac-copy-point">{t('facCopyPoint')}</p>
        </>}
      </>}
      {action === 'product' && choice('products', 'productId', 'product', undefined, false, undefined, Boolean(scope.embedded))}
      {action === 'party' && <>
        {choice('parties', 'partyId', 'facPartner', undefined, false, undefined, Boolean(scope.embedded))}
        {choice('party-roles', 'partyRoleId', 'partyRole', undefined, false, undefined, Boolean(scope.embedded))}
      </>}
      {association && !scope.embedded && <p>{'product' in association ? display(association.product, t) : display(association.party, t) + ' · ' + display(association.partyRole, t)}</p>}
      {scope.standaloneCreate ? <textarea className="workspace-editor-reason" name="reason" aria-label={t('orgReason')} placeholder={t('orgReason')} required maxLength={255} rows={3}/> : scope.embedded ? (action === 'unlink-product' || action === 'unlink-party' ? <>
        <input className="fac-command-reason fac-unlink-reason" name="reason" type="text" aria-label={t('orgReason')} placeholder={t('orgReason')} required maxLength={255}/>
        {controls}
      </> : action === 'product' || action === 'party' ? <div className="fac-association-reason-cell">
        <input className="fac-command-reason fac-association-reason" type="text" name="reason" aria-label={t('orgReason')}
          placeholder={t('orgReason')} required maxLength={255}/>
      </div> : <textarea className="fac-command-reason" name="reason" aria-label={t('orgReason')} placeholder={t('orgReason')} required maxLength={255}/>) : <>
        {field('reason', 'orgReason', null, true, 255)}
        <label><input type="checkbox" required />{t('partyConfirm')}</label>
        {controls}
      </>}
    </fieldset>
    {error && <p role="alert">{t(error)}</p>}
  </ManagementCommand>;
}


// Assets-owned explicit connections; never derive these from operational topology.
function ConnectedFacilities({ scope, row, disabled, setPending, onEditingChange, onFinished }: {
  scope: Scope; row: api.Detail; disabled: boolean; setPending: (value: boolean) => void;
  onEditingChange: (value: boolean) => void; onFinished: () => void;
}) {
  const { t, read, send, company, language, writable, stop } = scope;
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [after, move] = useState('0');
  const paging = usePageSize();
  const [history, setHistory] = useState<string[]>([]);
  const [revision, refresh] = useState(0);
  const [editing, setEditing] = useState<{ action: api.ConnectionAction; selected?: api.Connection }>();
  const [pending, setLocalPending] = useState(false);
  const [failure, setFailure] = useState<Message>();
  const [uncertain, setUncertain] = useState(false);
  const [success, setSuccess] = useState(false);
  const request = useRef<AbortController | null>(null);
  const origin = row.facilityId;
  const decode = useCallback((raw: unknown) => api.connectionPage(raw, origin, after), [origin, after]);
  const list = useScopedRead(read, company + ':' + origin + ':' + revision, open ? sizedPath(api.connectionsPath(origin, company, after), paging.size) : undefined, decode);
  useLayoutEffect(() => { onEditingChange(Boolean(editing) || uncertain); return () => onEditingChange(false); }, [Boolean(editing), uncertain, onEditingChange]);
  useLayoutEffect(() => { if (list.failure) stop(list.failure); }, [list.failure, stop]);
  useLayoutEffect(() => () => { request.current?.abort(); setPending(false); }, [setPending]);
  const locked = disabled || pending || uncertain || !list.value || list.loading;
  const close = () => { setEditing(undefined); setFailure(undefined); };
  const start = (action: api.ConnectionAction, selected?: api.Connection) => { setSuccess(false); setFailure(undefined); setEditing({ action, selected }); };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || !writable || !send || !editing || request.current) return;
    const data = new FormData(event.currentTarget);
    const controller = new AbortController(); request.current = controller;
    setLocalPending(true); setPending(true); setFailure(undefined); setSuccess(false);
    let dispatched = false;
    try {
      const command = api.connectionCommand(editing.action, data, company, row, editing.selected);
      dispatched = true;
      const ack = api.acknowledgeConnection(await send(command, controller.signal, language), editing.action, row, editing.selected);
      const cursor = (BigInt(ack.connectionId) - 1n).toString();
      const checked = api.connectionPage(await read(api.connectionsPath(origin, company, cursor), controller.signal), origin, cursor);
      const found = checked.items.find(item => item.connectionId === ack.connectionId);
      const current = api.detail(await read(api.scoped(api.path(origin), company), controller.signal), origin);
      if (controller.signal.aborted) return;
      if (current.version !== ack.facilityVersion || (editing.action === 'connect'
        ? !found || found.peer.facilityId !== data.get('peerFacilityId') || found.version !== ack.connectionVersion : Boolean(found))) throw new Error('Connection readback mismatch');
      close(); setSuccess(true); move('0'); setHistory([]); refresh(n => n + 1); onFinished();
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error instanceof IdentityApiError ? error.status : 0;
      setFailure(status === 409 ? 'facConflict' : status === 401 || status === 403 ? 'workspaceReadDenied' : 'orgCommandUnknown');
      if (status === 401 || status === 403) { close(); stop('workspaceReadDenied'); }
      else if (status === 409) { setEditing(undefined); refresh(n => n + 1); onFinished(); }
      else if (dispatched) setUncertain(true);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) { setLocalPending(false); setPending(false); }
    }
  }
  const icon = (path: string) => <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d={path}/></svg>;
  const controls = (form?: string) => <div className="org-actions pipeline-inline-actions fac-command-actions">
    <button type="submit" form={form} disabled={locked} aria-label={t('orgSubmit')} title={t('orgSubmit')}>{icon('m5 12 4 4L19 6')}</button>
    <button type="button" disabled={pending || uncertain} aria-label={t('orgCancel')} title={t('orgCancel')} onClick={close}>{icon('m6 6 12 12M18 6 6 18')}</button>
  </div>;
  const reason = <input name="reason" type="text" aria-label={t('orgReason')} placeholder={t('orgReason')} maxLength={255} required disabled={locked}/>;
  return <section className="fac-section fac-associations fac-system-associations fac-connection-associations" data-fac-section="connections">
    <div className="fac-section-heading fac-association-section-heading"><h2><button type="button" aria-expanded={open} disabled={pending || Boolean(editing) || uncertain} onClick={() => setOpen(v => !v)}>{open ? '▾' : '▸'} {t('facConnectedFacilities')}</button></h2>
      {open && writable && (editing?.action === 'connect' ? controls(formId) : <button type="button" className="fac-edit-button" disabled={locked || Boolean(editing)} aria-label={t('facLinkConnection')} title={t('facLinkConnection')} onClick={() => start('connect')}>{icon('M12 5v14M5 12h14')}</button>)}
    </div>
    {open && <>
      {failure && <p role="alert">{t(failure)}</p>}
      {uncertain && !pending && <button type="button" onClick={() => { setUncertain(false); close(); refresh(n => n + 1); onFinished(); }}>{t('orgRefresh')}</button>}
      {success && <p role="status">{t('orgSaved')}</p>}
      {list.loading && <p role="status">{t('workspaceReadLoading')}</p>}
      {list.value && <div className="fac-system-association-register coordinate-inline-register">
        <div className="fac-system-association-row fac-system-association-header"><span>{t('facConnectedFacility')}</span><span/><span/></div>
        {editing?.action === 'connect' && <form id={formId} className="fac-system-association-row fac-system-association-create" onSubmit={submit}>
          <Choice scope={scope} catalog="facilities" name="peerFacilityId" label="facConnectedFacility" exclude={origin} hideLabel/>{reason}<span/>
        </form>}
        {list.value.items.map(item => editing?.selected?.connectionId === item.connectionId ?
          <form key={item.connectionId} className="fac-system-association-row" data-record={item.connectionId} onSubmit={submit}><span>{item.peer.name}</span>{reason}{controls()}</form> :
          <div key={item.connectionId} className="fac-system-association-row" data-record={item.connectionId}><span>{item.peer.name}</span><span/>{writable ? <button type="button" className="fac-edit-button" disabled={locked || Boolean(editing)} aria-label={t('facUnlink')} title={t('facUnlink')} onClick={() => start('unlink-connection', item)}>{icon('m4 7 16 0M10 7V5h4v2M7 7l1 13h8l1-13')}</button> : <span/>}</div>)}
        {!list.value.items.length && <p>{t('orgEmpty')}</p>}
        <Pager paging={{size:paging.size,resize:size=>{move("0");setHistory([]);paging.resize(size);}}} after={after} next={list.value.nextAfterId} previous={history.at(-1)} t={t} disabled={locked || Boolean(editing)} move={next => { setHistory(h => next === h.at(-1) ? h.slice(0,-1) : [...h,after]); move(next); }}/>
      </div>}
    </>}
  </section>;
}

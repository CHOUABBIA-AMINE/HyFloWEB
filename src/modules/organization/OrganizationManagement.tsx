import { PageSizeSelector, usePageSize, sizedPath, type PageSizeControl } from '../../components/register/PageSizeSelector';
import * as topology from '../topology/management/topologyManagementApi';
import * as equipment from '../assets/equipment/equipmentManagementApi';
import * as facility from '../assets/facility/facilityManagementApi';
import { appointmentPath, partyPermission, verifyAppointment } from '../party/partyManagementApi';
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ManagementSection, ManagementAutocomplete, ManagementBreadcrumb, ManagementCommand, ManagementFieldsRow, ManagementPage, ManagementReason, ManagementRecordHeader, ManagementRegister, ManagementStatus, ManagementTable, ManagementToolbar, ManagementWorkspace } from '../../shell/ManagementLayout';
import { useOutletContext } from 'react-router';

import type { Language, Message, Translate } from '../../shared/i18n/i18n';
import { IdentityApiError, type ApiCommand } from '../../api/client/identityApi';
import * as api from './organizationApi';
import type { WorkspaceContext } from '../../shell/Shell';
import { useScopedRead } from '../../shared/hooks/useScopedRead';

type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type Send = (command: ApiCommand, signal: AbortSignal) => Promise<unknown>;
const primaryViews = ['orgUnits', 'orgPositions', 'orgEmployees', 'orgAssignments'] as const;
type DirectoryView = typeof primaryViews[number];
type View = DirectoryView | 'orgAppointments';
type Action = 'orgCreate' | 'orgAmend' | 'orgTransfer' | 'orgTerminate' | 'orgDeactivate';
type Query = Record<string, number | string | undefined>;
type Choice = { id: number; label: string };
type Scope = { read: Read; send: Send; company: number; t: Translate };
type Feedback = { note: Message; grant?: string };

const profileDecoder = (value: unknown) => api.managementProfile(value);
const denied = (error: unknown) => error instanceof IdentityApiError && [401, 403].includes(error.status);
const today = () => new Date().toISOString().slice(0, 10);

function Status({ state, t }: { state: { loading: boolean; failure?: Message }; t: Translate }) {
  return state.failure ? <p role="alert">{t(state.failure)}</p>
    : state.loading ? <p role="status">{t('workspaceReadLoading')}</p> : null;
}

function usePage<T extends { id: number }>(read: Read, path: string | undefined, decode: api.Decoder<T>, query: Query, array = false, resetKey = '') {
  const paging = usePageSize();
  const [cursor, setCursor] = useState({ key: resetKey, after: 0 });
  const after = cursor.key === resetKey ? cursor.after : 0;
  useLayoutEffect(() => {
    if (cursor.key !== resetKey) setCursor({ key: resetKey, after: 0 });
  }, [cursor.key, resetKey]);
  const setAfter = (value: number) => setCursor({ key: resetKey, after: value });
  const decodePage = useCallback((value: unknown) => api.page(value, decode, after, array, paging.size), [decode, after, array, paging.size]);
  const result = useScopedRead(read, 'organization-page', sizedPath(path && api.withQuery(path, { ...query, afterId: after }), paging.size), decodePage);
  return {
    ...result,
    size: paging.size, resize: (size: number) => { paging.resize(size); setAfter(0); },
    next: result.value?.nextAfterId ? () => setAfter(result.value!.nextAfterId!) : undefined,
    first: after > 0 ? () => setAfter(0) : undefined,
  };
}

function Paging({ data, t }: { data: PageSizeControl & { first?: () => void; next?: () => void }; t: Translate }) {
  return <div className="org-actions">
    <PageSizeSelector {...data} t={t} />
    {data.first && <button type="button" onClick={data.first}>{t('orgFirst')}</button>}
    {data.next && <button type="button" onClick={data.next}>{t('orgNext')}</button>}
  </div>;
}

function Search({ t, onSearch, initial = '' }: { t: Translate; onSearch: (value: string) => void; initial?: string }) {
  return <form className="org-actions" onSubmit={event => {
    event.preventDefault();
    onSearch(String(new FormData(event.currentTarget).get('search')).trim());
  }}>
    <label>{t('orgSearch')} <input name="search" maxLength={120} defaultValue={initial} /></label>
    <button>{t('orgSearch')}</button>
  </form>;
}

export function OrganizationManagement() {
  const { readWorkspace, commandWorkspace, language, t } = useOutletContext<WorkspaceContext>();
  const read = useMemo<Read | undefined>(() => readWorkspace &&
    ((path, signal) => readWorkspace(path, signal, language)), [readWorkspace, language]);
  const send = useMemo<Send | undefined>(() => commandWorkspace &&
    ((command, signal) => commandWorkspace(command, signal, language)), [commandWorkspace, language]);
  const profile = useScopedRead(readWorkspace, 'organization-profile', '/me/profile', profileDecoder);
  if (profile.value?.userTypeCode === 'HUMAN' && read && send)
    return <Management key={profile.value.userId + ':' + profile.value.companyId} {...{ read, send, t, language }} profile={profile.value} />;
  return <ManagementPage area={t('management')} title={t('managementOrg')} className="organization-management management-enterprise">
    <Status state={profile} t={t} />
    {profile.failure && <button onClick={profile.retry}>{t('retry')}</button>}
    {profile.value && <p role="alert">{t('orgHumanOnly')}</p>}
  </ManagementPage>;
}

function Management({ read, send, t, language, profile }: Omit<Scope, 'company'> & { profile: api.Profile; language: Language }) {
  const company = profile.companyId;
  const [view, setView] = useState<View>('orgUnits');
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState<{ id: number; read: Read }>();
  const [blocked, setBlocked] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const tabId = useId();
  const tabs = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    setSelection(undefined);
    setFeedback(undefined);
  }, [read]);
  const selected = selection?.read === read ? selection.id : undefined;
  const companyView = view === 'orgUnits' || view === 'orgEmployees' || view === 'orgAssignments';
  function reset() {
    setSelection(undefined);
    setBlocked(false);
    setFeedback(undefined);
    setRevision(value => value + 1);
  }
  function chooseView(next: View) {
    if (next === view) return;
    reset();
    setView(next);
  }
  function openAssignments(id: number) {
    reset();
    setSelection({ id, read });
    setView('orgAssignments');
    tabs.current?.querySelector<HTMLButtonElement>('[data-view="orgAssignments"]')?.focus();
  }
  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step = language === 'ar' ? -1 : 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? primaryViews.length - 1
      : event.key === 'ArrowRight' ? (index + step + primaryViews.length) % primaryViews.length
      : event.key === 'ArrowLeft' ? (index - step + primaryViews.length) % primaryViews.length : undefined;
    if (next === undefined) return;
    event.preventDefault();
    tabs.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  const refresh = useCallback((id: number | undefined, note: Message, block = false, grant?: string) => {
    setSelection(id === undefined ? undefined : { id, read });
    setFeedback({ note, grant });
    setBlocked(block);
    setRevision(value => value + 1);
  }, [read]);
  const admissionKey = view + ':' + company + ':' + language + ':' + revision;
  const decode = useCallback((raw: unknown) => api.companyPermissions(raw, company), [company]);
  const permissions = useScopedRead(read, admissionKey, companyView && !blocked ? api.withQuery('/me/permissions', { companyId: company }) : undefined, decode);
  const decodeRoot = useCallback((value: unknown) => {
    const root = api.selected(api.unit, company)(value);
    if (root.typeCode !== 'COMPANY' || root.parentId !== null) throw new Error('Invalid company unit');
    return root;
  }, [company]);
  const admitted = Boolean(permissions.value?.includes('organization.read'));
  const root = useScopedRead(read, admissionKey, companyView && !blocked && admitted ? api.withQuery('/organization/units/' + company, { companyId: company }) : undefined, decodeRoot);
  const admission = <Admission key={admissionKey}
    {...{ read, send, t, company, view, profile, blocked, refresh, openAssignments, language, permissions, root, admitted }} selection={selected} />;
  return <ManagementPage area={t('management')} title={t('managementOrg')} className="organization-management management-enterprise"
    context={companyView || view === 'orgAppointments' ? root.value && admitted && !blocked
      ? <h2>{unitName(root.value, language)}</h2> : undefined : undefined}>
    <ManagementBreadcrumb parts={[t('management'), t('managementOrg'), t(view)]} />
    <div className="organization-views">
      <div className="organization-tabs" role="tablist" aria-label={t('managementOrg')} ref={tabs}>
        {primaryViews.map((item, index) => <button type="button" key={item} role="tab" data-view={item}
          id={tabId + '-' + item} aria-controls={tabId + '-panel-' + item} aria-selected={view === item}
          tabIndex={view === item || (view === 'orgAppointments' && index === 0) ? 0 : -1}
          onKeyDown={event => moveTab(event, index)} onClick={() => chooseView(item)}>{t(item)}</button>)}
      </div>
      <button type="button" aria-expanded={view === 'orgAppointments'} aria-controls={tabId + '-appointments'}
        onClick={() => chooseView(view === 'orgAppointments' ? 'orgUnits' : 'orgAppointments')}>{t('orgAppointments')}</button>
    </div>
    <div className="management-context">
      <button onClick={reset}>{t('orgRefresh')}</button>
    </div>
    {feedback && <p role={feedback.note === 'orgSaved' ? 'status' : 'alert'}>{t(feedback.note)} {feedback.grant}</p>}
    {primaryViews.map(item => <section key={item} role="tabpanel" id={tabId + '-panel-' + item}
      aria-labelledby={tabId + '-' + item} hidden={view !== item} tabIndex={0}>
      {view === item && admission}
    </section>)}
    <section id={tabId + '-appointments'} hidden={view !== 'orgAppointments'}>
      {view === 'orgAppointments' && admission}
    </section>
  </ManagementPage>;
}

type Refresh = (id: number | undefined, note: Message, block?: boolean, grant?: string) => void;

function Admission({ read, send, t, company, view, profile, blocked, selection, refresh, openAssignments, language, permissions, root, admitted }: Scope & {
  view: View; profile: api.Profile; blocked: boolean; selection?: number; refresh: Refresh; openAssignments: (id: number) => void;
  language: Language; permissions: ReturnType<typeof useScopedRead<string[]>>; root: ReturnType<typeof useScopedRead<api.Unit>>; admitted: boolean;
}) {
  const companyView = view === 'orgUnits' || view === 'orgEmployees' || view === 'orgAssignments';
  if (view === 'orgAppointments') return <Appointments {...{ read, send, t, profile, refresh, blocked }} company={profile.companyId} />;
  if (blocked) return null;
  if (companyView && (!admitted || !root.value)) {
    if (permissions.value && !admitted) return <p role="alert">{t('workspaceReadDenied')}</p>;
    return <><Status state={permissions} t={t} /><Status state={root} t={t} /></>;
  }
  return <>
    {view === 'orgPositions' && <p>{t('orgPlatformAuthority')}</p>}
    <Directory {...{ read, send, t, company, view, selection, refresh, blocked, openAssignments, language }} root={root.value}
      writable={view === 'orgPositions' || Boolean(permissions.value?.includes('organization.manage'))} />
  </>;
}

const directories = {
  orgUnits: { path: '/organization/units', decode: api.unit },
  orgEmployees: { path: '/organization/employees', decode: api.employee },
  orgAssignments: { path: '/organization/employees', decode: api.employee },
  orgPositions: { path: '/platform/positions', decode: api.position },
};

type Entry = api.Unit | api.Employee | api.Position;
const employeeName = (entry: api.Employee) => [entry.firstNameLt ?? entry.firstNameAr, entry.lastNameLt ?? entry.lastNameAr].filter(Boolean).join(' ');

function unitName(row: api.Unit, language: Language) {
  return (language === 'ar' ? row.nameAr : language === 'fr' ? row.nameFr : row.nameEn)?.trim() || row.label;
}

function recordName(row: Entry) {
  return 'employeeNumber' in row ? employeeName(row) : row.label;
}

function entryLabel(row: Entry) {
  return 'employeeNumber' in row ? row.employeeNumber + ' — ' + employeeName(row) : 'levelId' in row ? row.label : row.code + ' — ' + row.label;
}

type DirectoryProps = Scope & {
  view: DirectoryView; writable: boolean; blocked: boolean; selection?: number; refresh: Refresh;
  root?: api.Unit; language: Language; openAssignments: (id: number) => void;
};

function Directory(props: DirectoryProps) {
  const [search, setSearch] = useState('');
  const [initialSelection, setInitialSelection] = useState(props.selection);
  const [searchRevision, setSearchRevision] = useState(0);
  return <DirectoryPage key={search + ':' + searchRevision} {...props} selection={initialSelection} search={search}
    onSearch={value => { setInitialSelection(undefined); setSearch(value); setSearchRevision(previous => previous + 1); }} />;
}

function DirectoryPage({ read, send, t, company, view, writable, blocked, selection, refresh, search, root, openAssignments, language, onSearch }: DirectoryProps & { search: string; onSearch: (value: string) => void }) {
  const [id, setId] = useState(selection);
  const [action, setAction] = useState<Action>();
  const master = useRef<HTMLElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const pendingFocus = useRef<'detail' | 'cancel' | undefined>(undefined);
  const origin = useRef<Action | undefined>(undefined);
  const { path, decode } = directories[view];
  const companyId = view === 'orgPositions' ? undefined : company;
  const list = usePage<Entry>(read, path, decode, { companyId, search });
  const decodeDetail = useMemo(() => id ? api.selected<Entry>(decode, id) : decode, [decode, id]);
  const detail = useScopedRead(read, String(id), id && !list.failure ? api.withQuery(path + '/' + id, { companyId }) : undefined, decodeDetail);
  const onDenied = useCallback(() => {
    if (!blocked) refresh(undefined, 'workspaceReadDenied', true);
  }, [refresh, blocked]);
  const failure = list.failure ?? detail.failure;
  const reported = useRef(false);
  useLayoutEffect(() => {
    if (failure === 'workspaceReadDenied' && !reported.current && !blocked) {
      reported.current = true;
      onDenied();
    }
  }, [failure, blocked, onDenied]);
  const row = detail.value;
  const mayWrite = writable && !blocked && Boolean(list.value);
  const privateId = view === 'orgEmployees' && mayWrite && action !== 'orgCreate' && row && 'employeeNumber' in row ? row.id : undefined;
  const personal = useScopedRead(read, privateId ? String(privateId) : undefined, privateId
    ? api.withQuery('/organization/employees/' + privateId + '/personal-details', { companyId }) : undefined, api.personalDetails);
  const types = usePage(read, row && 'employeeNumber' in row ? '/organization/lookups/employee-types' : undefined, api.lookup, { companyId });
  const employeeType = row && 'employeeNumber' in row ? types.value?.items.find(item => item.id === row.employeeTypeId)?.label : undefined;
  const places = usePlaces(read, company, privateId && personal.value ? personal.value : undefined);
  const privateDenied = [personal, types, places.birth, places.residence, places.nationality].some(s => s.failure === 'workspaceReadDenied');
  useLayoutEffect(() => { if (privateDenied) onDenied(); }, [privateDenied, onDenied]);
  const editing = Boolean(action && mayWrite && (action === 'orgCreate' || row));
  useLayoutEffect(() => {
    if (pendingFocus.current === 'detail' && (editing || row)) {
      inspector.current?.querySelector<HTMLElement>(editing ? '.org-command [data-management-focus]' : '.management-record-title [data-management-focus]')?.focus();
      pendingFocus.current = undefined;
    } else if (pendingFocus.current === 'cancel' && !editing) {
      const trigger = (origin.current === 'orgCreate' ? master.current : inspector.current)
        ?.querySelector<HTMLElement>('[data-command="' + origin.current + '"]');
      (trigger ?? inspector.current)?.focus();
      pendingFocus.current = undefined;
    }
  }, [row, editing, action]);
  if (privateDenied || failure === 'workspaceReadDenied') return <Status state={{ loading: false, failure: 'workspaceReadDenied' }} t={t} />;

  function select(next: number) {
    setId(next);
    setAction(undefined);
    if (next === id && !editing && row) inspector.current?.querySelector<HTMLElement>('[data-management-focus]')?.focus();
    else pendingFocus.current = 'detail';
  }
  function begin(next: Action) {
    origin.current = next;
    pendingFocus.current = 'detail';
    setAction(next);
  }
  function cancel() {
    pendingFocus.current = 'cancel';
    setAction(undefined);
  }
  function backToRegister() {
    const selected = master.current?.querySelector<HTMLElement>('[aria-pressed="true"][data-record-id]');
    (selected ?? master.current)?.focus();
  }

  const register = <>
    <ManagementToolbar title={t(view === 'orgUnits' ? 'orgStructure' : view === 'orgAssignments' ? 'orgEmployees' : view)}
      actions={mayWrite && view !== 'orgAssignments' && <button type="button" className="management-create"
        data-command="orgCreate" onClick={() => begin('orgCreate')}>{t('orgCreate')}</button>}>
      <Search t={t} initial={search} onSearch={onSearch} />
    </ManagementToolbar>
    {view === 'orgAssignments' && <p className="management-hint">{t('orgAssignmentScope')}</p>}
    <Status state={list} t={t} />
    {list.value && <>
      {view === 'orgUnits'
        ? <UnitHierarchy rows={list.value.items.filter((item): item is api.Unit => 'parentId' in item)}
            {...{ root, t, language }} searchActive={Boolean(search)} selected={id} select={select} />
        : list.value.items.length ? <ManagementRegister className="management-compact-register">{list.value.items.map(item => <li key={item.id}>
            <button type="button" data-record-id={item.id} aria-pressed={item.id === id} onClick={() => select(item.id)}>{entryLabel(item)}</button>
            <ManagementStatus value={item.statusCode} />
          </li>)}</ManagementRegister> : <p>{t('orgEmpty')}</p>}
      <Paging data={list} t={t} />
    </>}
  </>;
  const detailContent = <>
    <button type="button" className="management-back" onClick={backToRegister}>{t('orgBackToRecords')}</button>
    <Status state={detail} t={t} />
    {row && <div hidden={editing} className="management-record-content">
      <ManagementRecordHeader title={recordName(row)} status={row.statusCode} actions={<>
        {view === 'orgEmployees' && 'employeeNumber' in row &&
          <button onClick={() => openAssignments(row.id)}>{t('orgViewAssignments')}</button>}
        {mayWrite && <>
          {view !== 'orgAssignments' && <button disabled={Boolean(privateId && !personal.value)} data-command="orgAmend" onClick={() => begin('orgAmend')}>{t('orgAmend')}</button>}
          {'employeeNumber' in row && <>
            <button data-command="orgTransfer" onClick={() => begin('orgTransfer')}>{t('orgTransfer')}</button>
            {view === 'orgEmployees' && <button className="management-lifecycle" data-command="orgTerminate" onClick={() => begin('orgTerminate')}>{t('orgTerminate')}</button>}
          </>}
          {view === 'orgPositions' && <button className="management-lifecycle" data-command="orgDeactivate" onClick={() => begin('orgDeactivate')}>{t('orgDeactivate')}</button>}
        </>}
      </>} />
      <h4 className="management-section-title">{t('orgInformation')}</h4>
      <RecordDetails employeeType={employeeType} row={row} t={t} units={root ? [root, ...(list.value?.items.filter(item => 'parentId' in item) ?? [])] : list.value?.items.filter(item => 'parentId' in item)} />
      {privateId && <>
        <Status state={personal} t={t} />
        {personal.value && <PersonalReadout value={personal.value} {...{ places, t }} />}
      </>}
      {'employeeNumber' in row && <History key={row.id} {...{ read, company, t, onDenied }} employeeId={row.id} />}
    </div>}
    {editing && action && <RecordCommand key={action + ':' + id}
      {...{ read, send, t, company, action, refresh, onDenied, places, employeeType }} personal={action === 'orgCreate' ? undefined : personal.value} row={action === 'orgCreate' ? undefined : row}
      view={view === 'orgAssignments' ? 'orgEmployees' : view} close={cancel} />}
    {!row && !editing && !detail.loading && !detail.failure && <p className="management-empty-detail">{t('orgSelectRecord')}</p>}
  </>;
  return <ManagementWorkspace registerLabel={t('orgRecordRegister')} detailLabel={t('orgRecordPanel')}
    register={register} detail={detailContent} registerRef={master} detailRef={inspector} />;
}

// Only the admitted page and separately admitted company root participate in this display.
function UnitHierarchy({ rows, root, t, language, selected, select, searchActive }: {
  rows: api.Unit[]; root?: api.Unit; t: Translate; language: Language; selected?: number; select: (id: number) => void; searchActive: boolean;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
  const known = new Map(rows.map(row => [row.id, row]));
  if (root) known.set(root.id, root);
  const entries = Array.from(known.values()).map(row => {
    const path: number[] = [];
    const seen = new Set<number>();
    let current: api.Unit | undefined = row;
    let unresolved: 'orgHierarchyMissing' | 'orgHierarchyCycle' | undefined;
    while (current) {
      if (seen.has(current.id)) { unresolved = 'orgHierarchyCycle'; break; }
      seen.add(current.id);
      path.unshift(current.id);
      if (current.parentId === null) {
        if (current.id !== root?.id) unresolved = 'orgHierarchyMissing';
        break;
      }
      const parent: api.Unit | undefined = known.get(current.parentId);
      if (!parent) { unresolved = 'orgHierarchyMissing'; break; }
      current = parent;
    }
    return { row, path: unresolved ? [row.id] : path, unresolved };
  }).sort((a, b) => {
    if (Boolean(a.unresolved) !== Boolean(b.unresolved)) return a.unresolved ? 1 : -1;
    for (let i = 0; i < Math.min(a.path.length, b.path.length); i++) {
      if (a.path[i] !== b.path[i]) return a.path[i] - b.path[i];
    }
    return a.path.length - b.path.length;
  });
  const branches = new Set(entries.filter(entry => !entry.unresolved && entry.row.parentId !== null).map(entry => entry.row.parentId!));
  const visible = entries.filter(entry => searchActive || entry.unresolved || entry.path.slice(0, -1).every(id => expanded.has(id)));
  return <>
    <p className="organization-hierarchy-note">{t('orgHierarchyPage')}</p>
    {!rows.length && <p>{t('orgEmpty')}</p>}
    <ManagementRegister className="organization-hierarchy management-compact-register" aria-label={t('orgUnits')}>
      {visible.map(({ row, path, unresolved }) => <li key={row.id}
        className={unresolved ? 'management-unresolved' : undefined} style={{ paddingInlineStart: Math.min(path.length - 1, 4) * .55 + 'rem' }}>
        <div className="management-tree-node">
          {!searchActive && branches.has(row.id) && <button type="button" className="management-disclosure"
            aria-label={t(expanded.has(row.id) ? 'orgCollapseBranch' : 'orgExpandBranch') + ': ' + unitName(row, language)}
            aria-expanded={expanded.has(row.id)} onClick={() => setExpanded(previous => {
              const next = new Set(previous);
              if (next.has(row.id)) next.delete(row.id); else next.add(row.id);
              return next;
            })}><span aria-hidden="true">{expanded.has(row.id) ? '−' : '+'}</span></button>}
          <button type="button" data-record-id={row.id} aria-pressed={row.id === selected} onClick={() => select(row.id)}>{unitName(row, language)}</button>
        </div>
        <ManagementStatus value={row.statusCode} />
        {unresolved && <small>{t('orgParent')}: {row.parentId === null ? '—' : known.get(row.parentId)?.label ?? t('orgUnavailable')}
          {' · ' + t(unresolved)}</small>}
      </li>)}
    </ManagementRegister>
  </>;
}

type DetailPair = [Message, string | number | null];
function DetailRows({ rows, t }: { rows: DetailPair[][]; t: Translate }) {
  return <div className="organization-detail-rows">
    {rows.map((group, index) => <dl key={index} className="org-values management-fields-row organization-value-row">
      {group.map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd dir="auto">{value ?? '—'}</dd></div>)}
    </dl>)}
  </div>;
}

function RecordDetails({ row, t, units, employeeType }: { employeeType?: string; row: Entry; t: Translate; units?: api.Unit[] }) {
  const rows: DetailPair[][] = 'parentId' in row ? [
    [['orgCode', row.code], ['orgStatus', row.statusCode]],
    [['orgNameEn', row.nameEn], ['orgNameFr', row.nameFr], ['orgNameAr', row.nameAr]],
    [['orgParent', units?.find(unit => unit.id === row.parentId)?.label ?? (row.parentId ? t('orgUnavailable') : null)], ['orgUnitType', row.typeCode]],
    [['orgFrom', row.validFrom], ['orgUntil', row.validTo]],
  ] : 'employeeNumber' in row ? [
    [['orgNumber', row.employeeNumber], ['orgStatus', row.statusCode]],
    [['orgFirstLt', row.firstNameLt], ['orgLastLt', row.lastNameLt], ['orgFirstAr', row.firstNameAr], ['orgLastAr', row.lastNameAr]],
    [['email', row.email], ['orgPhone', row.phone]],
    [['orgEmployeeType', employeeType ?? t('orgUnavailable')], ['orgHired', row.hiredOn], ['orgEnds', row.employmentEndsOn]],
  ] : [
    [['orgCode', row.code], ['orgStatus', row.statusCode], ['orgLevel', row.levelCode]],
    [['orgTitleEn', row.titleEn], ['orgTitleFr', row.titleFr], ['orgTitleAr', row.titleAr]],
    [['orgDescEn', row.descriptionEn], ['orgDescFr', row.descriptionFr], ['orgDescAr', row.descriptionAr]],
  ];
  return <DetailRows rows={rows} t={t} />;
}

function History({ read, company, t, employeeId, onDenied }: Pick<Scope, 'read' | 'company' | 't'> & {
  employeeId: number; onDenied: () => void;
}) {
  const decode = useCallback((raw: unknown) => api.assignment(raw, employeeId), [employeeId]);
  const data = usePage(read, '/organization/employees/' + employeeId + '/assignments', decode, { companyId: company });
  const hasHistory = Boolean(data.value?.items.length);
  const query = { companyId: company };
  const units = usePage(read, hasHistory ? '/organization/units' : undefined, api.unit, query);
  const positions = usePage(read, hasHistory ? '/organization/positions' : undefined, api.position, query);
  const types = usePage(read, hasHistory ? '/organization/lookups/assignment-types' : undefined, api.lookup, query);
  const failure = [data.failure, units.failure, positions.failure, types.failure].includes('workspaceReadDenied');
  useLayoutEffect(() => { if (failure) onDenied(); }, [failure, onDenied]);
  if (failure) return <p role="alert">{t('workspaceReadDenied')}</p>;
  const label = (id: number, rows?: Choice[]) => rows?.find(row => row.id === id)?.label ?? t('orgUnavailable');
  return <>
    <h4 className="management-section-title">{t('orgHistory')}</h4>
    <Status state={data} t={t} />
    {data.value && <>
      {data.value.items.length ? <ManagementTable label={t('orgHistory')}>
        <thead><tr>{(['orgStatus', 'orgUnit', 'orgPosition', 'orgAssignmentType', 'orgFrom', 'orgUntil'] as const).map(column =>
          <th scope="col" key={column}>{t(column)}</th>)}</tr></thead>
        <tbody>{data.value.items.map(row => <tr key={row.id} data-assignment={row.id}>
          <td><ManagementStatus value={row.statusCode} /></td>
          <td>{label(row.unitId, units.value?.items)}</td><td>{label(row.positionId, positions.value?.items)}</td>
          <td>{label(row.assignmentTypeId, types.value?.items)}</td><td>{row.validFrom}</td><td>{row.validTo ?? '—'}</td>
        </tr>)}</tbody>
      </ManagementTable> : <p>{t('orgEmpty')}</p>}
      <Paging data={data} t={t} /></>}
  </>;
}

function useSubmission(send: Send, refresh: Refresh) {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Message>();
  useLayoutEffect(() => () => pending.current?.abort(), []);
  async function submit<T>(request: ApiCommand, decode: api.Decoder<T>, done: (value: T) => void) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFailure(undefined);
    try {
      const raw = await send(request, controller.signal);
      if (!controller.signal.aborted) done(decode(raw));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof IdentityApiError && error.status === 503 && request.path.endsWith('/party-manager-initialize')) {
        refresh(undefined, 'partyUnavailable', true);
      } else if (denied(error)) {
        refresh(undefined, (error as IdentityApiError).status === 401 ? 'orgCommandSession' : 'workspaceReadDenied', true);
      } else if (error instanceof IdentityApiError && [400, 409].includes(error.status)) {
        setFailure(error.status === 400 ? 'orgInvalid' : 'orgConflict');
      } else {
        refresh(undefined, 'orgCommandUnknown', true);
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return { submit, busy, failure, setFailure };
}

type SelectorProps<T extends Choice> = {
  name: string; label: Message; t: Translate; read: Read; path: string; query?: Query;
  decode: api.Decoder<T>; eligible?: (row: T, loaded: ReadonlyMap<number, T>) => boolean; search?: boolean;
  optional?: boolean; initial?: Choice; onDenied: () => void; onSelect?: (value: number) => void;
};

function Selector<T extends Choice>({ name, label, t, read, path, query, decode, eligible, search, optional, initial, onDenied, onSelect }: SelectorProps<T>) {
  const [term, setTerm] = useState('');
  const [choice, setChoice] = useState<Choice | undefined>(initial);
  const loaded = useRef(new Map<number, T>());
  const data = usePage(read, path, decode, { ...query, search: term.trim() }, false, term.trim());
  const [known, setKnown] = useState<ReadonlyMap<number, T>>(() => new Map());
  useLayoutEffect(() => { if (data.failure === 'workspaceReadDenied') onDenied(); }, [data.failure, onDenied]);
  useLayoutEffect(() => {
    if (!data.value) return;
    for (const row of data.value.items) loaded.current.set(row.id, row);
    setKnown(new Map(loaded.current));
  }, [data.value]);
  const rows = data.value?.items.filter(row => !eligible || eligible(row, known)) ?? [];
  // Do not submit a choice that became ineligible, or reuse it after a failed searchable lookup.
  const selectedRow = choice && known.get(choice.id);
  const valid = choice && !(search && data.failure) && (!selectedRow || !eligible || eligible(selectedRow, known)) ? choice : undefined;
  useLayoutEffect(() => { if (choice && !valid) setChoice(undefined); }, [choice, valid]);
  const choose = (row: T) => { setChoice(row); onSelect?.(row.id); };
  if (search) return <div className="org-selector">
    <Status state={data} t={t} />
    <ManagementAutocomplete {...{ name, label: t(label) }} value={valid?.label ?? term} selectedId={valid?.id}
      options={rows} loading={data.loading} chooseLabel={t('orgChoose')} invalidLabel={t('orgChooseResult')}
      emptyLabel={t('orgEmpty')} onText={value => { setChoice(undefined); setTerm(value); }} onChoose={choose}>
      <Paging data={data} t={t} />
    </ManagementAutocomplete>
  </div>;
  return <fieldset className="org-selector">
    <legend>{t(label)}</legend>
    <Status state={data} t={t} />
    <select aria-label={t(label)} name={name} value={valid?.id ?? ''} required={!optional} onChange={event => {
      const row = rows.find(item => item.id === Number(event.target.value));
      if (row) choose(row);
    }}>
      <option value="" disabled>{optional ? t('orgDefaultActive') : t('orgChoose')}</option>
      {valid && !rows.some(row => row.id === valid.id) && <option value={valid.id}>{valid.label}</option>}
      {rows.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
    </select>
    <Paging data={data} t={t} />
  </fieldset>;
}

type Catalog = 'unit-types' | 'unit-statuses' | 'employee-types' | 'employee-statuses' |
  'position-levels' | 'position-statuses' | 'assignment-types' | 'assignment-statuses';

function eligibleUnit(row: api.Unit, start: string, end: string | null, known: ReadonlyMap<number, api.Unit>) {
  const visited = new Set<number>();
  let candidate: api.Unit | undefined = row;
  while (candidate) {
    if (visited.has(candidate.id) || candidate.statusCode !== 'ACTIVE' || candidate.validFrom > start ||
        (candidate.validTo !== null && (start >= candidate.validTo || end === null || end > candidate.validTo))) return false;
    visited.add(candidate.id);
    candidate = candidate.parentId === null ? undefined : known.get(candidate.parentId);
  }
  return true;
}

// Each page is owner-filtered; the shared scoped reader cancels the whole traversal on context change.
function useAllPages<T extends { id: number }>(read: Read, path: string | undefined, decode: api.Decoder<T>) {
  const readPages = useMemo<Read>(() => async (target, signal) => {
    const items: T[] = [];
    let after = 0;
    do {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const raw = await read(target + (target.includes('?') ? '&' : '?') + 'afterId=' + after, signal);
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const page = api.page(raw, decode, after);
      items.push(...page.items);
      if (page.nextAfterId === null) return items;
      after = page.nextAfterId;
    } while (true);
  }, [read, decode]);
  // Only readPages produces this value, after validating every page.
  const list = useCallback((raw: unknown) => raw as T[], []);
  return useScopedRead(readPages, path, path, list);
}

function useGeography(read: Read, company: number, catalog: api.GeographyCatalog, enabled: boolean,
  search?: string, stateId?: number, districtId?: number, countryId?: number) {
  const decode = useCallback((raw: unknown) => {
    const row = api.geographyChoice(raw, catalog, { stateId, districtId });
    if (countryId !== undefined && row.countryId !== countryId) throw new Error('Invalid geography ancestry');
    return row;
  }, [catalog, stateId, districtId, countryId]);
  const path = enabled ? api.withQuery('/organization/lookups/' + catalog, { companyId: company, search, stateId, districtId }) : undefined;
  return useAllPages(read, path, decode);
}

function useSelectedPlace(read: Read, companyId: number, catalog: 'countries' | 'localities', id?: number | null) {
  const decode = useCallback((raw: unknown) => id ? api.selectedGeography(raw, catalog, id) : undefined, [catalog, id]);
  return useScopedRead(read, id ? String(id) : undefined, id
    ? api.withQuery('/organization/lookups/' + catalog, { companyId, selectedId: id }) : undefined, decode);
}

function usePlaces(read: Read, companyId: number, value?: api.PersonalDetails) {
  const birth = useSelectedPlace(read, companyId, 'localities', value?.birthLocalityId);
  const residence = useSelectedPlace(read, companyId, 'localities', value?.addressLocalityId);
  const nationality = useSelectedPlace(read, companyId, 'countries', value?.nationalityCountryId);
  return { birth, residence, nationality };
}
type Places = ReturnType<typeof usePlaces>;
type SavedPlace = Places['birth'];
type GeoKey = 'birthLocalityId' | 'addressLocalityId' | 'nationalityCountryId';
const personalLabels = {
  birthDate: 'orgBirthDate', birthPlaceLt: 'orgBirthPlaceLt', birthPlaceAr: 'orgBirthPlaceAr',
  birthLocalityId: 'orgBirthLocality', nationalityCountryId: 'orgNationality',
  addressLt: 'orgAddressLt', addressAr: 'orgAddressAr', addressLocalityId: 'orgAddressLocality',
} as const;
const personalKeys = Object.keys(personalLabels) as (keyof api.PersonalDetails)[];
const blankPersonal: api.PersonalDetails = {
  birthDate: null, birthPlaceLt: null, birthPlaceAr: null, addressLt: null, addressAr: null,
  birthLocalityId: null, addressLocalityId: null, nationalityCountryId: null,
};
function placeLabel(id: number | null, data: SavedPlace, t: Translate) {
  if (!id) return null;
  return data.value?.label ?? t(data.loading ? 'workspaceReadLoading' : 'orgUnavailable');
}
function PersonalReadout({ value, places, t }: { value: api.PersonalDetails; places: Places; t: Translate }) {
  return <ManagementSection title={t('orgPersonal')}>
    <DetailRows t={t} rows={[[['orgBirthDate', value.birthDate], ['orgNationality', placeLabel(value.nationalityCountryId, places.nationality, t)]]]} />
    <div className="management-fields-row organization-personal-pair">
      <DetailRows t={t} rows={[[['orgBirthPlaceLt', value.birthPlaceLt]], [['orgBirthPlaceAr', value.birthPlaceAr]]]} />
      <DetailRows t={t} rows={[[['orgBirthLocality', placeLabel(value.birthLocalityId, places.birth, t)]]]} />
    </div>
    <div className="management-fields-row organization-personal-pair">
      <DetailRows t={t} rows={[[['orgAddressLt', value.addressLt]], [['orgAddressAr', value.addressAr]]]} />
      <DetailRows t={t} rows={[[['orgAddressLocality', placeLabel(value.addressLocalityId, places.residence, t)]]]} />
    </div>
    <p className="management-hint">{t('orgNoPicture')}</p>
  </ManagementSection>;
}

type PlaceProps = Pick<Scope, 'read' | 'company' | 't'> & {
  id: number | null; saved: SavedPlace; label: Message; name: GeoKey; onDenied: () => void;
  onChange: (id: number | null) => void; onPending: (pending: boolean) => void;
};
type Cascade = { stateId?: number; districtId?: number; localityId?: number };

function LocalityPicker({ read, company, t, id, saved, label, name, onDenied, onChange, onPending }: PlaceProps) {
  const [selection, setSelection] = useState<Cascade>();
  const current = selection ?? { stateId: saved.value?.stateId, districtId: saved.value?.districtId, localityId: id ?? undefined };
  const states = useGeography(read, company, 'states', true);
  const state = states.value?.find(row => row.id === current.stateId);
  const districts = useGeography(read, company, 'districts', Boolean(state), undefined, state?.id, undefined, state?.countryId);
  const district = districts.value?.find(row => row.id === current.districtId);
  const localities = useGeography(read, company, 'localities', Boolean(district), undefined, state?.id, district?.id, state?.countryId);
  const failure = [states.failure, districts.failure, localities.failure, saved.failure].includes('workspaceReadDenied');
  useLayoutEffect(() => { if (failure) onDenied(); }, [failure, onDenied]);
  if (failure) return <p role="alert">{t('workspaceReadDenied')}</p>;
  const choose = (field: Message, value: number | undefined, data: typeof states, enabled: boolean,
    fallback: string | undefined, change: (next: number | undefined) => void, fieldName?: string) =>
    <div><label>{t(field)}
      <select name={fieldName} aria-label={t(field)} value={value ?? ''} disabled={!enabled || data.loading || Boolean(data.failure)}
        onChange={event => {
          const next = data.value?.find(item => item.id === Number(event.target.value));
          if (next) change(next.id);
          else if (!event.target.value) change(undefined);
        }}>
        <option value="">—</option>
        {value !== undefined && !data.value?.some(item => item.id === value) && <option value={value} disabled>{fallback ?? t('orgUnavailable')}</option>}
        {data.value?.map(item => <option key={item.id} value={item.id}>
          {field === 'orgState' ? item.label + ' — ' + item.countryLabel : item.label}
        </option>)}
      </select></label><Status state={data} t={t} /></div>;
  const clear = () => { setSelection({}); onChange(null); onPending(false); };
  return <fieldset className="organization-locality org-selector">
    <legend>{t(label)}</legend>
    {choose('orgState', current.stateId, states, true, saved.value?.stateLabel, next => {
      setSelection({ stateId: next }); onPending(true);
    })}
    {choose('orgDistrict', current.districtId, districts, Boolean(state), saved.value?.districtLabel, next => {
      setSelection({ stateId: current.stateId, districtId: next }); onPending(true);
    })}
    {choose(label, current.localityId, localities, Boolean(district), saved.value?.label, next => {
      if (next === undefined) clear();
      else { setSelection({ ...current, localityId: next }); onChange(next); onPending(false); }
    }, name)}
    <Status state={saved} t={t} />
    {(id !== null || selection !== undefined) && <button type="button" onClick={clear}>{t('orgClearSelection')}</button>}
  </fieldset>;
}

function NationalityPicker({ read, company, t, id, saved, label, name, onDenied, onChange, onPending }: PlaceProps) {
  const [edit, setEdit] = useState<{ term: string; choice?: Choice }>();
  const options = useGeography(read, company, 'countries', true, edit?.term.trim());
  const failure = [options.failure, saved.failure].includes('workspaceReadDenied');
  useLayoutEffect(() => { if (failure) onDenied(); }, [failure, onDenied]);
  if (failure) return <p role="alert">{t('workspaceReadDenied')}</p>;
  const selected = edit === undefined ? id ?? undefined : edit.choice?.id;
  const value = edit === undefined ? placeLabel(id, saved, t) ?? '' : edit.choice?.label ?? edit.term;
  return <div className="org-selector">
    <ManagementAutocomplete name={name} label={t(label)} value={value} selectedId={selected}
      options={options.value ?? []} loading={options.loading} required={false}
      disabled={Boolean(options.failure)} chooseLabel={t('orgChoose')} invalidLabel={t('orgChooseResult')}
      emptyLabel={t('orgEmpty')} onText={term => { setEdit({ term }); onPending(true); }}
      onChoose={choice => { setEdit(old => ({ term: old?.term ?? '', choice })); onChange(choice.id); onPending(false); }} />
    <Status state={options} t={t} /><Status state={saved} t={t} />
    {(id !== null || edit !== undefined) && <button type="button" onClick={() => { setEdit({ term: '' }); onChange(null); onPending(false); }}>{t('orgClearSelection')}</button>}
  </div>;
}

function ReadOnlyPlacement({ read, company, t, employeeId, onDenied }: Pick<Scope, 'read' | 'company' | 't'> & {
  employeeId: number; onDenied: () => void;
}) {
  const decode = useCallback((raw: unknown) => api.assignment(raw, employeeId), [employeeId]);
  const path = (suffix: string) => api.withQuery('/organization/' + suffix, { companyId: company });
  const history = useAllPages(read, path('employees/' + employeeId + '/assignments'), decode);
  const effective = history.value?.filter(row => row.statusCode === 'ACTIVE' && row.validFrom <= today() && (!row.validTo || today() < row.validTo));
  const current = effective?.length === 1 ? effective[0] : undefined;
  const units = useAllPages(read, current ? path('units') : undefined, api.unit);
  const positions = useAllPages(read, current ? path('positions') : undefined, api.position);
  const types = useAllPages(read, current ? path('lookups/assignment-types') : undefined, api.lookup);
  const failure = [history.failure, units.failure, positions.failure, types.failure].includes('workspaceReadDenied');
  useLayoutEffect(() => { if (failure) onDenied(); }, [failure, onDenied]);
  if (failure) return <p role="alert">{t('workspaceReadDenied')}</p>;
  const label = (id: number | undefined, rows?: Choice[]) => rows?.find(row => row.id === id)?.label ?? t('orgUnavailable');
  return <ManagementSection title={t('orgPlacement')}>
    <Status state={history} t={t} /><Status state={units} t={t} /><Status state={positions} t={t} /><Status state={types} t={t} />
    <DetailRows t={t} rows={[[['orgUnit', label(current?.unitId, units.value)], ['orgPosition', label(current?.positionId, positions.value)],
      ['orgAssignmentType', label(current?.assignmentTypeId, types.value)]]]} />
  </ManagementSection>;
}

type CommandProps = Pick<DirectoryProps, 'read' | 'send' | 't' | 'company' | 'view' | 'refresh'> & {
  places: Places; personal?: api.PersonalDetails; employeeType?: string; row?: Entry; action: Action; close: () => void; onDenied: () => void;
};

function RecordCommand({ personal, places, employeeType, read, send, t, company, view, refresh, row, action, close, onDenied }: CommandProps) {
  const write = useSubmission(send, refresh);
  const create = action === 'orgCreate';
  const amend = action === 'orgAmend';
  const transfer = action === 'orgTransfer';
  const unit = row && 'parentId' in row ? row : undefined;
  const employee = row && 'employeeNumber' in row ? row : undefined;
  const position = row && 'levelId' in row ? row : undefined;
  const companyId = view === 'orgPositions' ? undefined : company;
  const [draft, setDraft] = useState(personal ?? blankPersonal);
  const previous = personal ?? blankPersonal;
  const [pendingGeography, setPendingGeography] = useState<Partial<Record<GeoKey, boolean>>>({});
  const geographyPending = Object.values(pendingGeography).some(Boolean);
  const changed = personalKeys.some(key => draft[key] !== previous[key]);
  const clearing = personalKeys.filter(key => previous[key] !== null && draft[key] === null);
  const base = directories[view].path;
  const reference = row ? base + '/' + row.id : base;
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState<string | null>(employee?.employmentEndsOn ?? null);
  const decodeParent = useCallback((raw: unknown) => api.selected(api.unit, unit!.parentId!)(raw), [unit?.parentId]);
  const parent = useScopedRead(read, unit?.parentId ? String(unit.parentId) : undefined, amend && unit?.parentId
    ? api.withQuery('/organization/units/' + unit.parentId, { companyId }) : undefined, decodeParent);
  useLayoutEffect(() => { if (parent.failure === 'workspaceReadDenied') onDenied(); }, [parent.failure, onDenied]);

  const input = (name: string, label: Message, value?: string | null, max = 120, type = 'text', required = false,
    onChange?: (value: string) => void) => <label>{t(label)}
      <input {...{ name, type, required }} maxLength={max} defaultValue={value ?? ''} onChange={onChange && (event => onChange(event.target.value))} />
    </label>;
  const immutable = (label: Message, value?: string | null) => <label>{t(label)}<input readOnly value={value ?? '—'} /></label>;
  const catalog = (name: string, label: Message, kind: Catalog, initial?: Choice, eligible?: (row: ReturnType<typeof api.lookup>) => boolean) =>
    <Selector {...{ name, label, read, t, initial, eligible, onDenied }} path={(companyId ? '/organization' : '/platform/positions') + '/lookups/' + kind}
      decode={api.lookup} query={{ companyId }} />;
  const unitChoice = (name: string, label: Message) => <Selector key={start + ':' + end} {...{ name, label, read, t, onDenied }}
    path="/organization/units" decode={api.unit} query={{ companyId }} search eligible={(row, known) => eligibleUnit(row, start, end, known)} />;
  const positionChoice = <Selector name="positionId" label="orgPosition" {...{ read, t, onDenied }}
    path="/organization/positions" decode={api.position} query={{ companyId }} search />;
  const placement = <ManagementFieldsRow>
    {unitChoice('unitId', 'orgUnit')}
    {positionChoice}
    {catalog('assignmentTypeId', 'orgAssignmentType', 'assignment-types')}
  </ManagementFieldsRow>;
  const description = (name: string, label: Message, value?: string | null) =>
    <label>{t(label)}<textarea name={name} rows={3} maxLength={2000} defaultValue={value ?? ''} /></label>;

  function place(key: GeoKey) {
    const props = { read, company, t, id: draft[key], saved: key === 'birthLocalityId' ? places.birth : key === 'addressLocalityId' ? places.residence : places.nationality,
      name: key, label: personalLabels[key], onDenied,
      onChange: (value: number | null) => setDraft(old => ({ ...old, [key]: value })),
      onPending: (pending: boolean) => setPendingGeography(old => ({ ...old, [key]: pending })) };
    return key === 'nationalityCountryId' ? <NationalityPicker {...props} /> : <LocalityPicker {...props} />;
  }
  const privateInput = (key: 'birthDate' | 'birthPlaceLt' | 'birthPlaceAr' | 'addressLt' | 'addressAr') =>
    <label>{t(personalLabels[key])}
      <input name={key} type={key === 'birthDate' ? 'date' : 'text'} maxLength={255} autoComplete="off"
        dir={key.endsWith('Ar') ? 'rtl' : 'ltr'} value={draft[key] ?? ''}
        onChange={event => {
          const next = event.target.value;
          setDraft(old => ({ ...old, [key]: next.trim() ? next : null }));
        }} />
    </label>;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? '').trim() || null;
    const required = (key: string) => {
      const entry = value(key);
      if (!entry) throw new Error('Required field');
      return entry;
    };
    const date = (key: string) => {
      const entry = value(key);
      return entry ? api.calendarDate(entry) : null;
    };
    const id = (key: string) => api.positiveId(Number(value(key)));
    const target = (suffix = '') => api.withQuery(reference + suffix, { companyId });
    const done = (result: { id: number }) => refresh(result.id, 'orgSaved');
    const dispatch = <T extends { id: number }>(request: ApiCommand, decode: api.Decoder<T>) =>
      void write.submit(request, row ? api.selected(decode, row.id) : decode, done);
    try {
      const reason = required('reason');
      if (reason.length > 255) throw new Error('Invalid reason');
      if (view === 'orgUnits') {
        const names = { nameAr: value('nameAr'), nameFr: value('nameFr'), nameEn: value('nameEn'), reason };
        if (!names.nameAr && !names.nameFr && !names.nameEn) throw new Error('Required name');
        if (create) {
          const validTo = date('validTo');
          if (validTo && validTo <= today()) throw new Error('Invalid unit interval');
          dispatch(api.command('createUnit', target(), {
            ...names, code: required('code'), parentId: id('parentId'), typeId: id('typeId'), statusId: id('statusId'), validTo,
          }), api.unit);
        } else dispatch(api.command('amendUnit', target(), { ...names,
          ...(unit?.parentId && id('typeId') !== unit.typeId ? { typeId: id('typeId') } : {}),
          ...(unit?.parentId && unit.statusCode === 'ACTIVE' && id('statusId') !== unit.statusId ? { statusId: id('statusId') } : {}),
        }), api.unit);
      } else if (view === 'orgPositions') {
        if (action === 'orgDeactivate') {
          dispatch(api.command('deactivate', target('/deactivate'), { reason }), api.position);
          return;
        }
        const titles = { titleAr: value('titleAr'), titleFr: value('titleFr'), titleEn: value('titleEn'),
          descriptionAr: value('descriptionAr'), descriptionFr: value('descriptionFr'), descriptionEn: value('descriptionEn'),
          positionLevelId: id('positionLevelId'), reason,
          ...(value('statusId') && id('statusId') !== position?.statusId ? { statusId: id('statusId') } : {}) };
        if (!titles.titleAr && !titles.titleFr && !titles.titleEn) throw new Error('Required title');
        if (create) dispatch(api.command('createPosition', target(), { ...titles, code: required('code') }), api.position);
        else dispatch(api.command('amendPosition', target(), titles), api.position);
      } else {
        if (action === 'orgTerminate') {
          dispatch(api.command('terminate', target('/terminate'), { reason }), api.employee);
          return;
        }
        const placement = () => ({ unitId: id('unitId'), positionId: id('positionId'), assignmentTypeId: id('assignmentTypeId') });
        if (transfer && employee) {
          const effectiveOn = api.calendarDate(required('effectiveOn'));
          if (effectiveOn < today() || (employee.employmentEndsOn && effectiveOn >= employee.employmentEndsOn)) throw new Error('Invalid effective date');
          void write.submit(api.command('transfer', target('/assignments/transfer'), { ...placement(), effectiveOn, reason }),
            raw => api.assignment(raw, employee.id), () => done(employee));
          return;
        }
        if (amend && !personal) throw new Error('Missing details');
        if (geographyPending) throw new Error('Unresolved geographic selection');
        if (changed && draft.birthDate && (api.calendarDate(draft.birthDate) >= today()
            || draft.birthDate >= (employee?.hiredOn ?? required('hiredOn')))) throw new Error('Invalid date');
        const person = { ...(changed ? { personalDetails: draft } : {}), firstNameAr: value('firstNameAr'), lastNameAr: value('lastNameAr'), firstNameLt: value('firstNameLt'),
          lastNameLt: value('lastNameLt'), email: value('email'), phone: value('phone'), employeeTypeId: id('employeeTypeId'), reason };
        if (!(person.firstNameAr && person.lastNameAr) && !(person.firstNameLt && person.lastNameLt)) throw new Error('Required name');
        if (create) {
          const hiredOn = api.calendarDate(required('hiredOn'));
          const employmentEndsOn = date('employmentEndsOn');
          if (hiredOn > today() || (employmentEndsOn && employmentEndsOn <= today())) throw new Error('Invalid employment dates');
          dispatch(api.command('createEmployee', target(), {
            ...person, ...placement(), employeeNumber: required('employeeNumber'), hiredOn, employmentEndsOn,
          }), api.employee);
        } else dispatch(api.command('amendEmployee', target(), person), api.employee);
      }
    } catch {
      write.setFailure('orgInvalid');
    }
  }

  return <ManagementCommand onSubmit={submit} aria-label={t(action)}>
    <h4 tabIndex={-1} data-management-focus>{t(action)} {row && recordName(row)}</h4>
    <fieldset disabled={write.busy} className="org-fields">
      {view === 'orgUnits' && <>
        <ManagementFieldsRow>
          {create ? input('code', 'orgCode', null, 64, 'text', true) : immutable('orgCode', unit?.code)}
          {create ? catalog('statusId', 'orgStatus', 'unit-statuses', undefined, row => row.code === 'ACTIVE' && row.active === true)
            : unit?.parentId && unit.statusCode === 'ACTIVE' ? catalog('statusId', 'orgStatus', 'unit-statuses',
              { id: unit.statusId, label: unit.statusCode }, item => ['ACTIVE', 'INACTIVE'].includes(item.code))
              : immutable('orgStatus', unit?.statusCode)}
        </ManagementFieldsRow>
        <ManagementFieldsRow>
          {input('nameEn', 'orgNameEn', unit?.nameEn)}
          {input('nameFr', 'orgNameFr', unit?.nameFr)}
          {input('nameAr', 'orgNameAr', unit?.nameAr)}
        </ManagementFieldsRow>
        <ManagementFieldsRow>
          {create ? unitChoice('parentId', 'orgParent') : immutable('orgParent', unit?.parentId ? parent.value?.label ?? t('orgUnavailable') : null)}
          {create ? catalog('typeId', 'orgUnitType', 'unit-types', undefined, row => row.active === true && row.code !== 'COMPANY')
            : unit?.parentId ? catalog('typeId', 'orgUnitType', 'unit-types', { id: unit.typeId, label: unit.typeCode },
              item => item.active === true && item.code !== 'COMPANY' || item.id === unit.typeId) : immutable('orgUnitType', unit?.typeCode)}
        </ManagementFieldsRow>
        <ManagementFieldsRow>
          {immutable('orgFrom', create ? t('orgServerAssigned') : unit?.validFrom)}
          {create ? input('validTo', 'orgUntil', null, 10, 'date', false, value => setEnd(value || null)) : immutable('orgUntil', unit?.validTo)}
        </ManagementFieldsRow>
      </>}
      {view === 'orgPositions' && (create || amend) && <>
        <ManagementFieldsRow>
          {create ? input('code', 'orgCode', null, 64, 'text', true) : immutable('orgCode', position?.code)}
          {(create || position?.statusCode === 'ACTIVE') ?
            <Selector name="statusId" label="orgStatus" {...{ read, t, onDenied }} optional={create}
              path="/platform/positions/lookups/position-statuses" decode={api.lookup}
              initial={position && { id: position.statusId, label: position.statusCode }}
              eligible={item => ['ACTIVE', 'INACTIVE'].includes(item.code)} /> : immutable('orgStatus', position?.statusCode)}
          {catalog('positionLevelId', 'orgLevel', 'position-levels', position && { id: position.levelId, label: position.levelCode })}
        </ManagementFieldsRow>
        <ManagementFieldsRow>
          {input('titleEn', 'orgTitleEn', position?.titleEn)}
          {input('titleFr', 'orgTitleFr', position?.titleFr)}
          {input('titleAr', 'orgTitleAr', position?.titleAr)}
        </ManagementFieldsRow>
        <ManagementFieldsRow>
          {description('descriptionEn', 'orgDescEn', position?.descriptionEn)}
          {description('descriptionFr', 'orgDescFr', position?.descriptionFr)}
          {description('descriptionAr', 'orgDescAr', position?.descriptionAr)}
        </ManagementFieldsRow>
      </>}
      {view === 'orgEmployees' && (create || amend) && <>
        <ManagementFieldsRow>
          {create ? input('employeeNumber', 'orgNumber', null, 64, 'text', true) : immutable('orgNumber', employee?.employeeNumber)}
          {immutable('orgStatus', create ? t('orgServerAssigned') : employee?.statusCode)}
        </ManagementFieldsRow>
        <ManagementFieldsRow>
          {input('firstNameLt', 'orgFirstLt', employee?.firstNameLt)}
          {input('lastNameLt', 'orgLastLt', employee?.lastNameLt)}
          {input('firstNameAr', 'orgFirstAr', employee?.firstNameAr)}
          {input('lastNameAr', 'orgLastAr', employee?.lastNameAr)}
        </ManagementFieldsRow>
        <ManagementFieldsRow>
          {input('email', 'email', employee?.email, 254, 'email')}
          {input('phone', 'orgPhone', employee?.phone, 80, 'tel')}
        </ManagementFieldsRow>
        <ManagementFieldsRow>
          {catalog('employeeTypeId', 'orgEmployeeType', 'employee-types', employee && { id: employee.employeeTypeId, label: employeeType ?? t('orgUnavailable') })}
          {create ? input('hiredOn', 'orgHired', today(), 10, 'date', true, setStart) : immutable('orgHired', employee?.hiredOn)}
          {create ? input('employmentEndsOn', 'orgEnds', null, 10, 'date', false, value => setEnd(value || null)) : immutable('orgEnds', employee?.employmentEndsOn)}
        </ManagementFieldsRow>
      </>}
      {view === 'orgEmployees' && (create || amend) && <ManagementSection title={t('orgPersonal')}>
        <ManagementFieldsRow>{privateInput('birthDate')}{place('nationalityCountryId')}</ManagementFieldsRow>
        <ManagementFieldsRow><div className="organization-personal-text">{privateInput('birthPlaceLt')}{privateInput('birthPlaceAr')}</div>{place('birthLocalityId')}</ManagementFieldsRow>
        <ManagementFieldsRow><div className="organization-personal-text">{privateInput('addressLt')}{privateInput('addressAr')}</div>{place('addressLocalityId')}</ManagementFieldsRow>
        {geographyPending && <p role="status">{t('orgGeographyPending')}</p>}
        {clearing.length > 0 && <label key={clearing.join(',')}><input type="checkbox" required /> {t('orgClearPersonal')}</label>}
        <p className="management-hint">{t('orgPrivateHint')}</p>
      </ManagementSection>}
      {transfer && <ManagementFieldsRow>
        <p>{t('orgUtc')}</p>
        {input('effectiveOn', 'orgEffective', start, 10, 'date', true, setStart)}
      </ManagementFieldsRow>}
      {view === 'orgEmployees' && (create || transfer) && <ManagementSection title={t('orgPlacement')}>{placement}</ManagementSection>}
      {view === 'orgEmployees' && amend && employee && <ReadOnlyPlacement {...{ read, company, t, onDenied }} employeeId={employee.id} />}
      {(action === 'orgTerminate' || action === 'orgDeactivate') && <label>
        <input type="checkbox" required /> {t(action === 'orgTerminate' ? 'orgConfirmTermination' : 'orgConfirmDeactivate')}
      </label>}
      <ManagementReason label={t('orgReason')} />
      <div className="org-actions">
        <button type="submit" disabled={geographyPending}>{t('orgSubmit')}</button>
        <button type="button" onClick={close}>{t('orgCancel')}</button>
      </div>
    </fieldset>
    {write.failure && <p role="alert">{t(write.failure)}</p>}
  </ManagementCommand>;
}

function Appointments({ read, send, t, company, profile, refresh, blocked }: Scope & {
  profile: api.Profile; refresh: Refresh; blocked: boolean;
}) {
  const [kind, setKind] = useState<'company' | 'platform' | 'party' | 'facility' | 'network' | 'equipment'>('company');
  return <section>
    <h2>{t('orgAppointments')}</h2>
    <p>{t('orgAppointmentPrerequisite')}</p>
    <div className="org-actions">
      <button aria-pressed={kind === 'company'} onClick={() => setKind('company')}>{t('orgCompanyManager')}</button>
      <button aria-pressed={kind === 'platform'} onClick={() => setKind('platform')}>{t('orgPlatformManager')}</button>
      <button aria-pressed={kind === 'party'} onClick={() => setKind('party')}>{t('partyManager')}</button>
      <button aria-pressed={kind === 'facility'} onClick={() => setKind('facility')}>{t('facAppointment')}</button>
      <button aria-pressed={kind === 'network'} onClick={() => setKind('network')}>{t('netAppointment')}</button>
      <button aria-pressed={kind === 'equipment'} onClick={() => setKind('equipment')}>{t('eqAppointment')}</button>
    </div>
    {kind === 'facility' || kind === 'network' || kind === 'equipment'
      ? <PairAppointmentForm contract={kind === 'equipment' ? equipment : kind === 'network' ? topology : facility} key={kind} {...{ read, send, t, company, profile, refresh, blocked }} />
      : <AppointmentForm key={kind} {...{ read, send, t, company, profile, refresh, blocked }} platform={kind !== 'company'} party={kind === 'party'} />}
  </section>;
}

function AppointmentForm({ read, send, t, company, profile, refresh, blocked, platform, party }: Scope & {
  profile: api.Profile; refresh: Refresh; blocked: boolean; platform: boolean; party: boolean;
}) {
  const [userSearch, setUserSearch] = useState('');
  const [user, setUser] = useState<{ id: number; username: string }>();
  const [role, setRole] = useState<api.Role>();
  const write = useSubmission(async (command, signal) => {
    const raw = await send(command, signal);
    if (party && user && role && !signal.aborted) await verifyAppointment(raw, user.id, role, read, signal);
    return raw;
  }, refresh);
  const users = usePage(read, '/identity/users', api.namedUser, { companyId: company, usernamePrefix: userSearch.trim(),
    userTypeCode: 'HUMAN', userStatusCode: 'ACTIVE' }, true, userSearch.trim());
  const roles = usePage(read, '/platform/roles', api.role, {}, true);
  const bundle = usePage(read, role && '/platform/roles/' + role.id + '/permissions', party ? partyPermission : api.permission, {}, true);
  const prefix = party ? 'platform-party' : platform ? 'platform-position' : 'organization';
  const codes = bundle.value?.items.map(row => row.code);
  const exact = codes?.length === 2 && bundle.value?.nextAfterId === null &&
    codes.includes(prefix + '.read') && codes.includes(prefix + '.manage');
  const named = users.value?.items.filter(candidate => candidate.id !== profile.userId && candidate.companyId === company &&
    candidate.userTypeCode === 'HUMAN' && candidate.userStatusCode === 'ACTIVE') ?? [];
  const eligible = roles.value?.items.filter(candidate => candidate.enabled && candidate.platformRole === platform) ?? [];
  const fallback = party && Boolean(users.failure);
  useLayoutEffect(() => {
    if (users.failure) setUser(undefined);
  }, [users.failure]);
  const failure = [fallback ? undefined : users.failure, roles.failure, bundle.failure].includes('workspaceReadDenied');
  useLayoutEffect(() => {
    if (failure && !blocked) refresh(undefined, 'workspaceReadDenied', true);
  }, [failure, blocked, refresh]);
  if (failure) return <p role="alert">{t('workspaceReadDenied')}</p>;

  function appoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    if (!user || user.id === profile.userId || !Number.isSafeInteger(user.id) || user.id <= 0 || !role || !exact || blocked || !reason || reason.length > 255) {
      write.setFailure('orgInvalid');
      return;
    }
    const suffix = platform ? '/platform-role-grants/position-manager-initialize' : '/role-grants/organization-manager-initialize';
    const path = party ? appointmentPath(user.id) : api.withQuery('/identity/users/' + user.id + suffix, { companyId: platform ? undefined : company });
    void write.submit(api.command('appoint', path, { roleId: role.id, reason }),
      raw => api.appointment(raw, user.id, role.id, platform ? undefined : company),
      grant => refresh(undefined, 'orgSaved', false, grant.roleCode + ' · #' + grant.id));
  }

  return <>
    <Status state={users} t={t} />
    <Status state={roles} t={t} />
    <Status state={bundle} t={t} />
    <ManagementCommand onSubmit={appoint} aria-label={t('orgAppointments')}>
      <fieldset disabled={write.busy} className="org-fields">
        <ManagementFieldsRow>
          {fallback ? <label>{t('partyKnown')} <input required type="number" min={1} max={Number.MAX_SAFE_INTEGER}
            onChange={event => {
              const id = Number(event.target.value);
              setUser(Number.isSafeInteger(id) && id > 0 && id !== profile.userId
                ? { id, username: t('partyKnown') } : undefined);
            }} /></label> :
            <ManagementAutocomplete name="namedUserId" label={t('orgNamedUser')} value={user?.username ?? userSearch}
              selectedId={user?.id} options={named.map(item => ({ ...item, label: item.username }))} loading={users.loading}
              chooseLabel={t('orgChoose')} invalidLabel={t('orgChooseResult')} emptyLabel={t('orgEmpty')}
              onText={value => { setUserSearch(value); setUser(undefined); setRole(undefined); }}
              onChoose={setUser}><Paging data={users} t={t} /></ManagementAutocomplete>}
          <div>
            <label>{t('orgPreparedRole')} <select value={role?.id ?? ''} onChange={event => setRole(eligible.find(item => item.id === Number(event.target.value)))} required>
              <option value="" disabled>{t('orgChoose')}</option>
              {role && !eligible.some(item => item.id === role.id) && <option value={role.id}>{role.displayName}</option>}
              {eligible.map(item => <option key={item.id} value={item.id}>{item.displayName}</option>)}
            </select></label>
            <Paging data={roles} t={t} />
          </div>
        </ManagementFieldsRow>
        {((roles.value && !eligible.length && !roles.next && !role) || (bundle.value && !exact)) && <p>{t('orgMissingBundle')}</p>}
        {users.value && !named.length && !users.next && !user && <p>{t('orgMissingUser')}</p>}
        {user && role && exact && !blocked && <>
          <label key={user.id + ':' + role.id}><input type="checkbox" required /> {t('orgConfirmAppointment')} <strong>{user.username}{party && ' · #' + user.id + ' · ' + role.code + ' #' + role.id}</strong></label>
          <ManagementReason label={t('orgReason')} />
          <button>{t('orgSubmit')}</button>
        </>}
      </fieldset>
      {write.failure && <p role="alert">{t(write.failure)}</p>}
    </ManagementCommand>
  </>;
}

function facilityPermission(raw: unknown) {
  const result = api.permission(raw);
  const row = raw as Record<string, unknown>;
  if (row.supported !== true || row.platformPermission !== false) throw new Error('Invalid company permission');
  return result;
}

function PairAppointmentForm({ contract, read, send, t, company, profile, refresh, blocked }: Scope & {
  contract: Pick<typeof facility | typeof topology | typeof equipment, 'readPermission' | 'managePermission' | 'appointmentPair' | 'appointmentCommand'>;
  profile: api.Profile; refresh: Refresh; blocked: boolean;
}) {
  const [userSearch, setUserSearch] = useState('');
  const [user, setUser] = useState<ReturnType<typeof api.namedUser>>();
  const [readRole, setReadRole] = useState<api.Role>();
  const [manageRole, setManageRole] = useState<api.Role>();
  const users = usePage(read, blocked ? undefined : '/identity/users', api.namedUser, { companyId: company, usernamePrefix: userSearch.trim(),
    userTypeCode: 'HUMAN', userStatusCode: 'ACTIVE' }, true, userSearch.trim());
  useLayoutEffect(() => { if (users.failure) setUser(undefined); }, [users.failure]);
  const roles = usePage(read, blocked ? undefined : '/platform/roles', api.role, {}, true);
  const readBundle = usePage(read, !blocked && readRole ? '/platform/roles/' + readRole.id + '/permissions' : undefined, facilityPermission, {}, true);
  const manageBundle = usePage(read, !blocked && manageRole ? '/platform/roles/' + manageRole.id + '/permissions' : undefined, facilityPermission, {}, true);
  const singleton = (bundle: typeof readBundle, code: string) =>
    bundle.value?.nextAfterId === null && bundle.value.items.length === 1 && bundle.value.items[0].code === code;
  const exact = Boolean(readRole && manageRole && readRole.id !== manageRole.id &&
    singleton(readBundle, contract.readPermission) && singleton(manageBundle, contract.managePermission));
  const candidates = users.value?.items.filter(row => row.id !== profile.userId && row.companyId === company &&
    row.userTypeCode === 'HUMAN' && row.userStatusCode === 'ACTIVE') ?? [];
  const eligible = roles.value?.items.filter(row => row.enabled && !row.platformRole) ?? [];
  const failed = [users.failure, roles.failure, readBundle.failure, manageBundle.failure].includes('workspaceReadDenied');
  useLayoutEffect(() => { if (failed && !blocked) refresh(undefined, 'workspaceReadDenied', true); }, [failed, blocked, refresh]);
  const write = useSubmission(async (request, signal) => {
    const raw = await send(request, signal);
    if (!user || !readRole || !manageRole || signal.aborted) throw new Error('Appointment context changed');
    const pair = contract.appointmentPair(raw, user.id, company, readRole.id, manageRole.id);
    for (const [grant, role] of [[pair.read, readRole], [pair.manage, manageRole]] as const) {
      if (grant.roleCode !== role.code) throw new Error('Unexpected appointed role');
      try {
        const rows = await read(api.withQuery('/identity/users/' + user.id + '/role-grants',
          { companyId: company, afterId: grant.id - 1 }), signal);
        if (!Array.isArray(rows) || api.appointment(rows[0], user.id, role.id, company).id !== grant.id ||
            (rows[0] as Record<string, unknown>).validTo !== null) throw new Error('Appointment readback mismatch');
      } catch (error) {
        if (!(error instanceof IdentityApiError && error.status === 403)) throw error;
      }
    }
    return raw;
  }, refresh);
  if (blocked) return null;
  if (failed) return <p role="alert">{t('workspaceReadDenied')}</p>;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    if (!user || !readRole || !manageRole || !exact || blocked || !reason || reason.length > 255) {
      write.setFailure('orgInvalid'); return;
    }
    void write.submit(contract.appointmentCommand(user.id, company, readRole.id, manageRole.id, reason),
      raw => contract.appointmentPair(raw, user.id, company, readRole.id, manageRole.id),
      pair => refresh(undefined, 'orgSaved', false, pair.read.roleCode + ' · #' + pair.read.id + ' / ' + pair.manage.roleCode + ' · #' + pair.manage.id));
  }
  const roleSelect = (label: Message, role: api.Role | undefined, choose: (value?: api.Role) => void) =>
    <label>{t(label)}<select value={role?.id ?? ''} required onChange={event => choose(eligible.find(item => item.id === Number(event.target.value)))}>
      <option value="" disabled>{t('orgChoose')}</option>
      {role && !eligible.some(row => row.id === role.id) && <option value={role.id}>{role.displayName}</option>}
      {eligible.map(row => <option key={row.id} value={row.id}>{row.displayName}</option>)}
    </select></label>;
  return <>
    <Status state={users} t={t} /><Status state={roles} t={t} />
    <Status state={readBundle} t={t} /><Status state={manageBundle} t={t} />
    <ManagementCommand aria-label={t('orgAppointments')} onSubmit={submit}>
      <fieldset disabled={write.busy || blocked} className="org-fields">
        <ManagementFieldsRow>
          <ManagementAutocomplete name="namedUserId" label={t('orgNamedUser')} value={user?.username ?? userSearch}
            selectedId={user?.id} options={candidates.map(item => ({ ...item, label: item.username }))} loading={users.loading}
            chooseLabel={t('orgChoose')} invalidLabel={t('orgChooseResult')} emptyLabel={t('orgEmpty')}
            onText={value => { setUserSearch(value); setUser(undefined); setReadRole(undefined); setManageRole(undefined); }}
            onChoose={setUser}><Paging data={users} t={t} /></ManagementAutocomplete>
        </ManagementFieldsRow>
        <ManagementFieldsRow>
          {roleSelect('facReadRole', readRole, setReadRole)}
          {roleSelect('facManageRole', manageRole, setManageRole)}
        </ManagementFieldsRow>
        <Paging data={roles} t={t} />
        {readRole && manageRole && !exact && <p>{t('orgMissingBundle')}</p>}
        {user && exact && readRole && manageRole && !blocked && <>
          <label key={user.id + ':' + readRole.id + ':' + manageRole.id}><input type="checkbox" required />{t('orgConfirmAppointment')}
            <strong>{user.username} · #{user.id} · {readRole.code} #{readRole.id} · {manageRole.code} #{manageRole.id}</strong></label>
          <ManagementReason label={t('orgReason')} />
          <button>{t('orgSubmit')}</button>
        </>}
      </fieldset>
      {write.failure && <p role="alert">{t(write.failure)}</p>}
    </ManagementCommand>
  </>;
}

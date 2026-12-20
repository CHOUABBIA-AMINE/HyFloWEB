import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ManagementCommand, ManagementDetail, ManagementPage, ManagementRegister, ManagementToolbar, ManagementWorkspace } from '../../../shell/ManagementLayout';
import { Link, useOutletContext } from 'react-router';
import { FacilitySymbol } from '../../../features/facility-symbols/FacilitySymbol';
import type { Message, Translate } from '../../../shared/i18n/i18n';
import { IdentityApiError } from '../../../api/client/identityApi';
import type { WorkspaceContext } from '../../../shell/Shell';
import { companyPermissions, managementProfile, withQuery, type Decoder } from '../../organization/organizationApi';
import { useScopedRead } from '../../../shared/hooks/useScopedRead';
import * as api from './facilityManagementApi';

type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type Send = NonNullable<WorkspaceContext['commandWorkspace']>;
type Scope = { read: Read; send?: Send; company: string; t: Translate; language: WorkspaceContext['language']; stop: (message: Message) => void; writable: boolean; setWritePending: (pending: boolean) => void };
type Edit = { action: api.Action; association?: api.Association };
const labels: Record<api.Action, Message> = {
  create: 'orgCreate', profile: 'orgAmend', ownership: 'facOwnership', status: 'partyChange', parent: 'facParent',
  lifecycle: 'facLifecycle', location: 'facLocation', product: 'facLinkProduct', party: 'facLinkParty',
  'unlink-product': 'facUnlink', 'unlink-party': 'facUnlink',
};
const facilityKey = (row: api.Summary) => row.facilityId;
const lookupKey = (row: api.Lookup) => row.id;
const associationKey = (row: api.Association) => row.associationId;
const display = (ref: api.Lookup) => [ref.label, ref.code].filter(Boolean).join(' · ') || '#' + ref.id;
const profileDecode = (value: unknown) => managementProfile(value);

function useRows<T>(scope: Scope, url: string | undefined, decode: Decoder<T>, key: (row: T) => string, after: string,
  args: Record<string, string | undefined> = {}, revision = 0) {
  const parse = useCallback((raw: unknown) => api.page(raw, decode, key, after), [decode, key, after]);
  const state = useScopedRead(scope.read, scope.company + ':' + revision, url && api.scoped(url, scope.company, { ...args, afterId: after }), parse);
  const { stop } = scope;
  useLayoutEffect(() => { if (state.failure) stop(state.failure); }, [state.failure, stop]);
  return state.value;
}

function Pager({ after, next, move, t, disabled = false }: { after: string; next: string | null; move: (cursor: string) => void; t: Translate; disabled?: boolean }) {
  return <div className="org-actions">
    {after !== '0' && <button type="button" disabled={disabled} onClick={() => move('0')}>{t('orgFirst')}</button>}
    {next && <button type="button" disabled={disabled} onClick={() => move(next)}>{t('orgNext')}</button>}
  </div>;
}

export function FacilityManagement() {
  const { readWorkspace, commandWorkspace, language, t, profile, demoMode } = useOutletContext<WorkspaceContext>();
  const read = useMemo<Read | undefined>(() => !demoMode && readWorkspace ?
    ((path, signal) => readWorkspace(path, signal, language)) : undefined, [readWorkspace, language, demoMode]);
  const [revision, refresh] = useState(0);
  const [failure, setFailure] = useState<Message>();
  const [writePending, setWritePending] = useState(false);
  const stop = useCallback((note: Message) => setFailure(note), []);
  useLayoutEffect(() => { setFailure(undefined); setWritePending(false); }, [read, profile]);
  const actor = useScopedRead(read, 'facility-profile:' + revision, '/me/profile', profileDecode);
  return <ManagementPage area={t('management')} title={t('facFacilities')} className="facility-management management-enterprise" hint={t('facHint')}
    actions={<div className="org-actions"><Link to="/management/facility-symbols" aria-disabled={writePending} onClick={event => { if (writePending) event.preventDefault(); }}>{t('symbolManagement')}</Link><button disabled={writePending} onClick={() => { setFailure(undefined); refresh(v => v + 1); }}>{t('orgRefresh')}</button></div>}>
    {failure || actor.failure ? <p role="alert">{t((failure || actor.failure)!)}</p>
      : actor.value && read ? actor.value.userTypeCode === 'HUMAN'
        ? <Admission key={actor.value.userId + ':' + actor.value.companyId + ':' + language + ':' + revision}
          {...{ read, t, language, stop, setWritePending }} send={commandWorkspace} company={actor.value.companyId} />
        : <p role="alert">{t('orgHumanOnly')}</p>
      : actor.loading ? <p role="status">{t('workspaceReadLoading')}</p> : <p>{t('workspaceReadDenied')}</p>}
  </ManagementPage>;
}

function Admission({ company, ...props }: Omit<Scope, 'company' | 'writable'> & { company: number }) {
  const decode = useCallback((raw: unknown) => companyPermissions(raw, company), [company]);
  const state = useScopedRead(props.read, String(company), withQuery('/me/permissions', { companyId: company }), decode);
  if (state.failure || state.value && !state.value.includes(api.readPermission))
    return <p role="alert">{props.t(state.failure ?? 'workspaceReadDenied')}</p>;
  if (!state.value) return <p role="status">{props.t('workspaceReadLoading')}</p>;
  return <Directory {...props} company={String(company)} writable={Boolean(props.send && state.value.includes(api.managePermission))} />;
}

const tabs = ['facTab', 'facCategories', 'facTypes'] as const;
type Tab = typeof tabs[number];
type Ack = { facilityId: string; version: string; associationId: string | null; code?: string; action: api.Action };

function categoryText(ref: api.Lookup, t: Translate) {
  if (!ref.categoryId) return t('facUnclassified');
  return [ref.categoryLabel, ref.categoryCode].filter(Boolean).join(' · ') || '#' + ref.categoryId;
}

function Classification({ scope, tab }: { scope: Scope; tab: 'facCategories' | 'facTypes' }) {
  const { t, read, company, stop } = scope;
  const [after, move] = useState('0');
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
    api.scoped(api.root + '/lookups/facility-types', company, { afterId: after }), decode);
  useLayoutEffect(() => { if (state.failure) stop(state.failure); }, [state.failure, stop]);
  const page = state.value;
  return <section className="facility-catalog" aria-label={t(tab)}>
    <h3>{t(tab)}</h3>
    <p>{t(tab === 'facCategories' ? 'facCategoryScope' : 'facTypeScope')}</p>
    {!page ? <p role="status">{t('workspaceReadLoading')}</p> : <>
      {tab === 'facCategories' ? <>
        <ManagementRegister>{page.categories.map(type => <li key={type.categoryId!}>
          <strong>{categoryText(type, t)}</strong><span>#{type.categoryId}</span>
        </li>)}</ManagementRegister>
        {!page.categories.length && <p>{t('orgEmpty')}</p>}
        {page.items.some(type => !type.categoryId) && <p>{t('facUnclassified')}</p>}
      </> : <>
        <ManagementRegister>{page.items.map(type => <li key={type.id}>
          <strong><FacilitySymbol reference={type.graphicalSymbolRef} kind={type.markerKind}/>{display(type)}</strong>
          <span>#{type.id} · {categoryText(type, t)} · {t(type.station === true ? 'facStationYes' : type.station === false ? 'facStationNo' : 'facStationUnknown')}{type.markerKind ? ' · ' + type.markerKind : ''}</span>
        </li>)}</ManagementRegister>
        {!page.items.length && <p>{t('orgEmpty')}</p>}
      </>}
      <Pager {...{ after, move, t }} next={page.nextAfterId} />
    </>}
  </section>;
}

function Directory(scope: Scope) {
  const { read, company, t, stop, writable, language, setWritePending } = scope;
  const [search, setSearch] = useState('');
  const [after, move] = useState('0');
  const [childAfter, moveChild] = useState('0');
  const [selected, select] = useState<string>();
  const [section, open] = useState<api.Section>();
  const [tab, setTab] = useState<Tab>('facTab');
  const [revision, refresh] = useState(0);
  const [edit, setEdit] = useState<Edit>();
  const [ack, setAck] = useState<Ack>();
  const [conflict, setConflict] = useState(false);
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
  const list = useRows(scope, tab === 'facTab' ? api.root : undefined, api.summary, facilityKey, after, { search }, revision);
  const decode = useCallback((raw: unknown) => api.detail(raw, selected!), [selected]);
  const detail = useScopedRead(read, company + ':' + revision, tab === 'facTab' && selected ? api.scoped(api.path(selected), company) : undefined, decode);
  useLayoutEffect(() => { if (detail.failure) stop(detail.failure); }, [detail.failure, stop]);
  const row = detail.value;
  const decodeChild = useMemo(() => api.child(section ?? 'products', selected ?? ''), [section, selected]);
  const children = useRows(scope, row && section ? api.path(row.facilityId) + '/' + section : undefined,
    decodeChild, associationKey, childAfter, {}, revision);
  const matches = Boolean(ack && row && ack.facilityId === row.facilityId && BigInt(row.version) >= BigInt(ack.version) && (!ack.code || ack.code === row.code));
  const contradictoryChild = Boolean(ack?.action.startsWith('unlink-') && children?.items.some(item => item.associationId === ack.associationId));
  const saved = matches && (!ack?.associationId || Boolean(children && !contradictoryChild));
  useLayoutEffect(() => { if (ack && row && (!matches || contradictoryChild)) stop('orgCommandUnknown'); }, [ack, row, matches, contradictoryChild, stop]);
  useLayoutEffect(() => {
    if (focusPane.current === 'detail') inspector.current?.focus();
    else if (focusPane.current === 'register') master.current?.focus();
    focusPane.current = undefined;
  });
  function reset() {
    setEdit(undefined); setAck(undefined); setConflict(false); open(undefined); moveChild('0');
  }
  function navigate(id?: string, cursor = after) {
    if (busy) return;
    reset(); select(id); move(cursor); focusPane.current = id ? 'detail' : 'register';
  }
  function activate(next: Tab) {
    if (busy || next === tab) return;
    reset(); select(undefined); setTab(next);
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
    if (busy) return;
    setAck(undefined); setConflict(false); setEdit(next);
  }
  function done(result: Ack) {
    setEdit(undefined); select(result.facilityId); moveChild('0'); refresh(v => v + 1); setAck(result); setConflict(false);
    if (result.action === 'create') focusPane.current = 'detail';
  }
  function stale() { setEdit(undefined); setAck(undefined); setConflict(true); refresh(v => v + 1); }
  const form = writable && edit && (edit.action === 'create' || row) && <Editor key={edit.action + ':' + row?.version + ':' + edit.association?.associationId}
    {...{ scope, edit, row, done, stale }} setBusy={markBusy} close={() => { setEdit(undefined); focusPane.current = selected ? 'detail' : 'register'; }} />;
  const register = <>
    <ManagementToolbar title={t('facTab')} actions={writable && list && <button type="button" disabled={busy} onClick={() => {
      navigate(); begin({ action: 'create' }); focusPane.current = 'detail';
    }}>{t('orgCreate')}</button>}>
      <form className="org-actions facility-search" onSubmit={event => {
        event.preventDefault(); if (busy) return;
        navigate(undefined, '0'); setSearch(String(new FormData(event.currentTarget).get('search')).trim());
      }}>
        <label>{t('orgSearch')}<input name="search" defaultValue={search} maxLength={160} disabled={busy} /></label>
        <button disabled={busy}>{t('orgSearch')}</button>
      </form>
    </ManagementToolbar>
    {list ? <>
      <ManagementRegister className="facility-register">{list.items.map(item => <li key={item.facilityId}>
        <button type="button" disabled={busy} aria-pressed={item.facilityId === selected} onClick={() => navigate(item.facilityId)}>{item.code} · {item.name}</button>
        <span><FacilitySymbol reference={item.facilityType.graphicalSymbolRef} kind={item.facilityType.markerKind}/>{display(item.facilityType)} · {display(item.assetStatus)}</span>
      </li>)}</ManagementRegister>
      {!list.items.length && <p>{t('orgEmpty')}</p>}
      <Pager {...{ after, t }} disabled={busy} next={list.nextAfterId} move={cursor => navigate(undefined, cursor)} />
    </> : <p role="status">{t('workspaceReadLoading')}</p>}
  </>;
  const content = <>
    {(selected || edit?.action === 'create') && <button type="button" disabled={busy} onClick={() => navigate()}>{t('facBack')}</button>}
    {conflict && <p role="alert">{t('facConflict')}</p>}
    {!selected ? (edit?.action === 'create' ? form : <p>{t('orgSelectRecord')}</p>) : row ? <>
      {saved && <p role="status">{t('orgSaved')}</p>}
      {saved && ack?.associationId && ack.action !== 'unlink-product' && ack.action !== 'unlink-party' &&
        !children?.items.some(item => item.associationId === ack.associationId) && <p>{t('facLinkPage')}</p>}
      {ack && !saved && <p role="status">{t('workspaceReadLoading')}</p>}
      <ManagementDetail as="article">
        <h2><FacilitySymbol reference={row.facilityType.graphicalSymbolRef} kind={row.facilityType.markerKind}/>{row.code} · {row.name}</h2>
        <dl className="org-values">
          {([
            ['orgId', row.facilityId], ['facVersion', row.version], ['facType', display(row.facilityType)],
            ['facCategory', categoryText(row.facilityType, t)],
            ['orgStatus', display(row.assetStatus)], ['assetNominalCapacity', row.nominalCapacity && [row.nominalCapacity, row.capacityUnitCode].filter(Boolean).join(' ')],
            ['facOwner', row.ownerLabel ?? '#' + row.ownerOrganizationUnitId],
            ['facManager', row.managerOrganizationUnitId && (row.managerLabel ?? '#' + row.managerOrganizationUnitId)],
            ['facSupplier', row.supplierPartyId && (row.supplierLabel ?? '#' + row.supplierPartyId)],
            ['orgParent', row.parentFacilityId && (row.parentLabel ?? '#' + row.parentFacilityId)],
            ['facInstalled', row.installationDate], ['facCommissioned', row.commissioningDate],
            ['facDecommissioned', row.decommissioningDate], ['facRetired', row.retirementDate],
            ['companyLocation', row.locationId], ['facLatitude', row.location?.latitudeDeg], ['facLongitude', row.location?.longitudeDeg],
            ['elevationAxis', row.location?.elevationM], ['partyLocality', row.location?.localityId],
          ] as [Message, string | number | null | undefined][]).map(([label, value]) =>
            <div key={label}><dt>{t(label)}</dt><dd>{value ?? '—'}</dd></div>)}
        </dl>
        {writable && <div className="org-actions">{(['profile', 'ownership', 'status', 'parent', 'lifecycle', 'location'] as const).map(action =>
          <button type="button" key={action} disabled={busy || Boolean(ack && !saved)} onClick={() => { open(undefined); moveChild('0'); begin({ action }); }}>{t(labels[action])}</button>)}</div>}
      </ManagementDetail>
      {!section && form}
      <div className="org-actions">{(['products', 'parties'] as const).map(child =>
        <button type="button" key={child} disabled={busy || Boolean(ack && !saved)} aria-pressed={section === child} onClick={() => {
          reset(); open(child);
        }}>{t(child === 'products' ? 'mapProducts' : 'partyParties')}</button>)}</div>
      {section && <Children {...{ scope, section, form }} after={childAfter} result={children}
        blocked={busy || Boolean(ack && !saved)} move={cursor => { setEdit(undefined); setAck(undefined); moveChild(cursor); }} edit={begin} />}
    </> : <p role="status">{t('workspaceReadLoading')}</p>}
  </>;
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

function Children({ scope, section, after, result, move, edit, form, blocked }: {
  scope: Scope; section: api.Section; after: string;
  result?: { items: api.Association[]; nextAfterId: string | null };
  move: (cursor: string) => void; edit: (value: Edit) => void; form: React.ReactNode; blocked: boolean;
}) {
  const { t, writable } = scope;
  if (!result) return <p role="status">{t('workspaceReadLoading')}</p>;
  const action = section === 'products' ? 'product' : 'party';
  return <section aria-label={t(section === 'products' ? 'mapProducts' : 'partyParties')}>
    {writable && <button type="button" disabled={blocked} onClick={() => edit({ action })}>{t(labels[action])}</button>}
    {form}
    <ManagementRegister className="facility-children">{result.items.map(item => <li key={item.associationId}>
      <span>{'product' in item ? display(item.product) : display(item.party) + ' · ' + display(item.partyRole)}</span>
      {writable && <button type="button" disabled={blocked} onClick={() => edit({ action: 'product' in item ? 'unlink-product' : 'unlink-party', association: item })}>{t('facUnlink')}</button>}
    </li>)}</ManagementRegister>
    {!result.items.length && <p>{t('orgEmpty')}</p>}
    <Pager {...{ after, move, t }} disabled={blocked} next={result.nextAfterId} />
  </section>;
}

type Option = { id: string; label: string };
function Choice({ scope, catalog, name, label, optional = false, initial, country, exclude, change }: {
  scope: Scope; catalog: api.Catalog | 'facilities'; name: string; label: Message; optional?: boolean;
  initial?: Option; country?: string; exclude?: string; change?: (value?: string) => void;
}) {
  const { t } = scope;
  const [after, move] = useState('0');
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState(initial);
  const searchable = ['facilities', 'owners', 'parties'].includes(catalog);
  const decode = useMemo<Decoder<Option>>(() => raw => {
    if (catalog === 'facilities') {
      const row = api.summary(raw);
      return { id: row.facilityId, label: row.code + ' · ' + row.name };
    }
    const row = api.lookup(raw);
    if (row.active === false || !row.code || !row.label || (catalog === 'localities' && country && row.countryId !== country))
      throw new Error('Invalid facility lookup');
    return { id: row.id, label: display(row) };
  }, [catalog, country]);
  const key = useCallback((row: Option) => row.id, []);
  const data = useRows(scope, catalog === 'facilities' ? api.root : api.root + '/lookups/' + catalog, decode, key, after,
    { search: searchable ? search : undefined, countryId: country });
  const options = data?.items.filter(item => item.id !== exclude) ?? [];
  return <fieldset className="org-selector">
    <legend>{t(label)}</legend>
    {searchable && <label>{t('orgSearch')}<input type="search" maxLength={160} onChange={event => { setSearch(event.target.value.trim()); move('0'); }} /></label>}
    <label>{t(label)}<select name={name} required={!optional} value={chosen?.id ?? ''} onChange={event => {
      const option = options.find(item => item.id === event.target.value);
      setChosen(option); change?.(option?.id);
    }}>
      <option value="" disabled={!optional}>{t('orgChoose')}</option>
      {chosen && !options.some(item => item.id === chosen.id) && <option value={chosen.id}>{chosen.label}</option>}
      {options.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></label>
    {data ? <Pager {...{ after, move, t }} next={data.nextAfterId} /> : <span aria-busy="true" role="status">{t('workspaceReadLoading')}</span>}
  </fieldset>;
}
const recorded = (id?: string | null, label?: string | null): Option | undefined => id ? { id, label: label ?? '#' + id } : undefined;
function Editor({ scope, edit, row, close, done, stale, setBusy: setWorkspaceBusy }: {
  scope: Scope; edit: Edit; row?: api.Detail; close: () => void; done: (result: Ack) => void; stale: () => void; setBusy: (busy: boolean) => void;
}) {
  const { t, send, read, company, language, stop } = scope;
  const { action, association } = edit;
  const [mode, setMode] = useState('REPLACE');
  const [source, setSource] = useState<string>();
  const [country, setCountry] = useState<string>();
  const [countryChanged, markCountryChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Message>();
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  const decodeSource = useCallback((raw: unknown) => api.detail(raw, source!), [source]);
  const point = useScopedRead(read, company, mode === 'ASSIGN' && source ? api.scoped(api.path(source), company) : undefined, decodeSource);
  useLayoutEffect(() => { if (point.failure) stop(point.failure); }, [point.failure, stop]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !send || event.currentTarget.querySelector('[aria-busy="true"]')) return;
    let command;
    try { command = api.command(action, new FormData(event.currentTarget), company, row, association, point.value); }
    catch { setError('orgInvalid'); return; }
    const controller = new AbortController();
    pending.current = controller; setBusy(true); setWorkspaceBusy(true); setError(undefined);
    try {
      const raw = await send(command, controller.signal, language);
      if (!controller.signal.aborted) {
        const result = api.acknowledge(raw, action, row, association);
        const code = action === 'create' ? (command.body as { code: string }).code.toUpperCase() : undefined;
        done({ ...result, code, action });
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      const status = err instanceof IdentityApiError ? err.status : 0;
      if (status === 400) setError('orgInvalid');
      else if (status === 409) stale();
      else stop(status === 401 ? 'orgCommandSession' : status === 403 ? 'workspaceReadDenied' : status === 503 ? 'partyUnavailable' : 'orgCommandUnknown');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) { setBusy(false); setWorkspaceBusy(false); }
    }
  }
  const field = (name: string, label: Message, value?: string | number | null, required = false, maxLength = 160, type = 'text') =>
    <label>{t(label)}<input {...{ name, required, maxLength, type }} defaultValue={value ?? ''} /></label>;
  const choice = (catalog: api.Catalog | 'facilities', name: string, label: Message, initial?: Option, optional = false, exclude?: string) =>
    <Choice {...{ scope, catalog, name, label, initial, optional, exclude }} />;
  const profile = action === 'create' || action === 'profile';
  return <ManagementCommand aria-label={t(labels[action])} onSubmit={submit} autoComplete="off">
    <fieldset disabled={busy} className="org-fields">
      <legend>{t(labels[action])}{row && ' · ' + row.code + ' · #' + row.facilityId + ' · ' + t('facVersion') + ' ' + row.version}{association && ' · #' + association.associationId}</legend>
      {action === 'create' && field('code', 'orgCode', null, true, 64)}
      {profile && <>
        {field('name', 'facName', row?.name, true)}
        {field('nominalCapacity', 'assetNominalCapacity', row?.nominalCapacity, false, 20)}
        {(action === 'create' || row?.capacityUnitCode) && <p>{action === 'create' ? api.capacityUnitCode : row?.capacityUnitCode}</p>}
        {field('installationDate', 'facInstalled', row?.installationDate, false, 10, 'date')}
        {field('commissioningDate', 'facCommissioned', row?.commissioningDate, false, 10, 'date')}
        {choice('owners', 'managerOrganizationUnitId', 'facManager', recorded(row?.managerOrganizationUnitId, row?.managerLabel), true)}
        {choice('parties', 'supplierPartyId', 'facSupplier', recorded(row?.supplierPartyId, row?.supplierLabel), true)}
        {choice('facility-types', 'facilityTypeId', 'facType', row && recorded(row.facilityType.id, display(row.facilityType)))}
      </>}
      {(action === 'create' || action === 'ownership') && choice('owners', 'ownerOrganizationUnitId', 'facOwner', recorded(row?.ownerOrganizationUnitId, row?.ownerLabel))}
      {(action === 'create' || action === 'status') && choice('asset-statuses', 'assetStatusId', 'orgStatus', row && recorded(row.assetStatus.id, display(row.assetStatus)))}
      {(action === 'create' || action === 'parent') && choice('facilities', 'parentFacilityId', 'orgParent', recorded(row?.parentFacilityId, row?.parentLabel), true, row?.facilityId)}
      {action === 'lifecycle' && <>
        {field('decommissioningDate', 'facDecommissioned', row?.decommissioningDate, false, 10, 'date')}
        {field('retirementDate', 'facRetired', row?.retirementDate, false, 10, 'date')}
      </>}
      {action === 'location' && <>
        <label>{t('facLocationMode')}<select name="mode" value={mode} onChange={event => { setMode(event.target.value); setSource(undefined); setCountry(undefined); markCountryChanged(true); }}>
          <option value="REPLACE">{t('facReplace')}</option><option value="ASSIGN">{t('facAssign')}</option><option value="CLEAR">{t('facClear')}</option>
        </select></label>
        {mode === 'ASSIGN' && <>
          <Choice scope={scope} catalog="facilities" name="sourceFacilityId" label="facSource" change={setSource} exclude={row?.facilityId} />
          {point.loading && <span aria-busy="true">{t('workspaceReadLoading')}</span>}
          {point.value && <p>{t('companyLocation')}: {point.value.locationId ?? '—'} · {point.value.location?.latitudeDeg ?? '—'}, {point.value.location?.longitudeDeg ?? '—'}</p>}
        </>}
        {mode === 'REPLACE' && <>
          {field('nameAr', 'orgNameAr', row?.location?.nameAr, false, 120)}
          {field('nameFr', 'orgNameFr', row?.location?.nameFr, false, 120)}
          {field('nameEn', 'orgNameEn', row?.location?.nameEn, false, 120)}
          {field('latitudeDeg', 'facLatitude', row?.location?.latitudeDeg, true)}
          {field('longitudeDeg', 'facLongitude', row?.location?.longitudeDeg, true)}
          {field('elevationM', 'elevationAxis', row?.location?.elevationM)}
          <Choice scope={scope} catalog="countries" name="countryId" label="partyCountry" optional change={next => { if (next !== country) { setCountry(next); markCountryChanged(true); } }} />
          <Choice key={country ?? 'all'} scope={scope} catalog="localities" name="localityId" label="partyLocality" optional country={country}
            initial={countryChanged ? undefined : recorded(row?.location?.localityId)} />
          <p>{t('facCopyPoint')}</p>
        </>}
      </>}
      {action === 'product' && choice('products', 'productId', 'product')}
      {action === 'party' && <>
        {choice('parties', 'partyId', 'partyParties')}
        {choice('party-roles', 'partyRoleId', 'partyRole')}
      </>}
      {association && <p>{'product' in association ? display(association.product) : display(association.party) + ' · ' + display(association.partyRole)}</p>}
      {field('reason', 'orgReason', null, true, 255)}
      <label><input type="checkbox" required />{t('partyConfirm')}</label>
      <div className="org-actions"><button disabled={action === 'location' && mode === 'ASSIGN' && !point.value?.locationId}>{t('orgSubmit')}</button>
        <button type="button" onClick={close}>{t('orgCancel')}</button></div>
    </fieldset>
    {error && <p role="alert">{t(error)}</p>}
  </ManagementCommand>;
}

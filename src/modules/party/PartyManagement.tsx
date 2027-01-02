import { PageSizeSelector, usePageSize, sizedPath, type PageSizeControl } from '../../components/register/PageSizeSelector';
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ManagementCommand, ManagementDetail, ManagementPage, ManagementRegister, ManagementToolbar, ManagementWorkspace } from '../../shell/ManagementLayout';
import { useOutletContext } from 'react-router';
import type { Message, Translate } from '../../shared/i18n/i18n';
import { IdentityApiError } from '../../api/client/identityApi';
import type { WorkspaceContext } from '../../shell/Shell';
import { page, selected, withQuery, type Decoder } from '../organization/organizationApi';
import * as api from './partyManagementApi';
import { useScopedRead } from '../../shared/hooks/useScopedRead';

type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type Scope = { read: Read; t: Translate; stop: (message: Message) => void };
type Edit = { action: api.Action; item?: api.Child };
const sections: Record<api.Section, Message> = {
  addresses: 'partyAddresses', 'contact-points': 'partyContacts', 'role-assignments': 'partyRoles',
};
const today = () => new Date().toISOString().slice(0, 10);

function useRows<T extends { id: number }>(scope: Scope, url: string | undefined, decode: Decoder<T>, after: number, search?: string, countryId?: number, version = 0, limit = 100) {
  const parse = useCallback((raw: unknown) => page(raw, decode, after), [decode, after]);
  const state = useScopedRead(scope.read, 'parties-' + version, url && sizedPath(withQuery(url, { afterId: after, search, countryId }), limit), parse);
  const { stop } = scope;
  useLayoutEffect(() => { if (state.failure) stop(state.failure); }, [state.failure, stop]);
  return state.value;
}

function Pager({ after, next, move, t, paging }: {
  paging: PageSizeControl; after: number; next: number | null; move: (after: number) => void; t: Translate;
}) {
  return <div className="org-actions">
    <PageSizeSelector {...paging} t={t} />
    {after > 0 && <button type="button" onClick={() => move(0)}>{t('orgFirst')}</button>}
    {next && <button type="button" onClick={() => move(next)}>{t('orgNext')}</button>}
  </div>;
}

export function PartyManagement() {
  const { readWorkspace, language, t, profile } = useOutletContext<WorkspaceContext>();
  const read = useMemo<Read | undefined>(() => readWorkspace &&
    ((path, signal) => readWorkspace(path, signal, language)), [readWorkspace, language]);
  const [context, setContext] = useState({ read, version: 0 });
  const [failure, stop] = useState<Message>();
  // Reset the directory before a new session or locale can render the old draft.
  if (context.read !== read) {
    setContext({ read, version: context.version + 1 });
    stop(undefined);
  }
  return <ManagementPage area={t('management')} title={t('partyParties')} className="parties management-enterprise" hint={t('partyHint')}
    actions={<button onClick={() => { stop(undefined); setContext({ read, version: context.version + 1 }); }}>{t('orgRefresh')}</button>}>
    {failure ? <p role="alert">{t(failure)}</p> : read &&
      <Directory key={JSON.stringify([profile?.username, language, context.version])} {...{ read, t, stop }} />}
  </ManagementPage>;
}

const tabs = ['partyTab', 'partyContacts', 'partyRoleTab'] as const;
type Tab = typeof tabs[number];

function Directory(scope: Scope) {
  const { read, t, stop } = scope;
  const { language } = useOutletContext<WorkspaceContext>();
  const [search, setSearch] = useState('');
  const [after, setAfter] = useState(0);
  const paging = usePageSize();
  const [id, select] = useState<number>();
  const [tab, setTab] = useState<Tab>('partyTab');
  const [addresses, showAddresses] = useState(false);
  const [childAfter, setChildAfter] = useState(0);
  const [version, refresh] = useState(0);
  const [edit, setEdit] = useState<Edit>();
  const [saved, setSaved] = useState(false);
  const tabId = useId();
  const tabList = useRef<HTMLDivElement>(null);
  const master = useRef<HTMLElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const focusPane = useRef<'register' | 'detail' | undefined>(undefined);
  const [focusedTab, setFocusedTab] = useState<number>();
  const activeIndex = tabs.indexOf(tab);
  const decode = useMemo(() => id ? selected(api.party, id) : api.party, [id]);
  const list = useRows(scope, api.root, api.party, after, search, undefined, version, paging.size);
  const detail = useScopedRead(read, 'party-' + version, id ? api.path(id) : undefined, decode);
  const party = detail.value;
  const section: api.Section | undefined = tab === 'partyContacts' ? 'contact-points'
    : tab === 'partyRoleTab' ? 'role-assignments' : addresses ? 'addresses' : undefined;
  useLayoutEffect(() => { if (detail.failure) stop(detail.failure); }, [detail.failure, stop]);
  useLayoutEffect(() => {
    if (focusPane.current === 'detail') inspector.current?.focus();
    else if (focusPane.current === 'register') master.current?.focus();
    focusPane.current = undefined;
  });

  function resetDetail() {
    setSaved(false);
    setEdit(undefined);
    setChildAfter(0);
    showAddresses(false);
  }
  function navigate(target?: number, cursor = after) {
    resetDetail();
    select(target);
    setAfter(cursor);
    focusPane.current = target ? 'detail' : 'register';
  }
  function activate(next: Tab) {
    if (tab === next) return;
    resetDetail();
    setTab(next);
  }
  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step = language === 'ar' ? -1 : 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : event.key === 'ArrowRight' ? (index + step + tabs.length) % tabs.length
      : event.key === 'ArrowLeft' ? (index - step + tabs.length) % tabs.length : undefined;
    if (next === undefined) return;
    event.preventDefault();
    tabList.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  function begin(next: Edit) {
    setSaved(false);
    setEdit(next);
    if (next.action === 'amend' || next.action === 'status') showAddresses(false);
  }
  function done(target: number) {
    select(target);
    setEdit(undefined);
    if (!edit?.item) setChildAfter(0);
    refresh(v => v + 1);
    setSaved(true);
    if (edit?.action === 'create') focusPane.current = 'detail';
  }
  const form = edit && <Editor key={edit.action + ':' + edit.item?.id} {...{ scope, edit, party, done }}
    close={() => { setEdit(undefined); focusPane.current = id ? 'detail' : 'register'; }} />;
  const register = <>
    <ManagementToolbar title={t('partyTab')} actions={tab === 'partyTab' && list &&
      <button type="button" onClick={() => {
        navigate();
        setEdit({ action: 'create' });
        focusPane.current = 'detail';
      }}>{t('orgCreate')}</button>}>
      <form className="org-actions party-search" onSubmit={event => {
        event.preventDefault();
        const prefix = String(new FormData(event.currentTarget).get('search')).trim();
        navigate(undefined, 0);
        setSearch(prefix);
      }}>
        <label>{t('orgSearch')}<input name="search" defaultValue={search} maxLength={120} /></label>
        <button>{t('orgSearch')}</button>
      </form>
    </ManagementToolbar>
    {!list ? <p role="status">{t('workspaceReadLoading')}</p> : <>
      <ManagementRegister className="party-register">{list.items.map(row => <li key={row.id}>
        <button type="button" aria-pressed={row.id === id} onClick={() => navigate(row.id)}>{row.code} · {row.legalName}</button>
        <span>{row.partyTypeLabel} · {row.partyStatusLabel}</span>
      </li>)}</ManagementRegister>
      {!list.items.length && <p>{t('orgEmpty')}</p>}
      <Pager paging={{size:paging.size,resize:size=>{navigate(undefined,0); paging.resize(size);}}} {...{ after, t }} next={list.nextAfterId} move={cursor => navigate(undefined, cursor)} />
    </>}
  </>;
  const childEdit = edit && (edit.action === section || (section === 'role-assignments' && edit.action === 'end'));
  const content = <>
    {(id || edit?.action === 'create') && <button type="button" onClick={() => navigate()}>{t('partyBack')}</button>}
    {!id ? (edit?.action === 'create' ? form : <p>{t('orgSelectRecord')}</p>)
      : !party ? <p role="status">{t('workspaceReadLoading')}</p> : <>
      {saved && !section && <p role="status">{t('orgSaved')}</p>}
      <ManagementDetail as="article">
        <h2>{party.code} · {party.legalName}</h2>
        <dl className="org-values">
          {([['orgId', party.id], ['partyType', party.partyTypeLabel + ' · ' + party.partyTypeCode],
            ['orgStatus', party.partyStatusLabel + ' · ' + party.partyStatusCode],
            ...(tab === 'partyTab' ? [
              ['partyTrade', party.tradeName], ['partyShort', party.shortName], ['partyRegistration', party.registrationNumber],
              ['partyTax', party.taxIdentifier], ['partyCountry', party.countryId && '#' + party.countryId],
            ] as const : [])] as const).map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{value ?? '—'}</dd></div>)}
        </dl>
        {tab === 'partyTab' && <div className="org-actions">
          <button type="button" onClick={() => begin({ action: 'amend' })}>{t('orgAmend')}</button>
          <button type="button" onClick={() => begin({ action: 'status' })}>{t('partyChange')}</button>
          <button type="button" aria-expanded={addresses} onClick={() => {
            resetDetail();
            showAddresses(!addresses);
          }}>{t('partyAddresses')}</button>
        </div>}
      </ManagementDetail>
      {edit && !childEdit && form}
      {section && <Children key={id + ':' + section + ':' + version} {...{ scope, section, id }}
        after={childAfter} saved={saved} form={childEdit ? form : undefined}
        move={cursor => { setChildAfter(cursor); setSaved(false); setEdit(undefined); }} edit={begin} />}
    </>}
  </>;
  return <>
    <div className="party-tabs" role="tablist" aria-label={t('partyParties')} ref={tabList}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedTab(undefined); }}>
      {tabs.map((key, index) => <button type="button" key={key} role="tab" id={tabId + '-' + key}
        aria-controls={tabId + '-panel-' + key} aria-selected={index === activeIndex}
        tabIndex={index === (focusedTab ?? activeIndex) ? 0 : -1}
        onFocus={() => setFocusedTab(index)} onKeyDown={event => moveTab(event, index)}
        onClick={() => activate(key)}>{t(key)}</button>)}
    </div>
    {tabs.map(key => <section key={key} role="tabpanel" id={tabId + '-panel-' + key}
      aria-labelledby={tabId + '-' + key} hidden={key !== tab} tabIndex={0}>
      {key === tab && <div className="party-workspace" data-party-selected={Boolean(id || edit?.action === 'create')}>
        <ManagementWorkspace registerLabel={t('partyTab')} detailLabel={t('partyDetails')}
          registerRef={master} detailRef={inspector} register={register} detail={content} />
      </div>}
    </section>)}
  </>;
}

function Children({ scope, section, id, after, move, edit, form, saved }: {
  scope: Scope; section: api.Section; id: number; after: number; move: (cursor: number) => void;
  edit: (value: Edit) => void; form: React.ReactNode; saved: boolean;
}) {
  const { t } = scope;
  const decode = useMemo(() => api.child(section, id), [section, id]);
  const paging = usePageSize();
  const result = useRows(scope, api.path(id) + '/' + section, decode, after, undefined, undefined, 0, paging.size);
  if (!result) return <p role="status">{t('workspaceReadLoading')}</p>;
  return <section aria-label={t(sections[section])}>
    <h3>{t(sections[section])}</h3>
    {saved && <p role="status">{t('orgSaved')}</p>}
    <button type="button" onClick={() => edit({ action: section })}>{t('orgCreate')}</button>
    {form}
    <ManagementRegister className="party-children">{result.items.map(item => <li key={item.id}>
      {'validFrom' in item ? <>
        <span><strong>{item.partyRoleLabel} · {item.partyRoleCode}</strong><br />
          [{item.validFrom}, {item.validTo ?? '∞'}) · UTC{!item.validTo && ' · ' + t('partyOpenInterval')}</span>
        {(!item.validTo || item.validTo > today()) && <button onClick={() => edit({ action: 'end', item })}>{t('partyEnd')}</button>}
      </> : <>
        {'address' in item ? <span>{item.address} {item.postalCode} {item.primaryAddress && t('partyPrimary')}
          {item.countryId && ' · ' + t('partyCountry') + ' #' + item.countryId}
          {item.localityId && ' · ' + t('partyLocality') + ' #' + item.localityId}</span>
          : <span>{item.contactTypeCode} · {item.value} {item.primaryContact && t('partyPrimary')}</span>}
        <button onClick={() => edit({ action: section, item })}>{t('orgAmend')}</button>
      </>}
    </li>)}</ManagementRegister>
    {!result.items.length && <p>{t('orgEmpty')}</p>}
    <Pager paging={{size:paging.size,resize:size=>{paging.resize(size);move(0);}}} {...{ after, move, t }} next={result.nextAfterId} />
  </section>;
}

function Choice({ scope, catalog, name, label, initial, recorded, exclude, country, change }: {
  scope: Scope; catalog: api.Catalog; name: string; label: Message; initial?: number | null; recorded?: string;
  exclude?: number; country?: number; change?: (id?: number) => void;
}) {
  const { t } = scope;
  const [after, move] = useState(0);
  const paging = usePageSize();
  const [value, set] = useState(initial ?? undefined);
  const [chosen, keep] = useState<api.Entry>();
  const decode = useCallback((raw: unknown) => {
    const entry = api.lookup(raw);
    if (!entry.active || (catalog === 'localities' ? !entry.countryId || (country && entry.countryId !== country) : entry.countryId !== null))
      throw new Error('Invalid catalog entry');
    return entry;
  }, [catalog, country]);
  const url = api.root + '/lookups/' + catalog;
  const data = useRows(scope, url, decode, after, undefined, country, 0, paging.size);
  const optional = catalog === 'countries' || catalog === 'localities';
  const choices = data?.items.filter(row => row.id !== exclude) ?? [];
  return <div>
    <label>{t(label)}
      <select name={name} required={!optional} value={value ?? ''} onChange={event => {
        const row = choices.find(option => option.id === Number(event.target.value));
        set(row?.id);
        keep(row);
        change?.(row?.id);
      }}>
        <option value="" disabled={!optional}>{t('orgChoose')}</option>
        {value && !choices.some(row => row.id === value) &&
          <option value={value}>{chosen?.label ?? recorded ?? t('partyRecorded') + ' #' + value}</option>}
        {choices.map(row => <option key={row.id} value={row.id}>{row.label} · {row.code}</option>)}
      </select>
    </label>
    {data ? <Pager paging={{size:paging.size,resize:size=>{paging.resize(size);move(0);}}} {...{ after, move, t }} next={data.nextAfterId} />
      : <span aria-busy="true" role="status">{t('workspaceReadLoading')}</span>}
  </div>;
}

function Editor({ scope, edit, party, done, close }: {
  scope: Scope; edit: Edit; party?: api.Party; done: (id: number) => void; close: () => void;
}) {
  const { commandWorkspace, language } = useOutletContext<WorkspaceContext>();
  const { t, stop } = scope;
  const { action, item } = edit;
  const profile = action === 'create' || action === 'amend';
  const address = item && 'address' in item ? item : undefined;
  const contact = item && 'value' in item ? item : undefined;
  const original = profile ? party?.countryId : address?.countryId;
  const [country, change] = useState(original ?? undefined);
  const [locality, setLocality] = useState(address?.localityId ?? undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Message>();
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !commandWorkspace || event.currentTarget.querySelector('[aria-busy="true"]')) return;
    let request;
    try { request = api.command(action, new FormData(event.currentTarget), party, item); }
    catch { setError('orgInvalid'); return; }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const raw = await commandWorkspace(request, controller.signal, language);
      if (controller.signal.aborted) return;
      if (profile || action === 'status') {
        const result = party ? selected(api.party, party.id)(raw) : api.party(raw);
        const expected = request.body as { code?: string; partyStatusId?: number; partyTypeId?: number };
        if (result.code !== (party?.code ?? expected.code?.toUpperCase()) ||
            result.partyStatusId !== (expected.partyStatusId ?? party?.partyStatusId) ||
            result.partyTypeId !== (expected.partyTypeId ?? party?.partyTypeId)) throw new Error();
        done(result.id);
      } else if (party) {
        const decode = api.child(action === 'end' ? 'role-assignments' : action, party.id);
        if (item) selected(decode, item.id)(raw);
        else decode(raw);
        done(party.id);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      const status = err instanceof IdentityApiError ? err.status : 0;
      if (status === 400 || status === 409) {
        setError(status === 400 ? 'orgInvalid' : 'orgConflict');
        pending.current = null;
        setBusy(false);
      } else stop(status === 401 ? 'orgCommandSession' : status === 403 ? 'workspaceReadDenied'
        : status === 503 ? 'partyUnavailable' : 'orgCommandUnknown');
    }
  }
  const title = action === 'end' ? 'partyEnd' : action === 'status' ? 'partyChange'
    : action === 'amend' || item ? 'orgAmend' : 'orgCreate';
  const field = (name: string, label: Message, value?: string | null, required = false, max = 160, pattern?: string) =>
    <label>{t(label)}<input {...{ name, required, pattern }} maxLength={max} defaultValue={value ?? ''} /></label>;
  const code = '[a-zA-Z][a-zA-Z0-9_.\\-]{0,63}';
  return <ManagementCommand aria-label={t(title)} onSubmit={submit} autoComplete="off">
    <fieldset disabled={busy} className="org-fields">
      <legend>{t(title)} {party && party.code + ' · #' + party.id} {item && ' / #' + item.id}</legend>
      {action === 'create' && field('code', 'orgCode', null, true, 64, code)}
      {profile && <>
        {field('legalName', 'partyLegal', party?.legalName, true)}
        {field('tradeName', 'partyTrade', party?.tradeName)}
        {field('shortName', 'partyShort', party?.shortName)}
        {field('registrationNumber', 'partyRegistration', party?.registrationNumber)}
        {field('taxIdentifier', 'partyTax', party?.taxIdentifier)}
        <Choice scope={scope} catalog="party-types" name="partyTypeId" label="partyType"
          initial={party?.partyTypeId} recorded={party?.partyTypeLabel} />
      </>}
      {(action === 'create' || action === 'status') && <Choice scope={scope} catalog="party-statuses"
        name="partyStatusId" label="orgStatus" exclude={party?.partyStatusId} />}
      {(profile || action === 'addresses') && <Choice scope={scope} initial={original} change={next => {
        if (next !== country) { change(next); setLocality(undefined); }
      }}
        catalog="countries" name="countryId" label="partyCountry" />}
      {action === 'addresses' && <>
        {field('address', 'partyAddress', address?.address, true, 1000)}
        {field('postalCode', 'partyPostal', address?.postalCode, false, 64, '[0-9]+|' + code)}
        <Choice key={country ?? 'all'} {...{ scope, country }} catalog="localities" name="localityId" label="partyLocality"
          initial={locality} change={setLocality} />
        <label><input type="checkbox" name="primaryAddress" defaultChecked={address?.primaryAddress} />{t('partyPrimary')}</label>
      </>}
      {action === 'contact-points' && <>
        {field('contactTypeCode', 'partyContactType', contact?.contactTypeCode, true, 64, code)}
        {field('value', 'partyValue', contact?.value, true, 254)}
        <label><input type="checkbox" name="primaryContact" defaultChecked={contact?.primaryContact} />{t('partyPrimary')}</label>
      </>}
      {action === 'role-assignments' && <>
        <Choice scope={scope} catalog="party-roles" name="partyRoleId" label="partyRole" />
        <label>{t('orgFrom')}<input type="date" name="validFrom" min={today()} required /></label>
      </>}
      {(action === 'role-assignments' || action === 'end') && <>
        <label>{t('orgUntil')}<input type="date" name="validTo" min={today()} required={action === 'end'} /></label>
        <p>{t('orgUtc')}</p>
      </>}
      {field('reason', 'orgReason', null, true, 255)}
      <label><input type="checkbox" required />{t('partyConfirm')}</label>
      <div className="org-actions"><button>{t('orgSubmit')}</button><button type="button" onClick={close}>{t('orgCancel')}</button></div>
    </fieldset>
    {error && <p role="alert">{t(error)}</p>}
  </ManagementCommand>;
}

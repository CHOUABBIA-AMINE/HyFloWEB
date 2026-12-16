import { useCallback, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ManagementCommand, ManagementDetail, ManagementPage, ManagementRegister } from './ManagementLayout';
import { Link, useOutletContext } from 'react-router';
import { FacilitySymbol } from './FacilitySymbol';
import type { Message, Translate } from './i18n';
import { IdentityApiError } from './identityApi';
import type { WorkspaceContext } from './Shell';
import { companyPermissions, managementProfile, withQuery, type Decoder } from './organizationApi';
import { useScopedRead } from './useScopedRead';
import * as api from './facilityManagementApi';

type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type Send = NonNullable<WorkspaceContext['commandWorkspace']>;
type Scope = { read: Read; send?: Send; company: string; t: Translate; language: WorkspaceContext['language']; stop: (message: Message) => void; writable: boolean };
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

function Pager({ after, next, move, t }: { after: string; next: string | null; move: (cursor: string) => void; t: Translate }) {
  return <div className="org-actions">
    {after !== '0' && <button type="button" onClick={() => move('0')}>{t('orgFirst')}</button>}
    {next && <button type="button" onClick={() => move(next)}>{t('orgNext')}</button>}
  </div>;
}

export function FacilityManagement() {
  const { readWorkspace, commandWorkspace, language, t, profile, demoMode } = useOutletContext<WorkspaceContext>();
  const read = useMemo<Read | undefined>(() => !demoMode && readWorkspace ?
    ((path, signal) => readWorkspace(path, signal, language)) : undefined, [readWorkspace, language, demoMode]);
  const [revision, refresh] = useState(0);
  const [failure, setFailure] = useState<Message>();
  const stop = useCallback((note: Message) => setFailure(note), []);
  useLayoutEffect(() => { setFailure(undefined); }, [read, profile]);
  const actor = useScopedRead(read, 'facility-profile:' + revision, '/me/profile', profileDecode);
  return <ManagementPage area={t('management')} title={t('facFacilities')} className="facility-management" hint={t('facHint')}
    actions={<div className="org-actions"><Link to="/management/facility-symbols">{t('symbolManagement')}</Link><button onClick={() => { setFailure(undefined); refresh(v => v + 1); }}>{t('orgRefresh')}</button></div>}>
    {failure || actor.failure ? <p role="alert">{t((failure || actor.failure)!)}</p>
      : actor.value && read ? actor.value.userTypeCode === 'HUMAN'
        ? <Admission key={actor.value.userId + ':' + actor.value.companyId + ':' + language + ':' + revision}
          {...{ read, t, language, stop }} send={commandWorkspace} company={actor.value.companyId} />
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

function Directory(scope: Scope) {
  const { read, company, t, stop, writable } = scope;
  const [search, setSearch] = useState('');
  const [after, move] = useState('0');
  const [selected, select] = useState<string>();
  const [section, open] = useState<api.Section>();
  const [revision, refresh] = useState(0);
  const [edit, setEdit] = useState<Edit>();
  const [ack, setAck] = useState<{ facilityId: string; version: string; code?: string }>();
  const [conflict, setConflict] = useState(false);
  const list = useRows(scope, selected ? undefined : api.root, api.summary, facilityKey, after, { search }, revision);
  const decode = useCallback((raw: unknown) => api.detail(raw, selected!), [selected]);
  const detail = useScopedRead(read, company + ':' + revision, selected && api.scoped(api.path(selected), company), decode);
  useLayoutEffect(() => { if (detail.failure) stop(detail.failure); }, [detail.failure, stop]);
  const row = detail.value;
  const saved = Boolean(ack && row && ack.facilityId === row.facilityId && BigInt(row.version) >= BigInt(ack.version) && (!ack.code || ack.code === row.code));
  useLayoutEffect(() => { if (ack && row && !saved) stop('orgCommandUnknown'); }, [ack, row, saved, stop]);
  function navigate(id?: string, tab?: api.Section) {
    setEdit(undefined); setAck(undefined); setConflict(false); select(id); open(tab); move('0');
  }
  function done(result: { facilityId: string; version: string; code?: string }) {
    setEdit(undefined); select(result.facilityId); move('0'); refresh(v => v + 1); setAck(result); setConflict(false);
  }
  function stale() { setEdit(undefined); setAck(undefined); setConflict(true); refresh(v => v + 1); }
  const form = writable && edit && (edit.action === 'create' || row) && <Editor key={edit.action + ':' + row?.version + ':' + edit.association?.associationId}
    {...{ scope, edit, row, done, stale }} close={() => setEdit(undefined)} />;
  if (!selected) return <>
    {conflict && <p role="alert">{t('facConflict')}</p>}
    <form className="org-actions" onSubmit={event => {
      event.preventDefault(); navigate(); setSearch(String(new FormData(event.currentTarget).get('search')).trim());
    }}>
      <label>{t('orgSearch')}<input name="search" defaultValue={search} maxLength={160} /></label>
      <button>{t('orgSearch')}</button>
    </form>
    {list ? <>
      {writable && <button onClick={() => setEdit({ action: 'create' })}>{t('orgCreate')}</button>}
      {form}
      <ManagementRegister>{list.items.map(item => <li key={item.facilityId}>
        <button onClick={() => navigate(item.facilityId)}>{item.code} · {item.name}</button>
        <span><FacilitySymbol reference={item.facilityType.graphicalSymbolRef} kind={item.facilityType.markerKind}/>{display(item.facilityType)} · {display(item.assetStatus)}</span>
      </li>)}</ManagementRegister>
      {!list.items.length && <p>{t('orgEmpty')}</p>}
      <Pager {...{ after, move, t }} next={list.nextAfterId} />
    </> : <p role="status">{t('workspaceReadLoading')}</p>}
  </>;
  return <>
    <button onClick={() => navigate()}>{t('facBack')}</button>
    {conflict && <p role="alert">{t('facConflict')}</p>}
    {row ? <>
      {saved && <p role="status">{t('orgSaved')}</p>}
      {ack && !saved && <p role="alert">{t('orgCommandUnknown')}</p>}
      <ManagementDetail as="article">
        <h2><FacilitySymbol reference={row.facilityType.graphicalSymbolRef} kind={row.facilityType.markerKind}/>{row.code} · {row.name}</h2>
        <dl className="org-values">
          {([
            ['orgId', row.facilityId], ['facVersion', row.version], ['facType', display(row.facilityType)],
            ['facCategory', row.facilityType.categoryLabel ?? row.facilityType.categoryCode],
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
          <button key={action} onClick={() => { open(undefined); setAck(undefined); setConflict(false); setEdit({ action }); }}>{t(labels[action])}</button>)}</div>}
      </ManagementDetail>
      {!section && form}
      <div className="org-actions">{(['products', 'parties'] as const).map(tab =>
        <button key={tab} aria-pressed={section === tab} onClick={() => { navigate(selected, tab); }}>{t(tab === 'products' ? 'mapProducts' : 'partyParties')}</button>)}</div>
      {section && <Children key={section + ':' + revision} {...{ scope, section, selected, after, move, form }}
        edit={next => { setAck(undefined); setConflict(false); setEdit(next); }} />}
    </> : <p role="status">{t('workspaceReadLoading')}</p>}
  </>;
}

function Children({ scope, section, selected, after, move, edit, form }: {
  scope: Scope; section: api.Section; selected: string; after: string; move: (cursor: string) => void;
  edit: (value: Edit) => void; form: React.ReactNode;
}) {
  const { t, writable } = scope;
  const decode = useMemo(() => api.child(section, selected), [section, selected]);
  const result = useRows(scope, api.path(selected) + '/' + section, decode, associationKey, after);
  if (!result) return <p role="status">{t('workspaceReadLoading')}</p>;
  const action = section === 'products' ? 'product' : 'party';
  return <section aria-label={t(section === 'products' ? 'mapProducts' : 'partyParties')}>
    {writable && <button onClick={() => edit({ action })}>{t(labels[action])}</button>}
    {form}
    <ManagementRegister>{result.items.map(item => <li key={item.associationId}>
      <span>{'product' in item ? display(item.product) : display(item.party) + ' · ' + display(item.partyRole)}</span>
      {writable && <button onClick={() => edit({ action: 'product' in item ? 'unlink-product' : 'unlink-party', association: item })}>{t('facUnlink')}</button>}
    </li>)}</ManagementRegister>
    {!result.items.length && <p>{t('orgEmpty')}</p>}
    <Pager {...{ after, move, t }} next={result.nextAfterId} />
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
function Editor({ scope, edit, row, close, done, stale }: {
  scope: Scope; edit: Edit; row?: api.Detail; close: () => void; done: (result: { facilityId: string; version: string; code?: string }) => void; stale: () => void;
}) {
  const { t, send, read, company, language, stop } = scope;
  const { action, association } = edit;
  const [mode, setMode] = useState('REPLACE');
  const [source, setSource] = useState<string>();
  const [country, setCountry] = useState<string>();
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
    pending.current = controller; setBusy(true); setError(undefined);
    try {
      const raw = await send(command, controller.signal, language);
      if (!controller.signal.aborted) {
        const result = api.acknowledge(raw, action, row, association);
        const code = action === 'create' ? (command.body as { code: string }).code.toUpperCase() : undefined;
        done({ ...result, code });
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      const status = err instanceof IdentityApiError ? err.status : 0;
      if (status === 400) setError('orgInvalid');
      else if (status === 409) stale();
      else stop(status === 401 ? 'orgCommandSession' : status === 403 ? 'workspaceReadDenied' : status === 503 ? 'partyUnavailable' : 'orgCommandUnknown');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const field = (name: string, label: Message, value?: string | number | null, required = false, maxLength = 160, type = 'text') =>
    <label>{t(label)}<input {...{ name, required, maxLength, type }} defaultValue={value ?? ''} /></label>;
  const choice = (catalog: api.Catalog | 'facilities', name: string, label: Message, initial?: Option, optional = false, exclude?: string) =>
    <Choice {...{ scope, catalog, name, label, initial, optional, exclude }} />;
  const profile = action === 'create' || action === 'profile';
  return <ManagementCommand aria-label={t(labels[action])} onSubmit={submit} autoComplete="off">
    <fieldset disabled={busy} className="org-fields">
      <legend>{t(labels[action])}{association && ' #' + association.associationId}</legend>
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
        <label>{t('facLocationMode')}<select name="mode" value={mode} onChange={event => { setMode(event.target.value); setSource(undefined); }}>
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
          <Choice scope={scope} catalog="countries" name="countryId" label="partyCountry" optional change={setCountry} />
          <Choice key={country ?? 'all'} scope={scope} catalog="localities" name="localityId" label="partyLocality" optional country={country}
            initial={country ? undefined : recorded(row?.location?.localityId)} />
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

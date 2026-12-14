import { useCallback, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ManagementCommand, ManagementDetail, ManagementPage, ManagementRegister } from './ManagementLayout';
import { useOutletContext } from 'react-router';
import type { Message, Translate } from './i18n';
import { IdentityApiError } from './identityApi';
import type { WorkspaceContext } from './Shell';
import { companyPermissions, managementProfile, withQuery } from './organizationApi';
import { useScopedRead } from './useScopedRead';
import * as api from './topologyManagementApi';

type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type Send = NonNullable<WorkspaceContext['commandWorkspace']>;
type Scope = { read: Read; send?: Send; company: string; t: Translate; language: WorkspaceContext['language']; stop: (message: Message) => void; writable: boolean };
const profileDecode = (value: unknown) => managementProfile(value);

function Pager({ after, next, move, t }: { after: string; next: string | null; move: (cursor: string) => void; t: Translate }) {
  return <div className="org-actions">
    {after !== '0' && <button type="button" onClick={() => move('0')}>{t('orgFirst')}</button>}
    {next && <button type="button" onClick={() => move(next)}>{t('orgNext')}</button>}
  </div>;
}

export function TopologyManagement() {
  const { readWorkspace, commandWorkspace, language, t, profile, demoMode } = useOutletContext<WorkspaceContext>();
  const read = useMemo<Read | undefined>(() => !demoMode && readWorkspace ?
    ((path, signal) => readWorkspace(path, signal, language)) : undefined, [readWorkspace, language, demoMode]);
  const [revision, refresh] = useState(0);
  const [failure, setFailure] = useState<Message>();
  const stop = useCallback((note: Message) => setFailure(note), []);
  useLayoutEffect(() => { setFailure(undefined); }, [read, profile]);
  const actor = useScopedRead(read, 'network-profile:' + revision, '/me/profile', profileDecode);
  return <ManagementPage area={t('management')} title={t('netTitle')} className="net-management" hint={t('netHint')}
    actions={<button onClick={() => { setFailure(undefined); refresh(v => v + 1); }}>{t('orgRefresh')}</button>}>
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

type View = api.Parent & { kind: api.Kind; detail?: boolean; after?: string; search?: string; seen?: string[]; stamp?: api.Stamp };
type Receipt = ReturnType<typeof api.acknowledge> & { edit: api.Edit; code?: string };
type Screen = { system?: api.Row; selected?: api.Row; page?: api.Page<api.Row>; after: string };
const start: View = { kind: 'systems' };
const children: Partial<Record<api.Kind, api.Kind[]>> = {
  systems: ['pipelines', 'nodes', 'connections', 'facilities'], pipelines: ['segments', 'suppliers'], segments: ['coordinates'],
};
const label = (t: Translate, k: string) => t(('net' + k[0].toUpperCase() + k.slice(1)) as Message);
const actionLabel = (t: Translate, kind: api.Kind, action: api.Action) =>
  kind === 'facilities' && action === 'create' ? t('netLink') : label(t, action);
function title(row: api.Row, lang: Scope['language']) {
  const v = row.values;
  return [v.code, v.name || v['name' + lang[0].toUpperCase() + lang.slice(1)] || v.nameEn || v.nameFr || v.nameAr,
    '#' + row.id].filter(Boolean).join(' · ');
}
function caption(ref: api.Ref, t: Translate) {
  return [ref.label, ref.code, '#' + ref.id, ref.active === false && t('netInactive')].filter(Boolean).join(' · ');
}
function listUrl(company: string, view: View, after: string) {
  return api.scoped(api.path(view.kind, view), company, {
    [view.kind === 'coordinates' ? 'afterSequence' : 'afterId']: after, search: view.search,
  });
}
function open(view: View, kind: api.Kind, rowId: string): View {
  const systemId = kind === 'systems' ? rowId : view.systemId;
  const pipelineId = kind === 'pipelines' ? rowId : kind === 'segments' ? view.pipelineId : undefined;
  return { kind, systemId, pipelineId, segmentId: kind === 'segments' ? rowId : undefined, detail: true };
}

// Resource IDs are opaque. Scan continuation pages only to verify a nested command or unlink.
async function load(scope: Scope, view: View, signal: AbortSignal, receipt?: Receipt): Promise<Screen> {
  const { kind, systemId } = view;
  const get = (url: string) => { signal.throwIfAborted(); return scope.read(url, signal); };
  const detail = async (type: api.Kind, key: string, stamp?: api.Stamp) =>
    api.record(await get(api.scoped(api.path(type, view, key), scope.company)), type, view, stamp, key);
  const system = systemId ? await detail('systems', systemId) : undefined;
  if (receipt && system?.version !== receipt.version) throw new api.Changed();
  if (view.stamp && (view.stamp.version !== system?.version || view.stamp.revisionBlocked !== system.revisionBlocked))
    throw new api.Changed();
  if (view.detail) {
    const selected = kind === 'systems' ? system : await detail(kind, kind === 'pipelines' ? view.pipelineId! : view.segmentId!, system);
    if (!selected || receipt && (selected.id !== receipt.resourceId || receipt.code && selected.values.code !== receipt.code))
      throw new Error('Mismatched readback');
    return { system, selected, after: '0' };
  }
  let after = view.after ?? '0';
  const seen = new Set(view.seen);
  while (true) {
    const page = api.page(await get(listUrl(scope.company, view, after)), kind, view, after, system);
    for (const row of page.items) {
      if (seen.has(row.id)) throw new Error('Repeated record');
      seen.add(row.id);
    }
    if (!receipt) return { system, page, after };
    const match = page.items.find(item => item.id === receipt.resourceId);
    if (receipt.edit.action !== 'unlink') {
      if (match && (!receipt.code || match.values.code === receipt.code)) return { system, page, after };
      if (!page.next) throw new Error('Missing record');
    } else {
      if (match) throw new Error('Unconfirmed unlink');
      if (!page.next) {
        const facilityId = receipt.edit.row!.values.facilityId;
        let cursor = '0';
        while (true) {
          const url = api.scoped('/topology/lookups/facilities', scope.company, { afterId: cursor });
          const options = api.lookup(await get(url), cursor);
          if (options.items.some(item => item.id === facilityId)) return { system, page, after };
          if (!options.next) throw new Error('Unconfirmed reference');
          cursor = options.next;
        }
      }
    }
    after = page.next!;
  }
}

function Directory(scope: Scope) {
  const { t, language, stop, writable, read, company } = scope;
  const [route, setRoute] = useState<{ view: View; receipt?: Receipt; conflict?: boolean }>({ view: start });
  const [screen, setScreen] = useState<Screen>();
  const [edit, setEdit] = useState<api.Edit>();
  const { view, receipt } = route;
  const { kind, systemId, pipelineId, segmentId } = view;
  const navigate = (next: View, ack?: Receipt, conflict = false) => {
    setScreen(undefined); setEdit(undefined); setRoute({ view: next, receipt: ack, conflict });
  };
  useLayoutEffect(() => {
    const request = new AbortController();
    load(scope, view, request.signal, receipt).then(result => {
      if (!request.signal.aborted) setScreen(result);
    }).catch(error => {
      if (request.signal.aborted) return;
      if (error instanceof api.Changed && !route.conflict)
        navigate({ ...view, after: undefined, stamp: undefined, seen: undefined }, undefined, true);
      else if (error instanceof IdentityApiError && [401, 403].includes(error.status)) stop('workspaceReadDenied');
      else stop(receipt ? 'orgCommandUnknown' : 'workspaceReadUnavailable');
    });
    return () => request.abort();
  }, [route, read, company, stop]);
  const { system, selected, page } = screen ?? {};
  const editable = writable && !system?.revisionBlocked;
  const buttons = (row: api.Row) => editable && <div className="org-actions">
    {api.actions(kind).map(action => <button key={action} data-action={action}
      onClick={() => setEdit({ kind, action, row })}>{actionLabel(t, kind, action)}</button>)}
  </div>;
  const choosePage = (cursor: string) => navigate({ ...view, after: cursor,
    stamp: cursor === '0' ? undefined : system, seen: cursor === '0' ? [] : [...(view.seen ?? []), ...page!.items.map(r => r.id)] });
  function done(ack: Receipt) {
    const next = api.hasDetail(kind) ? open(view, kind, ack.resourceId) : { kind, systemId, pipelineId, segmentId };
    navigate(next, ack);
  }
  return <>
    <nav className="org-actions" aria-label={t('netTitle')}>
      <button onClick={() => navigate(start)}>{t('netSystems')}</button>
      {systemId && <button onClick={() => navigate(open(view, 'systems', systemId))}>{system ? title(system, language) : '#' + systemId}</button>}
      {pipelineId && <button onClick={() => navigate(open(view, 'pipelines', pipelineId))}>{t('netPipelineId')} #{pipelineId}</button>}
      {segmentId && <button onClick={() => navigate(open(view, 'segments', segmentId))}>{t('netPipelineSegmentId')} #{segmentId}</button>}
    </nav>
    {!screen ? <p role="status">{t('workspaceReadLoading')}</p> : <>
      {system && <p className="net-version">{t('netVersion')} <bdi>{system.version}</bdi></p>}
      {system?.revisionBlocked ? <p role="note">{t('netFrozen')}</p> : !writable && <p>{t('netReadOnly')}</p>}
      {route.conflict && !edit && <p role="alert">{t('facConflict')}</p>}
      {receipt && !edit && <p role="status" data-saved={receipt.resourceId}>{t('orgSaved')} #{receipt.resourceId}</p>}
      {edit && editable ? <Editor {...{ scope, view, system, edit, done }} close={() => setEdit(undefined)}
        stale={() => navigate({ ...view, after: undefined, stamp: undefined, seen: undefined }, undefined, true)} /> :
        selected ? <ManagementDetail>
          <h2>{title(selected, language)}</h2>
          <div className="org-actions net-tabs">{children[kind]?.map(child =>
            <button key={child} data-section={child} onClick={() => navigate({ kind: child, systemId, pipelineId, segmentId })}>
              {label(t, child)}</button>)}</div>
          {buttons(selected)}
          <Values row={selected} t={t} />
        </ManagementDetail> : page && <>
          <h2>{label(t, kind)}{kind === "coordinates" && " · WGS84"}</h2>
          {api.hasDetail(kind) && <form key={kind} className="org-actions" onSubmit={event => {
            event.preventDefault();
            const search = String(new FormData(event.currentTarget).get('search')).trim();
            navigate({ kind, systemId, pipelineId, search });
          }}>
            <label>{t('orgSearch')}<input name="search" maxLength={160} defaultValue={view.search} /></label>
            <button>{t('orgSearch')}</button>
          </form>}
          {editable && kind !== 'nodes' && <button data-action="create" onClick={() => setEdit({ kind, action: 'create' })}>
            {actionLabel(t, kind, 'create')}</button>}
          {!page.items.length && <p>{t('netEmpty')}</p>}
          <ManagementRegister>{page.items.map(row => <li key={row.id} data-record={row.id}>
            {api.hasDetail(kind) ? <button onClick={() => navigate(open(view, kind, row.id))}>{title(row, language)}</button>
              : <article><h3>{title(row, language)}</h3><Values row={row} t={t} />{buttons(row)}</article>}
          </li>)}</ManagementRegister>
          <Pager after={screen.after} next={page.next ?? null} move={choosePage} t={t} />
        </>}
    </>}
  </>;
}

function Values({ row, t }: { row: api.Row; t: Translate }) {
  return <dl className="net-values">{Object.entries(row.values).map(([key, value]) =>
    <div key={key}><dt>{label(t, key)}</dt><dd data-value={key}><bdi>
      {row.refs[key] ? caption(row.refs[key], t) : !value ? t('netUnknown') :
        api.catalogs[key] ? '#' + value + ' · ' + t('netUnavailable') : value}
    </bdi></dd></div>)}</dl>;
}

type Selection = {
  scope: Scope; view: View; system?: api.Row; name: string; field: string; value: string;
  change: (key: string, value: string) => void; required: boolean;
};
function Choice({ scope, view, system, name, field, value, change, required }: Selection) {
  const { company, read, stop, t } = scope;
  const [after, move] = useState('0');
  const [search, filter] = useState('');
  const catalog = api.catalogs[field];
  const nested = field === 'pipelineId' ? 'pipelines' : field === 'pipelineSegmentId' ? 'segments' : 'nodes';
  const url = catalog ? '/topology/lookups/' + catalog : api.path(nested, view);
  const decode = useCallback((raw: unknown): api.Page<api.Ref> => {
    if (catalog) return api.lookup(raw, after);
    const page = api.page(raw, nested, view, after, system);
    return { next: page.next, items: page.items.map(row => ({
      id: row.id, code: row.values.code, label: row.values.name, active: null,
    })) };
  }, [catalog, after, nested, view, system]);
  const result = useScopedRead(read, company, api.scoped(url, company, { afterId: after, search }), decode);
  useLayoutEffect(() => { if (result.failure) stop(result.failure); }, [result.failure, stop]);
  const items = result.value?.items ?? [];
  return <div className="net-choice" aria-busy={result.loading}>
    {['owners', 'facilities', 'parties'].includes(catalog) &&
      <input aria-label={t('orgSearch') + ' · ' + label(t, field)} placeholder={t('orgSearch')} maxLength={160}
        value={search} onChange={e => { move('0'); filter(e.target.value); }} />}
    <label>{label(t, field)}
      <select {...{ name, required, value }} disabled={result.loading} onChange={e => change(name, e.target.value)}>
        <option value="">—</option>
        {value && !items.some(r => r.id === value) && <option disabled value={value}>#{value}</option>}
        {items.map(r => <option key={r.id} value={r.id} disabled={r.active === false}>{caption(r, t)}</option>)}
      </select>
    </label>
    <Pager after={after} next={result.value?.next ?? null} move={move} t={t} />
  </div>;
}

function Editor({ scope, view, system, edit, done, stale, close }: {
  scope: Scope; view: View; system?: api.Row; edit: api.Edit;
  done: (receipt: Receipt) => void; stale: () => void; close: () => void;
}) {
  const { t, company, send, language, stop } = scope;
  const { kind, row, action } = edit;
  const [draft, update] = useState<api.Draft>(() => {
    const values = { ...row?.values };
    if (row && kind === 'connections') for (const side of ['from', 'to']) {
      values[side] = 'existing';
      values[side + '.nodeId'] = values[side + 'NodeId'];
    }
    return values;
  });
  const [confirmed, confirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Message>();
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  const context = useMemo(() => draft.pipelineId ? { ...view, pipelineId: draft.pipelineId } : view, [draft.pipelineId, view]);
  function change(key: string, value: string) {
    confirm(false);
    const next = { ...draft, [key]: value };
    if (key === 'pipelineId') next.pipelineSegmentId = '';
    if (key === 'from' || key === 'to') for (const k of Object.keys(next)) if (k.startsWith(key + '.')) delete next[k];
    update(next);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!send || pending.current || !confirmed || event.currentTarget.querySelector('[aria-busy="true"]')) return;
    let command;
    try { command = api.command(company, view, system, edit, draft); }
    catch { setError('orgInvalid'); return; }
    const controller = new AbortController();
    pending.current = controller; setBusy(true); setError(undefined);
    try {
      const raw = await send(command, controller.signal, language);
      if (!controller.signal.aborted) done({ ...api.acknowledge(raw, system, edit), edit,
        code: action === 'create' ? draft.code?.trim().toUpperCase() : undefined });
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error instanceof IdentityApiError ? error.status : 0;
      if (status === 400) { setError('orgInvalid'); confirm(false); }
      else if (status === 409) stale();
      else stop(status === 401 || status === 403 ? 'workspaceReadDenied' : 'orgCommandUnknown');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function field(key: string, prefix = '') {
    const name = prefix + key, value = draft[name] ?? '', required = api.mandatory(key, kind) || key === 'nodeId';
    if (key === 'from' || key === 'to') return <fieldset key={key}><legend>{label(t, key)}</legend>
      <select aria-label={label(t, key)} required name={name} value={value} onChange={e => change(name, e.target.value)}>
        <option value="">—</option><option value="existing">{t('netNodeId')}</option><option value="new">{t('netNew')}</option>
      </select>
      {(value === 'new' ? ['code', 'name', 'facilityId'] : value ? ['nodeId'] : []).map(k => field(k, key + '.'))}
    </fieldset>;
    if (key === 'pipelineSegmentId' && !context.pipelineId)
      return <label key={name}>{label(t, key)}<select name={name} value={value} onChange={() => change(name, '')}>
        <option value="">—</option>{value && <option value={value}>#{value}</option>}</select></label>;
    if (key.endsWith('Id')) return <Choice key={name + context.pipelineId} view={context}
      {...{ scope, system, name, value, required, change }} field={key} />;
    return <label key={name}>{label(t, key)}
      <input {...{ name, value, required }} type={key.endsWith('Date') ? 'date' : 'text'}
        inputMode={api.decimal(key) ? 'decimal' : key === 'sequence' ? 'numeric' : undefined}
        onChange={e => change(name, e.target.value)} /></label>;
  }
  const heading = actionLabel(t, kind, action);
  return <ManagementCommand aria-label={heading} onSubmit={submit}>
    <h2>{heading} · {label(t, kind)} {kind === 'coordinates' && 'WGS84'}</h2>
    {row && <p>{title(row, language)} {action === 'unlink' && caption(row.refs.facilityId, t)}</p>}
    {error && <p role="alert">{t(error)}</p>}
    <fieldset disabled={busy}>
      <div className="org-fields">{api.fields(kind, action).flatMap(k =>
        k === 'pipelineSegmentId' && kind === 'connections' ? [field('pipelineId'), field(k)] : [field(k)])}</div>
      <label>{t('orgReason')}<input name="reason" maxLength={255} required onChange={e => update({ ...draft, reason: e.target.value })} /></label>
      <label><input type="checkbox" required checked={confirmed} onChange={e => confirm(e.target.checked)} />{t('partyConfirm')}</label>
      <div className="org-actions"><button>{t('orgSubmit')}</button><button type="button" onClick={close}>{t('orgCancel')}</button></div>
    </fieldset>
  </ManagementCommand>;
}

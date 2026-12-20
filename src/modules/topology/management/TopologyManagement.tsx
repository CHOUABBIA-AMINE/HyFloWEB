import { useCallback, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ManagementCommand, ManagementDetail, ManagementPage, ManagementRegister, ManagementToolbar, ManagementWorkspace } from '../../../shell/ManagementLayout';
import { useOutletContext } from 'react-router';
import type { Message, Translate } from '../../../shared/i18n/i18n';
import { IdentityApiError } from '../../../api/client/identityApi';
import type { WorkspaceContext } from '../../../shell/Shell';
import { companyPermissions, managementProfile, withQuery } from '../../organization/organizationApi';
import { useScopedRead } from '../../../shared/hooks/useScopedRead';
import * as api from './topologyManagementApi';

type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type Send = NonNullable<WorkspaceContext['commandWorkspace']>;
type Scope = { read: Read; send?: Send; company: string; t: Translate; language: WorkspaceContext['language']; stop: (message: Message) => void; writable: boolean; writePending: boolean; setWritePending: (value: boolean) => void };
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
  const [writePending, setWritePending] = useState(false);
  const uncertain = useRef(false);
  const stop = useCallback((note: Message) => {
    if (note === 'orgCommandUnknown') uncertain.current = true;
    setFailure(note);
  }, []);
  useLayoutEffect(() => {
    setFailure(uncertain.current ? 'orgCommandUnknown' : undefined);
    setWritePending(false);
  }, [read, profile]);
  const actor = useScopedRead(read, 'network-profile:' + revision, '/me/profile', profileDecode);
  return <ManagementPage area={t('management')} title={t('netTitle')} className="net-management management-enterprise" hint={t('netHint')}
    actions={<button disabled={writePending} onClick={() => { uncertain.current = false; setFailure(undefined); refresh(v => v + 1); }}>{t('orgRefresh')}</button>}>
    {failure || actor.failure ? <p role="alert">{t((failure || actor.failure)!)}</p>
      : actor.value && read ? actor.value.userTypeCode === 'HUMAN'
        ? <Admission key={actor.value.userId + ':' + actor.value.companyId + ':' + language + ':' + revision}
          {...{ read, t, language, stop, writePending, setWritePending }} send={commandWorkspace} company={actor.value.companyId} />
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

type View = api.Parent & { kind: api.Kind; detail?: boolean; selectedId?: string; after?: string; search?: string; seen?: string[]; stamp?: api.Stamp };
type Receipt = ReturnType<typeof api.acknowledge> & { edit: api.Edit; code?: string };
type Screen = { system?: api.Row; selected?: api.Row; page: api.Page<api.Row>; after: string };
const start: View = { kind: 'systems' };
const tabs = ['systems', 'pipelines', 'segments', 'nodes', 'connections'] as const;
type Tab = typeof tabs[number];
type Context = api.Parent & { stamp?: api.Stamp };
function primary(kind: api.Kind): Tab {
  return kind === 'facilities' ? 'systems' : kind === 'suppliers' ? 'pipelines' : kind === 'coordinates' ? 'segments' : kind;
}
function hasParents(view: View) {
  return view.kind === 'systems' || Boolean(view.systemId
    && (!['segments', 'coordinates', 'suppliers'].includes(view.kind) || view.pipelineId)
    && (view.kind !== 'coordinates' || view.segmentId));
}
function listView(view: View): View {
  const { kind, after, search, seen, systemId, pipelineId, segmentId } = view;
  return { kind, after, search, seen, systemId: kind === 'systems' ? undefined : systemId,
    pipelineId: ['segments', 'coordinates', 'suppliers'].includes(kind) ? pipelineId : undefined,
    segmentId: kind === 'coordinates' ? segmentId : undefined };
}
const children: Partial<Record<api.Kind, api.Kind[]>> = {
  systems: ['pipelines', 'nodes', 'connections', 'facilities'], pipelines: ['segments', 'suppliers'], segments: ['coordinates'],
};
const label = (t: Translate, k: string) => t(('net' + k[0].toUpperCase() + k.slice(1)) as Message);
const actionLabel = (t: Translate, kind: api.Kind, action: api.Action) =>
  kind === 'facilities' && action === 'create' ? t('netLink') : label(t, action);
function title(row: api.Row, lang: Scope['language']) {
  const v = row.values;
  const reference = row.refs.facilityId ?? row.refs.partyId;
  return [v.code, v.name || v['name' + lang[0].toUpperCase() + lang.slice(1)] || v.nameEn || v.nameFr || v.nameAr || reference?.label || reference?.code,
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
  return { kind, systemId, pipelineId, segmentId: kind === 'segments' ? rowId : undefined, detail: true,
    ...(view.kind === kind ? { after: view.after, search: view.search, seen: view.seen } : {}) };
}

// Resource IDs are opaque. Scan continuation pages only to verify a nested command or unlink.
async function load(scope: Scope, view: View, signal: AbortSignal, receipt?: Receipt): Promise<Screen> {
  const { kind, systemId } = view;
  const get = (url: string) => { signal.throwIfAborted(); return scope.read(url, signal); };
  const detail = async (type: api.Kind, key: string, stamp?: api.Stamp) =>
    api.record(await get(api.scoped(api.path(type, view, key), scope.company)), type, view, stamp, key);
  const system = systemId ? await detail('systems', systemId) : undefined;
  if (receipt && system?.version !== receipt.version) throw new api.Changed();
  if (view.stamp && (!system || view.stamp.version !== system.version || view.stamp.revisionBlocked !== system.revisionBlocked))
    throw new api.Changed();
  const selected = view.detail ? kind === 'systems' ? system
    : await detail(kind, kind === 'pipelines' ? view.pipelineId! : view.segmentId!, system) : undefined;
  if (view.detail && (!selected || receipt && (selected.id !== receipt.resourceId || receipt.code && selected.values.code !== receipt.code)))
    throw new Error('Mismatched readback');
  let after = view.after ?? '0';
  const seen = new Set(view.seen);
  while (true) {
    const page = api.page(await get(listUrl(scope.company, view, after)), kind, view, after, system);
    for (const row of page.items) {
      if (seen.has(row.id)) throw new Error('Repeated record');
      seen.add(row.id);
    }
    if (kind === 'systems' && selected) {
      const listed = page.items.find(row => row.id === selected.id);
      if (listed && (listed.version !== selected.version || listed.revisionBlocked !== selected.revisionBlocked)) throw new api.Changed();
    }
    if (view.detail) return { system, selected, page, after };
    if (!receipt) {
      const row = view.selectedId ? page.items.find(item => item.id === view.selectedId) : undefined;
      if (view.selectedId && !row) throw new Error('Missing selected record');
      return { system, selected: row, page, after };
    }
    const match = page.items.find(item => item.id === receipt.resourceId);
    if (receipt.edit.action !== 'unlink') {
      if (match && (!receipt.code || match.values.code === receipt.code)) return { system, selected: match, page, after };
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
  const { t, language, stop, writable, read, company, writePending } = scope;
  const [route, setRoute] = useState<{ view: View; receipt?: Receipt; conflict?: boolean }>({ view: start });
  const [screen, setScreen] = useState<Screen>();
  const [edit, setEdit] = useState<api.Edit>();
  const [focusedTab, setFocusedTab] = useState<number>();
  const context = useRef<Context>({});
  const activeRead = useRef<AbortController | null>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const registerRef = useRef<HTMLElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const pendingFocus = useRef<'register' | 'detail' | undefined>(undefined);
  const { view, receipt } = route;
  const { kind, systemId, pipelineId, segmentId } = view;
  const activeTab = primary(kind);
  const activeIndex = tabs.indexOf(activeTab);
  const ready = hasParents(view);
  const locked = writePending || Boolean(receipt && !screen);
  const { system, selected, page } = screen ?? {};
  function navigate(next: View, ack?: Receipt, conflict = false) {
    activeRead.current?.abort();
    // Never carry a descendant to another root or another selected pipeline.
    const previous = context.current;
    if (!next.systemId || next.systemId !== previous.systemId) context.current = {};
    else if (next.kind === 'pipelines' && !next.detail) context.current = { systemId: previous.systemId, stamp: previous.stamp };
    else if ((next.pipelineId && next.pipelineId !== previous.pipelineId) || (next.kind === 'segments' && !next.detail))
      context.current = { systemId: previous.systemId, pipelineId: next.pipelineId, stamp: previous.stamp };
    setScreen(undefined); setEdit(undefined); setRoute({ view: next, receipt: ack, conflict });
  }
  useLayoutEffect(() => {
    if (!ready) return;
    const request = new AbortController();
    activeRead.current = request;
    load(scope, view, request.signal, receipt).then(result => {
      if (request.signal.aborted) return;
      if (result.system) {
        const previous = context.current;
        const unchanged = previous.systemId === result.system.id && (Boolean(receipt)
          || previous.stamp?.version === result.system.version && previous.stamp?.revisionBlocked === result.system.revisionBlocked);
        const pipe = view.pipelineId ?? (unchanged ? previous.pipelineId : undefined);
        const segment = view.segmentId ?? (unchanged && pipe === previous.pipelineId ? previous.segmentId : undefined);
        context.current = { systemId: result.system.id, pipelineId: pipe, segmentId: segment, stamp: result.system };
      }
      setScreen(result);
    }).catch(error => {
      if (request.signal.aborted) return;
      if (error instanceof IdentityApiError && [401, 403].includes(error.status)) stop('workspaceReadDenied');
      else if (receipt) stop('orgCommandUnknown');
      else if (error instanceof api.Changed && !route.conflict) {
        // A stale context is not permission to restore its descendants.
        if (view.stamp) navigate(start, undefined, true);
        else navigate({ ...view, after: undefined, stamp: undefined, seen: undefined, selectedId: undefined }, undefined, true);
      } else stop('workspaceReadUnavailable');
    });
    return () => {
      request.abort();
      if (activeRead.current === request) activeRead.current = null;
    };
  }, [route, read, company, stop, ready]);
  useLayoutEffect(() => {
    if (!screen || !pendingFocus.current) return;
    (pendingFocus.current === 'register' ? registerRef : detailRef).current?.focus();
    pendingFocus.current = undefined;
  }, [screen]);
  useLayoutEffect(() => {
    if (edit) detailRef.current?.focus();
    else if (pendingFocus.current && screen) {
      (pendingFocus.current === 'register' ? registerRef : detailRef).current?.focus();
      pendingFocus.current = undefined;
    }
  }, [edit, screen]);

  function activate(tab: Tab) {
    if (locked || tab === kind) return;
    const ctx = context.current;
    let next: View;
    if (tab === 'systems') next = ctx.systemId ? open(start, tab, ctx.systemId) : start;
    else if (tab === 'pipelines') next = ctx.pipelineId && ctx.systemId
      ? open({ kind: tab, systemId: ctx.systemId }, tab, ctx.pipelineId) : { kind: tab, systemId: ctx.systemId };
    else if (tab === 'segments') next = ctx.segmentId && ctx.pipelineId && ctx.systemId
      ? open({ kind: tab, systemId: ctx.systemId, pipelineId: ctx.pipelineId }, tab, ctx.segmentId)
      : { kind: tab, systemId: ctx.systemId, pipelineId: ctx.pipelineId };
    else next = { kind: tab, systemId: ctx.systemId };
    pendingFocus.current = undefined;
    navigate({ ...next, stamp: next.systemId ? ctx.stamp : undefined });
  }
  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const forward = (event.key === 'ArrowRight') !== (language === 'ar');
      next = (index + (forward ? 1 : -1) + tabs.length) % tabs.length;
    } else return;
    event.preventDefault();
    setFocusedTab(next);
    tabList.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  const editable = writable && Boolean(screen) && !system?.revisionBlocked;
  function choose(row: api.Row) {
    if (locked) return;
    pendingFocus.current = 'detail';
    const current = { ...view, after: screen?.after ?? view.after, seen: receipt ? undefined : view.seen };
    const next = api.hasDetail(kind) ? open(current, kind, row.id) : { ...current, selectedId: row.id };
    navigate({ ...next, stamp: kind === 'systems' ? row : system });
  }
  function choosePage(cursor: string) {
    if (locked || !page) return;
    pendingFocus.current = 'register';
    navigate({ ...listView(view), after: cursor, stamp: kind === 'systems' ? undefined : system,
      seen: cursor === '0' ? [] : [...(receipt ? [] : view.seen ?? []), ...page.items.map(r => r.id)] });
  }
  function backToRecords() {
    if (locked) return;
    pendingFocus.current = 'register';
    navigate({ ...listView(view), after: screen?.after ?? view.after, seen: receipt ? undefined : view.seen, stamp: kind === 'systems' ? undefined : system });
  }
  function done(ack: Receipt) {
    const base: View = { kind, systemId, pipelineId, segmentId };
    const next = api.hasDetail(kind) ? open(base, kind, ack.resourceId)
      : { ...base, selectedId: ack.edit.action === 'unlink' ? undefined : ack.resourceId };
    pendingFocus.current = ack.edit.action === 'unlink' ? 'register' : 'detail';
    navigate(next, ack);
  }
  function openParent(type: 'systems' | 'pipelines' | 'segments', id: string) {
    if (locked) return;
    pendingFocus.current = 'detail';
    navigate({ ...open(view, type, id), stamp: context.current.stamp });
  }
  function openChild(child: api.Kind) {
    if (locked || !selected) return;
    pendingFocus.current = 'register';
    navigate({ kind: child, systemId,
      pipelineId: ['segments', 'coordinates', 'suppliers'].includes(child) ? pipelineId : undefined,
      segmentId: child === 'coordinates' ? segmentId : undefined, stamp: system });
  }
  const commandButtons = selected && editable && <div className="org-actions">
    {api.actions(kind).map(action => <button key={action} data-action={action} disabled={locked}
      onClick={() => setEdit({ kind, action, row: selected })}>{actionLabel(t, kind, action)}</button>)}
  </div>;
  const canCreate = editable && kind !== 'nodes' && !(kind === 'systems' && selected);
  const register = page && <>
    <ManagementToolbar title={label(t, kind) + (kind === 'coordinates' ? ' · WGS84' : '')}
      actions={canCreate && <button data-action="create" disabled={locked || Boolean(edit)}
        onClick={() => setEdit({ kind, action: 'create' })}>{actionLabel(t, kind, 'create')}</button>}>
      {api.hasDetail(kind) && <form key={kind + ':' + (view.search ?? '')} className="org-actions" onSubmit={event => {
        event.preventDefault();
        if (locked) return;
        const search = String(new FormData(event.currentTarget).get('search')).trim();
        pendingFocus.current = 'register';
        navigate({ ...listView(view), after: undefined, seen: undefined, search, stamp: kind === 'systems' ? undefined : system });
      }}>
        <label>{t('orgSearch')}<input name="search" disabled={locked} maxLength={160} defaultValue={view.search} /></label>
        <button disabled={locked}>{t('orgSearch')}</button>
      </form>}
    </ManagementToolbar>
    {!page.items.length && <p>{t('netEmpty')}</p>}
    <ManagementRegister className="net-register">{page.items.map(row => <li key={row.id} data-record={row.id}>
      <button disabled={locked} aria-pressed={selected?.id === row.id} onClick={() => choose(row)}>{title(row, language)}</button>
      {!api.hasDetail(kind) && kind === 'coordinates' && <span>{t('netSequence')}: <bdi>{row.values.sequence}</bdi></span>}
    </li>)}</ManagementRegister>
    <fieldset className="net-paging" disabled={locked}>
      <Pager after={screen!.after} next={page.next ?? null} move={choosePage} t={t} />
    </fieldset>
  </>;
  const inspector = <>
    {(selected || edit) && <button type="button" className="net-back" disabled={locked} onClick={backToRecords}>{t('orgBackToRecords')}</button>}
    {edit && editable ? <Editor {...{ scope, view, system, edit, done }} close={() => {
      pendingFocus.current = selected ? 'detail' : 'register';
      setEdit(undefined);
    }} stale={() => {
      pendingFocus.current = selected ? 'detail' : 'register';
      navigate({ ...view, after: undefined, stamp: undefined, seen: undefined, selectedId: undefined }, undefined, true);
    }} /> : selected ? <div data-selected-record={selected.id}>
      <ManagementDetail as="article">
        <h2>{title(selected, language)}</h2>
        {!page?.items.some(row => row.id === selected.id) && <p>{t('netOutsidePage')}</p>}
        {children[kind] && <div className="org-actions net-tabs">{children[kind]?.map(child =>
          <button key={child} data-section={child} disabled={locked} onClick={() => openChild(child)}>{label(t, child)}</button>)}</div>}
        {commandButtons}
        <Values row={selected} t={t} />
      </ManagementDetail>
    </div> : <p>{t('orgSelectRecord')}</p>}
  </>;
  return <>
    <div className="net-primary-tabs" role="tablist" aria-label={t('netTitle')} ref={tabList}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedTab(undefined); }}>
      {tabs.map((tab, index) => <button key={tab} type="button" role="tab" id={'net-tab-' + tab}
        aria-controls={'net-panel-' + tab} aria-selected={activeTab === tab} disabled={locked}
        tabIndex={index === (focusedTab ?? activeIndex) ? 0 : -1}
        onFocus={() => setFocusedTab(index)} onKeyDown={event => moveTab(event, index)}
        onClick={() => activate(tab)}>{label(t, tab)}</button>)}
    </div>
    <nav className="org-actions net-context" aria-label={t('netContext')}>
      <button disabled={locked} onClick={() => { pendingFocus.current = 'register'; navigate(start); }}>{t('netSystems')}</button>
      {systemId && <button disabled={locked} onClick={() => openParent('systems', systemId)}>{system ? title(system, language) : '#' + systemId}</button>}
      {pipelineId && <button disabled={locked} onClick={() => openParent('pipelines', pipelineId)}>{t('netPipelineId')} #{pipelineId}</button>}
      {segmentId && <button disabled={locked} onClick={() => openParent('segments', segmentId)}>{t('netPipelineSegmentId')} #{segmentId}</button>}
    </nav>
    {tabs.map(tab => <section key={tab} role="tabpanel" id={'net-panel-' + tab} aria-labelledby={'net-tab-' + tab}
      hidden={tab !== activeTab} tabIndex={0}>
      {tab === activeTab && <>
        {!ready ? <div className="net-parent-prompt">
          <p>{t(systemId ? 'netChoosePipeline' : 'netChooseSystem')}</p>
          <button onClick={() => activate(systemId ? 'pipelines' : 'systems')}>{t(systemId ? 'netPipelines' : 'netSystems')}</button>
        </div> : !screen ? <p role="status">{t('workspaceReadLoading')}</p> : <>
          {system && <p className="net-version">{t('netVersion')} <bdi>{system.version}</bdi></p>}
          {system?.revisionBlocked ? <p role="note">{t('netFrozen')}</p> : !writable && <p>{t('netReadOnly')}</p>}
          {route.conflict && !edit && <p role="alert">{t('facConflict')}</p>}
          {receipt && !edit && <p role="status" data-saved={receipt.resourceId}>{t('orgSaved')} #{receipt.resourceId}</p>}
          <div className="net-workspace" data-net-selected={Boolean(selected || edit)}>
            <ManagementWorkspace registerLabel={label(t, kind)} detailLabel={t('netDetails')}
              register={register} detail={inspector} {...{ registerRef, detailRef }} />
          </div>
        </>}
      </>}
    </section>)}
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
  const { t, company, send, language, stop, setWritePending } = scope;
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
  useLayoutEffect(() => () => {
    if (pending.current) {
      pending.current.abort();
      setWritePending(false);
      stop('orgCommandUnknown');
    }
  }, [setWritePending, stop]);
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
    pending.current = controller; setBusy(true); setWritePending(true); setError(undefined);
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
      if (!controller.signal.aborted) { setBusy(false); setWritePending(false); }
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
      <label>{t('orgReason')}<input name="reason" maxLength={255} required onChange={e => change('reason', e.target.value)} /></label>
      <label><input type="checkbox" required checked={confirmed} onChange={e => confirm(e.target.checked)} />{t('partyConfirm')}</label>
      <div className="org-actions"><button>{t('orgSubmit')}</button><button type="button" onClick={close}>{t('orgCancel')}</button></div>
    </fieldset>
  </ManagementCommand>;
}

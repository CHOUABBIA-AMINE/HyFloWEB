import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ManagementPage, ManagementRegister, ManagementToolbar, ManagementWorkspace } from '../../../shell/ManagementLayout';
import { WorkspaceLayout } from '../../../components/workspace/WorkspaceLayout';
import { InformationFields, InformationSection, InformationLimitsTable } from '../../../components/workspace/InformationFields';
import { Link, useLocation, useNavigate, useOutletContext } from 'react-router';
import { engineeringDisplay } from '../../../shared/presentation/engineeringDisplay';
import type { Language, Message, Translate } from '../../../shared/i18n/i18n';
import { IdentityApiError } from '../../../api/client/identityApi';
import type { WorkspaceContext } from '../../../shell/Shell';
import { companyPermissions, managementProfile, withQuery } from '../../organization/organizationApi';
import { useScopedRead } from '../../../shared/hooks/useScopedRead';
import * as api from './topologyManagementApi';
import { Editor, Pager, title, caption, label, actionLabel, type Scope, type View, type Receipt } from './PipelineEditor';
type Read = NonNullable<WorkspaceContext['readWorkspace']>;

const profileDecode = (value: unknown) => managementProfile(value);

type RegisterMode = 'systems' | 'pipelines';
type Creation = { creationReadback?: {current:boolean}; createKind?: RegisterMode; onCancelCreate?: () => void };
type SystemSection = 'facilities' | 'nodes' | 'connections';
type DirectSystem = Creation & { directSystemSection?: SystemSection; onRegisterCreated?:(kind:RegisterMode,id:string)=>void; directSystemId?: string; draftGuard?: {current:()=>boolean}; onAcknowledged?:()=>void };
export function TopologyManagement({ registerMode, directSystemId, directSystemSection, draftGuard, onAcknowledged, onRegisterCreated, createKind, onCancelCreate }: { registerMode?: RegisterMode } & DirectSystem = {}) {
  const { readWorkspace, commandWorkspace, language, t, profile, demoMode } = useOutletContext<WorkspaceContext>();
  const read = useMemo<Read | undefined>(() => !demoMode && readWorkspace ?
    ((path, signal) => readWorkspace(path, signal, language)) : undefined, [readWorkspace, language, demoMode]);
  const [revision, refresh] = useState(0);
  const [failure, setFailure] = useState<Message>();
  const [writePending, setWritePending] = useState(false);
  const dirty = useRef(false);
  const creationReadback = useRef(false);
  const discard = useCallback(()=>!writePending && !creationReadback.current && (!dirty.current || window.confirm(t('pipelineDiscard'))),[writePending,t]);
  useLayoutEffect(()=>{ if(draftGuard) { draftGuard.current=discard; return ()=>{draftGuard.current=()=>true;}; } },[draftGuard,discard]);
  const markDirty = useCallback((value:boolean)=>{dirty.current=value;},[]);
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
  const content = <>{failure || actor.failure ? <p role="alert">{t((failure || actor.failure)!)}</p>
      : actor.value && read ? actor.value.userTypeCode === 'HUMAN'
        ? <Admission key={actor.value.userId + ':' + actor.value.companyId + ':' + language + ':' + revision + ':' + (directSystemId ?? '')}
          {...{ read, t, language, stop, writePending, setWritePending, directSystemId, directSystemSection, onAcknowledged, markDirty, discard, onRegisterCreated, createKind, onCancelCreate }} creationReadback={createKind || directSystemId ? creationReadback : undefined} send={commandWorkspace} company={actor.value.companyId} registerMode={registerMode} />
        : <p role="alert">{t('orgHumanOnly')}</p>
      : actor.loading ? <p role="status">{t('workspaceReadLoading')}</p> : <p>{t('workspaceReadDenied')}</p>}</>;
  if (createKind) return <WorkspaceLayout title={t('orgCreate') + ' · ' + t(createKind === 'systems' ? 'navPipelineSystems' : 'navPipelines')}>
    <div className="net-management asset-creation-workspace">
      <nav className="network-views"><button type="button" className="secondary" disabled={writePending} onClick={()=>{if(discard()) onCancelCreate?.();}}>{t('orgBackToRecords')}</button></nav>
      {content}
    </div>
  </WorkspaceLayout>;
  if(directSystemId) return <section className="net-management">{content}
    {(failure||actor.failure)&&<button type="button" disabled={writePending} onClick={()=>{uncertain.current=false;setFailure(undefined);refresh(v=>v+1);}}>{t('orgRefresh')}</button>}
  </section>;
  return <ManagementPage area={t('management')} title={t(registerMode === 'systems' ? 'navPipelineSystems' : registerMode === 'pipelines' ? 'navPipelines' : 'netTitle')} className="net-management management-enterprise" hint={t('netHint')}
    actions={<button disabled={writePending} onClick={() => { uncertain.current = false; setFailure(undefined); refresh(v => v + 1); }}>{t('orgRefresh')}</button>}>
    {content}
  </ManagementPage>;
}

function Admission({ company, ...props }: Omit<Scope, 'company' | 'writable'> & Creation & { company: number; registerMode?: RegisterMode; onRegisterCreated?:(kind:RegisterMode,id:string)=>void; directSystemId?: string; directSystemSection?: SystemSection; onAcknowledged?:()=>void; markDirty:(dirty:boolean)=>void; discard:()=>boolean }) {
  const decode = useCallback((raw: unknown) => companyPermissions(raw, company), [company]);
  const state = useScopedRead(props.read, String(company), withQuery('/me/permissions', { companyId: company }), decode);
  if (state.failure || state.value && !state.value.includes(api.readPermission))
    return <p role="alert">{props.t(state.failure ?? 'workspaceReadDenied')}</p>;
  if (!state.value) return <p role="status">{props.t('workspaceReadLoading')}</p>;
  if (props.createKind && !(props.send && state.value.includes(api.managePermission))) return <p role="alert">{props.t('workspaceReadDenied')}</p>;
  return <Directory {...props} company={String(company)} writable={Boolean(props.send && state.value.includes(api.managePermission))}
    embedded={props.directSystemId ? {view:props.directSystemSection ? {kind:props.directSystemSection,systemId:props.directSystemId} : {kind:'systems',systemId:props.directSystemId,detail:true},systemInformation:!props.directSystemSection,onAcknowledged:props.onAcknowledged??(()=>{}),onDirty:props.markDirty,guard:props.discard} : undefined} />;
}

type Screen = { system?: api.Row; selected?: api.Row; page: api.Page<api.Row>; after: string; segmentOrder?: string[] };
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
async function load(scope: Scope, view: View, signal: AbortSignal, receipt?: Receipt, embedded = false): Promise<Screen> {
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
  // Resolve segment position from the admitted, unfiltered continuation chain.
  // A detail outside the current register page is not an invented neighbour.
  if (embedded && kind === 'segments' && selected) {
    const segmentOrder: string[] = [];
    let cursor = '0';
    let selectedPage: api.Page<api.Row> | undefined;
    let selectedAfter = '0';
    while (true) {
      const current = api.page(await get(listUrl(scope.company, { ...view, search: undefined }, cursor)), kind, view, cursor, system);
      segmentOrder.push(...current.items.map(row => row.id));
      if (current.items.some(row => row.id === selected.id)) { selectedPage = current; selectedAfter = cursor; }
      if (!current.next) break;
      cursor = current.next;
    }
    if (!selectedPage) throw new api.Changed();
    return { system, selected, page: selectedPage, after: selectedAfter, segmentOrder };
  }
  // The supplier endpoint is pipeline-scoped; exhaust its admitted cursor chain before filtering.
  if (embedded && kind === 'suppliers' && view.segmentId) {
    await detail('segments', view.segmentId, system);
    const items: api.Row[] = [];
    let cursor = '0';
    while (true) {
      const current = api.page(await get(listUrl(scope.company, { ...view, search: undefined }, cursor)), kind, view, cursor, system);
      items.push(...current.items.filter(row => row.values.pipelineSegmentId === view.segmentId));
      if (!current.next) break;
      cursor = current.next;
    }
    const selected = receipt ? items.find(row => row.id === receipt.resourceId) : undefined;
    if (receipt && !selected) throw new Error('Missing segment supplier readback');
    return { system, selected, page: { items }, after: '0' };
  }
  if (embedded && kind === 'systems' && selected) return { system, selected, page: { items: [selected] }, after: '0' };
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
      if (embedded && kind === 'segments' && page.items.length) return load(scope, { ...view, detail: true, segmentId: page.items[0].id, stamp: system }, signal, undefined, true);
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

const systemSummaryKeys = ['code','ownerOrganizationUnitId','nameEn','nameFr','nameAr','pipelineSystemTypeId','operationalStatusId','productId'];
const pipelineSummaryKeys = ['pipelineSystem','code','name','ownerOrganizationUnitId','pipelineTypeId','operationalStatusId','product','installationDate','commissioningDate','decommissioningDate','retirementDate'];

export function Directory(scope: Scope & Creation & { markDirty?: (dirty:boolean)=>void; discard?:()=>boolean; registerMode?: RegisterMode; onRegisterCreated?:(kind:RegisterMode,id:string)=>void; embedded?: { view: View; nestedCoordinates?: boolean; nestedSuppliers?: boolean; systemInformation?: boolean; onCollapse?: () => void; onAcknowledged: () => void; onDirty: (dirty: boolean) => void; guard: () => boolean } }) {
  const { t, language, stop, writable, read, company, writePending, registerMode } = scope;
  const location = useLocation();
  const createKind = scope.createKind ?? location.state?.registerCreate;
  const navigateRoute = useNavigate();
  const [route, setRoute] = useState<{ view: View; receipt?: Receipt; conflict?: boolean }>(() => {
    if (scope.embedded) return { view: scope.embedded.view };
    const state = location.state;
    const origin = state?.topologyRegister;
    const valid = (value: unknown): value is string => typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
    const paging = { after: origin?.after === '0' || valid(origin?.after) ? origin.after : undefined,
      search: typeof origin?.search === 'string' ? origin.search.slice(0, 160) : undefined };
    const fromRegister = createKind === 'pipelines' && typeof state?.registerOrigin === 'string' && state.registerOrigin.startsWith('/network/pipelines?') ? new URLSearchParams(state.registerOrigin.split('?')[1]).get('systemId') : undefined;
    if(valid(fromRegister)) return {view:{kind:'pipelines',systemId:fromRegister}};
    if (registerMode === 'systems' || !valid(origin?.systemId))
      return { view: registerMode && origin?.register === registerMode ? { ...start, ...paging } : start };
    if (!registerMode && state?.topologyLegacy === true && valid(origin.pipelineId)) return { view: { kind: 'pipelines', systemId: origin.systemId, pipelineId: origin.pipelineId, detail: true } };
    return { view: { kind: 'pipelines', systemId: origin.systemId, ...paging } };
  });
  const [screen, setScreen] = useState<Screen>();
  const [edit, setEdit] = useState<api.Edit>();
  const creationStarted = useRef(false);
  const [coordinatesOpen, setCoordinatesOpen] = useState(false);
  const [suppliersOpen, setSuppliersOpen] = useState(false);
  const [coordinateDirty, setCoordinateDirty] = useState(false);
  const [coordinatePages, setCoordinatePages] = useState<{ after: string; seen: string[] }[]>([]);
  const [focusedTab, setFocusedTab] = useState<number>();
  const context = useRef<Context>({});
  const activeRead = useRef<AbortController | null>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const registerRef = useRef<HTMLElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const pendingFocus = useRef<'register' | 'detail' | undefined>(undefined);
  const { view, receipt } = route;
  const { kind, systemId, pipelineId } = view;
  const segmentId = view.segmentId ?? (kind === 'segments' ? screen?.selected?.id : undefined);
  const activeTab = primary(kind);
  const activeIndex = tabs.indexOf(activeTab);
  const ready = hasParents(view);
  const locked = writePending || Boolean(receipt && !screen);
  useLayoutEffect(()=>{ if(scope.creationReadback) scope.creationReadback.current=Boolean(receipt && !screen); return ()=>{if(scope.creationReadback)scope.creationReadback.current=false;}; },[scope.creationReadback,receipt,screen]);
  const { system, selected, page } = screen ?? {};
  const systemName = (row: api.Row) => row.values['name' + language[0].toUpperCase() + language.slice(1)]
    || row.values.nameEn || row.values.nameFr || row.values.nameAr || row.values.code;
  function navigate(next: View, ack?: Receipt, conflict = false) {
    if (!ack && !conflict && scope.embedded && !scope.embedded.guard()) return;
    activeRead.current?.abort();
    if (ack || conflict) setCoordinatePages([]);
    // Never carry a descendant to another root or another selected pipeline.
    const previous = context.current;
    if (!next.systemId || next.systemId !== previous.systemId) context.current = {};
    else if (next.kind === 'pipelines' && !next.detail) context.current = { systemId: previous.systemId, stamp: previous.stamp };
    else if ((next.pipelineId && next.pipelineId !== previous.pipelineId) || (next.kind === 'segments' && !next.detail))
      context.current = { systemId: previous.systemId, pipelineId: next.pipelineId, stamp: previous.stamp };
    scope.embedded?.onDirty(false);
    // Store presentation origin on this history entry only; restoring it still
    // repeats the actor, company, parent and record checks.
    if (registerMode && !scope.embedded && !ack && !next.detail) {
      navigateRoute({ pathname: location.pathname, search: location.search }, { replace: true,
        state: { topologyRegister: { register: registerMode, systemId: next.kind === 'pipelines' ? next.systemId : undefined,
          after: next.after, search: next.search } } });
    }
    setCoordinatesOpen(false); setSuppliersOpen(false); setCoordinateDirty(false); setScreen(undefined); setEdit(undefined); setRoute({ view: next, receipt: ack, conflict });
  }
  useLayoutEffect(() => {
    if (!ready) return;
    const request = new AbortController();
    activeRead.current = request;
    load(scope, view, request.signal, receipt, Boolean(scope.embedded)).then(result => {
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
      if (receipt) {
        scope.embedded?.onAcknowledged();
        if(receipt.edit.action==='create' && (kind==='systems'||kind==='pipelines') && createKind===kind) scope.onRegisterCreated?.(kind,receipt.resourceId);
      }
    }).catch(error => {
      if (request.signal.aborted) return;
      if (error instanceof IdentityApiError && [401, 403].includes(error.status)) stop('workspaceReadDenied');
      else if (receipt) stop('orgCommandUnknown');
      else if (error instanceof api.Changed && !route.conflict) {
        // A stale context is not permission to restore its descendants.
        if (view.stamp && !scope.embedded) navigate(start, undefined, true);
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
  useLayoutEffect(()=>{
    if (!creationStarted.current && editable && createKind === kind && !selected) {
      creationStarted.current=true; setEdit({kind,action:'create'});
    }
  },[editable,kind,createKind,selected]);
  function choose(row: api.Row) {
    if (locked || registerMode && edit) return;
    pendingFocus.current = 'detail';
    const current = { ...view, after: screen?.after ?? view.after, seen: receipt ? undefined : view.seen };
    if (registerMode === 'systems' && kind === 'systems') {
      navigateRoute('/network?' + new URLSearchParams({ context: 'pipeline-system:' + row.id }));
      return;
    }
    if ((registerMode === 'pipelines' || createKind === 'pipelines') && kind === 'systems') {
      pendingFocus.current = 'register';
      navigate({ kind: 'pipelines', systemId: row.id, stamp: row });
      return;
    }
    if (kind === 'pipelines' && systemId) {
      navigateRoute('/network/pipelines/' + encodeURIComponent(row.id), { state: { topologyRegister: {
        systemId, pipelineId: row.id, after: current.after, search: current.search, ...(registerMode === 'pipelines' ? { register: 'pipelines' } : {}) } } });
      return;
    }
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
  const canCreate = editable && kind !== 'nodes' && !(kind === 'systems' && (selected || registerMode === 'pipelines' || scope.createKind === 'pipelines'));
  const register = page && <>
    <ManagementToolbar title={label(t, kind) + (kind === 'coordinates' ? ' · WGS84' : '')}
      actions={canCreate && <button data-action="create" disabled={locked || Boolean(edit) || coordinateDirty}
        onClick={() => setEdit({ kind, action: 'create' })} aria-label={actionLabel(t,kind,'create')} title={actionLabel(t,kind,'create')}>{actionLabel(t, kind, 'create')}</button>}>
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
      <button disabled={locked || Boolean(registerMode && edit)} aria-pressed={selected?.id === row.id} onClick={() => choose(row)}>{kind === 'pipelines' ? row.values.name || row.values.code : registerMode && kind === 'systems' ? systemName(row) : title(row, language)}</button>
      {!api.hasDetail(kind) && kind === 'coordinates' && <span>{t('netSequence')}: <bdi>{row.values.sequence}</bdi></span>}
    </li>)}</ManagementRegister>
    <fieldset className="net-paging" disabled={locked}>
      <Pager after={screen!.after} next={page.next ?? null} move={choosePage} t={t} />
    </fieldset>
  </>;
  const segmentWorkspace = Boolean(scope.embedded && kind === 'segments');
  const embeddedSegment = segmentWorkspace && Boolean(selected);
  const coordinateWorkspace = Boolean(scope.embedded?.nestedCoordinates && kind === 'coordinates');
  const createIcon = canCreate && <button type="button" data-action="create" aria-label={actionLabel(t, kind, 'create')} title={actionLabel(t, kind, 'create')} disabled={locked || Boolean(edit) || coordinateDirty} onClick={() => setEdit({ kind, action: 'create' })}>+</button>;
  const segmentPosition = selected && screen?.segmentOrder ? screen.segmentOrder.indexOf(selected.id) : -1;
  function moveSegment(offset: number) {
    const id = screen?.segmentOrder?.[segmentPosition + offset];
    if (locked || edit || coordinateDirty || segmentPosition < 0 || !id) return;
    navigate({ kind: 'segments', systemId, pipelineId, segmentId: id, detail: true, stamp: system });
  }
  const systemInformation = Boolean(scope.embedded?.systemInformation && kind === 'systems' && view.detail);
  const inlineSystem = Boolean(systemInformation && selected && edit && edit.action !== 'create');
  const inlineSegment = Boolean(scope.embedded && kind === 'segments' && selected && edit && edit.action !== 'create');
  const inspector = <>
    {!segmentWorkspace && !systemInformation && (selected || edit) && <button type="button" className="net-back" disabled={locked} onClick={backToRecords}>{t('orgBackToRecords')}</button>}
    {edit && editable && !inlineSegment && !inlineSystem ? <Editor {...{ scope, view, system, edit, done }} onDirty={scope.embedded?.onDirty} close={() => {
      scope.embedded?.onDirty(false);
      pendingFocus.current = selected ? 'detail' : 'register';
      setEdit(undefined);
    }} stale={() => {
      pendingFocus.current = selected ? 'detail' : 'register';
      navigate({ ...view, after: undefined, stamp: undefined, seen: undefined, selectedId: undefined }, undefined, true);
    }} /> : selected ? <div data-selected-record={selected.id}>
      <article className={embeddedSegment ? "physical-facts segment-management-detail" : systemInformation ? "system-information-detail pipeline-information" : "org-detail"}>
        <div className="management-toolbar-line">{!systemInformation && <h2>{embeddedSegment ? selected.values.name || selected.values.code : title(selected, language)}</h2>}
          {embeddedSegment && segmentPosition >= 0 && <nav className="segment-position" aria-label={t('netSegments')}>
          <button type="button" aria-label={t('netPreviousSegment' as Message)} disabled={locked || Boolean(edit) || coordinateDirty || segmentPosition === 0} onClick={() => moveSegment(-1)}>‹</button>
          <bdi>{segmentPosition + 1} / {screen!.segmentOrder!.length}</bdi>
          <button type="button" aria-label={t('netNextSegment' as Message)} disabled={locked || Boolean(edit) || coordinateDirty || segmentPosition + 1 === screen!.segmentOrder!.length} onClick={() => moveSegment(1)}>›</button>
        </nav>}{embeddedSegment && createIcon}</div>
        {!page?.items.some(row => row.id === selected.id) && <p>{t('netOutsidePage')}</p>}
        {registerMode === 'systems' && kind === 'systems' && <Link to={'/network?' + new URLSearchParams({ context: 'pipeline-system:' + selected.id })}>{t('assetInformation')}</Link>}
        {registerMode === 'pipelines' && kind === 'pipelines' && systemId && <Link to={'/network/pipelines/' + encodeURIComponent(selected.id)}
          state={{ topologyRegister: { systemId, pipelineId: selected.id, after: screen?.after, search: view.search, register: 'pipelines' } }}>{t('assetInformation')}</Link>}
        {scope.embedded && kind==='facilities' && selected.values.facilityId && <Link to={'/network/assets/'+encodeURIComponent('facility:'+selected.values.facilityId)} onClick={event=>{if(!scope.embedded?.guard())event.preventDefault();}}>{t('assetInformation')}</Link>}
        {!registerMode && !embeddedSegment && !systemInformation && children[kind] && <div className="org-actions net-tabs">{children[kind]?.map(child =>
          <button key={child} data-section={child} disabled={locked} onClick={() => openChild(child)}>{label(t, child)}</button>)}</div>}
        {systemInformation ? <>
          {([
            { heading: t('factSummary'), actions: ['profile', 'ownership', 'status', 'product'] },
            { heading: label(t, 'lifecycle'), actions: ['lifecycle'] },
          ] as { heading: string; actions: api.Action[] }[]).map(group => {
            const action = group.actions[0];
            const active = inlineSystem && edit?.action === action;
            const keys = action === 'profile' ? systemSummaryKeys : [...new Set(group.actions.flatMap(a => [
              ...(a === 'profile' ? ['code'] : []), ...api.fields(kind, a),
            ]))];
            const fields = (editors: Readonly<Record<string, ReactNode>> = {}) => <InformationFields
              missing={t('netUnknown')} editors={editors} fields={keys.map(key => ({ key, label: key==='summarySpacer'?'':label(t, key), value: key==='summarySpacer'?null:displayValue(selected, key, t, language), empty:key==='summarySpacer', direction:key==='nameAr'?'rtl':key==='nameFr'||key==='nameEn'?'ltr':undefined }))} />;
            return <section className={"panel asset-detail pipeline-inline-section"+(action==='profile'?' system-summary-section':'')} aria-label={group.heading} key={action}>
              <div className="management-toolbar-line"><h2>{group.heading}</h2>
                {editable && !edit && <button type="button" data-action={action} disabled={locked}
                  aria-label={group.heading + ' · ' + actionLabel(t, kind, action)} title={actionLabel(t, kind, action)} onClick={() => setEdit({ kind, action, row: selected })}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m16 3 5 5-12 12-6 1 1-6Z"/><path d="m13 6 5 5"/></svg></button>}
              </div>
              {active && edit ? <Editor key={selected.id + ':' + action} {...{ scope, view, system, edit, done }} inline
                sectionActions={group.actions} onDirty={scope.embedded?.onDirty}
                close={() => { scope.embedded?.onDirty(false); setEdit(undefined); }}
                stale={() => navigate({ ...view, stamp: undefined }, undefined, true)}
                renderInline={editors => fields(editors)} /> : fields()}
            </section>;
          })}
        </> : scope.embedded && kind === 'segments' ? <>
          {([
            { heading: t('factSummary'), actions: ['profile', 'status', 'manager', 'endpoints'] },
            { heading: t('netChainage'), actions: ['chainage'] },
            { heading: t('factPhysical'), actions: ['technical'] },
            { heading: label(t, 'lifecycle'), actions: ['lifecycle'] },
          ] as { heading: string; actions: api.Action[] }[]).map(group => {
            const action = group.actions[0];
            const active = inlineSegment && edit?.action === action;
            const keys = [...new Set(group.actions.flatMap(a => [
              ...(a === 'profile' ? ['code'] : []),
              ...api.fields(kind, a).filter(key => key !== 'lengthKm' || active),
              ...(a === 'chainage' && edit?.action !== 'technical' ? ['lengthKm'] : []),
              ...(a === 'technical' ? ['constructionMaterialId', 'exteriorCoatingId', 'interiorCoatingId'].filter(key => key in selected.values) : []),
            ]))];
            const fields = (editors: Readonly<Record<string, ReactNode>> = {}) => <InformationFields
              missing={t('netUnknown')} editors={editors} fields={keys.map(key => ({ key, label: label(t, key), value: displayValue(selected, key, t, language) }))} />;
            return <section className="panel asset-detail pipeline-inline-section" aria-label={group.heading} key={action}>
              <div className="management-toolbar-line"><h2>{group.heading}</h2>
                {editable && !edit && !coordinateDirty && <button type="button" data-action={action} disabled={locked}
                  aria-label={group.heading + ' · ' + actionLabel(t, kind, action)} title={actionLabel(t, kind, action)} onClick={() => setEdit({ kind, action, row: selected })}>✎</button>}
              </div>
              {active && edit ? <Editor key={selected.id + ':' + action} {...{ scope, view, system, edit, done }} inline
                sectionActions={group.actions} onDirty={scope.embedded?.onDirty}
                close={() => { scope.embedded?.onDirty(false); setEdit(undefined); }}
                stale={() => navigate({ ...view, after: undefined, stamp: undefined, seen: undefined, selectedId: undefined }, undefined, true)}
                renderInline={editors => fields(editors)} /> : fields()}
            </section>;
          })}
        </> : <>{commandButtons}<Values row={selected} t={t} /></>}
      </article>
      {embeddedSegment && !edit && scope.embedded && <section className="segment-coordinates" aria-label={t('netCoordinates')}>
        {!coordinatesOpen && <button type="button" aria-expanded={coordinatesOpen} disabled={locked || coordinateDirty} onClick={() => { setSuppliersOpen(false); setCoordinatesOpen(open => !open); }}>{coordinatesOpen ? '▾' : '▸'} {t('netCoordinates')}</button>}
        {coordinatesOpen && <Directory key={selected.id + ':' + system?.version} {...scope} embedded={{
          view: { kind: 'coordinates', systemId, pipelineId, segmentId: selected.id, stamp: system },
          nestedCoordinates: true,
          onCollapse: () => setCoordinatesOpen(false),
          guard: scope.embedded.guard,
          onDirty: dirty => { setCoordinateDirty(dirty); scope.embedded?.onDirty(dirty); },
          onAcknowledged: () => {
            scope.embedded?.onAcknowledged();
            setCoordinateDirty(false);
            scope.embedded?.onDirty(false);
            setScreen(undefined);
            setRoute({ view: { kind: 'segments', systemId, pipelineId, segmentId: selected.id, detail: true } });
          },
        }} />}
      </section>}
      {embeddedSegment && !edit && scope.embedded && <section className="segment-coordinates" aria-label={t('netSuppliers')}>
        {!suppliersOpen && <button type="button" aria-expanded={false} disabled={locked || coordinateDirty} onClick={() => { setCoordinatesOpen(false); setSuppliersOpen(true); }}>▸ {t('netSuppliers')}</button>}
        {suppliersOpen && <Directory key={'suppliers:' + selected.id + ':' + system?.version} {...scope} embedded={{
          view: { kind: 'suppliers', systemId, pipelineId, segmentId: selected.id, stamp: system }, nestedSuppliers: true,
          onCollapse: () => setSuppliersOpen(false), guard: scope.embedded.guard,
          onDirty: dirty => { setCoordinateDirty(dirty); scope.embedded?.onDirty(dirty); },
          onAcknowledged: () => {
            scope.embedded?.onAcknowledged(); setCoordinateDirty(false); scope.embedded?.onDirty(false);
            setScreen(undefined); setRoute({ view: { kind: 'segments', systemId, pipelineId, segmentId: selected.id, detail: true } });
          },
        }} />}
      </section>}
    </div> : <>{segmentWorkspace && createIcon}<p>{t('orgSelectRecord')}</p></>}
  </>;
  if (scope.embedded?.nestedSuppliers && kind === 'suppliers') {
    const keys = ['partyId', 'supplyDate', 'contractReference', 'batchReference'];
    const cells = (row?: api.Row, fields: Readonly<Record<string, ReactNode>> = {}) => keys.map(key => <span key={key} data-value={key}>{fields[key] ?? (row ? displayValue(row, key, t, language) : '—')}</span>);
    const editor = (current: api.Edit) => <Editor key={current.row?.id ?? 'create'} {...{ scope, view, system, done }} edit={current} inline
      onDirty={scope.embedded?.onDirty} close={() => { scope.embedded?.onDirty(false); setEdit(undefined); }}
      stale={() => navigate({ ...view, stamp: undefined }, undefined, true)}
      renderInline={fields => <div className="coordinate-inline-row supplier-inline-row">{cells(current.row, fields)}</div>} />;
    return <div className="coordinate-inline-register">
      {route.conflict && <p role="alert">{t('facConflict')}</p>}
      {receipt && screen && <p role="status" data-saved={receipt.resourceId}>{t('orgSaved')}</p>}
      <div className="management-toolbar-line">
        <button type="button" aria-expanded={true} disabled={locked || Boolean(edit)} onClick={scope.embedded.onCollapse}>▾ {t('netSuppliers')}</button>
        <nav className="segment-position" aria-label={t('netSuppliers')}>
          <button type="button" aria-label={t('segmentPrevious')} disabled>‹</button>
          <bdi>1</bdi>
          <button type="button" aria-label={t('orgNext')} disabled>›</button>
        </nav>{createIcon}
      </div>
      {!screen ? <p role="status">{t('workspaceReadLoading')}</p> : <>
        <div className="coordinate-inline-row supplier-inline-row coordinate-inline-heading">{keys.map(key => <span key={key}>{label(t, key)}</span>)}<span /><span /></div>
        {edit?.action === 'create' && editor(edit)}
        {page?.items.map(row => <div key={row.id} data-record={row.id}>{edit?.row?.id === row.id ? editor(edit) : <div className="coordinate-inline-row supplier-inline-row">{cells(row)}<span />{editable && <button type="button" data-action="correct" aria-label={actionLabel(t, kind, 'correct')} disabled={locked || Boolean(edit)} onClick={() => setEdit({ kind, action: 'correct', row })}>✎</button>}</div>}</div>)}
      </>}
    </div>;
  }
  if (scope.embedded && kind === 'facilities') {
    const name = (row?:api.Row) => row?.refs.facilityId?.label ?? t('netUnknown');
    const code = (row?:api.Row) => row?.refs.facilityId?.code ?? t('netUnknown');
    const cells = (row?:api.Row, fields:Readonly<Record<string,ReactNode>>={}) => <>
      <span data-value="code">{row ? code(row) : '—'}</span>
      <span data-value="facilityId">{fields.facilityId ?? name(row)}</span>
    </>;
    const editor = (current:api.Edit) => <Editor key={current.row?.id??'create'} {...{scope,view,system,done}} edit={current} inline
      onDirty={scope.embedded?.onDirty} close={()=>{scope.embedded?.onDirty(false);setEdit(undefined);}}
      stale={()=>navigate({...view,stamp:undefined,after:undefined,seen:undefined,selectedId:undefined},undefined,true)}
      renderInline={fields=><div className="coordinate-inline-row">{cells(current.row,fields)}</div>}/>;
    return <section className="panel system-facility-workspace" aria-label={t('navFacilities')}>
      <div className="coordinate-inline-register">
        {route.conflict&&<p role="alert">{t('facConflict')}</p>}
        {system?.revisionBlocked&&<p role="note">{t('netFrozen')}</p>}
        {receipt&&screen&&<p role="status" data-saved={receipt.resourceId}>{t('orgSaved')}</p>}
        <div className="management-toolbar-line">
          <h2>{t('navFacilities')}</h2>
          <nav className="segment-position" aria-label={t('navFacilities')}>
            <button type="button" aria-label={t('segmentPrevious')} disabled={!screen||locked||Boolean(edit)||!coordinatePages.length} onClick={()=>{
              const previous=coordinatePages.at(-1);if(!previous||locked||edit)return;
              setCoordinatePages(history=>history.slice(0,-1));navigate({...listView(view),after:previous.after,seen:previous.seen,stamp:system});
            }}>‹</button><bdi>{coordinatePages.length+1}</bdi>
            <button type="button" aria-label={t('orgNext')} disabled={!screen||locked||Boolean(edit)||!page?.next} onClick={()=>{
              if(!screen||!page?.next||locked||edit)return;
              setCoordinatePages(history=>[...history,{after:screen.after,seen:view.seen??[]}]);choosePage(page.next);
            }}>›</button>
          </nav>{createIcon}
        </div>
        {!screen?<p role="status">{t('workspaceReadLoading')}</p>:<>
          <div className="coordinate-inline-row coordinate-inline-heading"><span>{t('netCode')}</span><span>{t('netName')}</span><span/><span/></div>
          {edit?.action==='create'&&editor(edit)}
          {page?.items.map(row=><div key={row.id} data-record={row.id}>
            {edit?.row?.id===row.id?editor(edit):<div className="coordinate-inline-row">
              <span data-value="code"><Link to={'/network/assets/'+encodeURIComponent('facility:'+row.values.facilityId)} onClick={event=>{if(!scope.embedded?.guard())event.preventDefault();}}>{code(row)}</Link></span>
              <span data-value="facilityId">{name(row)}</span><span/>
              {editable&&<button type="button" data-action="unlink" title={actionLabel(t,kind,'unlink')} aria-label={actionLabel(t,kind,'unlink')} disabled={locked||Boolean(edit)}
                onClick={()=>setEdit({kind,action:'unlink',row})}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 10v7m4-7v7"/></svg></button>}
            </div>}
          </div>)}
        </>}
      </div>
    </section>;
  }
  if (coordinateWorkspace) {
    const keys = ['sequence', 'chainageKm', 'latitudeDeg', 'longitudeDeg', 'elevationM'];
    const cells = (row?: api.Row, fields: Readonly<Record<string, ReactNode>> = {}) => keys.map(key => <span key={key} data-value={key}>{fields[key] ?? (row ? displayValue(row, key, t, language) : '—')}</span>);
    const editor = (current: api.Edit) => <Editor key={current.row?.id ?? 'create'} {...{ scope, view, system, done }} edit={current} inline
      onDirty={scope.embedded?.onDirty} close={() => { scope.embedded?.onDirty(false); setEdit(undefined); }}
      stale={() => navigate({ ...view, after: undefined, stamp: undefined, seen: undefined, selectedId: undefined }, undefined, true)}
      renderInline={fields => <div className="coordinate-inline-row">{cells(current.row, fields)}</div>} />;
    return <div className="coordinate-inline-register">
      {route.conflict && <p role="alert">{t('facConflict')}</p>}
      {receipt && screen && <p role="status" data-saved={receipt.resourceId}>{t('orgSaved')}</p>}
      <div className="management-toolbar-line">
        <button type="button" aria-expanded={true} disabled={locked || Boolean(edit)} onClick={scope.embedded?.onCollapse}>▾ {t('netCoordinates')}</button>
        <nav className="segment-position" aria-label={t('netCoordinates')}>
          <button type="button" aria-label={t('segmentPrevious')} disabled={!screen || locked || Boolean(edit) || !coordinatePages.length} onClick={() => {
            const previous = coordinatePages[coordinatePages.length - 1];
            if (!previous || locked || edit) return;
            setCoordinatePages(history => history.slice(0, -1));
            navigate({ ...listView(view), after: previous.after, seen: previous.seen, stamp: system });
          }}>‹</button>
          <bdi>{coordinatePages.length + 1}</bdi>
          <button type="button" aria-label={t('orgNext')} disabled={!screen || locked || Boolean(edit) || !page?.next} onClick={() => {
            if (!screen || !page?.next || locked || edit) return;
            setCoordinatePages(history => [...history, { after: screen.after, seen: view.seen ?? [] }]);
            choosePage(page.next);
          }}>›</button>
        </nav>{createIcon}
      </div>
      {!screen ? <p role="status">{t('workspaceReadLoading')}</p> : <>
        <div className="coordinate-inline-row coordinate-inline-heading">{keys.map(key => <span key={key}>{label(t, key)}</span>)}<span /></div>
        {edit?.action === 'create' && editor(edit)}
        {page?.items.map(row => <div key={row.id} data-record={row.id}>
          {edit?.row?.id === row.id ? editor(edit) : <div className="coordinate-inline-row">{cells(row)}
            {editable && <button type="button" data-action="correct" aria-label={actionLabel(t, kind, 'correct')} disabled={locked || Boolean(edit)} onClick={() => setEdit({ kind, action: 'correct', row })}>✎</button>}
          </div>}
        </div>)}
      </>}
    </div>;
  }
  if (scope.createKind) return <section className={kind==='systems'&&scope.createKind==='pipelines'?"panel asset-detail":"canonical-information"}>
    {route.conflict && <p role="alert">{t('facConflict')}</p>}
    {system?.revisionBlocked && <p role="note">{t('netFrozen')}</p>}
    {scope.createKind==='pipelines' && system && !receipt && <button type="button" disabled={locked} onClick={()=>{if(scope.discard?.()===false)return;creationStarted.current=false;scope.markDirty?.(false);navigate(start);}}>{t('navChangeSystem')}</button>}
    {!screen ? <p role="status">{t('workspaceReadLoading')}</p> : kind === 'systems' && scope.createKind === 'pipelines' ?
      <><p>{t('netChooseSystem')}</p>{register}</> :
      receipt ? <p role="status">{t('workspaceReadLoading')}</p> :
      edit ? <Editor {...{scope,view,system,edit,done}} inline onDirty={scope.markDirty}
        renderInline={editors=>{
          const fields=(keys:string[],className?:string)=><InformationFields className={className} missing={t('netUnknown')} editors={editors} fields={keys.map(key=>({
            key,label:key==='summarySpacer'?'':key==='pipelineSystem'?t('systemScope'):key==='product'?t('product'):label(t,key),
            value:key==='pipelineSystem'?system?.values.code:key==='product'?system?.refs.productId?.code:null,
            empty:key==='summarySpacer',direction:key==='nameAr'?'rtl':key==='nameFr'||key==='nameEn'?'ltr':undefined
          }))}/>;
          const section=(heading:string,body:ReactNode,className='')=><InformationSection heading={heading} className={'pipeline-inline-section '+className}>{body}</InformationSection>;
          if(kind==='systems')return <>{section(t('factSummary'),fields(systemSummaryKeys),'system-summary-section')}{section(label(t,'lifecycle'),fields(api.fields(kind,'lifecycle')))}</>;
          return <>
            {section(t('factSummary'),fields(pipelineSummaryKeys,'pipeline-summary-fields'))}
            {section(t('factPhysical'),fields(['lengthKm','nominalConstructionMaterial','nominalDiameter','nominalThickness','nominalRoughness']))}
            {section(t('pipelineLimits'),<InformationLimitsTable heading={t('pipelineLimits')} item={t('limitItem')} design={t('factDesign')} operating={t('limitOperating')} rows={
               ([['limitMaxPressure','designMaxPressureBarAbsolute','operatingMaxPressureBarAbsolute'],['limitMinPressure','designMinPressureBarAbsolute','operatingMinPressureBarAbsolute'],['limitCapacity','designCapacity','operatingCapacity']] as const).map(([heading,design,operating])=>({key:heading,label:t(heading),design:editors[design],operating:editors[operating]}))
            }/>,'pipeline-limits')}
            {section(t('netEndpoints'),fields(api.fields(kind,'endpoints')),'pipeline-endpoints')}
          </>;
        }}
        close={()=>{scope.markDirty?.(false);scope.onCancelCreate?.();}}
        stale={()=>{scope.markDirty?.(false);creationStarted.current=false;navigate({...view,stamp:undefined},undefined,true);}}/> :
      system?.revisionBlocked ? null : <p role="status">{t('workspaceReadLoading')}</p>}
  </section>;
  if (scope.embedded) return <section className={systemInformation ? "canonical-information" : "panel"}>
    {system && !segmentWorkspace && !systemInformation && <p className="net-version">{t('netVersion')} <bdi>{system.version}</bdi></p>}
    {system?.revisionBlocked && <p role="note">{t('netFrozen')}</p>}
    {route.conflict && <p role="alert">{t('facConflict')}</p>}
    {receipt && screen && <p role="status" data-saved={receipt.resourceId}>{t('orgSaved')}</p>}
    {kind === 'coordinates' && segmentId && !scope.embedded.nestedCoordinates && <button disabled={locked} onClick={() => navigate({kind: 'segments', systemId, pipelineId})}>{t('netSegments')}</button>}
    {screen ? segmentWorkspace || systemInformation ? <section ref={detailRef} tabIndex={-1} aria-label={t('netDetails')}>{inspector}</section> : <ManagementWorkspace registerLabel={label(t, kind)} detailLabel={t('netDetails')} register={register} detail={inspector} {...{registerRef, detailRef}} /> : <p role="status">{t('workspaceReadLoading')}</p>}
  </section>;
  if (registerMode) return <>
    <div className="org-actions">
      {([['/management/network', 'managementNetwork'], ['/network', 'topology'], ['/network/assets', 'table'], ['/engineering', 'engineering']] as const)
        .map(([to, message]) => <Link key={to} to={to} aria-disabled={locked || Boolean(edit)}
          onClick={event => { if (locked || edit) event.preventDefault(); }}>{t(message)}</Link>)}
      {registerMode === 'pipelines' && kind === 'pipelines' && <button type="button" disabled={locked || Boolean(edit)}
        onClick={() => { pendingFocus.current = 'register'; navigate(start); }}>{t('navChangeSystem')}</button>}
    </div>
    {registerMode === 'pipelines' && kind === 'systems' && <p>{t('netChooseSystem')}</p>}
    {system && kind === 'pipelines' && <p>{t('systemScope')}: <bdi>{systemName(system)}</bdi></p>}
    {!screen ? <p role="status">{t('workspaceReadLoading')}</p> : <>
      {system?.revisionBlocked ? <p role="note">{t('netFrozen')}</p> : !writable && <p>{t('netReadOnly')}</p>}
      {route.conflict && !edit && <p role="alert">{t('facConflict')}</p>}
      {receipt && !edit && <p role="status" data-saved={receipt.resourceId}>{t('orgSaved')} #{receipt.resourceId}</p>}
      <div className="net-workspace" data-net-selected={Boolean(selected || edit)}>
        <ManagementWorkspace registerLabel={label(t, kind)} detailLabel={t('netDetails')} register={register}
          detail={kind === 'systems' && registerMode === 'pipelines' ? <p>{t('netChooseSystem')}</p> : inspector}
          {...{registerRef, detailRef}} />
      </div>
    </>}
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

function Values({ row, t, keys = Object.keys(row.values), editors = {}, composition = false, language = 'en' }: { composition?: boolean; language?: Language; row: api.Row; t: Translate; keys?: string[]; editors?: Readonly<Record<string, ReactNode>> }) {
  if (!keys.length) return null;
  return <dl className={composition ? "record-fields" : "net-values"}>{keys.map(key => { const value = row.values[key]; return (
    <div key={key}><dt>{label(t, key)}</dt><dd data-value={key}>{editors[key] ?? <bdi>
      {composition ? displayValue(row, key, t, language) : row.refs[key] ? caption(row.refs[key], t) : !value ? t('netUnknown') :
        api.catalogs[key] ? '#' + value + ' · ' + t('netUnavailable') : value}
    </bdi>}</dd></div>); })}</dl>;
}


function displayValue(row: api.Row, key: string, t: Translate, language: Language) {
  const value = row.values[key];
  if (row.refs[key]) return row.refs[key].label || t('netUnknown');
  if (!value) return t('netUnknown');
  if (api.catalogs[key] || ['constructionMaterialId', 'exteriorCoatingId', 'interiorCoatingId'].includes(key)) return t('netUnavailable');
  return api.decimal(key) && !['latitudeDeg', 'longitudeDeg'].includes(key) ? engineeringDisplay(value, language, t) : value;
}

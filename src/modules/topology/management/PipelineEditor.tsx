import { PageSizeSelector, usePageSize, sizedPath, type PageSizeControl } from '../../../components/register/PageSizeSelector';
import Autocomplete from "@mui/material/Autocomplete";
import TextField from "@mui/material/TextField";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ManagementCommand } from '../../../shell/ManagementLayout';
import type { Message, Translate } from '../../../shared/i18n/i18n';
import type { WorkspaceContext } from '../../../shell/Shell';
import { IdentityApiError } from '../../../api/client/identityApi';
import { useScopedRead } from '../../../shared/hooks/useScopedRead';
import * as api from './topologyManagementApi';
import { companyPermissions, managementProfile, withQuery } from '../../organization/organizationApi';
type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type Send = NonNullable<WorkspaceContext['commandWorkspace']>;
export type Scope = { read: Read; send?: Send; company: string; t: Translate; language: WorkspaceContext['language']; stop: (message: Message) => void; writable: boolean; writePending: boolean; setWritePending: (value: boolean) => void };
export type View = api.Parent & { kind: api.Kind; detail?: boolean; selectedId?: string; after?: string; search?: string; seen?: string[]; size?: number; stamp?: api.Stamp };
export type Receipt = ReturnType<typeof api.acknowledge> & { edit: api.Edit; code?: string };
export function Pager({ after, next, move, t, paging, disabled = false }: { disabled?: boolean; paging: PageSizeControl; after: string; next: string | null; move: (cursor: string) => void; t: Translate }) {
  return <div className="org-actions">
    <PageSizeSelector {...paging} t={t} disabled={disabled} />
    {after !== '0' && <button type="button" disabled={disabled} onClick={() => move('0')}>{t('orgFirst')}</button>}
    {next && <button type="button" disabled={disabled} onClick={() => move(next)}>{t('orgNext')}</button>}
  </div>;
}

export const label = (t: Translate, k: string) => t(('net' + k[0].toUpperCase() + k.slice(1)) as Message);
export const actionLabel = (t: Translate, kind: api.Kind, action: api.Action) =>
  kind === 'facilities' && action === 'create' ? t('netLink') : label(t, action);
export function title(row: api.Row, lang: Scope['language']) {
  const v = row.values;
  const reference = row.refs.facilityId ?? row.refs.partyId;
  return [v.code, v.name || v['name' + lang[0].toUpperCase() + lang.slice(1)] || v.nameEn || v.nameFr || v.nameAr || reference?.label || reference?.code,
    '#' + row.id].filter(Boolean).join(' · ');
}
export function caption(ref: api.Ref, t: Translate) {
  return [ref.label, ref.code, '#' + ref.id, ref.active === false && t('netInactive')].filter(Boolean).join(' · ');
}
type Selection = {
  scope: Scope; view: View; system?: api.Row; name: string; field: string; value: string;
  change: (key: string, value: string) => void; required: boolean; inline?: boolean; currentRef?: api.Ref;
};
function Choice({ scope, view, system, name, field, value, change, required, inline, currentRef }: Selection) {
  const { company, read, stop, t } = scope;
  const [after, move] = useState('0');
  const paging = usePageSize();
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
  const result = useScopedRead(read, company, sizedPath(api.scoped(url, company, { afterId: after, search }), paging.size), decode);
  useLayoutEffect(() => { if (result.failure) stop(result.failure); }, [result.failure, stop]);
  const items = result.value?.items ?? [];
  const [chosen, setChosen] = useState<api.Ref>();
  if ((inline || view.kind === 'segments') && ((inline && view.kind === 'facilities' && field === 'facilityId') || field === 'departureFacilityId' || field === 'arrivalFacilityId' || field === 'managerOrganizationUnitId' || (inline && field === 'ownerOrganizationUnitId') || (inline && view.kind === 'suppliers' && Boolean(view.segmentId) && field === 'partyId'))) {
    const selected = items.find(r => r.id === value) ?? (chosen?.id === value ? chosen : undefined) ?? (currentRef?.id === value ? currentRef : undefined);
    const options = selected && !items.some(r => r.id === selected.id) ? [selected, ...items] : items;
    return <div className="pipeline-facility-autocomplete" aria-busy={result.loading}>
      <input type="hidden" name={name} value={value} />
      <Autocomplete<api.Ref> fullWidth options={options} value={selected ?? null} loading={result.loading}
        filterOptions={rows => rows} getOptionLabel={r => r.label || t('netUnknown')}
        isOptionEqualToValue={(a,b) => a.id === b.id} getOptionDisabled={r => r.active === false}
        renderOption={(props,item)=>{const {key,...rest}=props;return <li key={key} {...rest} data-choice-id={item.id}>{item.label || t('netUnknown')}</li>;}}
        onInputChange={(_, text, reason) => { if (reason === 'input' || reason === 'clear') { move('0'); filter(text); } }}
        onChange={(_, ref) => { setChosen(ref ?? undefined); change(name, ref?.id ?? ''); move('0'); filter(''); }}
        renderInput={params => <TextField {...params} fullWidth size="small" placeholder={t('orgChoose')} required={required && !selected} slotProps={{...params.slotProps, htmlInput: {...params.slotProps.htmlInput, 'aria-label': label(t, field)}}} />} />
    </div>;
  }
  return <div className={inline && catalog === 'owners' ? 'net-choice pipeline-inline-owner-choice' : 'net-choice'} aria-busy={result.loading}>
    {['owners', 'facilities', 'parties'].includes(catalog) &&
      <input aria-label={t('orgSearch') + ' · ' + label(t, field)} placeholder={t('orgSearch')} maxLength={160}
        value={search} onChange={e => { move('0'); filter(e.target.value); }} />}
    <label>{!inline && label(t, field)}
      <select aria-label={label(t, field)} {...{ name, required, value }} disabled={result.loading} onChange={e => change(name, e.target.value)}>
        <option value="">—</option>
        {value && !items.some(r => r.id === value) && <option disabled value={value}>{inline ? (currentRef?.id === value ? currentRef.label || currentRef.code || t('netUnavailable') : t('netUnavailable')) : '#' + value}</option>}
        {items.map(r => <option key={r.id} value={r.id} disabled={r.active === false}>{inline ? r.label || r.code || t('netUnknown') : caption(r, t)}</option>)}
      </select>
    </label>
    {result.value && <Pager paging={{size:paging.size,resize:size=>{move('0');paging.resize(size);}}} after={after} next={result.value?.next ?? null} move={move} t={t} />}
  </div>;
}

export function Editor({ scope, view, system, edit, done, stale, close, onDirty, inline = false, renderInline, sectionActions }: {
  scope: Scope; view: View; system?: api.Row; edit: api.Edit;
  done: (receipt: Receipt) => void; stale: () => void; close: () => void; onDirty?: (dirty: boolean) => void; inline?: boolean;
  renderInline?: (fields: Readonly<Record<string, ReactNode>>) => ReactNode;
  sectionActions?: api.Action[];
}) {
  const { t, company, send, language, stop, setWritePending } = scope;
  const { kind, row, action } = edit;
  const coordinateInline = inline && (kind === 'coordinates' || kind === 'facilities' || (kind === 'suppliers' && Boolean(view.segmentId))) && Boolean(renderInline);
  const [draft, update] = useState<api.Draft>(() => {
    const values = { ...row?.values };
    if (row && kind === 'connections') for (const side of ['from', 'to']) {
      values[side] = 'existing';
      values[side + '.nodeId'] = values[side + 'NodeId'];
    }
    if (kind === 'suppliers' && view.segmentId) values.pipelineSegmentId = view.segmentId;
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
    onDirty?.(true);
    update(previous => {
      const next = { ...previous, [key]: value };
      if (key === 'pipelineId') next.pipelineSegmentId = '';
      if (key === 'from' || key === 'to') for (const k of Object.keys(next)) if (k.startsWith(key + '.')) delete next[k];
      return next;
    });
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scope.writable || !send || scope.writePending || pending.current || (!inline && !confirmed) || event.currentTarget.querySelector('[aria-busy="true"]')) return;
    const changed = sectionActions ? sectionActions.filter(a => api.fields(kind, a).some(k => (draft[k] ?? "") !== (row?.values[k] ?? ""))) : [action];
    if (!changed.length) { close(); return; }
    try { for (const a of changed) api.command(company, view, system, { ...edit, action: a }, draft); }
    catch { setError('orgInvalid'); return; }
    const controller = new AbortController();
    pending.current = controller; setBusy(true); setWritePending(true); setError(undefined);
    let currentSystem = system, currentRow = row;
    let last: Receipt | undefined;
    try {
      for (const a of changed) {
        const nextEdit = { ...edit, action: a, row: currentRow };
        const command = api.command(company, view, currentSystem, nextEdit, draft);
        const raw = await send(command, controller.signal, language);
        if (controller.signal.aborted) return;
        last = { ...api.acknowledge(raw, currentSystem, nextEdit), edit: nextEdit,
          code: a === 'create' ? draft.code?.trim().toUpperCase() : undefined };
        if (a !== changed[changed.length - 1]) {
          currentSystem = api.record(await scope.read(api.scoped(api.path('systems', view, view.systemId), company), controller.signal), 'systems', view, undefined, view.systemId);
          currentRow = api.record(await scope.read(api.scoped(api.path(kind, view, row!.id), company), controller.signal), kind, view, currentSystem, row!.id);
          if (currentSystem.version !== last.version || currentRow.version !== last.version) throw new Error('version changed');
        }
      }
      if (last && !controller.signal.aborted) done(last);
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error instanceof IdentityApiError ? error.status : 0;
      if (last) { stop('orgCommandUnknown'); return; }
      if (status === 400) { setError('orgInvalid'); confirm(false); }
      else if (status === 409) stale();
      else stop(status === 401 || status === 403 ? 'workspaceReadDenied' : 'orgCommandUnknown');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) { setBusy(false); setWritePending(false); }
    }
  }
  function field(key: string, prefix = '') {
    if (kind === 'suppliers' && view.segmentId && key === 'pipelineSegmentId') return null;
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
      {...{ scope, system, name, value, required, change, inline }} field={key} currentRef={row?.refs[key]} />;
    return <label key={name}>{!inline && label(t, key)}
      <input dir={key==='nameAr'?'rtl':key==='nameEn'||key==='nameFr'?'ltr':undefined} aria-label={label(t, key)} {...{ name, value, required }} type={key.endsWith('Date') ? 'date' : 'text'}
        inputMode={api.decimal(key) ? 'decimal' : key === 'sequence' ? 'numeric' : undefined}
        onChange={e => change(name, e.target.value)} /></label>;
  }
  const heading = actionLabel(t, kind, action);
  const keys = [...new Set((sectionActions ?? [action]).flatMap(a => api.fields(kind, a)))].flatMap(k =>
    k === 'pipelineSegmentId' && kind === 'connections' ? ['pipelineId', k] : [k]);
  const fields = Object.fromEntries(keys.map(key => [key, field(key)]));
  const actions = (
      <div className={inline ? 'org-actions pipeline-inline-actions' : 'org-actions'}>
        <button type="submit" aria-label={t('orgSubmit')} title={t('orgSubmit')}>{inline ?
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m5 12 4 4L19 6"/></svg> : t('orgSubmit')}</button>
        <button type="button" onClick={() => { if (!busy && !scope.writePending && !pending.current) { onDirty?.(false); close(); } }} aria-label={t('orgCancel')} title={t('orgCancel')}>{inline ?
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 6 12 12M18 6 6 18"/></svg> : t('orgCancel')}</button>
      </div>
  );
  const body = <>
    {!inline && <h2>{heading} · {label(t, kind)} {kind === 'coordinates' && 'WGS84'}</h2>}
    {row && !inline && <p>{title(row, language)} {action === 'unlink' && caption(row.refs.facilityId, t)}</p>}
    {error && <p role="alert">{t(error)}</p>}
    <fieldset disabled={busy || scope.writePending || !scope.writable} className={coordinateInline ? 'pipeline-inline-fields coordinate-inline-edit-fields' : inline ? 'pipeline-inline-fields' : undefined}>
      {inline && !coordinateInline && actions}
      {inline && renderInline ? renderInline(fields) : <div className="org-fields">{keys.map(key => fields[key])}</div>}
      {coordinateInline ? <label className="coordinate-inline-reason">
        <input aria-label={t('orgReason')} placeholder={t('orgReason')} name="reason" maxLength={255} required value={draft.reason ?? ''}
          onChange={e => change('reason', e.target.value)} />
      </label> : inline ? <label className="pipeline-inline-reason"><span>{t('orgReason')}</span>
        <textarea name="reason" rows={3} maxLength={255} required value={draft.reason ?? ''}
          onChange={e => change('reason', e.target.value)} />
      </label> : <label>{t('orgReason')}<input name="reason" maxLength={255} required value={draft.reason ?? ''} onChange={e => change('reason', e.target.value)} /></label>}
      {!inline && <label><input type="checkbox" required checked={confirmed} onChange={e => { confirm(e.target.checked); onDirty?.(true); }} />{t('partyConfirm')}</label>}
      {(!inline || coordinateInline) && actions}
    </fieldset>
  </>;
  return inline ? <form className="pipeline-inline-editor" aria-label={heading} onSubmit={submit}>{body}</form> :
    <ManagementCommand aria-label={heading} onSubmit={submit}>{body}</ManagementCommand>;
}

// The locator is navigation input, never authority. Both owner reads are independently admitted.
export function usePipelineOwner({ read, send, language, t, systemId, pipelineId, onAcknowledged }: {
  read?: Read; send?: NonNullable<WorkspaceContext['commandWorkspace']>;
  language: Scope['language']; t: Translate; systemId?: string; pipelineId?: string;
  onAcknowledged: () => void;
}) {
  const [revision, refresh] = useState(0);
  const [edit, setEdit] = useState<api.Edit>();
  const [dirty, setDirty] = useState(false);
  const [writePending, setWritePending] = useState(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [failure, setFailure] = useState<Message>();
  const stop = useCallback((message: Message) => { setEdit(undefined); setDirty(false); setFailure(message); }, []);
  const scopedRead = useMemo<Read | undefined>(() => read && ((path, signal) => read(path, signal, language)), [read, language]);
  const actor = useScopedRead(scopedRead, systemId && pipelineId ? 'pipeline-owner:' + revision : undefined,
    systemId && pipelineId ? '/me/profile' : undefined, managementProfile);
  const company = actor.value?.userTypeCode === 'HUMAN' ? actor.value.companyId : undefined;
  const decodePermissions = useCallback((raw: unknown) => companyPermissions(raw, company!), [company]);
  const permissions = useScopedRead(scopedRead, company === undefined ? undefined : String(company),
    company === undefined ? undefined : withQuery('/me/permissions', { companyId: company }), decodePermissions);
  const admitted = Boolean(permissions.value?.includes(api.readPermission));
  const view = useMemo<View>(() => ({ kind: 'pipelines', systemId, pipelineId, detail: true }), [systemId, pipelineId]);
  const decodeSystem = useCallback((raw: unknown) => api.record(raw, 'systems', view, undefined, systemId), [view, systemId]);
  const system = useScopedRead(scopedRead, systemId, admitted && systemId && company !== undefined ?
    api.scoped(api.path('systems', view, systemId), String(company)) : undefined, decodeSystem);
  const decodePipeline = useCallback((raw: unknown) => api.record(raw, 'pipelines', view, system.value, pipelineId), [view, system.value, pipelineId]);
  const pipeline = useScopedRead(scopedRead, pipelineId, admitted && system.value && pipelineId && company !== undefined ?
    api.scoped(api.path('pipelines', view, pipelineId), String(company)) : undefined, decodePipeline);
  const row = pipeline.value;
  const versionMatches = !receipt || (system.value?.version === receipt.version && row?.id === receipt.resourceId);
  const readFailure = system.failure || pipeline.failure || actor.failure || permissions.failure;
  const writable = Boolean(row && versionMatches && !failure && !system.value?.revisionBlocked && send && permissions.value?.includes(api.managePermission));
  const scope = scopedRead && company !== undefined ? { read: scopedRead, send, t, language, company: String(company), stop, writable, writePending, setWritePending } : undefined;
  const guard = () => !writePending && (!dirty || window.confirm(t('pipelineDiscard')));
  const reset = () => { setEdit(undefined); setDirty(false); setFailure(undefined); setReceipt(undefined); refresh(v => v + 1); };
  function begin(action: api.Action) {
    if (writable && row && guard()) { setDirty(false); setReceipt(undefined); setEdit({ kind: 'pipelines', action, row }); }
  }
  function done(ack: Receipt) {
    setEdit(undefined); setDirty(false); setReceipt(ack);
    refresh(v => v + 1);
    onAcknowledged();
  }
  const stale = () => { reset(); setFailure('facConflict'); };
  useLayoutEffect(() => {
    if (!dirty && !writePending) return;
    const listener = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', listener);
    return () => window.removeEventListener('beforeunload', listener);
  }, [dirty, writePending]);
  return { row: versionMatches && failure !== 'workspaceReadDenied' && failure !== 'orgCommandUnknown' ? row : undefined, system: system.value, admitted, writable, guard, begin, edit, receipt,
    readFailure, failure, loading: actor.loading || permissions.loading || system.loading || pipeline.loading,
    verified: Boolean(receipt && row && versionMatches), reset, writePending, scope, setDirty,
    renderEditor: (action: api.Action, renderInline?: (fields: Readonly<Record<string, ReactNode>>) => ReactNode, sectionActions?: api.Action[]) => edit?.action === action && scope && system.value &&
      <Editor key={action} scope={scope} view={view} system={system.value} edit={edit} done={done}
        stale={stale} close={() => { if (!writePending) { setEdit(undefined); setDirty(false); } }} onDirty={setDirty} inline renderInline={renderInline} sectionActions={sectionActions} /> };
}

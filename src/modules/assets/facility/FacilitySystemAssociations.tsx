import { PageSizeSelector, usePageSize, sizedPath } from '../../../components/register/PageSizeSelector';
import Autocomplete from '@mui/material/Autocomplete';
import TextField from '@mui/material/TextField';
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { IdentityApiError } from '../../../api/client/identityApi';
import type { ApiCommand } from '../../../api/client/identityApi';
import type { WorkspaceContext } from '../../../shell/Shell';
import { useScopedRead } from '../../../shared/hooks/useScopedRead';
import * as facility from './facilityManagementApi';

type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type Send = NonNullable<WorkspaceContext['commandWorkspace']>;
type Language = WorkspaceContext['language'];
type T = WorkspaceContext['t'];
type System = { id: string; version: string; code: string; label: string; blocked: boolean };
type Link = { associationId: string; facilityId: string; system: System };
type MembershipPage = { items: Link[]; nextAfterId: string | null };

const object = (raw: unknown): Record<string, unknown> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid topology association');
  return raw as Record<string, unknown>;
};
const value = (raw: unknown) => typeof raw === 'string' ? raw : (() => { throw new Error('Invalid topology text'); })();
const nullableId = (raw: unknown) => raw === null ? null : facility.id(raw);
function system(raw: unknown, language: Language): System {
  const row = object(raw);
  const id = facility.id(row.systemId);
  const version = facility.cursor(row.version);
  const code = value(row.code);
  const preferred = language === 'ar' ? row.nameAr : language === 'fr' ? row.nameFr : row.nameEn;
  const name = typeof preferred === 'string' && preferred.trim() ? preferred.trim() :
    [row.nameEn, row.nameFr, row.nameAr].find(x => typeof x === 'string' && x.trim());
  if (!code.trim() || typeof row.revisionBlocked !== 'boolean') throw new Error('Invalid system reference');
  return { id, version, code, label: typeof name === 'string' && name.trim() ? name : code, blocked: row.revisionBlocked };
}
function membership(raw: unknown, facilityId: string, language: Language, after = '0'): MembershipPage {
  const body = object(raw);
  if (facility.id(body.facilityId) !== facilityId || !Array.isArray(body.items) || body.items.length > 100) throw new Error('Invalid facility membership page');
  let previous = BigInt(facility.cursor(after));
  const items = body.items.map(item => {
    const row = object(item), ref = object(row.system);
    const id = facility.id(row.systemId), associationId = facility.id(row.associationId);
    if (BigInt(associationId) <= previous) throw new Error('Invalid membership order');
    previous = BigInt(associationId);
    if (facility.id(row.facilityId) !== facilityId || facility.id(ref.id) !== id ||
      typeof row.revisionBlocked !== 'boolean' || ref.code === null || ref.label === null) throw new Error('Invalid system association');
    const version = facility.cursor(row.version);
    const code = value(ref.code);
    const label = value(ref.label);
    if (!code.trim() || !label.trim()) throw new Error('Invalid system reference');
    return { associationId, facilityId, system: { id, version, code, label, blocked: row.revisionBlocked } };
  });
  const nextAfterId = nullableId(body.nextAfterId);
  if (nextAfterId && items.at(-1)?.associationId !== nextAfterId) throw new Error('Invalid membership cursor');
  return { items, nextAfterId };
}
function systems(raw: unknown, language: Language): System[] {
  const page = object(raw);
  if (!Array.isArray(page.items) || page.items.length > 100) throw new Error('Invalid system catalog');
  return page.items.map(item => system(item, language));
}
function receipt(raw: unknown, expectedSystem: string, version: string, resource?: string) {
  const body = object(raw);
  const systemId = facility.id(body.systemId), next = facility.cursor(body.version), entity = facility.id(body.resourceId);
  if (systemId !== expectedSystem || BigInt(next) <= BigInt(version) || resource && entity !== resource) throw new Error('Invalid system mutation receipt');
  return { version: next, resourceId: entity };
}

const saveIcon = <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m5 12 4 4L19 6"/></svg>;
const cancelIcon = <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 6 12 12M18 6 6 18"/></svg>;
const plusIcon = <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 5v14M5 12h14"/></svg>;
const removeIcon = <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m4 7 16 0M10 7V5h4v2M7 7l1 13h8l1-13"/></svg>;

/** Topology owns this relationship. Reads are facility-indexed, but commands remain system-root versioned. */
export function FacilitySystemAssociations({ facilityId, company, language, t, read, send, readable, writable,
  disabled, setPending, onDirty, onEditingChange, onFinished }: {
  facilityId: string; company: string; language: Language; t: T; read: Read; send?: Send;
  readable: boolean; writable: boolean; disabled: boolean; setPending: (pending: boolean) => void;
  onDirty: (dirty: boolean) => void; onEditingChange?: (editing: boolean) => void; onFinished?: () => void;
}) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [after, setAfter] = useState('0');
  const paging = usePageSize();
  const [history, setHistory] = useState<string[]>([]);
  const [revision, refresh] = useState(0);
  const [editing, setEditing] = useState<{ kind: 'add'; system: System | null } | { kind: 'unlink'; row: Link }>();
  const [search, setSearch] = useState('');
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<string>();
  const [success, setSuccess] = useState(false);
  const [awaitingReadback, setAwaitingReadback] = useState(false);
  const [pending, pendingState] = useState(false);
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => { onEditingChange?.(Boolean(editing)); return () => onEditingChange?.(false); }, [Boolean(editing), onEditingChange]);
  const listUrl = readable && open ? facility.scoped('/topology/facilities/' + facility.id(facilityId) + '/systems', company, { afterId: after }) : undefined;
  const decode = useCallback((raw: unknown) => membership(raw, facilityId, language, after), [facilityId, language, after]);
  const list = useScopedRead(readable ? read : undefined, company + ':' + facilityId + ':' + revision + ':' + language, sizedPath(listUrl, paging.size), decode);
  const catalogUrl = readable && editing?.kind === 'add' ? facility.scoped('/topology/systems', company, { afterId: '0', search }) : undefined;
  const decodeSystems = useCallback((raw: unknown) => systems(raw, language), [language]);
  const catalog = useScopedRead(readable ? read : undefined, company + ':facility-systems:' + revision, catalogUrl, decodeSystems);
  useLayoutEffect(() => () => { if (request.current) request.current.abort(); setPending(false); }, [setPending]);
  const present = useMemo(() => new Set(list.value?.items.map(item => item.system.id) ?? []), [list.value]);
  const choices = (catalog.value ?? []).filter(item => !present.has(item.id));
  const selectedSystem = editing?.kind === 'add' ? editing.system : null;
  const inactive = disabled || pending || awaitingReadback;
  const close = () => { if (pending) return; setEditing(undefined); setReason(''); setSearch(''); setFailure(undefined); onDirty(false); };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!readable || !writable || inactive || !send || !editing || !reason.trim()) return;
    const controller = new AbortController();
    request.current = controller; pendingState(true); setPending(true); setFailure(undefined); setSuccess(false);
    try {
      const selected = editing.kind === 'add' ? editing.system : editing.row.system;
      if (!selected) return;
      // A fresh, independently admitted system read establishes the current aggregate version.
      const detail = system(await read(facility.scoped('/topology/systems/' + selected.id, company), controller.signal), language);
      if (detail.id !== selected.id || detail.blocked || (editing.kind === 'unlink' && detail.version !== selected.version)) {
        setFailure(t('facConflict')); refresh(n => n + 1); return;
      }
      const link = editing.kind === 'add';
      const resource = editing.kind === 'unlink' ? editing.row.associationId : undefined;
      const path = facility.scoped('/topology/systems/' + selected.id + '/facilities' + (resource ? '/' + resource + '/unlink' : ''), company);
      const command: ApiCommand = { path, method: 'POST', expectedStatus: link ? 201 : 200, body: {
        ...(link ? { facilityId } : {}), expectedVersion: detail.version, reason: reason.trim(),
      } };
      const ack = receipt(await send(command, controller.signal, language), selected.id, detail.version, resource);
      setAwaitingReadback(true);
      if (controller.signal.aborted) return;
      // Exact-association readback on the topology-owned, facility-indexed projection.
      const cursor = (BigInt(ack.resourceId) - 1n).toString();
      const checked = membership(await read(facility.scoped('/topology/facilities/' + facilityId + '/systems', company, { afterId: cursor }), controller.signal), facilityId, language, cursor);
      const association = checked.items.find(row => row.associationId === ack.resourceId);
      const post = system(await read(facility.scoped('/topology/systems/' + selected.id, company), controller.signal), language);
      if (post.version !== ack.version || (link ? !association || association.system.id !== selected.id || association.system.version !== ack.version : Boolean(association))) {
        setFailure(t('orgCommandUnknown')); return;
      }
      setAwaitingReadback(false); setEditing(undefined); setReason(''); onDirty(false); setSuccess(true); setAfter('0'); setHistory([]); refresh(n => n + 1); onFinished?.();
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error instanceof IdentityApiError ? error.status : 0;
      setFailure(t(status === 409 ? 'facConflict' : status === 401 || status === 403 ? 'workspaceReadDenied' : 'orgCommandUnknown'));
      if (status === 409) refresh(n => n + 1);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) { pendingState(false); setPending(false); }
    }
  }
  // Parent Facility edit sections must not be opened while this child has a draft.
  const editLocked = inactive || Boolean(editing);
  return <section className="fac-section fac-associations fac-system-associations" data-fac-section="systems">
    <div className="fac-section-heading fac-association-section-heading"><h2><button type="button" disabled={inactive} aria-expanded={open}
      onClick={() => { if (editing) return; setOpen(was => !was); setFailure(undefined); }}>
      {open ? '▾' : '▸'} {t('facPipelineSystems')}</button></h2>
      {open && writable && (editing?.kind === 'add' ? <div className="org-actions pipeline-inline-actions fac-command-actions">
        <button form={formId} type="submit" aria-label={t('orgSubmit')} title={t('orgSubmit')} disabled={inactive}>{saveIcon}</button>
        <button type="button" aria-label={t('orgCancel')} title={t('orgCancel')} disabled={inactive} onClick={close}>{cancelIcon}</button>
      </div> : <button type="button" className="fac-edit-button" disabled={editLocked} aria-label={t('facLinkSystem')}
        title={t('facLinkSystem')} onClick={() => { setEditing({ kind: 'add', system: null }); setFailure(undefined); }}>{plusIcon}</button>)}
    </div>
    {open && (!readable ? <p role="status">{t('workspaceReadDenied')}</p> : <>
      {list.failure && <p role="alert">{t(list.failure)}</p>}
      {catalog.failure && <p role="alert">{t(catalog.failure)}</p>}
      {failure && <p role="alert">{failure}</p>}
      {awaitingReadback && !pending && <button type="button" onClick={() => { setAwaitingReadback(false); setEditing(undefined); setReason(''); onDirty(false); refresh(n => n + 1); }}>{t('orgRefresh')}</button>}
      {success && <p role="status">{t('orgSaved')}</p>}
      <div className="fac-system-association-register coordinate-inline-register">
        <div className="fac-system-association-row fac-system-association-header"><span>{t('facPipelineSystem')}</span><span /><span /></div>
        {editing?.kind === 'add' && <form id={formId} className="fac-system-association-row fac-system-association-create" onSubmit={submit}>
          <Autocomplete<System> fullWidth options={choices} value={selectedSystem} loading={catalog.loading}
            filterOptions={items => items} getOptionLabel={s => s.label} isOptionEqualToValue={(a,b) => a.id === b.id}
            getOptionDisabled={s => s.blocked} onInputChange={(_,text,reason) => { if (reason === 'input' || reason === 'clear') setSearch(text.slice(0,160)); }}
            onChange={(_,selected) => { setEditing({ kind: 'add', system: selected }); onDirty(true); }}
            renderInput={params => <TextField {...params} fullWidth size="small" required={!selectedSystem}
              placeholder={t('orgChoose')} slotProps={{...params.slotProps,htmlInput:{...params.slotProps.htmlInput,'aria-label':t('facPipelineSystem')}}}/>} />
          <input name="reason" type="text" aria-label={t('orgReason')} placeholder={t('orgReason')} maxLength={255} required value={reason}
            onChange={e => { setReason(e.target.value); onDirty(true); }} />
          <span />
        </form>}
        {list.loading && <p role="status">{t('workspaceReadLoading')}</p>}
        {list.value?.items.map(link => editing?.kind === 'unlink' && editing.row.associationId === link.associationId ?
          <form key={link.associationId} className="fac-system-association-row" data-record={link.associationId} onSubmit={submit}>
            <span>{link.system.label}</span>
            <input name="reason" type="text" aria-label={t('orgReason')} placeholder={t('orgReason')} maxLength={255} required value={reason}
              onChange={e => { setReason(e.target.value); onDirty(true); }} />
            <div className="org-actions pipeline-inline-actions fac-command-actions">
              <button type="submit" disabled={inactive} aria-label={t('orgSubmit')} title={t('orgSubmit')}>{saveIcon}</button>
              <button type="button" disabled={inactive} aria-label={t('orgCancel')} title={t('orgCancel')} onClick={close}>{cancelIcon}</button>
            </div>
          </form> : <div key={link.associationId} className="fac-system-association-row" data-record={link.associationId}>
            <span>{link.system.label}</span><span />
            {writable ? <button type="button" className="fac-edit-button" disabled={editLocked || link.system.blocked}
              aria-label={t('facUnlinkSystem')} title={t('facUnlinkSystem')} onClick={() => { setEditing({ kind: 'unlink', row: link }); setFailure(undefined); }}>{removeIcon}</button> : <span />}
          </div>)}
        {list.value && !list.value.items.length && <p>{t('orgEmpty')}</p>}
      </div>
      {list.value && <div className="org-actions"><PageSizeSelector size={paging.size} resize={size=>{setAfter("0");setHistory([]);paging.resize(size);}} t={t} disabled={inactive || Boolean(editing)}/>
        {after !== '0' && <button type="button" disabled={inactive || Boolean(editing)} onClick={() => { setAfter(history.at(-1) ?? '0'); setHistory(a=>a.slice(0,-1)); }}>{t('facPreviousPage')}</button>}
        {list.value.nextAfterId && <button type="button" disabled={inactive || Boolean(editing)} onClick={() => { setHistory(a => [...a,after]); setAfter(list.value!.nextAfterId!); }}>{t('orgNext')}</button>}
      </div>}
    </>)}
  </section>;
}

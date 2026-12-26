import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router';
import type { WorkspaceContext } from '../../../shell/Shell';
import type { Message } from '../../../shared/i18n/i18n';
import { IdentityApiError } from '../../../api/client/identityApi';
import { companyPermissions, managementProfile, withQuery } from '../../organization/organizationApi';
import { useScopedRead } from '../../../shared/hooks/useScopedRead';
import { FacilityReferenceAutocomplete, type FacilityReference } from './FacilityReferenceAutocomplete';
import * as api from './facilityManagementApi';
import './facilityManagement.css';

type Props = { facilityId: string; draftGuard: { current: () => boolean }; onOpenFacility: (id: string) => void; onChanged?: () => void; onOperationalFallback?: (allowed: boolean) => void };
type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type Context = WorkspaceContext;
export function FacilityComposition(props: Props) {
  const context = useOutletContext<Context>();
  const { readWorkspace, language, demoMode, t } = context;
  const read = useMemo<Read | undefined>(() => !demoMode && readWorkspace ? (path, signal) => readWorkspace(path, signal, language) : undefined, [readWorkspace, language, demoMode]);
  const actor = useScopedRead(read, 'composition-profile', '/me/profile', managementProfile);
  if (actor.failure || !read || actor.value && actor.value.userTypeCode !== 'HUMAN') return <p role="alert">{t(actor.failure ?? 'workspaceReadDenied')}</p>;
  if (!actor.value) return <p role="status">{t('workspaceReadLoading')}</p>;
  return <Admission key={`${actor.value.userId}:${actor.value.companyId}:${props.facilityId}:${language}`} {...props} context={context} read={read} company={actor.value.companyId}/>;
}
function Admission({ company, context, read, ...props }: Props & { company: number; context: Context; read: Read }) {
  const decode = useCallback((raw: unknown) => companyPermissions(raw, company), [company]);
  const permissions = useScopedRead(read, String(company), withQuery('/me/permissions', { companyId: company }), decode);
  const admitted = !permissions.failure && !permissions.loading && permissions.value?.includes(api.readPermission);
  // Only an independently admitted operational projection may provide fallback.
  // Missing management permission is distinct from a failed protected detail read.
  const operationalOnly = !permissions.failure && !permissions.loading && Boolean(permissions.value && !permissions.value.includes(api.readPermission));
  useLayoutEffect(() => { props.onOperationalFallback?.(operationalOnly); }, [props.onOperationalFallback, operationalOnly]);
  const parentDecode = useCallback((raw: unknown) => api.detail(raw, props.facilityId), [props.facilityId]);
  const parent = useScopedRead(read, String(company), admitted ? api.scoped(api.path(props.facilityId), String(company)) : undefined, parentDecode);
  if (operationalOnly && props.onOperationalFallback) return null;
  if (permissions.failure || permissions.value && !permissions.value.includes(api.readPermission) || parent.failure) return <p role="alert">{context.t(permissions.failure ?? parent.failure ?? 'workspaceReadDenied')}</p>;
  if (!admitted || !parent.value || parent.loading) return <p role="status">{context.t('workspaceReadLoading')}</p>;
  return <Panel {...props} context={context} read={read} company={String(company)} writable={Boolean(context.commandWorkspace && permissions.value?.includes(api.managePermission))}/>;
}
function Panel({ facilityId, draftGuard, onOpenFacility, onChanged, context, read, company, writable }: Props & { context: Context; read: Read; company: string; writable: boolean }) {
  const { t, language, commandWorkspace: send } = context;
  const formId = useId();
  const [open, setOpen] = useState(false), [after, move] = useState('0'), [history, setHistory] = useState<string[]>([]), [revision, refresh] = useState(0);
  const [edit, setEdit] = useState<'add' | 'unlink'>(), [selected, select] = useState<FacilityReference | null>(null), [confirmed, confirm] = useState(false);
  const [pending, setPending] = useState(false), [uncertain, setUncertain] = useState(false), [failure, setFailure] = useState<Message>(), [denied, setDenied] = useState(false);
  const request = useRef<AbortController | null>(null);
  const stop = useCallback((message: Message) => { setFailure(message); setDenied(true); }, []);
  const decode = useCallback((raw: unknown) => api.childrenPage(raw, facilityId, after), [facilityId, after]);
  const list = useScopedRead(read, `${company}:${facilityId}:${revision}`, open && !denied ? api.childrenPath(facilityId, company, after) : undefined, decode);
  const childDecode = useCallback((raw: unknown) => api.detail(raw, selected!.id), [selected?.id]);
  const child = useScopedRead(read, `${company}:${revision}`, edit && selected && !denied ? api.scoped(api.path(selected.id), company) : undefined, childDecode);
  useLayoutEffect(() => { if (list.failure) stop(list.failure); }, [list.failure, stop]);
  useLayoutEffect(() => { if (child.failure) stop(child.failure); }, [child.failure, stop]);
  useLayoutEffect(() => { draftGuard.current = () => !pending && !uncertain && (!edit || window.confirm(t('orgCancel'))); return () => { draftGuard.current = () => true; }; }, [draftGuard, pending, uncertain, edit, t]);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const close = () => { setEdit(undefined); select(null); confirm(false); setFailure(undefined); };
  const reset = () => { close(); move('0'); setHistory([]); refresh(n => n + 1); };
  const locked = pending || uncertain || denied || list.loading || !list.value;
  const current = child.value?.parentFacilityId;
  const reassign = edit === 'add' && Boolean(current && current !== facilityId);
  const valid = Boolean(child.value && child.value.facilityId === selected?.id && !child.loading && (edit === 'unlink' ? current === facilityId : current !== facilityId && (!reassign || confirmed)));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || !valid || !writable || !send || !child.value || request.current) return;
    const target = child.value, action = edit === 'unlink' ? 'unlink' : reassign ? 'reassign' : 'link';
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '');
    const controller = new AbortController(); request.current = controller; setPending(true); setFailure(undefined);
    let dispatched = false, acknowledged = false;
    try {
      const command = api.compositionCommand(action, company, facilityId, target, reason);
      dispatched = true;
      const receipt = api.acknowledgeComposition(await send(command, controller.signal, language), target); acknowledged = true;
      api.compositionReadback(await read(api.scoped(api.path(target.facilityId), company), controller.signal), target, receipt, action === 'unlink' ? null : facilityId);
      const cursor = (BigInt(target.facilityId) - 1n).toString();
      const checked = api.childrenPage(await read(api.childrenPath(facilityId, company, cursor), controller.signal), facilityId, cursor);
      const found = checked.items.find(row => row.facilityId === target.facilityId);
      if (action === 'unlink' ? found : !found || found.version !== receipt.version) throw new Error('Composition readback mismatch');
      if (!controller.signal.aborted) { reset(); onChanged?.(); }
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error instanceof IdentityApiError ? error.status : 0;
      if (status === 401 || status === 403) { close(); stop('workspaceReadDenied'); }
      else if (status === 409 && !acknowledged) { reset(); setFailure('facConflict'); }
      else { setFailure('orgCommandUnknown'); if (dispatched) setUncertain(true); }
    } finally { request.current = null; if (!controller.signal.aborted) setPending(false); }
  }
  const icon = (d: string) => <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d={d}/></svg>;
  const controls = (form?: string) => <div className="org-actions pipeline-inline-actions fac-command-actions"><button type="submit" form={form} disabled={locked || !valid} aria-label={t('orgSubmit')} title={t('orgSubmit')}>{icon('m5 12 4 4L19 6')}</button><button type="button" disabled={pending || uncertain} onClick={close} aria-label={t('orgCancel')} title={t('orgCancel')}>{icon('m6 6 12 12M18 6 6 18')}</button></div>;
  const reason = <input name="reason" type="text" required maxLength={255} placeholder={t('orgReason')} aria-label={t('orgReason')} disabled={locked}/>;
  return <section className="facility-management facility-management-embedded"><section className="fac-section fac-associations fac-system-associations fac-composition-associations">
    <div className="fac-section-heading fac-association-section-heading"><h2><button type="button" aria-expanded={open} disabled={Boolean(edit) || pending || uncertain} onClick={() => setOpen(v => !v)}>{open ? '▾' : '▸'} {t('facCompositionFacilities')}</button></h2>{open && writable && !denied && (edit === 'add' ? controls(formId) : <button type="button" className="fac-edit-button" disabled={locked || Boolean(edit)} aria-label={t('facLinkChild')} title={t('facLinkChild')} onClick={() => setEdit('add')}>{icon('M12 5v14M5 12h14')}</button>)}</div>
    {failure && <p role="alert">{t(failure)}</p>}{(uncertain || denied) && !pending && <button type="button" onClick={() => { setDenied(false); setUncertain(false); reset(); }}>{t('orgRefresh')}</button>}
    {open && !denied && <>{list.loading && <p role="status">{t('workspaceReadLoading')}</p>}{list.value && <div className="fac-system-association-register coordinate-inline-register">
      <div className="fac-system-association-row fac-system-association-header"><span>{t('facCompositionFacilities')}</span><span/><span/></div>
      {edit === 'add' && <form id={formId} className="fac-system-association-row fac-system-association-create" onSubmit={submit}><FacilityReferenceAutocomplete read={read} company={company} t={t} stop={stop} catalog="facilities" name="childFacilityId" label="facCompositionFacilities" value={selected} onChange={value => { select(value); confirm(false); }} exclude={facilityId} required disabled={locked}/>{reason}<span/>{reassign && <label><input type="checkbox" checked={confirmed} disabled={locked} onChange={event => confirm(event.target.checked)}/>{t('facConfirmReassignment')}</label>}</form>}
      {list.value.items.map(row => edit === 'unlink' && selected?.id === row.facilityId ? <form key={row.facilityId} className="fac-system-association-row" onSubmit={submit}><span>{row.name}</span>{reason}{controls()}</form> : <div key={row.facilityId} className="fac-system-association-row" onDoubleClick={() => { if (draftGuard.current()) onOpenFacility(row.facilityId); }}><button type="button" className="fac-composition-navigation" onClick={event => { if (event.detail === 0 && draftGuard.current()) onOpenFacility(row.facilityId); }}>{row.name}</button><span/>{writable ? <button type="button" className="fac-edit-button" disabled={locked || Boolean(edit)} aria-label={t('facUnlink')} title={t('facUnlink')} onClick={() => { select({id: row.facilityId, label: row.name}); setEdit('unlink'); }}>{icon('m4 7 16 0M10 7V5h4v2M7 7l1 13h8l1-13')}</button> : <span/>}</div>)}
      {!list.value.items.length && <p>{t('orgEmpty')}</p>}<div className="org-actions">{after !== '0' && <button type="button" disabled={locked || Boolean(edit)} onClick={() => { move(history.at(-1) ?? '0'); setHistory(h => h.slice(0,-1)); }}>{t('facPreviousPage')}</button>}{list.value.nextAfterId && <button type="button" disabled={locked || Boolean(edit)} onClick={() => { setHistory(h => [...h, after]); move(list.value!.nextAfterId!); }}>{t('orgNext')}</button>}</div>
    </div>}</>}
  </section></section>;
}

import { PageSizeSelector, usePageSize } from '../../../components/register/PageSizeSelector';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useOutletContext, useLocation, useNavigate } from 'react-router';
import type { WorkspaceContext } from '../../../shell/Shell';
import type { Message } from '../../../shared/i18n/i18n';
import { IdentityApiError } from '../../../api/client/identityApi';
import { companyPermissions, managementProfile, withQuery } from '../../organization/organizationApi';
import { useScopedRead } from '../../../shared/hooks/useScopedRead';
import { FacilityReferenceAutocomplete, type FacilityReference } from './FacilityReferenceAutocomplete';
import * as api from './facilityManagementApi';
import * as eq from '../equipment/equipmentManagementApi';
import { Autocomplete, TextField } from '@mui/material';
import { admitCandidate, appendCandidates, candidatePage, candidatePath, type Candidate } from './FacilityEquipmentCandidates';
import { referenceLabel, validFilter } from '../../../shared/presentation/registerPage';
import { FacilityPhysicalConfiguration } from './FacilityPhysicalConfiguration';
import './facilityManagement.css';

type Props = { facilityId: string; draftGuard: { current: () => boolean }; onOpenFacility: (id: string) => void; onOpenEquipment?: (id: string) => void; onChanged?: () => void; onOperationalFallback?: (allowed: boolean) => void; onEquipmentFallback?: (allowed: boolean) => void };
type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type Context = WorkspaceContext;
export function FacilityComposition(props: Props) {
  const context = useOutletContext<Context>();
  const { readWorkspace, language, demoMode, t } = context;
  const read = useMemo<Read | undefined>(() => !demoMode && readWorkspace ? (path, signal) => readWorkspace(path, signal, language) : undefined, [readWorkspace, language, demoMode]);
  const actor = useScopedRead(read, 'composition-profile', '/me/profile', managementProfile);
  if (actor.failure || !read || actor.value && actor.value.userTypeCode !== 'HUMAN') return <p role="alert">{t(actor.failure ?? 'workspaceReadDenied')}</p>;
  if (!actor.value || actor.loading) return <p role="status">{t('workspaceReadLoading')}</p>;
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
  const equipmentOperationalOnly = !permissions.failure && !permissions.loading && Boolean(permissions.value && (!permissions.value.includes(api.readPermission) || !permissions.value.includes(eq.readPermission)));
  useLayoutEffect(() => { props.onEquipmentFallback?.(equipmentOperationalOnly); }, [props.onEquipmentFallback, equipmentOperationalOnly]);
  const parentDecode = useCallback((raw: unknown) => api.detail(raw, props.facilityId), [props.facilityId]);
  const parent = useScopedRead(read, String(company), admitted ? api.scoped(api.path(props.facilityId), String(company)) : undefined, parentDecode);
  if (operationalOnly && props.onOperationalFallback) return null;
  if (permissions.failure || permissions.value && !permissions.value.includes(api.readPermission) || parent.failure) return <p role="alert">{context.t(permissions.failure ?? parent.failure ?? 'workspaceReadDenied')}</p>;
  if (!admitted || !parent.value || parent.loading) return <p role="status">{context.t('workspaceReadLoading')}</p>;
  return <CompositionPanels {...props} context={context} read={read} company={String(company)} writable={Boolean(context.commandWorkspace && permissions.value?.includes(api.managePermission))} permissions={permissions.value ?? []}/>;
}
function Panel({ facilityId, draftGuard, otherGuard, otherActive, onActive, onOpenFacility, onChanged, context, read, company, writable }: PanelProps & { otherGuard: { current: () => boolean }; otherActive: boolean; onActive: (active: boolean) => void }) {
  const { t, language, commandWorkspace: send } = context;
  const formId = useId();
  const paging = usePageSize();
  const [open, setOpen] = useState(false), [after, move] = useState('0'), [history, setHistory] = useState<string[]>([]), [revision, refresh] = useState(0);
  const [edit, setEdit] = useState<'add' | 'unlink'>(), [selected, select] = useState<FacilityReference | null>(null), [confirmed, confirm] = useState(false);
  const [pending, setPending] = useState(false), [uncertain, setUncertain] = useState(false), [failure, setFailure] = useState<Message>(), [denied, setDenied] = useState(false);
  const request = useRef<AbortController | null>(null);
  const stop = useCallback((message: Message) => { setFailure(message); setDenied(true); }, []);
  const decode = useCallback((raw: unknown) => api.childrenPage(raw, facilityId, after, paging.size), [facilityId, after, paging.size]);
  const list = useScopedRead(read, `${company}:${facilityId}:${revision}`, open && !denied ? api.childrenPath(facilityId, company, after, paging.size) : undefined, decode);
  const childDecode = useCallback((raw: unknown) => api.detail(raw, selected!.id), [selected?.id]);
  const child = useScopedRead(read, `${company}:${revision}`, edit && selected && !denied ? api.scoped(api.path(selected.id), company) : undefined, childDecode);
  useLayoutEffect(() => { if (list.failure) stop(list.failure); }, [list.failure, stop]);
  useLayoutEffect(() => { if (child.failure) stop(child.failure); }, [child.failure, stop]);
  useLayoutEffect(() => { draftGuard.current = () => !pending && !uncertain && (!edit || window.confirm(t('orgCancel'))); return () => { draftGuard.current = () => true; }; }, [draftGuard, pending, uncertain, edit, t]);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const close = () => { setEdit(undefined); select(null); confirm(false); setFailure(undefined); };
  const reset = () => { close(); move('0'); setHistory([]); refresh(n => n + 1); };
  useLayoutEffect(() => { onActive(Boolean(edit) || pending || uncertain); return () => onActive(false); }, [onActive, edit, pending, uncertain]);
  const locked = otherActive || pending || uncertain || denied || list.loading || !list.value;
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
      {list.value.items.map(row => edit === 'unlink' && selected?.id === row.facilityId ? <form key={row.facilityId} className="fac-system-association-row" onSubmit={submit}><span>{row.name}</span>{reason}{controls()}</form> : <div key={row.facilityId} className="fac-system-association-row" onDoubleClick={() => { if (draftGuard.current() && otherGuard.current()) onOpenFacility(row.facilityId); }}><button type="button" className="fac-composition-navigation" onClick={event => { if (event.detail === 0 && draftGuard.current() && otherGuard.current()) onOpenFacility(row.facilityId); }}>{row.name}</button><span/>{writable ? <button type="button" className="fac-edit-button" disabled={locked || Boolean(edit)} aria-label={t('facUnlink')} title={t('facUnlink')} onClick={() => { select({id: row.facilityId, label: row.name}); setEdit('unlink'); }}>{icon('m4 7 16 0M10 7V5h4v2M7 7l1 13h8l1-13')}</button> : <span/>}</div>)}
      {!list.value.items.length && <p>{t('orgEmpty')}</p>}<div className="org-actions"><PageSizeSelector size={paging.size} resize={size=>{move("0");setHistory([]);paging.resize(size);}} t={t} disabled={locked || Boolean(edit)}/>{after !== '0' && <button type="button" disabled={locked || Boolean(edit)} onClick={() => { move(history.at(-1) ?? '0'); setHistory(h => h.slice(0,-1)); }}>{t('facPreviousPage')}</button>}{list.value.nextAfterId && <button type="button" disabled={locked || Boolean(edit)} onClick={() => { setHistory(h => [...h, after]); move(list.value!.nextAfterId!); }}>{t('orgNext')}</button>}</div>
    </div>}</>}
  </section></section>;
}

type PanelProps = Props & { context: Context; read: Read; company: string; writable: boolean };
function CompositionPanels(props: PanelProps & { permissions: readonly string[] }) {
  const facilityGuard = useRef<() => boolean>(() => true), equipmentGuard = useRef<() => boolean>(() => true), configurationGuard = useRef<() => boolean>(() => true);
  const facilityOther = useRef(() => equipmentGuard.current() && configurationGuard.current());
  const equipmentOther = useRef(() => facilityGuard.current() && configurationGuard.current());
  useLayoutEffect(() => {
    props.draftGuard.current = () => facilityGuard.current() && equipmentGuard.current() && configurationGuard.current();
    return () => { props.draftGuard.current = () => true; };
  }, [props.draftGuard]);
  const [facilityActive, setFacilityActive] = useState(false), [equipmentActive, setEquipmentActive] = useState(false), [configurationActive, setConfigurationActive] = useState(false);
  const [configurationRefresh, refreshConfiguration] = useState(0);
  const equipmentChanged = useCallback(() => {
    refreshConfiguration(value => value + 1);
    props.onChanged?.();
  }, [props.onChanged]);
  const equipmentAdmitted = props.permissions.includes(eq.readPermission);
  return <>
    <Panel {...props} draftGuard={facilityGuard} otherGuard={facilityOther} otherActive={equipmentActive || configurationActive} onActive={setFacilityActive}/>
    {equipmentAdmitted && <>
      <EquipmentPanel {...props} draftGuard={equipmentGuard} otherGuard={equipmentOther} otherActive={facilityActive || configurationActive} onActive={setEquipmentActive} onChanged={equipmentChanged} canInstall={Boolean(props.context.commandWorkspace && props.permissions.includes(eq.installationManagePermission))} canCreate={props.permissions.includes(eq.managePermission)}/>
      <FacilityPhysicalConfiguration facilityId={props.facilityId} company={props.company} context={props.context} read={props.read} writable={props.writable} draftGuard={configurationGuard} otherActive={facilityActive || equipmentActive} onActive={setConfigurationActive} onChanged={props.onChanged} refreshKey={configurationRefresh}/>
    </>}
  </>;
}
function EquipmentPanel({ facilityId, company, context, read, draftGuard, otherGuard, otherActive, onActive, canInstall, canCreate, onChanged, onOpenEquipment }: PanelProps & { otherGuard: { current: () => boolean }; otherActive: boolean; onActive: (active: boolean) => void; canInstall: boolean; canCreate: boolean }) {
  const { t, language, commandWorkspace: send } = context;
  const location = useLocation(), navigate = useNavigate();
  const [date] = useState(() => new Date().toISOString().slice(0,10));
  const [open, setOpen] = useState(false), [editing, edit] = useState(false), [search, setSearch] = useState('');
  const [selected, select] = useState<Candidate | null>(null), [returned, setReturned] = useState<string>();
  const [effectiveDate, setEffectiveDate] = useState(date), [debounced, setDebounced] = useState('');
  const validDate = validFilter(effectiveDate, 'date');
  useEffect(() => { const timer = window.setTimeout(() => setDebounced(search), 300); return () => window.clearTimeout(timer); }, [search]);
  const paging = usePageSize();
  const [after, move] = useState('0'), [revision, refresh] = useState(0), [failure, fail] = useState<Message>();
  const [removing, setRemoving] = useState<api.EquipmentCompositionEntry>();
  const [pending, setPending] = useState(false), [uncertain, setUncertain] = useState(false);
  const request = useRef<AbortController | null>(null);
  const listDecode = useCallback((raw: unknown) => api.equipmentCompositionPage(raw,date,after,paging.size), [date,after,paging.size]);
  const list = useScopedRead(read, company+':'+revision, open ? api.equipmentCompositionPath(facilityId,company,date,after,paging.size) : undefined,listDecode);
  const optionsRead = useCallback(async (path: string, signal: AbortSignal) =>
    candidatePage(await read(path, signal), effectiveDate, Number(new URLSearchParams(path.split('?')[1]).get('page'))), [read,effectiveDate]);
  const optionsDecode = useCallback((raw: unknown) => raw as ReturnType<typeof candidatePage>, []);
  const options = useScopedRead(optionsRead, company+':'+facilityId+':'+revision, editing && canInstall && validDate && search === debounced ? candidatePath(company,facilityId,validDate,debounced) : undefined, optionsDecode, appendCandidates);
  const targetId = selected?.id ?? returned;
  const targetDecode = useCallback((raw: unknown) => eq.detail(raw,targetId),[targetId]);
  const target = useScopedRead(read,company+':'+revision+':'+effectiveDate,editing && canInstall && targetId ? eq.scoped(eq.path(targetId),company) : undefined,targetDecode);
  const targetDetail = target.value;
  const admissionRead = useCallback((_path: string, signal: AbortSignal) => {
    if (!targetDetail || !validDate) return Promise.resolve(null);
    return admitCandidate(read,company,facilityId,validDate,targetDetail,signal);
  }, [read,company,facilityId,validDate,targetDetail]);
  const decodeAdmission = useCallback((raw: unknown) => raw as Candidate | null, []);
  const eligibility = useScopedRead(admissionRead, company+':'+revision, editing && canInstall && targetDetail && !target.loading && validDate ? targetDetail.equipmentId+':'+targetDetail.version+':'+validDate : undefined, decodeAdmission);
  const eligible = Boolean(eligibility.value && !eligibility.loading && !eligibility.failure && eligibility.value.id === targetId);
  useLayoutEffect(() => {
    const state = location.state?.facilityEquipmentReturn;
    if (!state) return;
    void navigate(location.pathname+location.search,{replace:true,state:null});
    if (!canInstall || state.companyId !== company || state.facilityId !== facilityId) return;
    try { setReturned(eq.id(state.equipmentId)); setOpen(true); edit(true); } catch { fail('workspaceReadUnavailable'); }
  },[location.state,location.pathname,location.search,navigate,company,facilityId,canInstall]);
  useLayoutEffect(() => { draftGuard.current = () => !pending && !uncertain && (!(editing || removing) || window.confirm(t('orgCancel'))); return () => { draftGuard.current = () => true; }; },[draftGuard,pending,uncertain,editing,removing,t]);
  useLayoutEffect(() => () => request.current?.abort(),[]);
  const close = () => { edit(false); setRemoving(undefined); select(null); setReturned(undefined); setSearch(''); setEffectiveDate(date); fail(undefined); };
  const readFailure = list.failure ?? options.failure ?? target.failure ?? eligibility.failure;
  useLayoutEffect(() => { if (readFailure === 'workspaceReadDenied') { edit(false); setRemoving(undefined); select(null); setReturned(undefined); setSearch(''); fail(readFailure); } }, [readFailure]);
  useLayoutEffect(() => { onActive(editing || Boolean(removing) || pending || uncertain); return () => onActive(false); }, [onActive, editing, removing, pending, uncertain]);
  const blocked = otherActive || pending || uncertain || list.loading || !list.value || Boolean(readFailure) || failure === 'workspaceReadDenied';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || !canInstall || !send || !target.value || target.loading || !eligible || request.current || !otherGuard.current()) return;
    const data = new FormData(event.currentTarget), row = target.value;
    const controller = new AbortController(); request.current = controller; setPending(true); fail(undefined);
    let dispatched = false, acknowledged = false;
    try {
      const command = eq.facilityInstallationCommand(company,facilityId,row,String(data.get('installationDate')),String(data.get('reason')));
      dispatched = true;
      const ack = eq.acknowledge(await send(command,controller.signal,language),{action:'install'},row); acknowledged = true;
      const detail = eq.detail(await read(eq.scoped(eq.path(row.equipmentId),company),controller.signal),row.equipmentId);
      if (detail.version !== ack.version) throw new Error('Equipment version mismatch');
      const cursor = (BigInt(ack.resourceId)-1n).toString();
      const effective = String(data.get('installationDate'));
      const page = api.equipmentCompositionPage(await read(api.equipmentCompositionPath(facilityId,company,effective,cursor),controller.signal),effective,cursor);
      if (!page.items.some(r=>r.installationId===ack.resourceId && r.equipmentId===row.equipmentId && r.equipmentVersion===ack.version)) throw new Error('Installation readback mismatch');
      if (!controller.signal.aborted) { close(); move('0'); refresh(v=>v+1); onChanged?.(); }
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error instanceof IdentityApiError ? error.status : 0;
      if (status===401 || status===403) { close(); fail('workspaceReadDenied'); setUncertain(true); }
      else if (status===409 && !acknowledged) { refresh(v=>v+1); fail('facConflict'); }
      else { fail('orgCommandUnknown'); if (dispatched) setUncertain(true); }
    } finally { request.current=null; if (!controller.signal.aborted) setPending(false); }
  }
  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!removing || blocked || !canInstall || !send || request.current || !otherGuard.current()) return;
    const row = removing, data = new FormData(event.currentTarget);
    const controller = new AbortController(); request.current = controller; setPending(true); fail(undefined);
    let dispatched = false;
    try {
      const detail = eq.detail(await read(eq.scoped(eq.path(row.equipmentId),company),controller.signal),row.equipmentId);
      if (detail.version !== row.equipmentVersion) { close(); refresh(v=>v+1); fail('facConflict'); return; }
      const effective = String(data.get('removalDate') ?? '');
      const command = eq.facilityRemovalCommand(company,detail,row,effective,String(data.get('reason') ?? ''));
      dispatched = true;
      const ack = eq.acknowledge(await send(command,controller.signal,language),{action:'remove'},detail);
      if (ack.resourceId !== row.installationId) throw new Error('Installation identity mismatch');
      const recorded = eq.detail(await read(eq.scoped(eq.path(row.equipmentId),company),controller.signal),row.equipmentId);
      if (recorded.version !== ack.version) throw new Error('Equipment version mismatch');
      const cursor = (BigInt(row.installationId)-1n).toString();
      const page = api.equipmentCompositionPage(await read(api.equipmentCompositionPath(facilityId,company,effective,cursor),controller.signal),effective,cursor);
      if (page.items.some(r=>r.installationId===row.installationId)) throw new Error('Removal readback mismatch');
      if (!controller.signal.aborted) { close(); move('0'); refresh(v=>v+1); onChanged?.(); }
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error instanceof IdentityApiError ? error.status : 0;
      if (status===401 || status===403) { close(); fail('workspaceReadDenied'); setUncertain(true); }
      else { fail('orgCommandUnknown'); if (dispatched) setUncertain(true); }
    } finally { request.current=null; if (!controller.signal.aborted) setPending(false); }
  }
  const icon = (d: string) => <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d={d}/></svg>;
  return <section className="facility-management facility-management-embedded"><section className="fac-section fac-associations fac-system-associations fac-composition-associations">
    <div className="fac-section-heading fac-association-section-heading"><h2><button type="button" aria-expanded={open} disabled={editing || Boolean(removing) || pending || uncertain} onClick={()=>setOpen(v=>!v)}>{open?'▾':'▸'} {t('facCompositionEquipment')}</button></h2>{open && canInstall && !editing && !removing && <div className="org-actions"><button type="button" className="fac-edit-button" disabled={blocked} aria-label={t('facLinkEquipment')} title={t('facLinkEquipment')} onClick={()=>{if(otherGuard.current()) edit(true);}}>{icon('M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2M14 11a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2')}</button>{canCreate && <button type="button" className="fac-edit-button" disabled={blocked} aria-label={t('facCreateEquipment')} title={t('facCreateEquipment')} onClick={()=>{if(otherGuard.current()) void navigate('/network/equipment/new',{state:{facilityEquipmentCreate:{companyId:company,facilityId}}});}}>{icon('M12 5v14M5 12h14')}</button>}</div>}</div>
    {open && <>{(failure || readFailure) && <p role="alert">{t(failure ?? readFailure ?? 'workspaceReadUnavailable')}</p>}{(uncertain || failure === 'workspaceReadDenied') && <button type="button" onClick={()=>{close();setUncertain(false);refresh(v=>v+1);}}>{t('orgRefresh')}</button>}
    {editing && canInstall && <form className="fac-system-association-row fac-system-association-create" onSubmit={submit}><Autocomplete<Candidate> options={options.value?.content ?? []} value={selected ?? eligibility.value ?? null} loading={options.loading || target.loading || eligibility.loading || search !== debounced} filterOptions={rows=>rows} getOptionLabel={r=>r.name} getOptionKey={r=>r.id} isOptionEqualToValue={(a,b)=>a.id===b.id} onInputChange={(_,value,reason)=>{if(reason==='input'||reason==='clear') setSearch(value);}} onChange={(_,value)=>{setReturned(undefined);select(value);}} disabled={pending || uncertain} slotProps={{listbox:{onScroll: event => { const listbox=event.currentTarget; const result=options.value; if(result && !result.last && listbox.scrollTop+listbox.clientHeight>=listbox.scrollHeight-24 && validDate) options.more(candidatePath(company,facilityId,validDate,debounced,result.page+1)); }}}} renderOption={(props,row)=>{const {key,...rest}=props;return <li key={key} {...rest}><div className="fac-equipment-option"><bdi>{row.name}</bdi><small><bdi>{referenceLabel(row.equipmentType) ?? t('netUnknown')}</bdi><bdi>{referenceLabel(row.model) ?? row.modelNumber ?? t('netUnknown')}</bdi><bdi>{row.serialNumber ?? t('netUnknown')}</bdi></small></div></li>;}} renderInput={params=><TextField {...params} size="small" label={t('facCompositionEquipment')}/>}/><input type="date" name="installationDate" aria-label={t('facEquipmentInstallationDate')} required value={effectiveDate} onChange={e=>setEffectiveDate(e.target.value)} disabled={pending || uncertain}/>{targetId && !eligible && !target.loading && !eligibility.loading && !readFailure && <span role="status">{t('facCandidateUnavailable')}</span>}<input name="reason" required maxLength={255} placeholder={t('orgReason')} aria-label={t('orgReason')} disabled={pending || uncertain}/><div className="org-actions pipeline-inline-actions"><button type="submit" disabled={blocked || target.loading || !target.value || !eligible} aria-label={t('orgSubmit')}>{icon('m5 12 4 4L19 6')}</button><button type="button" disabled={pending || uncertain} onClick={close} aria-label={t('orgCancel')}>{icon('m6 6 12 12M18 6 6 18')}</button></div></form>}
    {removing && canInstall && <form className="fac-system-association-row fac-system-association-create" onSubmit={remove}><span>{removing.name}</span><input type="date" name="removalDate" aria-label={t('eqRemoved')} required min={removing.commissioningDate ?? removing.installationDate} defaultValue={date} disabled={pending || uncertain}/><input name="reason" required maxLength={255} placeholder={t('orgReason')} aria-label={t('orgReason')} disabled={pending || uncertain}/><div className="org-actions pipeline-inline-actions"><button type="submit" disabled={blocked} aria-label={t('orgSubmit')}>{icon('m5 12 4 4L19 6')}</button><button type="button" disabled={pending || uncertain} onClick={close} aria-label={t('orgCancel')}>{icon('m6 6 12 12M18 6 6 18')}</button></div></form>}
    {list.loading && <p role="status">{t('workspaceReadLoading')}</p>}{list.value && !list.failure && <div className="fac-system-association-register coordinate-inline-register">{list.value.items.map(row=><div className="fac-system-association-row" key={row.installationId}><button type="button" className="fac-composition-navigation" onDoubleClick={()=>{if(draftGuard.current() && otherGuard.current()) onOpenEquipment?.(row.equipmentId);}} onClick={event=>{if(event.detail===0 && draftGuard.current() && otherGuard.current()) onOpenEquipment?.(row.equipmentId);}}>{row.name}</button><span>{row.installationDate}</span><span>{row.equipmentType.label}</span>{canInstall && !row.removalDate && <button type="button" className="fac-edit-button" disabled={blocked || editing || Boolean(removing)} aria-label={t('eqRemove')} title={t('eqRemove')} onClick={()=>{if(otherGuard.current()) setRemoving(row);}}>{icon('M5 12h14')}</button>}</div>)}{!list.value.items.length && <p>{t('orgEmpty')}</p>}<div className="org-actions"><PageSizeSelector size={paging.size} resize={size=>{move("0");paging.resize(size);}} t={t} disabled={blocked || editing || Boolean(removing)}/>{after!=='0' && <button disabled={editing||Boolean(removing)||pending||uncertain} onClick={()=>move('0')}>{t('orgFirst')}</button>}{list.value.nextAfterId && <button disabled={editing||Boolean(removing)||pending||uncertain} onClick={()=>move(list.value!.nextAfterId!)}>{t('orgNext')}</button>}</div></div>}</>}
  </section></section>;
}

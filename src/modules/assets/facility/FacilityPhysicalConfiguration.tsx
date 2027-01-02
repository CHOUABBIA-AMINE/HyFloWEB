import { PageSizeSelector, usePageSize, sizedPath } from '../../../components/register/PageSizeSelector';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { WorkspaceContext } from '../../../shell/Shell';
import { IdentityApiError } from '../../../api/client/identityApi';
import * as cfg from './facilityPhysicalConfigurationApi';
import * as fac from './facilityManagementApi';
import * as eq from '../equipment/equipmentManagementApi';
import type { Message } from '../../../shared/i18n/i18n';

type Props = { facilityId: string; company: string; context: WorkspaceContext;
  read: NonNullable<WorkspaceContext['readWorkspace']>; writable: boolean;
  draftGuard: { current: () => boolean }; otherActive: boolean;
  onActive: (active: boolean) => void; onChanged?: () => void; refreshKey?: number };
const emptyGraph = (): cfg.Graph => ({ members: [], hydraulic: [], mechanical: [] });
const copy = (g: cfg.Graph): cfg.Graph => JSON.parse(JSON.stringify(g));
export function FacilityPhysicalConfiguration({ facilityId, company, context, read, writable, draftGuard, otherActive, onActive, onChanged, refreshKey }: Props) {
  const { t, language, commandWorkspace: send } = context;
  const [open, setOpen] = useState(false), [current, setCurrent] = useState<cfg.Snapshot>();
  const [draft, setDraft] = useState<cfg.Graph>(), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false), [uncertain, setUncertain] = useState(false);
  const [failure, fail] = useState<Message>(), [generation, refresh] = useState(0);
  const [options, setOptions] = useState<fac.EquipmentCompositionEntry[]>([]);
  const [choice, choose] = useState(''), [source, setSource] = useState(''), [target, setTarget] = useState('');
  const [driver, setDriver] = useState(''), [driven, setDriven] = useState('');
  const paging = usePageSize();
  const [history, setHistory] = useState<cfg.RevisionPage>(), [after, setAfter] = useState('0');
  const [historical, setHistorical] = useState<cfg.Snapshot>(), [showHistory, setShowHistory] = useState(false);
  const request = useRef<AbortController | null>(null);
  const historyRequest = useRef<AbortController | null>(null);
  const active = Boolean(draft) || busy || uncertain;
  const [labels, setLabels] = useState<fac.EquipmentCompositionEntry[]>([]);
  useLayoutEffect(() => { onActive(active); return () => onActive(false); }, [active, onActive]);
  useLayoutEffect(() => { draftGuard.current = () => !busy && !uncertain && (!draft || window.confirm(t('orgCancel'))); return () => { draftGuard.current = () => true; }; }, [draftGuard, busy, uncertain, draft, t]);
  useEffect(() => () => { request.current?.abort(); historyRequest.current?.abort(); }, []);
  const clearDraft = () => { setDraft(undefined); setReason(''); choose(''); setSource(''); setTarget(''); setDriver(''); setDriven(''); };
  const denied = (error: unknown) => error instanceof IdentityApiError && [401,403].includes(error.status);
  useEffect(() => {
    if (!open) return;
    const c = new AbortController(); historyRequest.current?.abort(); setCurrent(undefined); setHistory(undefined); setHistorical(undefined); setLabels([]); setOptions([]); fail(undefined);
    void read(cfg.currentPath(facilityId, company), c.signal).then(raw => {
      if (!c.signal.aborted) { setCurrent(cfg.snapshot(raw, facilityId)); setUncertain(false); }
    }).catch(error => { if (!c.signal.aborted) fail(denied(error) ? 'workspaceReadDenied' : 'workspaceReadUnavailable'); });
    return () => c.abort();
  }, [open, facilityId, company, read, generation, refreshKey]);
  useEffect(() => {
    if (!open || !showHistory || !current) return;
    const c = new AbortController(); historyRequest.current?.abort(); setHistory(undefined); setHistorical(undefined);
    void read(sizedPath(cfg.historyPath(facilityId, company, after), paging.size), c.signal).then(raw => {
      if (!c.signal.aborted) setHistory(cfg.historyPage(raw, facilityId, after));
    }).catch(error => { if (!c.signal.aborted) { setHistory(undefined); setHistorical(undefined); if (denied(error)) { setCurrent(undefined); setLabels([]); setOptions([]); } fail(denied(error) ? 'workspaceReadDenied' : 'workspaceReadUnavailable'); } });
    return () => c.abort();
  }, [open, showHistory, current, facilityId, company, after, read, paging.size]);
  useEffect(() => {
    if (!open || !current) return;
    const c = new AbortController();
    const load = async () => {
      const date = new Date().toISOString().slice(0,10), rows: fac.EquipmentCompositionEntry[] = [];
      let cursor = '0';
      for (;;) {
        const page = fac.equipmentCompositionPage(await read(fac.equipmentCompositionPath(facilityId,company,date,cursor),c.signal),date,cursor);
        rows.push(...page.items); if (!page.nextAfterId) break; cursor = page.nextAfterId;
      }
      if (!c.signal.aborted) setLabels(rows);
    };
    void load().catch(error => { if (!c.signal.aborted) { setLabels([]); if (denied(error)) { historyRequest.current?.abort(); setCurrent(undefined); setHistory(undefined); setHistorical(undefined); setOptions([]); setDraft(undefined); fail('workspaceReadDenied'); } } });
    return () => c.abort();
  }, [open, current, facilityId, company, read]);
  async function begin() {
    if (!current || !writable || otherActive || request.current || uncertain) return;
    const c = new AbortController(); request.current = c; setBusy(true); fail(undefined);
    try {
      const date = new Date().toISOString().slice(0,10), rows: fac.EquipmentCompositionEntry[] = [];
      let cursor = '0';
      for (;;) {
        const page = fac.equipmentCompositionPage(await read(fac.equipmentCompositionPath(facilityId,company,date,cursor),c.signal),date,cursor);
        rows.push(...page.items); if (!page.nextAfterId) break; cursor = page.nextAfterId;
      }
      if (!c.signal.aborted) { setOptions(rows); setDraft(copy(current.graph)); setShowHistory(false); setHistorical(undefined); }
    } catch (error) { if (!c.signal.aborted) { fail(denied(error) ? 'workspaceReadDenied' : 'workspaceReadUnavailable'); if (denied(error)) setCurrent(undefined); } }
    finally { request.current = null; if (!c.signal.aborted) setBusy(false); }
  }
  async function addMember() {
    const row = options.find(r => r.installationId === choice);
    if (!row || !draft || busy || request.current || draft.members.some(m => m.installationId === choice)) return;
    const c = new AbortController(); request.current = c; setBusy(true); fail(undefined);
    try {
      const ports: cfg.Port[] = []; let cursor = '0';
      for (;;) {
        const page = eq.portPage(await read(eq.portsPath(row.equipmentId,company,cursor),c.signal),row.equipmentId,cursor,row.equipmentVersion);
        ports.push(...page.items.map(({equipmentId: _equipmentId, ...port}) => port));
        if (!page.nextAfterId) break; cursor = page.nextAfterId;
      }
      if (!c.signal.aborted) { setDraft({...draft,members:[...draft.members,{installationId:row.installationId,equipmentId:row.equipmentId,ports}]}); choose(''); }
    } catch (error) { if (!c.signal.aborted) { fail(denied(error) ? 'workspaceReadDenied' : 'workspaceReadUnavailable'); if (denied(error)) { clearDraft(); setCurrent(undefined); setOptions([]); } } }
    finally { request.current = null; if (!c.signal.aborted) setBusy(false); }
  }
  const change = (next: cfg.Graph) => { try { cfg.validateGraph(next); setDraft(next); fail(undefined); } catch { fail('facConfigInvalid'); } };
  const removeMember = (id: string) => { if (!draft) return; if (draft.hydraulic.some(h=>h.source.installationId===id || h.target.installationId===id) || draft.mechanical.some(m=>m.driverInstallationId===id || m.drivenInstallationId===id)) { fail('facConfigDependency'); return; } change({...draft,members:draft.members.filter(m=>m.installationId!==id)}); };
  const endpoint = (value: string): cfg.Endpoint => { const [installationId,portId] = value.split(':'); return {installationId,portId}; };
  async function save() {
    if (!draft || !current || !send || !writable || otherActive || busy || uncertain || request.current) return;
    let command; try { command = cfg.replacementCommand(company,current,draft,reason); } catch { fail('facConfigInvalid'); return; }
    const c = new AbortController(); request.current = c; setBusy(true); fail(undefined);
    let acknowledged = false;
    try {
      const ack = cfg.acknowledge(await send(command,c.signal,language),current); acknowledged = true;
      const recorded = cfg.snapshot(await read(cfg.currentPath(facilityId,company),c.signal),facilityId);
      if (!cfg.sameRevision(ack,recorded)) throw new Error('Configuration readback mismatch');
      if (!c.signal.aborted) { setCurrent(recorded); clearDraft(); setHistory(undefined); onChanged?.(); }
    } catch (error) {
      if (c.signal.aborted) return;
      if (denied(error)) { clearDraft(); setCurrent(undefined); setOptions([]); setHistory(undefined); setHistorical(undefined); fail('workspaceReadDenied'); setUncertain(true); }
      else if (!acknowledged && error instanceof IdentityApiError && error.status===409) { clearDraft(); setCurrent(undefined); fail('facConflict'); setUncertain(true); }
      else if (!acknowledged && error instanceof IdentityApiError && error.status===400) fail('facConfigInvalid');
      else { fail('orgCommandUnknown'); setUncertain(true); }
    } finally { request.current = null; if (!c.signal.aborted) setBusy(false); }
  }
  async function inspect(revisionId: string) {
    historyRequest.current?.abort(); const c = new AbortController(); historyRequest.current = c; setHistorical(undefined);
    try { const row = cfg.snapshot(await read(cfg.revisionPath(facilityId,company,revisionId),c.signal),facilityId,revisionId); if (!c.signal.aborted) setHistorical(row); }
    catch (error) { if (!c.signal.aborted) { setHistorical(undefined); if (denied(error)) { setHistory(undefined); setCurrent(undefined); setLabels([]); setOptions([]); } fail(denied(error) ? 'workspaceReadDenied' : 'workspaceReadUnavailable'); } }
  }
  const g = draft ?? historical?.graph ?? current?.graph ?? emptyGraph();
  const name = (id: string) => options.find(r=>r.installationId===id)?.name ?? labels.find(r=>r.installationId===id)?.name ?? id;
  const label = (e: cfg.Endpoint) => `${name(e.installationId)} / ${g.members.find(m=>m.installationId===e.installationId)?.ports.find(p=>p.portId===e.portId)?.code ?? e.portId}`;
  const disabled = busy || uncertain || otherActive;
  const state = historical ?? current;
  return <section className="facility-management facility-management-embedded"><section className="fac-section fac-physical-configuration">
    <div className="fac-section-heading"><h2><button type="button" aria-expanded={open} disabled={active} onClick={()=>setOpen(v=>!v)}>{open?'▾':'▸'} {t('facConfigTitle')}</button></h2>
      {open && current && writable && !draft && !historical && <button type="button" className="fac-edit-button" disabled={disabled} aria-label={t('facConfigEdit')} onClick={()=>void begin()}>✎</button>}
      {draft && <div className="org-actions"><button type="button" disabled={disabled || !reason.trim()} onClick={()=>void save()}>{t('orgSubmit')}</button><button type="button" disabled={busy||uncertain} onClick={()=>{clearDraft();fail(undefined);}}>{t('orgCancel')}</button></div>}</div>
    {open && <>{failure && <p role="alert">{t(failure)}</p>}{uncertain && <button type="button" disabled={busy} onClick={()=>{clearDraft();refresh(v=>v+1);}}>{t('orgRefresh')}</button>}
    {!current && !failure && <p role="status">{t('workspaceReadLoading')}</p>}
    {current && <><p>{t('facConfigRevision')}: {state?.revisionNumber} · {state?.completeness === 'COMPLETE' ? t('facConfigComplete') : state?.completeness === 'INCOMPLETE' ? t('facConfigIncomplete') : t('facConfigEmpty')}</p>
      <h3>{t('facConfigMembers')}</h3>{g.members.map(m=><div className="fac-config-row" key={m.installationId}><span>{name(m.installationId)}</span><span>{m.ports.map(p=>p.code).join(', ') || '—'}</span>{draft && <button type="button" disabled={disabled} aria-label={`${t('facUnlink')} ${name(m.installationId)}`} onClick={()=>removeMember(m.installationId)}>−</button>}</div>)}
      {draft && <div className="fac-config-row"><select aria-label={t('facConfigMembers')} value={choice} disabled={disabled} onChange={e=>choose(e.target.value)}><option value="">—</option>{options.filter(r=>!g.members.some(m=>m.installationId===r.installationId)).map(r=><option key={r.installationId} value={r.installationId}>{r.name}</option>)}</select><button type="button" disabled={disabled||!choice} onClick={()=>void addMember()}>+</button></div>}
      <h3>{t('facConfigHydraulic')}</h3>{g.hydraulic.map(h=><div className="fac-config-row" key={cfg.hydraulicKey(h)}><span>{label(h.source)} → {label(h.target)}</span>{draft && <button type="button" disabled={disabled} onClick={()=>change({...g,hydraulic:g.hydraulic.filter(x=>cfg.hydraulicKey(x)!==cfg.hydraulicKey(h))})}>{t('facUnlink')}</button>}</div>)}
      {draft && <div className="fac-config-row">{(['OUTLET','INLET'] as const).map((direction,i)=><select key={direction} aria-label={t(i?'facConfigTarget':'facConfigSource')} disabled={disabled} value={i?target:source} onChange={e=>i?setTarget(e.target.value):setSource(e.target.value)}><option value="">—</option>{g.members.flatMap(m=>m.ports.filter(p=>p.direction===direction).map(p=>{const e={installationId:m.installationId,portId:p.portId};return <option key={cfg.endpointKey(e)} value={cfg.endpointKey(e)}>{label(e)}</option>;}))}</select>)}<button type="button" disabled={disabled||!source||!target} onClick={()=>change({...g,hydraulic:[...g.hydraulic,{source:endpoint(source),target:endpoint(target)}]})}>+</button></div>}
      <h3>{t('facConfigMechanical')}</h3>{g.mechanical.map(m=><div className="fac-config-row" key={cfg.mechanicalKey(m)}><span>{name(m.driverInstallationId)} → {name(m.drivenInstallationId)}</span>{draft && <button type="button" disabled={disabled} onClick={()=>change({...g,mechanical:g.mechanical.filter(x=>cfg.mechanicalKey(x)!==cfg.mechanicalKey(m))})}>{t('facUnlink')}</button>}</div>)}
      {draft && <><div className="fac-config-row">{[driver,driven].map((v,i)=><select key={i} aria-label={t(i?'facConfigDriven':'facConfigDriver')} value={v} disabled={disabled} onChange={e=>i?setDriven(e.target.value):setDriver(e.target.value)}><option value="">—</option>{g.members.map(m=><option key={m.installationId} value={m.installationId}>{name(m.installationId)}</option>)}</select>)}<button type="button" disabled={disabled||!driver||!driven} onClick={()=>change({...g,mechanical:[...g.mechanical,{driverInstallationId:driver,drivenInstallationId:driven}]})}>+</button></div><textarea aria-label={t('orgReason')} placeholder={t('orgReason')} maxLength={255} value={reason} disabled={disabled} onChange={e=>setReason(e.target.value)}/></>}
      {!draft && <><button type="button" disabled={disabled} aria-expanded={showHistory} onClick={()=>{historyRequest.current?.abort();setShowHistory(v=>!v);setHistorical(undefined);setAfter('0');}}>{t('facConfigHistory')}</button>{showHistory && <><PageSizeSelector size={paging.size} resize={size=>{historyRequest.current?.abort();setAfter("0");paging.resize(size);}} t={t} disabled={disabled}/>{historical && <p>{historical.createdAt} · {historical.actorId} · {historical.reason}</p>}{history?.items.map(r=><button type="button" key={r.revisionId} onClick={()=>void inspect(r.revisionId!)}>{r.revisionNumber} · {r.createdAt}</button>)}{after!=='0' && <button type="button" onClick={()=>{historyRequest.current?.abort();setAfter('0');}}>{t('orgFirst')}</button>}{history?.nextAfterId && <button type="button" onClick={()=>{historyRequest.current?.abort();setAfter(history.nextAfterId!);}}>{t('orgNext')}</button>}</>}</>}
    </>}</>}
  </section></section>;
}

import { PageSizeSelector, usePageSize, sizedPath, type PageSizeControl } from '../../components/register/PageSizeSelector';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router';
import type { WorkspaceContext } from '../../shell/Shell';
import { IdentityApiError } from '../../api/client/identityApi';
import { managementProfile, companyPermissions } from '../../modules/organization/organizationApi';
import { useSystemOperatingScopes } from '../../features/operating-context/useOperatingScopes';
import { useScopedRead } from '../../shared/hooks/useScopedRead';
import type { Message, Translate } from '../../shared/i18n/i18n';
import * as api from '../../modules/telemetry/api/telemetryApi';

type Read = NonNullable<WorkspaceContext['readWorkspace']>;
type Props = WorkspaceContext & { read: Read; refresh: () => void; stop: () => void };
type Admission = Props & { company: number; actor: number; readAllowed: boolean; captureAllowed: boolean };
const denied = (error: unknown) => error instanceof IdentityApiError && [401,403].includes(error.status);
const profileDecode = (raw: unknown) => managementProfile(raw);
function Status({ result, t }: { result: Pick<ReturnType<typeof useScopedRead>, 'failure'|'loading'|'retry'>; t: Translate }) {
  return result.failure ? <div><p role="alert">{t(result.failure)}</p><button type="button" onClick={result.retry}>{t('retry')}</button></div>
    : result.loading ? <p role="status">{t('workspaceReadLoading')}</p> : null;
}
function useDenial(result: { failure?: string }, stop: () => void) {
  useLayoutEffect(() => { if(result.failure==='workspaceReadDenied') stop(); },[result.failure,stop]);
}
export function ApiOperations() {
  const context=useOutletContext<WorkspaceContext>();
  const { t, profile, language, readWorkspace }=context;
  const read=useMemo<Read|undefined>(()=>readWorkspace?(path,signal)=>readWorkspace(path,signal,language):undefined,[readWorkspace,language]);
  const [generation,advance]=useState(0);
  const [blocked,setBlocked]=useState(false);
  const stop=useCallback(()=>setBlocked(true),[]);
  const refresh=useCallback(()=>{setBlocked(false);advance(n=>n+1);},[]);
  useLayoutEffect(()=>{refresh();},[profile,language,read,refresh]);
  return <div className="page page-wide telemetry-operations"><header className="page-header"><h1>{t('operations')}</h1><p>{t('telIntro')}</p></header>
    {blocked?<section className="panel"><p role="alert">{t('workspaceReadDenied')}</p><button onClick={refresh}>{t('orgRefresh')}</button></section>:
      read&&profile?<ProfileAdmission key={generation} {...context} read={read} refresh={refresh} stop={stop}/>:<p role="alert">{t('workspaceReadDenied')}</p>}
  </div>;
}
function ProfileAdmission(props:Props) {
  const {read,t,stop}=props;
  const state=useScopedRead(read,'telemetry-profile','/me/profile',profileDecode);
  useDenial(state,stop);
  const actor=state.value;
  return <>{!actor?<Status result={state} t={t}/>:actor.userTypeCode!=='HUMAN'||actor.userStatusCode!=='ACTIVE'?
    <p role="alert">{t('workspaceReadDenied')}</p>:<PermissionAdmission key={actor.userId+':'+actor.companyId} {...props} company={actor.companyId} actor={actor.userId}/>}</>;
}
function PermissionAdmission(props:Props & {company:number;actor:number}) {
  const {read,company,t,stop}=props;
  const decode=useCallback((raw:unknown)=>companyPermissions(raw,company),[company]);
  const permissions=useScopedRead(read,String(company),'/me/permissions?companyId='+company,decode);
  useDenial(permissions,stop);
  const readAllowed=!!permissions.value?.includes('telemetry.read'),captureAllowed=!!permissions.value?.includes('telemetry.capture');
  return !permissions.value?<Status result={permissions} t={t}/>:readAllowed||captureAllowed?
    <SystemAdmission {...props} readAllowed={readAllowed} captureAllowed={captureAllowed}/>:<section className="panel"><p role="alert">{t('workspaceReadDenied')}</p><button onClick={props.refresh}>{t('orgRefresh')}</button></section>;
}
function SystemAdmission(props:Admission) {
  const {profile,readScopes,t,stop,refresh}=props;
  const systems=useSystemOperatingScopes(profile,readScopes);
  const [selected,setSelected]=useState('');
  const [locked,setLocked]=useState(false);
  useLayoutEffect(()=>{if(systems.error==='scopeDenied')stop();},[systems.error,stop]);
  const admittedSystems=systems.items.filter(s=>s.kind==='system');
  const chosen=admittedSystems.find(s=>s.scopeId===selected)??(!selected?admittedSystems[0]:undefined);
  const system=chosen?.scopeId.slice('pipeline-system:'.length);
  return <>
    <section className="panel tel-toolbar">
      <label>{t('telSystem')}<select aria-label={t('telSystem')} value={chosen?.scopeId??''} disabled={locked||systems.loading||!!systems.error} onChange={e=>setSelected(e.target.value)}>
        {!chosen&&<option value="">{t('telChoose')}</option>}
        {admittedSystems.map(s=><option key={s.scopeId} value={s.scopeId}>{s.label}</option>)}
      </select></label>
      {systems.nextAfterId&&!systems.error&&<button disabled={locked||systems.loading} onClick={systems.loadMore}>{t('workspaceMoreResources')}</button>}
      <button disabled={locked} onClick={refresh}>{t('orgRefresh')}</button>
      {systems.error&&<><p role="alert">{t(systems.error)}</p><button disabled={locked} onClick={systems.retry}>{t('retry')}</button></>}
      {systems.loading&&<p role="status">{t('workspaceReadLoading')}</p>}
      {!systems.loading&&!systems.error&&!chosen&&<p role="status">{t('workspaceNoResources')}</p>}
    </section>
    {system&&!systems.error&&<SystemWorkspace key={system} {...props} system={system} setLocked={setLocked}/>}
  </>;
}
function Pager({after,next,move,t,paging,disabled=false}:{paging:PageSizeControl;after:string;next:string|null;move:(v:string)=>void;t:Translate;disabled?:boolean}) {
  return <div className="tel-actions"><PageSizeSelector {...paging} t={t} disabled={disabled}/>{after!=='0'&&<button disabled={disabled} onClick={()=>move('0')}>{t('orgFirst')}</button>}
    {next&&<button disabled={disabled} onClick={()=>move(next)}>{t('orgNext')}</button>}</div>;
}
function SystemWorkspace(props:Admission&{system:string;setLocked:(v:boolean)=>void}) {
  const {company,system,actor,read,readAllowed,captureAllowed,language,t,stop,setLocked,commandWorkspace,readScopes}=props;
  const scope=useMemo(()=>({company:String(company),system}),[company,system]);
  const pointPaging=usePageSize(50), historyPaging=usePageSize(50);
  const [pointAfter,setPointAfter]=useState('0'),[after,setAfter]=useState('0'),[selection,select]=useState('');
  const [filter,setFilter]=useState<string>(),[detailId,setDetail]=useState<string>(),[revision,revise]=useState(0);
  const [draft,setDraft]=useState(api.emptyDraft),[pending,setPending]=useState(false),[uncertain,setUncertain]=useState(false);
  const [notice,setNotice]=useState<Message>(),[ack,setAck]=useState<api.Observation>();
  const frozen=useRef<{point:api.Point;body:api.Capture}|undefined>(undefined),running=useRef<AbortController|null>(null);
  const decodePoints=useCallback((raw:unknown)=>api.pointPage(raw,scope,pointAfter,pointPaging.size),[scope,pointAfter,pointPaging.size]);
  const points=useScopedRead(read,system,sizedPath(api.pointsPath(scope,pointAfter,language),pointPaging.size,50),decodePoints);
  const decodePage=useCallback((raw:unknown)=>api.observationPage(raw,scope,after,filter,historyPaging.size),[scope,after,filter,historyPaging.size]);
  const history=useScopedRead(read,system+':'+revision,readAllowed?sizedPath(api.observationsPath(scope,after,filter),historyPaging.size,50):undefined,decodePage);
  const decodeDetail=useCallback((raw:unknown)=>api.observation(raw,scope,detailId),[scope,detailId]);
  const detail=useScopedRead(read,system+':'+revision,readAllowed&&detailId?api.detailPath(scope,detailId):undefined,decodeDetail);
  useDenial(points,stop);useDenial(history,stop);useDenial(detail,stop);
  useLayoutEffect(()=>{setLocked(pending||uncertain);return()=>setLocked(false);},[pending,uncertain,setLocked]);
  useLayoutEffect(()=>()=>{running.current?.abort();},[]);
  const selected=points.value?.items.find(p=>p.pointId===selection&&p.active&&p.source.active&&p.metric.active&&p.unit.active);
  const locked=pending||uncertain;
  const change=(key:keyof api.Draft,value:string)=>setDraft(d=>({...d,[key]:value}));
  const refreshHistory=(reading?:string)=>{setAfter('0');setFilter(undefined);setDetail(reading);revise(n=>n+1);};
  const movePoints=(v:string)=>{select('');setDraft(api.emptyDraft());setPointAfter(v);};
  async function submit(event?:FormEvent) {
    event?.preventDefault();
    if(running.current||!commandWorkspace||!captureAllowed||notice==='telConflict')return;
    if(!frozen.current){
      try{if(!selected)throw Error('Point required');frozen.current={point:selected,body:api.capture(selected,draft)};}
      catch{setNotice('telInvalid');return;}
    }
    const attempt=frozen.current,controller=new AbortController();
    running.current=controller;setPending(true);setNotice(undefined);
    let sent=false;
    try {
      const current=managementProfile(await read('/me/profile',controller.signal));
      if(current.userId!==actor||current.companyId!==company||current.userTypeCode!=='HUMAN'||current.userStatusCode!=='ACTIVE')throw new IdentityApiError(403);
      const permissions=companyPermissions(await read('/me/permissions?companyId='+company,controller.signal),company);
      if(!permissions.includes('telemetry.capture')||readAllowed!==permissions.includes('telemetry.read'))throw new IdentityApiError(403);
      const before=BigInt(system)-1n;
      const admitted=await readScopes(before===0n?null:String(before),controller.signal);
      if(!admitted.items.some(s=>s.kind==='system'&&s.scopeId==='pipeline-system:'+system))throw new IdentityApiError(403);
      controller.signal.throwIfAborted();
      sent=true;
      const raw=await commandWorkspace(api.command(scope,attempt.body),controller.signal,language);
      controller.signal.throwIfAborted();
      const recorded=api.acknowledgement(raw,scope,attempt.point,attempt.body,String(actor));
      setAck(recorded);setDraft(api.emptyDraft());frozen.current=undefined;setUncertain(false);
      setNotice('telSaved');if(readAllowed)refreshHistory(recorded.id);
    } catch(error) {
      if(controller.signal.aborted)return;
      if(denied(error)){frozen.current=undefined;stop();return;}
      if(sent&&error instanceof IdentityApiError&&error.status===400){frozen.current=undefined;setUncertain(false);setNotice('telInvalid');}
      else if(sent&&error instanceof IdentityApiError&&error.status===409){frozen.current=undefined;setUncertain(false);setNotice('telConflict');if(readAllowed)refreshHistory(); }
      else if(sent||uncertain){setUncertain(true);setNotice('telUnknown');}
      else{frozen.current=undefined;setNotice('workspaceReadUnavailable');}
    } finally {
      if(running.current===controller){running.current=null;if(!controller.signal.aborted)setPending(false);}
    }
  }
  const metadata=(o:api.Observation)=>points.value?.items.find(p=>api.matches(p,o));
  return <>
    <section className="panel tel-points"><h2>{t('telPoints')}</h2><Status result={points} t={t}/>
      {points.value&&<>{!points.value.items.length&&<p role="status">{t('telNoPoints')}</p>}
        {captureAllowed&&<label>{t('telPoint')}<select aria-label={t('telPoint')} value={selection} disabled={locked||points.loading||!!points.failure} onChange={e=>{select(e.target.value);setDraft(api.emptyDraft());setNotice(undefined);setAck(undefined);}}>
          <option value="">{t('telChoose')}</option>{points.value.items.filter(p=>p.active&&p.source.active&&p.metric.active&&p.unit.active).map(p=><option key={p.pointId} value={p.pointId}>{p.label} · {p.unit.label}</option>)}
        </select></label>}
        {readAllowed&&<label>{t('telFilter')}<select aria-label={t('telFilter')} disabled={locked||points.loading} value={filter??''} onChange={e=>{setFilter(e.target.value||undefined);setAfter('0');setDetail(undefined);}}>
          <option value="">{t('telAll')}</option>{points.value.items.map(p=><option key={p.pointId} value={p.pointId}>{p.label}</option>)}
        </select></label>}
        <Pager paging={{size:pointPaging.size,resize:size=>{movePoints("0");setFilter(undefined);setAfter("0");setDetail(undefined);pointPaging.resize(size);}}} after={pointAfter} next={points.value.nextAfterId} move={v=>{movePoints(v);setFilter(undefined);setAfter('0');setDetail(undefined);}} t={t} disabled={locked||points.loading}/>
      </>}
    </section>
    {captureAllowed&&selected&&commandWorkspace&&<section className="panel tel-entry"><h2>{t('telEntry')}</h2>
      <p><bdi>{selected.metric.label} · {selected.unit.label} · {selected.source.code} · MANUAL</bdi></p>
      <form onSubmit={submit}><fieldset disabled={locked||notice==='telConflict'}>
        <label>{t('telTimestamp')}<input dir="ltr" required placeholder="2026-12-19T04:00:00Z" value={draft.timestamp} onChange={e=>change('timestamp',e.target.value)}/></label>
        <label>{t('value')}<input dir="ltr" inputMode="decimal" required value={draft.value} onChange={e=>change('value',e.target.value)}/></label>
        <label>{t('telCategory')}<select aria-label={t('telCategory')} required value={draft.category} onChange={e=>change('category',e.target.value)}>
          <option value="">{t('telChoose')}</option><option value="none">{t('telNeither')}</option><option value="pressure">{t('telPressure')}</option><option value="volume">{t('telVolume')}</option>
        </select></label>
        {draft.category==='pressure'&&<label>{t('telPressure')}<select aria-label={t('telPressure')} required value={draft.pressure} onChange={e=>change('pressure',e.target.value)}><option value="">{t('telChoose')}</option>
          <option value="ABSOLUTE">{t('telAbsolute')}</option><option value="GAUGE">{t('telGauge')}</option><option value="DIFFERENTIAL">{t('telDifferential')}</option></select></label>}
        {draft.category==='volume'&&<label>{t('telVolume')}<select aria-label={t('telVolume')} required value={draft.volume} onChange={e=>change('volume',e.target.value)}><option value="">{t('telChoose')}</option><option value="ACTUAL">{t('telActual')}</option><option value="STANDARD">{t('telStandard')}</option></select></label>}
        {draft.category==='volume'&&draft.volume==='STANDARD'&&<>
          <label>{t('telTemperature')}<input required dir="ltr" inputMode="decimal" value={draft.temperature} onChange={e=>change('temperature',e.target.value)}/></label>
          <label>{t('telReferencePressure')}<input required dir="ltr" inputMode="decimal" value={draft.referencePressure} onChange={e=>change('referencePressure',e.target.value)}/></label></>}
        <label>{t('telNotes')}<textarea maxLength={1000} value={draft.notes} onChange={e=>change('notes',e.target.value)}/></label>
        <button className="primary" type="submit">{t('telRecord')}</button>
      </fieldset></form>
    </section>}
    {pending&&<p role="status">{t('workspaceReadLoading')}</p>}
    {notice&&<p role={notice==='telSaved'?'status':'alert'}>{t(notice)}</p>}
    {uncertain&&<div className="tel-actions"><button disabled={pending} onClick={()=>void submit()}>{t('telRetrySame')}</button>
      <button disabled={pending} onClick={()=>{frozen.current=undefined;setUncertain(false);setNotice('telConflict');setDraft(api.emptyDraft());if(readAllowed)refreshHistory();}}>{t('telAbandon')}</button></div>}
    {ack&&<section className="panel"><h2>{t('telReceipt')}</h2><p><bdi>#{ack.id} · {ack.numericValue} · {ack.sourceTimestamp}</bdi></p><p>{t('telPending')}</p></section>}
    {readAllowed&&<section className="panel tel-history"><h2>{t('telHistory')}</h2><Status result={history} t={t}/>
      {history.value&&<>{!history.value.items.length?<p role="status">{t('telEmpty')}</p>:<div className="table-scroll"><table><thead><tr>
        {[ 'telPoint','metric','value','observedAt','telSource','quality','telQualification','telDetail' ].map(k=><th key={k} scope="col">{t(k as Message)}</th>)}
        </tr></thead><tbody>{history.value.items.map(o=>{const p=metadata(o);return <tr key={o.id}>
          <th scope="row"><bdi>{p?.label??'#'+o.pointId}</bdi></th><td><bdi>{p?.metric.label??'#'+o.metricId}</bdi></td>
          <td><bdi>{o.numericValue} {p?.unit.label??'#'+o.unitId}</bdi>{!p&&<small>{t('telHistorical')}</small>}</td>
          <td><time dateTime={o.sourceTimestamp} dir="ltr">{o.sourceTimestamp}</time></td><td><bdi>{o.sourceKind} · {o.sourceCode}</bdi></td>
          <td><bdi>{o.assessment?.qualityFlagCode??'—'}</bdi></td><td>{t(stateLabel(o))}</td>
          <td><button type="button" disabled={locked} onClick={()=>setDetail(o.id)} aria-pressed={detailId===o.id}>{t('telDetail')} <bdi>#{o.id}</bdi></button></td>
        </tr>;})}</tbody></table></div>}
        <Pager paging={{size:historyPaging.size,resize:size=>{setAfter("0");setDetail(undefined);historyPaging.resize(size);}}} after={after} next={history.value.nextAfterId} move={v=>{setAfter(v);setDetail(undefined);}} t={t} disabled={history.loading||locked}/></>}
      {detailId&&<section className="tel-detail"><h3>{t('telDetail')}</h3><Status result={detail} t={t}/>{detail.value&&<ObservationDetail record={detail.value} t={t}/>}</section>}
    </section>}
  </>;
}
function stateLabel(o:api.Observation):Message {return o.qualificationState==='ACCEPTED'?'telAccepted':o.qualificationState==='REJECTED'?'telRejected':'telPending';}
function ObservationDetail({record:o,t}:{record:api.Observation;t:Translate}){
  const a=o.assessment;
  const fields:[Message,string|null][]=[['orgId',o.id],['orgCompanyId',o.companyId],['telSystemId',o.pipelineSystemId],['telPoint',o.pointId],
    ['telBinding',o.bindingId],['telSource',o.sourceKind+' · '+o.sourceCode+' · #'+o.sourceId],['metric',o.metricId],['telUnit',o.unitId],['value',o.numericValue],
    ['observedAt',o.sourceTimestamp],['telRecorded',o.recordedAt],['telReceived',o.receivedAt],['telPressure',o.pressureBasis],['telVolume',o.volumeBasis],
    ['telTemperature',o.referenceTemperatureK],['telReferencePressure',o.referencePressureBarAbsolute],['telNotes',o.notes],['telRecordedBy',o.recordedByActorId],
    ['telQualification',t(stateLabel(o))],['telAssessment',a?.id??null],['telAssessor',a?.assessedByActorId??null],['telAssessed',a?.assessedAt??null],
    ['quality',a?.qualityFlagCode??null],['telStatusId',a?.validationStatusId??null],['telQualityId',a?.qualityFlagId??null],['orgReason',a?.reason??null],['telTrusted',o.trustedReadingId]];
  return <dl className="record-fields">{fields.map(([key,value])=><div key={key}><dt>{t(key)}</dt><dd><bdi>{value??'—'}</bdi></dd></div>)}</dl>;
}

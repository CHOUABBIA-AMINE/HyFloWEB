import { PageSizeSelector, usePageSize, sizedPath } from '../../components/register/PageSizeSelector';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router';
import { FacilitySymbol, GeometryIcon, useFacilityCatalog } from './FacilitySymbol';
import { svgByteLimit, validateSvg } from './facilitySymbols';
import * as api from './graphicalSymbolApi';
import { IdentityApiError, type ApiCommand } from '../../api/client/identityApi';
import { ManagementCommand, ManagementPage, ManagementRegister, ManagementWorkspace } from '../../shell/ManagementLayout';
import { managementProfile } from '../../modules/organization/organizationApi';
import type { WorkspaceContext } from '../../shell/Shell';
import { useScopedRead } from '../../shared/hooks/useScopedRead';
import type { Message, Translate } from '../../shared/i18n/i18n';

type Session=Required<Pick<WorkspaceContext,'readWorkspace'|'commandWorkspace'|'language'|'t'>>;
type Tab='symbols'|'types';
type Mode='create'|'amend'|'retire'|'assign';
const identityDecode=(value:unknown)=>managementProfile(value);
function errorMessage(error:unknown):Message {
  if(error instanceof IdentityApiError){
    if(error.status===400)return 'symbolInvalid';
    if(error.status===401||error.status===403)return 'workspaceReadDenied';
    if(error.status===404||error.status===409)return 'symbolConflict';
    return 'orgCommandUnknown';
  }
  return 'orgCommandUnknown';
}
export function GraphicalSymbolManagement(){
  const {profile,readWorkspace,commandWorkspace,language,t}=useOutletContext<WorkspaceContext>();
  const actor=useScopedRead(readWorkspace,profile?.username,profile?'/me/profile':undefined,identityDecode);
  return <ManagementPage area={t('management')} title={t('symbolManagement')} hint={t('symbolManagementHint')} className="symbol-management">
    {actor.failure?<p role="alert">{t(actor.failure)} <button onClick={actor.retry}>{t('symbolRefresh')}</button></p>:
      actor.loading?<p role="status">{t('workspaceReadLoading')}</p>:
      actor.value?.userTypeCode==='HUMAN'&&readWorkspace&&commandWorkspace?
        <Directory key={actor.value.userId+':'+actor.value.companyId+':'+language} {...{readWorkspace,commandWorkspace,language,t}}/>:
        <p role="alert">{t('workspaceReadDenied')}</p>}
  </ManagementPage>;
}
function Directory(session:Session){
  const [tab,setTab]=useState<Tab>('symbols');
  const {t}=session;
  return <>
    <div className="org-actions" role="group" aria-label={t('symbolManagement')}>
      <button type="button" aria-pressed={tab==='symbols'} onClick={()=>setTab('symbols')}>{t('symbolCatalog')}</button>
      <button type="button" aria-pressed={tab==='types'} onClick={()=>setTab('types')}>{t('symbolTypes')}</button>
    </div>
    <Panel key={tab} {...session} tab={tab}/>
  </>;
}
type Row=api.AdminSymbol|api.FacilityType;
const rowId=(row:Row)=>'symbolId' in row?row.symbolId:row.typeId;
function Panel({tab,...session}:Session&{tab:Tab}){
  const {readWorkspace,commandWorkspace,language,t}=session;
  const catalog=useFacilityCatalog();
  const paging=usePageSize(50);
  const [cursor,setCursor]=useState<string|null>(null);
  const [revision,setRevision]=useState(0);
  const [selected,setSelected]=useState<string>();
  const [mode,setMode]=useState<Mode>();
  const [message,setMessage]=useState<{key:Message;error:boolean}>();
  const [busy,setBusy]=useState(false);
  const [admittedAck,setAck]=useState<Row>();
  const pending=useRef<AbortController | undefined>(undefined);
  const read=useMemo(()=> (path:string,signal:AbortSignal)=>readWorkspace(path,signal,language),[readWorkspace,language]);
  const decode=useCallback((raw:unknown)=>tab==='symbols'?
    api.page<api.AdminSymbol>(raw,cursor,api.adminSymbol,row=>row.symbolId,paging.size):
    api.page<api.FacilityType>(raw,cursor,api.facilityType,row=>row.typeId,paging.size),[tab,cursor,paging.size]);
  const result=useScopedRead(read,tab+':'+revision,sizedPath(api.pagePath(tab==='symbols'?api.symbolsPath:api.typesPath,cursor),paging.size,50),decode);
  const rows:readonly Row[]=result.value?.items??[];
  const row=rows.find(item=>rowId(item)===selected);
  const {refresh,clear}=catalog;
  useEffect(()=>{if(tab==='types')refresh();},[tab,refresh]);
  useLayoutEffect(()=>()=>pending.current?.abort(),[read,commandWorkspace]);
  useLayoutEffect(()=>{
    if(result.failure==='workspaceReadDenied'){
      setSelected(undefined);setMode(m=>m==='create'?m:undefined);
    }
  },[result.failure]);
  const restart=()=>{
    setSelected(undefined);setMode(undefined);setCursor(null);setAck(undefined);
    setRevision(v=>v+1);refresh();
  };
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy||!mode)return;
    const form=new FormData(event.currentTarget);
    let command:ApiCommand;
    const target=mode==='create'?undefined:row;
    try{
      if(tab==='symbols')command=api.symbolCommand(mode==='create'?'create':mode==='retire'?'retire':'amend',form,
        target&&'symbolId' in target?target:undefined);
      else command=api.typeCommand(form,target&&'typeId' in target?target:undefined);
      if(mode!=='create'&&!target)throw Error('Target no longer admitted');
    }catch{setMessage({key:'symbolInvalid',error:true});return;}
    const request=new AbortController();pending.current?.abort();pending.current=request;
    setBusy(true);setMessage(undefined);setAck(undefined);
    try{
      const raw=await commandWorkspace(command,request.signal,language);
      request.signal.throwIfAborted();
      if(pending.current!==request)return;
      const confirmed=tab==='symbols'?api.acknowledgeSymbol(raw,command,target&&'symbolId' in target?target:undefined):
        api.acknowledgeType(raw,command,target&&'typeId' in target?target:undefined);
      setAck(confirmed);setMessage({key:'symbolSaved',error:false});setMode(undefined);setSelected(undefined);
      setCursor(null);setRevision(v=>v+1);refresh();
    }catch(error){
      if(request.signal.aborted||pending.current!==request)return;
      setMessage({key:errorMessage(error),error:true});
      if(error instanceof IdentityApiError&&[401,403,404,409].includes(error.status)){
        setSelected(undefined);setMode(undefined);setAck(undefined);setCursor(null);setRevision(v=>v+1);
        if([401,403].includes(error.status))clear();else refresh();
      }
    }finally{if(!request.signal.aborted&&pending.current===request){pending.current=undefined;setBusy(false);}}
  }
  const next=result.value?.nextAfterId;
  const title=tab==='symbols'?t('symbolCatalog'):t('symbolTypes');
  return <>
    {message&&<p role={message.error?'alert':'status'}>{t(message.key)}</p>}
    {admittedAck&&<p role="status"><bdi>{admittedAck.code}</bdi> · {t('facVersion')} <bdi>{admittedAck.version}</bdi>
      {' · '}{rows.some(item=>rowId(item)===rowId(admittedAck)&&item.version===admittedAck.version)?
        t('symbolReadback'):t('symbolAcknowledged')}</p>}
    <ManagementWorkspace registerLabel={title} detailLabel={t('symbolEditor')}
      register={<>
        <div className="org-actions">
          <button type="button" disabled={busy} onClick={()=>{setSelected(undefined);setMode('create');setMessage(undefined);setAck(undefined);}}>{t(tab==='symbols'?'symbolCreate':'symbolTypeCreate')}</button>
          <button type="button" disabled={busy} onClick={()=>{setMessage(undefined);restart();}}>{t('symbolRefresh')}</button>
        </div>
        {result.failure&&<p role="alert">{t(result.failure)}</p>}
        {result.loading&&<p role="status">{t('workspaceReadLoading')}</p>}
        {result.value&&<ManagementRegister>{rows.map(item=><li key={rowId(item)}>
          <button type="button" disabled={busy} aria-pressed={selected===rowId(item)}
            onClick={()=>{setSelected(rowId(item));setMode(undefined);setAck(undefined);setMessage(undefined);}}>
            {'symbolId' in item?<GeometryIcon geometry={item.geometry}/>:<FacilitySymbol reference={item.graphicalSymbolRef} kind={item.markerKind}/>}
            <bdi>{api.localizedName(item,language)}</bdi> · <bdi>{item.code}</bdi>
          </button>
          <span>{t(item.active?'symbolActive':'symbolInactive')} · {t('facVersion')} <bdi>{item.version}</bdi></span>
        </li>)}</ManagementRegister>}
        {result.value&&!rows.length&&<p>{t('orgEmpty')}</p>}
        {result.value&&<PageSizeSelector size={paging.size} resize={size=>{setSelected(undefined);setMode(undefined);setAck(undefined);setCursor(null);paging.resize(size);}} t={t} disabled={busy||Boolean(mode)}/>}{cursor&&<button type="button" disabled={busy} onClick={()=>{setSelected(undefined);setMode(undefined);setAck(undefined);setCursor(null);}}>{t('assetFirstPage')}</button>}
        {next&&<button type="button" disabled={busy} onClick={()=>{setSelected(undefined);setMode(undefined);setAck(undefined);setCursor(next);}}>{t('symbolNext')}</button>}
      </>}
      detail={<>
        {row&&<article>
          <h2><bdi>{api.localizedName(row,language)}</bdi></h2>
          {'symbolId' in row?<GeometryIcon geometry={row.geometry} className="symbol-preview"/>:
            <FacilitySymbol reference={row.graphicalSymbolRef} kind={row.markerKind} className="symbol-preview"/>}
          <dl className="org-values">
            <div><dt>{t('symbolCode')}</dt><dd><bdi>{row.code}</bdi></dd></div>
            <div><dt>{t('facVersion')}</dt><dd>{row.version}</dd></div>
            {'symbolId' in row?<div><dt>{t('symbolReferences')}</dt><dd>{row.referencingTypeCount??'—'}</dd></div>:
              <div><dt>{t('symbolCatalog')}</dt><dd>{row.graphicalSymbolRef?.symbolId??t('symbolDefault')}</dd></div>}
          </dl>
          {row.active&&<div className="org-actions">
            <button type="button" disabled={busy} onClick={()=>setMode(tab==='symbols'?'amend':'assign')}>{t(tab==='symbols'?'symbolAmend':'symbolAssign')}</button>
            {'symbolId' in row&&<button type="button" disabled={busy||row.referencingTypeCount!==0} onClick={()=>setMode('retire')}>{t('symbolRetire')}</button>}
          </div>}
        </article>}
        {mode&& (mode==='create'||row)&&<Editor key={mode+':'+(row?rowId(row):'new')+':'+(row?.version??'')}
          {...{tab,mode,row,busy,t,language}} onSubmit={submit} cancel={()=>setMode(undefined)}/>}
      </>}/>
  </>;
}
function Editor({tab,mode,row,busy,t,language,onSubmit,cancel}:{
  tab:Tab;mode:Mode;row?:Row;busy:boolean;t:Translate;language:string;
  onSubmit:(event:FormEvent<HTMLFormElement>)=>void;cancel:()=>void;
}){
  const editing=mode!=='create';
  const initial=editing&&row&&'symbolId' in row?row.svgContent:'';
  const [svg,setSvg]=useState(initial);
  const [uploadError,setUploadError]=useState(false);
  const [reading,setReading]=useState(false);
  const upload=useRef(0);
  useEffect(()=>()=>{upload.current++;},[]);
  const preview=useMemo(()=>{if(!svg)return undefined;try{return validateSvg(svg);}catch{return undefined;}},[svg]);
  const {rows,status,refresh}=useFacilityCatalog();
  const oldRef=editing&&row&&'typeId' in row?row.graphicalSymbolRef:null;
  const choices=[...rows.values()];
  return <ManagementCommand aria-label={t('symbolEditor')} onSubmit={onSubmit}>
    {mode==='retire'?<p>{t('symbolRetireConfirm')}</p>:<>
      {mode==='create'&&<label>{t('symbolCode')}<input name="code" required maxLength={64}/></label>}
      {mode!=='assign'&&<>
        <label>{t('symbolNameEn')}<input name="nameEn" defaultValue={editing?row?.nameEn??'':''} maxLength={120}/></label>
        <label>{t('symbolNameFr')}<input name="nameFr" defaultValue={editing?row?.nameFr??'':''} maxLength={120}/></label>
        <label>{t('symbolNameAr')}<input name="nameAr" defaultValue={editing?row?.nameAr??'':''} maxLength={120} dir="rtl"/></label>
      </>}
      {tab==='symbols'?<>
        <label>{t('symbolUpload')}<input type="file" accept=".svg,image/svg+xml" disabled={busy||reading} onChange={async event=>{
          const file=event.currentTarget.files?.[0];const id=++upload.current;setUploadError(false);
          if(!file){setReading(false);return;}
          if(file.size>svgByteLimit){setReading(false);setUploadError(true);return;}
          setReading(true);
          try{const value=await file.text();if(id===upload.current)setSvg(value);}
          catch{if(id===upload.current)setUploadError(true);}
          finally{if(id===upload.current)setReading(false);}
        }}/></label>
        <label>{t('symbolSvg')}<textarea name="svgContent" dir="ltr" rows={5} required maxLength={svgByteLimit} value={svg}
          onChange={event=>{upload.current++;setReading(false);setUploadError(false);setSvg(event.target.value);}}/></label>
        {preview&&<GeometryIcon geometry={preview} className="symbol-preview"/>}
        {(uploadError||svg&&!preview)&&<p role="alert">{t('symbolInvalid')}</p>}
        {mode==='amend'&&<p>{t('symbolSharedChange')}</p>}
      </>:<>
        <label>{t('symbolCatalog')}<select name="symbolId" aria-label={t('symbolCatalog')} defaultValue={oldRef?.symbolId??''}>
          <option value="">{t('symbolDefault')}</option>
          {oldRef&&!choices.some(item=>item.symbolId===oldRef.symbolId)&&<option value={oldRef.symbolId} disabled>{t('symbolUnavailable')}</option>}
          {choices.map(item=><option key={item.symbolId} value={item.symbolId}>{api.localizedName(item,language)} · {item.code}</option>)}
        </select></label>
        {(status==='unavailable'||status==='denied')&&<p>{t('symbolUnavailable')} <button type="button" onClick={refresh}>{t('symbolRefresh')}</button></p>}
        {status==='loading'&&<p role="status">{t('workspaceReadLoading')}</p>}
      </>}
    </>}
    <div className="org-actions">
      <button type="submit" disabled={busy||reading||(tab==='symbols'&&mode!=='retire'&&(!preview||uploadError))}>{t(mode==='retire'?'symbolRetire':mode==='assign'?'symbolAssign':mode==='amend'?'symbolAmend':tab==='types'?'symbolTypeCreate':'symbolCreate')}</button>
      <button type="button" disabled={busy} onClick={cancel}>{t('symbolCancel')}</button>
    </div>
  </ManagementCommand>;
}

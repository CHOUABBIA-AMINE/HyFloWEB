import { PageSizeSelector, usePageSize, sizedPath } from './PageSizeSelector';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Message, Translate } from '../../shared/i18n/i18n';
import { registerId, registerObject, registerText, validFilter, decodeRegisterPage, type RegisterFilterValue, type RegisterQuery } from '../../shared/presentation/registerPage';
import { IdentityApiError } from '../../api/client/identityApi';
import { useScopedRead } from '../../shared/hooks/useScopedRead';
import TuneIcon from '@mui/icons-material/Tune';
import Autocomplete from '@mui/material/Autocomplete';
import TextField from '@mui/material/TextField';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import CloseIcon from '@mui/icons-material/Close';
type Choice = { id: string; label: string; code?: string };
export type Filter = { key: string; label: Message; kind: RegisterFilterValue; lookup?: (company: string, cursor: string, values: Record<string, string>, search: string) => string | undefined; pageMode?: boolean; requires?: string; placement?: boolean; searchable?: boolean; selectionOnly?: boolean };
type Read = (path: string, signal: AbortSignal) => Promise<unknown>;
function decodeChoices(raw: unknown, pageMode: boolean, cursor: string, size = pageMode ? 25 : 100) {
  const row = registerObject(raw), list = pageMode ? row.content : row.items;
  if (!Array.isArray(list)) throw new Error('Invalid lookup');
  const decode = (raw:unknown):Choice=>{const object=registerObject(raw);return {id:registerId(object.id),label:pageMode?registerText(object.name):object.label==null?'':registerText(object.label),code:typeof object.code==='string'?object.code:undefined};};
  const items = pageMode ? decodeRegisterPage(raw,{page:Number(cursor),size},decode).content : list.map(decode);
  if(!pageMode && items.some((item,index)=>BigInt(item.id)<=BigInt(index?items[index-1].id:cursor)))throw new Error('Invalid lookup order');
  const next = pageMode ? row.last === true ? null : String(Number(row.page) + 1) : row.nextAfterId === null ? null : registerId(row.nextAfterId);
  if(!pageMode && next && next!==items.at(-1)?.id)throw new Error('Invalid lookup continuation');
  return { items, next };
}
function useDebounced(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => { const timer = setTimeout(() => setSettled(value), 350); return () => clearTimeout(timer); }, [value]);
  return settled;
}
function FilterInput({ filter, value, values, change, company, read, scope, t, remembered }: { filter: Filter; value: string; values: Record<string,string>; change: (v: string, choice?:Choice) => void; company: string; read: Read; scope: string; t: Translate; remembered?:Choice }) {
  const [open, setOpen] = useState(false), [term, setTerm] = useState(''), [cursor, setCursor] = useState('0');
  const paging = usePageSize(filter.pageMode ? 25 : 100);
  const pagerFocus = useRef(false);
  const [chosen, setChosen] = useState<Choice|undefined>(remembered);
  const [contextId, setContextId] = useState('');
  const settled = useDebounced(term);
  const lookupValues = filter.requires ? {...values, [filter.requires]: contextId || values[filter.requires] || ''} : values;
  const path = open && settled === term ? sizedPath(filter.lookup?.(company, cursor, lookupValues, settled), paging.size, paging.initial, filter.pageMode ? "size" : "limit") : undefined;
  const pageMode = Boolean(filter.pageMode);
  const decode = useCallback((raw: unknown) => decodeChoices(raw, pageMode, cursor, paging.size), [pageMode,cursor,paging.size]);
  const choices = useScopedRead(read, scope, path, decode);
  const items = choices.failure ? [] : choices.value?.items ?? [];
  const labelFallback = t(filter.label);
  const resolved=items.find(item=>item.id===value);
  const selected = useMemo(()=>value ? (remembered?.id===value ? remembered : chosen?.id === value ? chosen : resolved ?? {id:value,label:filter.selectionOnly ? labelFallback : value}) : null,[value,chosen,remembered,resolved,filter.selectionOnly,labelFallback]);
  const options = selected && !items.some(item => item.id === selected.id) ? [selected, ...items] : items;
  const label = t(filter.label);
  return <div className="register-filter">
    {filter.kind === 'installation' ? <select aria-label={label} value={value} onChange={e => change(e.target.value)}><option value="">{label}</option><option value="INSTALLED">{t('registerInstalled')}</option><option value="UNINSTALLED">{t('registerUninstalled')}</option></select> : filter.kind === 'date' ? <input aria-label={label} title={label} type="date" value={value} onChange={e => change(e.target.value)} /> : <>
      <Autocomplete<Choice, false, false, true> className="register-autocomplete" fullWidth freeSolo forcePopupIcon openOnFocus open={open} onOpen={()=>setOpen(true)} onClose={(_,reason)=>{if(reason!== "blur" || !pagerFocus.current)setOpen(false);}}
        options={options} value={selected} loading={choices.loading || settled !== term} getOptionLabel={item=>typeof item === 'string' ? item : item.label || t('netUnknown')}
        renderOption={(props,item)=>{const {key,...rest}=props;return <li key={key} {...rest}>{item.label || t('netUnknown')}</li>;}}
        isOptionEqualToValue={(a,b)=>typeof b !== 'string' && a.id===b.id} filterOptions={rows=>filter.searchable ? rows : rows.filter(row=>[row.label,row.code??''].some(text=>text.toLocaleLowerCase().includes(term.toLocaleLowerCase())))}
        onInputChange={(_,text,reason)=>{if(reason==='input'){setTerm(text.slice(0,160));setCursor('0');setOpen(true);}}}
        onChange={(_,item)=>{if(filter.selectionOnly && typeof item==='string')return;const id=typeof item==='string'?item:item?.id??'';if(id && !validFilter(id,'id'))return;setChosen(typeof item==='object'&&item?item:undefined);setTerm('');setCursor('0');change(id,typeof item==='object'&&item?item:undefined);}}
        renderInput={params=><TextField {...params} fullWidth size="small" placeholder={label} slotProps={{...params.slotProps,htmlInput:{...params.slotProps.htmlInput,'aria-label':label,maxLength:160}}}/>}/>
      {filter.requires && !values[filter.requires] && <input aria-label={t('registerLookupType')} placeholder={t('registerLookupType')} value={contextId} inputMode="numeric" maxLength={19} onChange={e=>{setContextId(e.target.value);setCursor('0');}}/>}
      {open && choices.failure && <p role="alert">{t(choices.failure)} <button type="button" onClick={choices.retry}>{t('retry')}</button></p>}
      {open && <div onPointerDown={()=>{pagerFocus.current=true;}} onFocus={()=>{pagerFocus.current=true;}} onBlur={()=>{pagerFocus.current=false;}}><PageSizeSelector size={paging.size} resize={size=>{setCursor("0");paging.resize(size);pagerFocus.current=false;}} t={t} /></div>}{open && choices.value?.next && <button type="button" onMouseDown={e=>e.preventDefault()} onClick={()=>setCursor(choices.value!.next!)}>{t('orgNext')}</button>}
      {open && cursor!=='0' && <button type="button" onMouseDown={e=>e.preventDefault()} onClick={()=>setCursor('0')}>{t('orgFirst')}</button>}
    </>}
  </div>;
}
export function RegisterToolbar({ query, filters, company, scope, read, change, t, suggestions, loading, ownerChoice, createAction }: { query: RegisterQuery; filters: readonly Filter[]; company: string; scope: string; read: Read; change: (next: Partial<RegisterQuery>) => void; t: Translate; suggestions: readonly string[]; loading: boolean; ownerChoice?: Choice; createAction?: ReactNode }) {
  const [search,setSearch]=useState(query.search ?? ''), [expanded,setExpanded]=useState(false);
  const [selectedChoices,setSelectedChoices]=useState<Record<string,Choice>>({});
  const ownerId = query.filters.ownerId;
  const ownerLookup = filters.find(filter=>filter.key==='ownerId')?.lookup;
  const [restoredOwner,setRestoredOwner]=useState<{scope:string;id:string;read:Read;choice?:Choice;failure?:Message}>();
  const knownOwner = ownerChoice?.id===ownerId ? ownerChoice : selectedChoices.ownerId?.id===ownerId ? selectedChoices.ownerId : undefined;
  const restore = restoredOwner?.scope===scope && restoredOwner.id===ownerId && restoredOwner.read===read ? restoredOwner : undefined;
  const needRestore = Boolean(ownerId && !knownOwner && ownerLookup);
  useEffect(()=>{
    if(!needRestore || !ownerId || !ownerLookup)return;
    const controller=new AbortController();
    const id=ownerId, lookup=ownerLookup;
    async function resolveOwner(){
      let cursor='0';
      try {
        while(!controller.signal.aborted){
          const path=lookup(company,cursor,{},'');
          if(!path)break;
          const raw=await read(path,controller.signal);
          if(controller.signal.aborted)return;
          const page=decodeChoices(raw,false,cursor);
          const choice=page.items.find(item=>item.id===id);
          if(choice){setRestoredOwner({scope,id,read,choice});return;}
          if(!page.next || BigInt(page.next)>=BigInt(id))break;
          cursor=page.next;
        }
        if(!controller.signal.aborted)setRestoredOwner({scope,id,read,failure:'workspaceReadUnavailable'});
      }catch(error){
        if(!controller.signal.aborted)setRestoredOwner({scope,id,read,failure:error instanceof IdentityApiError && [401,403].includes(error.status)?'workspaceReadDenied':'workspaceReadUnavailable'});
      }
    }
    void resolveOwner();
    return ()=>controller.abort();
  },[needRestore,ownerId,ownerLookup,company,scope,read]);
  const displayChoices: Readonly<Record<string, Choice | undefined>> = {...selectedChoices,...(knownOwner||restore?.choice?{ownerId:(knownOwner||restore?.choice)!}:{})};
  const timer=useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest=useRef(change); latest.current=change;
  const pending=useRef(false);
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  useEffect(()=>{if(!pending.current)setSearch(query.search??'');},[query.search]);
  function submitSearch(text:string, immediate=false){
    clearTimeout(timer.current);setSearch(text);pending.current=true;
    const commit=()=>{pending.current=false;latest.current({search:text.trim()||undefined});};
    if(immediate)commit();else timer.current=setTimeout(commit,350);
  }
  function updateFilter(filter:Filter,value:string,choice?:Choice){
    setSelectedChoices(previous=>{const next={...previous};if(choice)next[filter.key]=choice;else delete next[filter.key];return next;});
    if(value&&!validFilter(value,filter.kind))return;
    const next={...query.filters};if(value)next[filter.key]=value;else delete next[filter.key];
    clearTimeout(timer.current);pending.current=false;change({filters:next,search:search.trim()||undefined});
  }
  return <div className="register-toolbar">
    <div className="register-quick"><div className="register-search"><Autocomplete<string,false,false,true> className="register-autocomplete" fullWidth freeSolo forcePopupIcon openOnFocus options={[...suggestions]} inputValue={search} value={null} loading={loading} filterOptions={rows=>rows}
      onInputChange={(_,text,reason)=>{if(reason==='input'||reason==='clear')submitSearch(text.slice(0,160),reason==='clear');}}
      onChange={(_,text)=>submitSearch(text??'',true)} renderInput={params=><TextField {...params} fullWidth size="small" placeholder={t('orgSearch')} slotProps={{...params.slotProps,htmlInput:{...params.slotProps.htmlInput,'aria-label':t('orgSearch'),maxLength:160}}}/>}/></div>
      <div className="register-actions"><button className="register-icon-action" type="button" title={t('registerAdvanced')} aria-label={t('registerAdvanced')} aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}><TuneIcon fontSize="small" />{Object.keys(query.filters).length > 0 && <span className="register-filter-count">{Object.keys(query.filters).length}</span>}</button>
      <button className="register-icon-action" type="button" title={t('registerClear')} aria-label={t('registerClear')} onClick={()=>{clearTimeout(timer.current);pending.current=false;setSearch('');setSelectedChoices({});setRestoredOwner(undefined);change({search:undefined,filters:{}});}}><RestartAltIcon fontSize="small" /></button>{createAction}</div>
    </div>
    {expanded && <div className="register-advanced">{filters.map(filter=><FilterInput key={filter.key} {...{filter,company,scope,read,t}} remembered={displayChoices[filter.key]} values={query.filters} value={query.filters[filter.key]??''} change={(v,choice)=>updateFilter(filter,v,choice)}/>)}</div>}
    {needRestore && restore?.failure && <p role="status">{t(restore.failure)}</p>}
    {Object.keys(query.filters).length>0 && <div className="register-active">{filters.filter(f=>query.filters[f.key]).map(f=>{const choice=displayChoices[f.key];return <button type="button" key={f.key} title={t('registerRemove')+': '+t(f.label)} aria-label={t('registerRemove')+': '+t(f.label)} onClick={()=>updateFilter(f,'')}>{t(f.label)}{choice && choice.id===query.filters[f.key] ? ': '+(choice.label||t('netUnknown')) : ''} <CloseIcon fontSize="inherit"/></button>;})}</div>}
  </div>;
}

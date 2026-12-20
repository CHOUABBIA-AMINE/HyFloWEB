import { createContext, createElement, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { facilitySymbol } from '../../modules/topology/map/companyMapLayerRules';
import { referenceKey, svgNamespace, type Geometry, type SymbolReference } from './facilitySymbols';
import { page, pagePath, visualPath, visualSymbol, type VisualSymbol } from './graphicalSymbolApi';
import { IdentityApiError } from '../../api/client/identityApi';
import type { WorkspaceContext } from '../../shell/Shell';

type Read=WorkspaceContext['readWorkspace'];
type Status='idle'|'loading'|'ready'|'unavailable'|'denied';
type Snapshot={status:Status; rows:ReadonlyMap<string,VisualSymbol>};
const empty:Snapshot={status:'idle',rows:new Map()};
type Lifetime={snapshot:Snapshot; pending?:AbortController; tried:Set<string>; closed:boolean; retryQueued:boolean};
type Catalog=Snapshot&{demand:(keys:readonly string[])=>void; refresh:()=>void; clear:()=>void; reset:()=>void};
const noOp=()=>{};
const Context=createContext<Catalog>({...empty,demand:noOp,refresh:noOp,clear:noOp,reset:noOp});

export function FacilitySymbolProvider({read,scope,children}: {read:Read;scope:string;children:ReactNode}){
  const life=useMemo<Lifetime>(()=>({snapshot:empty,tried:new Set(),closed:false,retryQueued:false}),[read,scope]);
  const [rendered,setRendered]=useState<{life:Lifetime;snapshot:Snapshot}>();
  const publish=useCallback((snapshot:Snapshot)=>{
    if(life.closed)return;
    life.snapshot=snapshot;setRendered({life,snapshot});
  },[life]);
  useLayoutEffect(()=>{
    life.closed=false;
    return ()=>{life.closed=true;life.pending?.abort();life.pending=undefined;life.snapshot=empty;life.tried.clear();life.retryQueued=false;};
  },[life]);
  const load=useCallback(()=>{
    if(!read||life.closed||life.pending)return;
    const request=new AbortController();
    life.pending=request;publish({status:'loading',rows:new Map()});
    void (async()=>{
      try {
        const rows=new Map<string,VisualSymbol>();
        let after:string|null=null;
        do {
          const raw=await read(pagePath(visualPath,after),request.signal);
          request.signal.throwIfAborted();
          const result: {items: VisualSymbol[]; nextAfterId: string | null}=page(raw,after,visualSymbol,row=>row.symbolId);
          for(const row of result.items)rows.set(row.symbolId,row);
          after=result.nextAfterId;
        }while(after!==null);
        if(life.pending!==request||life.closed)return;
        life.pending=undefined;
        publish({status:'ready',rows});
      }catch(error){
        if(request.signal.aborted||life.closed||life.pending!==request)return;
        life.pending=undefined;
        publish({status:error instanceof IdentityApiError&&[401,403].includes(error.status)?'denied':'unavailable',rows:new Map()});
      }
    })();
  },[life,read,publish]);
  const demand=useCallback((keys:readonly string[])=>{
    if(!keys.length||!read||life.closed)return;
    if(life.snapshot.status==='idle'){load();return;}
    if(life.snapshot.status!=='ready')return;
    const missing=keys.filter(key=>{
      const [id,version]=key.split(':');
      return life.snapshot.rows.get(id)?.version!==version&&!life.tried.has(key);
    });
    if(missing.length){
      for(const key of missing)life.tried.add(key);
      if(!life.retryQueued){
        life.retryQueued=true;
        queueMicrotask(()=>{if(!life.retryQueued||life.closed)return;life.retryQueued=false;if(life.snapshot.status==='ready')load();});
      }
    }
  },[life,read,load]);
  const reset=useCallback(()=>{
    life.pending?.abort();life.pending=undefined;life.tried.clear();life.retryQueued=false;publish(empty);
  },[life,publish]);
  const refresh=useCallback(()=>{reset();load();},[reset,load]);
  const clear=useCallback(()=>{
    life.pending?.abort();life.pending=undefined;life.tried.clear();life.retryQueued=false;publish({status:'denied',rows:new Map()});
  },[life,publish]);
  const snapshot=rendered?.life===life?rendered.snapshot:empty;
  const context=useMemo(()=>({...snapshot,demand,refresh,clear,reset}),[snapshot,demand,refresh,clear,reset]);
  return <Context.Provider value={context}>{children}</Context.Provider>;
}
export function useFacilityCatalog(){return useContext(Context);}
export function useSymbolCatalog(refs:readonly SymbolReference[]){
  const catalog=useFacilityCatalog();
  const keys=[...new Set(refs.filter(ref=>ref!=null).map(referenceKey))].sort().join(',');
  const {demand,status,rows}=catalog;
  useEffect(()=>{if(keys)demand(keys.split(','));},[demand,keys,status,rows]);
  return catalog;
}
export function resolveGeometry(catalog:Pick<Catalog,'rows'>,reference:SymbolReference):Geometry|undefined{
  if(!reference)return undefined;
  const symbol=catalog.rows.get(reference.symbolId);
  return symbol?.active&&symbol.version===reference.version?symbol.geometry:undefined;
}
const reactAttributes:Record<string,string>={'stroke-width':'strokeWidth','stroke-linecap':'strokeLinecap',
  'stroke-linejoin':'strokeLinejoin','fill-rule':'fillRule'};
function renderGeometry(node:Geometry,key:string,rootProps?:Record<string,unknown>):ReactNode{
  const attrs=Object.fromEntries(Object.entries(node.attributes).map(([k,v])=>[reactAttributes[k]??k,v]));
  return createElement(node.tag,{...(node.tag==='svg'?{fill:'currentColor'}:{}),...attrs,...rootProps,key},node.children.map((child,i)=>renderGeometry(child,key+'.'+i)));
}
export function GeometryIcon({geometry,className='facility-graphic'}:{geometry:Geometry;className?:string}){
  return renderGeometry(geometry,'symbol',{className,'aria-hidden':true,focusable:'false','data-validated-symbol':'true'});
}
export function FacilitySymbol({reference,kind='other',fallback,className='facility-graphic'}:{
  reference:SymbolReference;kind?:string|null;fallback?:ReactNode;className?:string;
}){
  const catalog=useSymbolCatalog([reference]);
  const model=resolveGeometry(catalog,reference);
  return model?<GeometryIcon geometry={model} className={className}/>:fallback!==undefined?<>{fallback}</>:
    <span className="facility-symbol-fallback" data-fallback={facilitySymbol(kind).kind} aria-hidden="true"/>;
}
function nativeNode(node:Geometry):SVGElement{
  const element=document.createElementNS(svgNamespace,node.tag);
  if(node.tag==='svg')element.setAttribute('fill','currentColor');
  for(const [key,value] of Object.entries(node.attributes))element.setAttribute(key,value);
  for(const child of node.children)element.append(nativeNode(child));
  return element;
}
export function mountFacilitySymbol(host:HTMLElement,catalog:Pick<Catalog,'rows'>,reference:SymbolReference,fallback:string|null){
  const geometry=resolveGeometry(catalog,reference);
  if(geometry){
    const element=nativeNode(geometry);
    element.setAttribute('class','facility-graphic');element.setAttribute('aria-hidden','true');
    element.setAttribute('focusable','false');element.setAttribute('data-validated-symbol','true');
    host.replaceChildren(element);
  }else if(fallback!==null){
    const glyph=document.createElement('span');glyph.textContent=fallback;host.replaceChildren(glyph);
  }else host.replaceChildren();
}
export function SymbolCatalogFeedback({t,refs}:{t:WorkspaceContext['t'];refs:readonly SymbolReference[]}){
  const catalog=useSymbolCatalog(refs);
  const missing=refs.some(ref=>ref!=null&&!resolveGeometry(catalog,ref));
  if(!missing||catalog.status==='idle'||catalog.status==='loading')return null;
  return <div className="symbol-catalog-feedback">{missing&&<span role="status">{t('symbolUnavailable')}{' '}</span>}
    <button type="button" onClick={catalog.refresh}>{t('symbolRefresh')}</button></div>;
}

import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { FacilitySymbol } from '../../../features/facility-symbols/FacilitySymbol';
import type { Translate } from '../../../shared/i18n/i18n';
import type { RouteGeometry, WorkspaceSegmentDetail, decodeSchematic } from '../../../processes/workspace/workspaceApi';
import { connectionPage, connectionsPath } from '../../assets/facility/facilityManagementApi';
import { IdentityApiError } from '../../../api/client/identityApi';

type Route = RouteGeometry & {segmentDetails?: WorkspaceSegmentDetail[]};
type Graph = ReturnType<typeof decodeSchematic>;
type Read = (path:string, signal:AbortSignal)=>Promise<unknown>;
type Pair = {id:string;from:string;to:string};
type ConnectionRead = {key:string;read:Read;rows:Pair[];pending:boolean;denied:boolean;failed:boolean};

export function SystemPhysicalDiagram({routes,graph,read,company,scopeId,t,registerOrigin}:{
  routes:Route[];graph:Graph;read?:Read;company:string;scopeId:string;t:Translate;registerOrigin?:string;
}) {
  const navigate=useNavigate();
  const sites=useMemo(()=>{
    const map=new Map(graph.facilities.map(f=>[f.assetId,f]));
    for(const route of routes)for(const segment of route.segmentDetails??[])for(const ref of [segment.departureFacility,segment.arrivalFacility]){
      if(ref&&!map.has(ref.assetId))map.set(ref.assetId,{...ref,markerKind:'other',facilityTypeCode:''});
    }
    return map;
  },[routes,graph]);
  const siteKey=JSON.stringify([...sites.keys()].sort());
  const key=company+':'+scopeId+':'+siteKey;
  const [result,setResult]=useState<ConnectionRead>();
  const [attempt,retry]=useState(0);
  const [fit,setFit]=useState(true);
  useEffect(()=>{
    if(!read)return;
    const controller=new AbortController(), ids=JSON.parse(siteKey) as string[], pairs=new Map<string,Pair>();
    let index=0,failed=false,denied=false;
    const publish=(pending:boolean)=>{if(!controller.signal.aborted)setResult({key,read,rows:[...pairs.values()],pending,denied,failed});};
    publish(true);
    async function worker(){
      while(index<ids.length&&!controller.signal.aborted&&!denied){
        const origin=ids[index++], plain=origin.slice('facility:'.length);
        let after='0';
        try{
          do{
            const raw=await read!(connectionsPath(plain,company,after),controller.signal);
            if(controller.signal.aborted||denied)return;
            const page=connectionPage(raw,plain,after);
            for(const row of page.items){
              const peer='facility:'+row.peer.facilityId;
              if(ids.includes(peer))pairs.set(row.connectionId,{id:row.connectionId,from:origin,to:peer});
            }
            after=page.nextAfterId??'';
          }while(after&&!controller.signal.aborted&&!denied);
        }catch(error){
          if(controller.signal.aborted)return;
          if(error instanceof IdentityApiError&&[401,403].includes(error.status)){denied=true;pairs.clear();publish(false);return;}
          failed=true;
        }
      }
    }
    void Promise.all(Array.from({length:Math.min(ids.length,4)},worker)).then(()=>{if(!denied)publish(false);});
    return ()=>controller.abort();
  },[key,siteKey,read,company,attempt]);
  const current=result?.key===key&&result.read===read?result:undefined;
  const height=Math.max(160,routes.length*110+40);
  const width=1000;
  const positions=new Map<string,{x:number;y:number}[]>();
  const layouts=routes.map((route,i)=>{
    const y=75+i*110, segments=route.segments;
    const start=Math.min(0,...segments.map(s=>s.startChainageKm)), end=Math.max(1,...segments.map(s=>s.endChainageKm));
    const x=(pk:number)=>150+780*(pk-start)/(end-start);
    for(const detail of route.segmentDetails??[]){
      const segment=segments.find(s=>s.segmentId===detail.segmentId);
      if(!segment)continue;
      for(const [ref,pk] of [[detail.departureFacility,segment.startChainageKm],[detail.arrivalFacility,segment.endChainageKm]] as const){
        if(!ref)continue;
        const list=positions.get(ref.assetId)??[];
        const point={x:x(pk),y};
        if(!list.some(p=>p.x===point.x&&p.y===point.y))list.push(point);
        positions.set(ref.assetId,list);
      }
    }
    return {route,y,x};
  });
  const unplaced=[...sites.values()].filter(site=>!positions.has(site.assetId));
  const origin={scopeId,registerOrigin,systemWorkspace:true,originView:'schematic'};
  const facilityOpen=(assetId:string)=>void navigate('/network/assets/'+encodeURIComponent(assetId),{state:{...origin,facility:assetId,fromSchematic:true}});
  const segmentOpen=(pipelineId:string,segmentId:string)=>void navigate('/network/pipelines/'+encodeURIComponent(pipelineId)+'/segments',{state:{...origin,pipelineId,engineeringSelection:{pipelineId,segmentId}}});
  const declaredPairs=graph.connections.filter(edge=>edge.pipelineId===null).flatMap(edge=>{
    const from=graph.nodes.find(node=>node.nodeId===edge.from)?.assetId,to=graph.nodes.find(node=>node.nodeId===edge.to)?.assetId;
    return from&&to?[{id:'topology:'+edge.connectionId,from,to}]:[];
  });
  const connections=[...declaredPairs,...(current?.denied?[]:current?.rows??[])];
  return <section className="panel system-physical" aria-label={t('assetSchematic')}>
    <div className="management-toolbar-line"><h2>{t('assetSchematic')}</h2><button type="button" aria-pressed={fit} onClick={()=>setFit(v=>!v)} title={t('gisFitSystem')}>⊞</button></div>
    {!read||current?.denied?<p role="alert">{t('workspaceReadDenied')}</p>:!current||current.pending?<p role="status">{t('workspaceReadLoading')}</p>:current.failed?<p role="alert">{t('workspaceReadUnavailable')} <button type="button" onClick={()=>retry(v=>v+1)}>{t('retry')}</button></p>:null}
    <div className="physical-scroll" dir="ltr" tabIndex={0}>
      <svg viewBox={'0 0 '+width+' '+height} style={{width:fit?'100%':width,minWidth:fit?undefined:width}} role="group" aria-label={t('schematicDiagram')}>
        {layouts.map(({route,y,x})=><g key={route.pipeline.pipelineId}>
          <text x="12" y={y+4} fill="currentColor">{route.pipeline.code}</text>
          {route.segments.map(segment=><g key={segment.segmentId} role="button" tabIndex={0} aria-label={segment.code} onDoubleClick={()=>segmentOpen(route.pipeline.pipelineId,segment.segmentId)} onKeyDown={e=>{if(e.key==='Enter')segmentOpen(route.pipeline.pipelineId,segment.segmentId);}}>
            <path d={'M'+x(segment.startChainageKm)+' '+y+'H'+x(segment.endChainageKm)} stroke="#355369" strokeWidth="8"/>
            <text x={(x(segment.startChainageKm)+x(segment.endChainageKm))/2} y={y-13} textAnchor="middle" fill="currentColor">{segment.code}</text>
          </g>)}
        </g>)}
        {[...positions].flatMap(([id,points])=>points.slice(1).map((point,i)=><path key={id+':'+i} d={'M'+points[0].x+' '+points[0].y+'L'+point.x+' '+point.y} stroke="#007463" strokeDasharray="4 4" fill="none" data-shared-facility={id}/>))}
        {connections.flatMap(pair=>{
          const a=positions.get(pair.from)?.[0],b=positions.get(pair.to)?.[0];
          return a&&b?[<path key={pair.id} d={'M'+a.x+' '+a.y+'L'+b.x+' '+b.y} stroke="#007463" strokeWidth="2" fill="none" data-facility-connection={pair.id}/>]:[];
        })}
        {[...positions].flatMap(([id,points])=>points.map((point,i)=>{
          const site=sites.get(id)!;
          return <g key={id+':'+i} role="button" tabIndex={0} aria-label={site.code} onDoubleClick={()=>facilityOpen(id)} onKeyDown={e=>{if(e.key==='Enter')facilityOpen(id);}}>
            <foreignObject x={point.x-12} y={point.y-12} width="24" height="24"><FacilitySymbol reference={site.graphicalSymbolRef} kind={site.markerKind}/></foreignObject>
            <text x={point.x} y={point.y+29} textAnchor="middle" fill="currentColor">{site.code}</text>
          </g>;
        }))}
      </svg>
    </div>
    {unplaced.length>0&&<section aria-label={t('schematicFacilities')}><h3>{t('schematicFacilities')}</h3><ul>{unplaced.map(site=><li key={site.assetId}><button type="button" onClick={()=>facilityOpen(site.assetId)}>{site.code}</button></li>)}</ul></section>}
    {connections.some(pair=>!positions.has(pair.from)||!positions.has(pair.to))&&<ul>{connections.filter(pair=>!positions.has(pair.from)||!positions.has(pair.to)).map(pair=><li key={pair.id}>{sites.get(pair.from)?.code} ↔ {sites.get(pair.to)?.code}</li>)}</ul>}
  </section>;
}

import { useEffect, useMemo, useState } from 'react';
import { PipelinePhysicalDiagram } from './PipelinePhysicalDiagram';
import type { Language, Translate } from '../../../shared/i18n/i18n';
import type { WorkspaceRouteGeometry, decodeSchematic } from '../../../processes/workspace/workspaceApi';
import { connectionPage, connectionsPath } from '../../assets/facility/facilityManagementApi';
import { IdentityApiError } from '../../../api/client/identityApi';

type Route = Pick<WorkspaceRouteGeometry, "pipeline" | "segments" | "segmentDetails">;
type Graph = ReturnType<typeof decodeSchematic>;
type Read = (path:string, signal:AbortSignal)=>Promise<unknown>;
type Pair = {id:string;from:string;to:string};
type ConnectionRead = {key:string;read:Read;rows:Pair[];pending:boolean;denied:boolean;failed:boolean};

export function SystemPhysicalDiagram({routes,graph,read,company,scopeId,t,language,registerOrigin}:{
  routes:Route[];graph:Graph;read?:Read;company:string;scopeId:string;t:Translate;language:Language;registerOrigin?:string;
}) {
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
  const [selected,setSelected]=useState<string>();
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
  const declaredPairs=graph.connections.filter(edge=>edge.pipelineId===null).flatMap(edge=>{
    const from=graph.nodes.find(node=>node.nodeId===edge.from)?.assetId,to=graph.nodes.find(node=>node.nodeId===edge.to)?.assetId;
    return from&&to?[{id:'topology:'+edge.connectionId,from,to}]:[];
  });
  const connections=[...declaredPairs,...(current?.denied?[]:current?.rows??[])];
  const status = !read||current?.denied?<p role="alert">{t('workspaceReadDenied')}</p>:!current||current.pending?<p role="status">{t('workspaceReadLoading')}</p>:current.failed?<p role="alert">{t('workspaceReadUnavailable')} <button type="button" onClick={()=>retry(v=>v+1)}>{t('retry')}</button></p>:null;
  if(!routes.length)return <section className="panel physical system-physical">{status}<p>{t('segmentEmpty')}</p></section>;
  return <PipelinePhysicalDiagram route={routes[0]} systemRoutes={routes} systemConnections={connections}
    graph={graph} t={t} language={language} selectedSegmentId={selected} onSelect={setSelected}
    assetLink={id=>'/network/assets/'+encodeURIComponent(id)}
    navigationState={{scopeId,registerOrigin,systemWorkspace:true,originView:'schematic'}} status={status}/>;
}

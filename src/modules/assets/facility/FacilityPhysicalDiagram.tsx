import { useCallback, useId, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useOutletContext } from 'react-router';
import type { WorkspaceContext } from '../../../shell/Shell';
import { useScopedRead } from '../../../shared/hooks/useScopedRead';
import { companyPermissions, managementProfile, withQuery } from '../../organization/organizationApi';
import * as fac from './facilityManagementApi';
import * as eq from '../equipment/equipmentManagementApi';
import * as cfg from './facilityPhysicalConfigurationApi';
import { FacilitySymbol } from '../../../features/facility-symbols/FacilitySymbol';
import './facilityManagement.css';

type Model = { snapshot: cfg.Snapshot; equipment: Map<string, eq.Detail>; facility: ReturnType<typeof fac.detail> };
type Point = { x: number; y: number };
const nodeWidth = 164;
function layout(graph: cfg.Graph) {
  const members = [...graph.members].sort((a,b)=>a.installationId.localeCompare(b.installationId));
  const ranks = new Map(members.map(m=>[m.installationId,0]));
  const incoming = new Map(members.map(m=>[m.installationId,0]));
  for(const e of graph.hydraulic) incoming.set(e.target.installationId,incoming.get(e.target.installationId)!+1);
  const ready=members.filter(m=>incoming.get(m.installationId)===0).map(m=>m.installationId);
  const visited=new Set<string>();
  while(ready.length) {
    const id=ready.shift()!; visited.add(id);
    for(const e of graph.hydraulic.filter(edge=>edge.source.installationId===id)) {
      const target=e.target.installationId;
      ranks.set(target,Math.max(ranks.get(target)!,ranks.get(id)!+1));
      incoming.set(target,incoming.get(target)!-1);
      if(incoming.get(target)===0) ready.push(target);
    }
  }
  // Cyclic components remain visible in deterministic separate columns.
  let fallback=Math.max(0,...ranks.values())+1;
  for(const m of members) if(!visited.has(m.installationId)) ranks.set(m.installationId,fallback++);
  const lane=new Map<number,number>(), positions=new Map<string,Point>();
  const height=Math.max(76,...members.map(m=>44+24*Math.max(m.ports.filter(p=>p.direction==='INLET').length,m.ports.filter(p=>p.direction==='OUTLET').length)));
  for(const m of members) {
    const rank=ranks.get(m.installationId)!, index=lane.get(rank)??0;
    positions.set(m.installationId,{x:48+rank*276,y:44+index*(height+88)});lane.set(rank,index+1);
  }
  return {members,positions,height,width:Math.max(320,96+nodeWidth+Math.max(0,...ranks.values())*276),
    canvasHeight:Math.max(240,96+height+Math.max(0,...Array.from(lane.values(),n=>n-1))*(height+88))};
}

export function FacilityPhysicalDiagram({facilityId,onOpenEquipment}:{facilityId:string;onOpenEquipment:(id:string)=>void}) {
  const context=useOutletContext<WorkspaceContext>();
  const {readWorkspace,language,demoMode,t}=context;
  const read=useMemo(()=>!demoMode&&readWorkspace?(path:string,signal:AbortSignal)=>readWorkspace(path,signal,language):undefined,[readWorkspace,language,demoMode]);
  const actor=useScopedRead(read,'diagram-profile','/me/profile',managementProfile);
  const company=actor.value?.userTypeCode==='HUMAN'?actor.value.companyId:undefined;
  const decode=useCallback((raw:unknown)=>companyPermissions(raw,company!),[company]);
  const permissions=useScopedRead(read,company===undefined?undefined:String(company),company===undefined?undefined:withQuery('/me/permissions',{companyId:company}),decode);
  const admitted=Boolean(permissions.value?.includes(fac.readPermission)&&permissions.value?.includes(eq.readPermission));
  const load=useCallback(async (_path:string,signal:AbortSignal):Promise<Model>=>{
    const scope=String(company);
    const facility=fac.detail(await read!(fac.scoped(fac.path(facilityId),scope),signal),facilityId);
    const snapshot=cfg.snapshot(await read!(cfg.currentPath(facilityId,scope),signal),facilityId);
    const equipment=new Map<string,eq.Detail>();
    const ids=[...new Set(snapshot.graph.members.map(m=>m.equipmentId))];
    for(let i=0;i<ids.length;i+=8) {
      signal.throwIfAborted();
      const batch=await Promise.all(ids.slice(i,i+8).map(async id=>eq.detail(await read!(eq.scoped(eq.path(id),scope),signal),id)));
      for(const item of batch) equipment.set(item.equipmentId,item);
    }
    const verified=cfg.snapshot(await read!(cfg.currentPath(facilityId,scope),signal),facilityId);
    if(!cfg.sameRevision(snapshot,verified)) throw new Error('Diagram revision changed');
    return {snapshot,equipment,facility};
  },[read,company,facilityId]);
  const decodeModel=useCallback((raw:unknown)=>raw as Model,[]);
  const result=useScopedRead(load,company===undefined?undefined:String(company),read&&admitted&&!permissions.loading&&!actor.loading?facilityId:undefined,decodeModel);
  if(actor.failure||permissions.failure||!read||actor.value&&company===undefined||permissions.value&&!admitted)
    return <p role="alert">{t(actor.failure??permissions.failure??'workspaceReadDenied')}</p>;
  if(result.failure) return <><p role="alert">{t(result.failure)}</p><button type="button" onClick={result.retry}>{t('orgRefresh')}</button></>;
  if(!result.value||result.loading) return <p role="status">{t('workspaceReadLoading')}</p>;
  return <Diagram key={result.value.snapshot.version} model={result.value} t={t} onOpenEquipment={onOpenEquipment} refresh={result.retry}/>;
}
function Diagram({model,t,onOpenEquipment,refresh}:{model:Model;t:WorkspaceContext['t'];onOpenEquipment:(id:string)=>void;refresh:()=>void}) {
  const {snapshot,equipment}=model, graph=snapshot.graph;
  const {members,positions,height,width,canvasHeight}=useMemo(()=>layout(graph),[graph]);
  const viewport=useRef<HTMLDivElement>(null), drag=useRef<{x:number;y:number;left:number;top:number}|null>(null);
  const [zoom,setZoom]=useState(1);
  const marker=useId().replace(/:/g,'');
  const portPoint=(endpoint:cfg.Endpoint):Point=>{
    const m=members.find(v=>v.installationId===endpoint.installationId)!;
    const p=m.ports.find(v=>v.portId===endpoint.portId)!;
    const base=positions.get(m.installationId)!;
    const index=m.ports.filter(v=>v.direction===p.direction).findIndex(v=>v.portId===p.portId);
    return {x:base.x+(p.direction==='OUTLET'?nodeWidth:0),y:base.y+38+index*24};
  };
  const path=(a:Point,b:Point)=>{const mid=(a.x+b.x)/2;return `M ${a.x} ${a.y} C ${mid} ${a.y}, ${mid} ${b.y}, ${b.x} ${b.y}`;};
  const fit=()=>{const el=viewport.current;if(el){setZoom(Math.min(1.5,Math.max(.15,Math.min(el.clientWidth/width,el.clientHeight/canvasHeight))));el.scrollTo(0,0);}};
  const down=(event:PointerEvent<HTMLDivElement>)=>{if(event.button!==0||(event.target as Element).closest('[data-equipment-node]'))return;const el=event.currentTarget;drag.current={x:event.clientX,y:event.clientY,left:el.scrollLeft,top:el.scrollTop};el.setPointerCapture(event.pointerId);};
  const move=(event:PointerEvent<HTMLDivElement>)=>{const d=drag.current;if(d){event.currentTarget.scrollLeft=d.left+d.x-event.clientX;event.currentTarget.scrollTop=d.top+d.y-event.clientY;}};
  return <section className="fac-physical-diagram" aria-label={t('assetSchematic')}>
    <div className="fac-section-heading"><span><FacilitySymbol reference={model.facility.facilityType.graphicalSymbolRef} kind={model.facility.facilityType.markerKind}/> {t('facConfigRevision')}: {snapshot.revisionNumber} · {t(snapshot.completeness==='COMPLETE'?'facConfigComplete':snapshot.completeness==='INCOMPLETE'?'facConfigIncomplete':'facConfigEmpty')}</span><div className="org-actions">
      <button type="button" aria-label={t('facDiagramZoomOut')} onClick={()=>setZoom(z=>Math.max(.15,z/1.25))}>−</button>
      <button type="button" aria-label={t('facDiagramZoomIn')} onClick={()=>setZoom(z=>Math.min(3,z*1.25))}>+</button>
      <button type="button" aria-label={t('facDiagramFit')} onClick={fit}>⛶</button>
      <button type="button" aria-label={t('orgRefresh')} onClick={refresh}>↻</button>
    </div></div>
    {!members.length?<p>{t('orgEmpty')}</p>:<>
      <div className="fac-diagram-legend"><span className="hydraulic">{t('facConfigHydraulic')}</span><span className="mechanical">{t('facConfigMechanical')}</span></div>
      <div ref={viewport} className="fac-diagram-viewport" dir="ltr" onPointerDown={down} onPointerMove={move} onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}>
        <svg width={width*zoom} height={canvasHeight*zoom} viewBox={`0 0 ${width} ${canvasHeight}`} aria-label={t('assetSchematic')}>
          <defs><marker id={marker} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="currentColor"/></marker></defs>
          {graph.hydraulic.map(e=><path key={cfg.hydraulicKey(e)} data-edge-kind="hydraulic" d={path(portPoint(e.source),portPoint(e.target))} markerEnd={`url(#${marker})`} className="fac-diagram-hydraulic"/>)}
          {graph.mechanical.map(e=>{const a=positions.get(e.driverInstallationId)!,b=positions.get(e.drivenInstallationId)!;return <path key={cfg.mechanicalKey(e)} data-edge-kind="mechanical" d={`M ${a.x+nodeWidth/2} ${a.y+height} V ${a.y+height+30} H ${b.x+nodeWidth/2} V ${b.y+height}`} markerEnd={`url(#${marker})`} className="fac-diagram-mechanical"/>;})}
          {members.map(m=>{const p=positions.get(m.installationId)!,row=equipment.get(m.equipmentId)!;return <g key={m.installationId} data-equipment-node={m.equipmentId} role="button" tabIndex={0} aria-label={row.code} onDoubleClick={()=>onOpenEquipment(m.equipmentId)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onOpenEquipment(m.equipmentId);}}}>
            <title>{row.name}</title><rect x={p.x} y={p.y} width={nodeWidth} height={height} rx="4"/><text x={p.x+nodeWidth/2} y={p.y+20} textAnchor="middle" fontWeight="600">{row.code}</text>
            {m.ports.map(port=>{const point=portPoint({installationId:m.installationId,portId:port.portId});const inlet=port.direction==='INLET';return <g key={port.portId}><circle cx={point.x} cy={point.y} r="3"/><text x={point.x+(inlet?8:-8)} y={point.y+4} textAnchor={inlet?'start':'end'} fontSize="11">{port.code}</text></g>;})}
          </g>;})}
        </svg>
      </div></>}
  </section>;
}

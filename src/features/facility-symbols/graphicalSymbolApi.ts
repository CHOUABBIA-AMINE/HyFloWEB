import { decimal, invalidSymbol, strictReference, validateSvg, type Geometry } from './facilitySymbols';
import type { ApiCommand } from '../../api/client/identityApi';

export const visualPath = '/graphical-symbols';
export const symbolsPath = '/platform/facility-classification/symbols';
export const typesPath = '/platform/facility-classification/types';
function object(raw: unknown): Record<string,unknown> {
  if(!raw || typeof raw!=='object'||Array.isArray(raw)) invalidSymbol();
  return raw as Record<string,unknown>;
}
function text(raw:unknown):string { if(typeof raw!=='string'||!raw.trim()) invalidSymbol(); return raw; }
function label(raw:unknown):string|null { return raw===null?null:text(raw); }
function flag(raw:unknown):boolean { if(typeof raw!=='boolean') invalidSymbol(); return raw; }
function exact(row:Record<string,unknown>,keys:readonly string[]){
  if(Object.keys(row).length!==keys.length||!keys.every(k=>Object.hasOwn(row,k))) invalidSymbol();
}
const nameKeys=['nameAr','nameFr','nameEn'] as const;
function names(row:Record<string,unknown>){
  return {nameAr:label(row.nameAr),nameFr:label(row.nameFr),nameEn:label(row.nameEn)};
}
const symbolKeys=['symbolId','code',...nameKeys,'svgContent','active','version'];
export type VisualSymbol={symbolId:string;code:string;nameAr:string|null;nameFr:string|null;nameEn:string|null;
  svgContent:string;active:boolean;version:string;geometry:Geometry};
export type AdminSymbol=VisualSymbol&{referencingTypeCount:number|null};
function baseSymbol(row:Record<string,unknown>):VisualSymbol{
  const svgContent=text(row.svgContent);
  return {symbolId:decimal(row.symbolId),code:text(row.code),...names(row),svgContent,active:flag(row.active),
    version:decimal(row.version,true),geometry:validateSvg(svgContent)};
}
export function visualSymbol(raw:unknown):VisualSymbol{
  const row=object(raw);exact(row,symbolKeys);const value=baseSymbol(row);
  if(!value.active) invalidSymbol();return value;
}
export function adminSymbol(raw:unknown):AdminSymbol{
  const row=object(raw);exact(row,[...symbolKeys,'referencingTypeCount']);
  const count=row.referencingTypeCount;
  if(typeof count!=='number'||!Number.isFinite(count)||count<0||!Number.isInteger(count)) invalidSymbol();
  return {...baseSymbol(row),referencingTypeCount:Number.isSafeInteger(count)?count:null};
}
export function facilityType(raw:unknown){
  const row=object(raw);exact(row,['typeId','code',...nameKeys,'active','categoryId','station','terminal','markerKind','version','graphicalSymbolRef']);
  return {typeId:decimal(row.typeId),code:text(row.code),...names(row),active:flag(row.active),
    categoryId:row.categoryId===null?null:decimal(row.categoryId),station:flag(row.station),terminal:flag(row.terminal),
    markerKind:label(row.markerKind),version:decimal(row.version,true),graphicalSymbolRef:strictReference(row.graphicalSymbolRef)};
}
export type FacilityType=ReturnType<typeof facilityType>;
export function page<T>(raw:unknown,after:string|null,decode:(raw:unknown)=>T,key:(value:T)=>string,limit=50){
  const row=object(raw);exact(row,['items','nextAfterId']);
  if(!Array.isArray(row.items)||row.items.length>limit) invalidSymbol();
  let last=BigInt(after??'0');
  const items=row.items.map(item=>{
    const decoded=decode(item),next=BigInt(key(decoded));
    if(next<=last) invalidSymbol();last=next;return decoded;
  });
  const nextAfterId=row.nextAfterId===null?null:decimal(row.nextAfterId);
  if(nextAfterId!==null&&(!items.length||BigInt(nextAfterId)!==last)) invalidSymbol();
  return {items,nextAfterId};
}
export function pagePath(path:string,after:string|null){return path+(after===null?'':'?afterId='+encodeURIComponent(after));}
export function localizedName(row:{nameAr:string|null;nameFr:string|null;nameEn:string|null;code:string},language:string){
  return (language==='ar'?row.nameAr:language==='fr'?row.nameFr:row.nameEn)??row.nameEn??row.nameFr??row.nameAr??row.code;
}
export function definition(data:FormData){
  const value=(k:string)=>String(data.get(k)??'').trim()||null;
  const result={nameAr:value('nameAr'),nameFr:value('nameFr'),nameEn:value('nameEn')};
  if(!Object.values(result).some(Boolean)) invalidSymbol();
  return result;
}
export function symbolCommand(action:'create'|'amend'|'retire',data:FormData,selected?:AdminSymbol):ApiCommand{
  if(action==='retire'){
    if(!selected||!selected.active||selected.referencingTypeCount!==0) invalidSymbol();
    return {path:symbolsPath+'/'+selected.symbolId+'/retire',method:'POST',expectedStatus:200,body:{expectedVersion:selected.version}};
  }
  const svgContent=String(data.get('svgContent')??'');validateSvg(svgContent);
  const body={...definition(data),svgContent};
  if(action==='create')return {path:symbolsPath,method:'POST',expectedStatus:201,body:{...body,code:text(data.get('code')).trim()}};
  if(!selected?.active) invalidSymbol();
  return {path:symbolsPath+'/'+selected.symbolId,method:'PUT',expectedStatus:200,body:{...body,expectedVersion:selected.version}};
}
export function typeCommand(data:FormData,selected?:FacilityType):ApiCommand{
  const raw=data.get('symbolId'),symbolId=raw===''?null:decimal(raw);
  if(!selected)return {path:typesPath,method:'POST',expectedStatus:201,body:{...definition(data),code:text(data.get('code')).trim(),symbolId}};
  if(!selected.active)invalidSymbol();
  return {path:typesPath+'/'+selected.typeId+'/symbol',method:'PUT',expectedStatus:200,body:{symbolId,expectedVersion:selected.version}};
}
export function acknowledgeSymbol(raw:unknown,command:ApiCommand,selected?:AdminSymbol){
  const row=adminSymbol(raw);
  if(selected?(row.symbolId!==selected.symbolId||row.code!==selected.code||BigInt(row.version)!==BigInt(selected.version)+1n):
      (row.version!=='0'||row.code!==String((command.body as {code:string}).code).toUpperCase()))invalidSymbol();
  if(row.active===command.path.endsWith('/retire'))invalidSymbol();
  return row;
}
export function acknowledgeType(raw:unknown,command:ApiCommand,selected?:FacilityType){
  const row=facilityType(raw),body=command.body as {symbolId:string|null;code?:string};
  if(!row.active||(row.graphicalSymbolRef?.symbolId??null)!==body.symbolId||
      (selected?(row.typeId!==selected.typeId||row.code!==selected.code||BigInt(row.version)!==BigInt(selected.version)+1n):
      (row.version!=='0'||row.code!==body.code?.toUpperCase())))invalidSymbol();
  return row;
}

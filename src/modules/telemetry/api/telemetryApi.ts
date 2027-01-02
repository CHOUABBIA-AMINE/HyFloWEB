import type { ApiCommand } from '../../../api/client/identityApi';
import type { Language } from '../../../shared/i18n/i18n';

// R08 executable 1172ba838b901480fc30bbe8670e90d88f015ac5.
export type Scope = { company: string; system: string };
const invalid = (): never => { throw new Error('Invalid telemetry contract'); };
function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : invalid();
}
export function id(raw: unknown): string {
  return typeof raw === 'string' && /^[1-9][0-9]{0,18}$/.test(raw) && BigInt(raw) <= 9223372036854775807n ? raw : invalid();
}
function text(raw: unknown): string { return typeof raw === 'string' && raw.trim() ? raw : invalid(); }
function flag(raw: unknown): boolean { return typeof raw === 'boolean' ? raw : invalid(); }
function optional<T>(raw: unknown, decode: (raw: unknown) => T): T | null { return raw === null ? null : decode(raw); }
export function decimal(raw: unknown): string {
  return typeof raw === 'string' && /^-?[0-9]{1,15}(\.[0-9]{1,9})?$/.test(raw) ? raw : invalid();
}
const fixed = (value: string) => {
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  return BigInt(whole + fraction.padEnd(9, '0')) * (value.startsWith('-') ? -1n : 1n);
};
export function instant(raw: unknown): string {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(raw) || raw.slice(0,4) < '1000') return invalid();
  const base = raw.slice(0,19);
  const millis = Date.parse(base + 'Z');
  if (!Number.isFinite(millis) || new Date(millis).toISOString().slice(0,19) !== base) return invalid();
  return raw;
}
export function micros(raw: string): bigint {
  const value = instant(raw);
  return BigInt(Date.parse(value.slice(0,19) + 'Z')) * 1000n + BigInt((value.slice(19,-1).replace('.', '') || '').padEnd(6,'0'));
}
function choice<T extends string>(raw: unknown, allowed: readonly T[]): T {
  return allowed.includes(raw as T) ? raw as T : invalid();
}
const pressure = ['ABSOLUTE','GAUGE','DIFFERENTIAL'] as const;
const volume = ['ACTUAL','STANDARD'] as const;
export type Basis = { pressureBasis: typeof pressure[number] | null; volumeBasis: typeof volume[number] | null;
  referenceTemperatureK: string | null; referencePressureBarAbsolute: string | null };
function basis(row: Record<string, unknown>): Basis {
  const p = optional(row.pressureBasis, v => choice(v, pressure));
  const v = optional(row.volumeBasis, x => choice(x, volume));
  const t = optional(row.referenceTemperatureK, decimal), b = optional(row.referencePressureBarAbsolute, decimal);
  if (p && v || (v === 'STANDARD') !== (t !== null) || (v === 'STANDARD') !== (b !== null) ||
      t !== null && fixed(t) <= 0n || b !== null && fixed(b) <= 0n) return invalid();
  return {pressureBasis:p,volumeBasis:v,referenceTemperatureK:t,referencePressureBarAbsolute:b};
}
function catalog(raw: unknown) {
  const r=record(raw);
  return {id:id(r.id),code:text(r.code),label:text(r.label),active:flag(r.active)};
}
function context(r: Record<string, unknown>, scope: Scope) {
  if (id(r.companyId)!==scope.company || id(r.pipelineSystemId)!==scope.system || r.sourceKind!=='MANUAL') return invalid();
  return {companyId:scope.company,pipelineSystemId:scope.system,sourceKind:'MANUAL' as const};
}
export function point(raw: unknown, scope: Scope) {
  const r=record(raw);
  const p={...context(r,scope),pointId:id(r.pointId),bindingId:id(r.bindingId),code:text(r.code),label:text(r.label),
    active:flag(r.active),effectiveFrom:instant(r.effectiveFrom),effectiveTo:optional(r.effectiveTo,instant),
    source:catalog(r.source),metric:catalog(r.metric),unit:catalog(r.unit)};
  if (p.effectiveTo!==null && micros(p.effectiveTo)<=micros(p.effectiveFrom)) return invalid();
  return p;
}
export type Point = ReturnType<typeof point>;
function assessment(raw: unknown) {
  const r=record(raw);
  return {id:id(r.id),assessedAt:instant(r.assessedAt),assessedByActorId:id(r.assessedByActorId),
    validationStatusId:id(r.validationStatusId),validationStatusCode:choice(r.validationStatusCode,['ACCEPTED','REJECTED'] as const),
    qualityFlagId:id(r.qualityFlagId),qualityFlagCode:text(r.qualityFlagCode),reason:text(r.reason)};
}
export function observation(raw: unknown, scope: Scope, expectedId?: string) {
  const r=record(raw);
  const o={...context(r,scope),id:id(r.id),pointId:id(r.pointId),bindingId:id(r.bindingId),sourceId:id(r.sourceId),
    sourceCode:text(r.sourceCode),metricId:id(r.metricId),unitId:id(r.unitId),sourceTimestamp:instant(r.sourceTimestamp),
    recordedAt:instant(r.recordedAt),receivedAt:instant(r.receivedAt),numericValue:decimal(r.numericValue),...basis(r),
    notes:optional(r.notes,text),recordedByActorId:id(r.recordedByActorId),assessment:optional(r.assessment,assessment),
    trustedReadingId:optional(r.trustedReadingId,id),qualificationState:choice(r.qualificationState,['PENDING','ACCEPTED','REJECTED'] as const)};
  const a=o.assessment;
  if (expectedId && expectedId!==o.id || micros(o.sourceTimestamp)>micros(o.recordedAt) || micros(o.sourceTimestamp)>micros(o.receivedAt) ||
      (o.qualificationState==='PENDING')!==(a===null) || (o.qualificationState==='ACCEPTED')!==(o.trustedReadingId!==null) ||
      a && (a.validationStatusCode!==o.qualificationState || a.assessedByActorId===o.recordedByActorId ||
        micros(a.assessedAt)<micros(o.receivedAt) || o.qualificationState==='ACCEPTED' && a.qualityFlagCode==='REJECTED')) return invalid();
  return o;
}
export type Observation=ReturnType<typeof observation>;
export type Page<T>={items:T[];nextAfterId:string|null};
function page<T>(raw:unknown,after:string,decode:(raw:unknown)=>T,key:(value:T)=>string,limit=50):Page<T>{
  const r=record(raw);
  if(!Array.isArray(r.items)||r.items.length>limit)return invalid();
  let previous=BigInt(after);
  const items=r.items.map(value=>{const item=decode(value),current=BigInt(key(item));if(current<=previous)return invalid();previous=current;return item;});
  const next=optional(r.nextAfterId,id);
  if(next!==null&&(items.length!==limit||next!==key(items[items.length-1])))return invalid();
  return {items,nextAfterId:next};
}
export const pointPage=(raw:unknown,scope:Scope,after:string,limit=50)=>page(raw,after,v=>point(v,scope),v=>v.pointId,limit);
export const observationPage=(raw:unknown,scope:Scope,after:string,filter?:string,limit=50)=>page(raw,after,v=>{
  const o=observation(v,scope);if(filter&&o.pointId!==filter)return invalid();return o;
},v=>v.id,limit);
export function path(scope:Scope,suffix:string,query:Record<string,string|undefined>={}){
  const params=new URLSearchParams({companyId:id(scope.company)});
  for(const [key,value] of Object.entries(query))if(value!==undefined&&value!=='0')params.set(key,value);
  return '/telemetry/systems/'+encodeURIComponent(id(scope.system))+suffix+'?'+params;
}
export const pointsPath=(s:Scope,after:string,language:Language)=>path(s,'/points',{afterId:after,language});
export const observationsPath=(s:Scope,after:string,pointId?:string)=>path(s,'/observations',{afterId:after,pointId});
export const detailPath=(s:Scope,reading:string)=>path(s,'/observations/'+encodeURIComponent(id(reading)));
export function matches(p:Point,o:Observation){
  return p.pointId===o.pointId&&p.bindingId===o.bindingId&&p.source.id===o.sourceId&&p.source.code===o.sourceCode&&
    p.metric.id===o.metricId&&p.unit.id===o.unitId;
}
export type Capture=Basis&{pointId:string;bindingId:string;sourceTimestamp:string;numericValue:string;unitId:string;notes:string|null;submissionId:string};
export type Draft={timestamp:string;value:string;category:string;pressure:string;volume:string;temperature:string;referencePressure:string;notes:string};
export const emptyDraft=():Draft=>({timestamp:'',value:'',category:'',pressure:'',volume:'',temperature:'',referencePressure:'',notes:''});
export function capture(p:Point,d:Draft):Capture{
  const time=instant(d.timestamp),at=micros(time);
  if(!p.active||!p.source.active||!p.metric.active||!p.unit.active||at<micros(p.effectiveFrom)||
      p.effectiveTo!==null&&at>=micros(p.effectiveTo)||at>BigInt(Date.now())*1000n+999n||d.notes.length>1000)return invalid();
  const category=choice(d.category,['none','pressure','volume'] as const);
  const b=basis({pressureBasis:category==='pressure'?d.pressure:null,volumeBasis:category==='volume'?d.volume:null,
    referenceTemperatureK:category==='volume'&&d.volume==='STANDARD'?d.temperature:null,
    referencePressureBarAbsolute:category==='volume'&&d.volume==='STANDARD'?d.referencePressure:null});
  return {pointId:p.pointId,bindingId:p.bindingId,sourceTimestamp:time,numericValue:decimal(d.value),unitId:p.unit.id,
    ...b,notes:d.notes.trim()?d.notes:null,submissionId:crypto.randomUUID()};
}
export function command(s:Scope,body:Capture):ApiCommand{
  return {path:path(s,'/observations'),method:'POST',expectedStatus:[200,201],body};
}
export function acknowledgement(raw:unknown,s:Scope,p:Point,body:Capture,actor:string){
  const o=observation(raw,s);
  const equalDecimal=(a:string|null,b:string|null)=>a===null||b===null?a===b:fixed(a)===fixed(b);
  if(!matches(p,o)||o.recordedByActorId!==actor||o.qualificationState!=='PENDING'||
      micros(o.sourceTimestamp)!==micros(body.sourceTimestamp)||!equalDecimal(o.numericValue,body.numericValue)||
      o.pressureBasis!==body.pressureBasis||o.volumeBasis!==body.volumeBasis||
      !equalDecimal(o.referenceTemperatureK,body.referenceTemperatureK)||
      !equalDecimal(o.referencePressureBarAbsolute,body.referencePressureBarAbsolute)||o.notes!==body.notes)return invalid();
  return o;
}

// Independently validated, inert monochrome geometry. No untrusted DOM is mounted.
export const svgNamespace = 'http://www.w3.org/2000/svg';
export const svgByteLimit = 16384;
export type SymbolRef = Readonly<{ symbolId: string; version: string }>;
export type SymbolReference = SymbolRef | null | undefined;
export type SvgTag = 'svg' | 'g' | 'path' | 'circle' | 'rect' | 'line' | 'polyline' | 'polygon' | 'ellipse';
export type Geometry = Readonly<{ tag: SvgTag; attributes: Readonly<Record<string,string>>; children: readonly Geometry[] }>;
export function invalidSymbol(): never { throw new Error('Invalid graphical symbol'); }
export function decimal(value: unknown, zero = false): string {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value) ||
      (!zero && value === '0') || BigInt(value) > 9223372036854775807n) invalidSymbol();
  return value;
}
export function strictReference(raw: unknown): SymbolRef | null {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalidSymbol();
  const row = raw as Record<string, unknown>;
  if (Object.keys(row).length !== 2) invalidSymbol();
  return Object.freeze({ symbolId: decimal(row.symbolId), version: decimal(row.version, true) });
}
export function visualReference(raw: unknown): SymbolReference {
  try { return strictReference(raw); } catch { return undefined; }
}
export function referenceKey(ref: SymbolReference): string {
  return ref === undefined ? '?' : ref === null ? '-' : ref.symbolId + ':' + ref.version;
}
const geometry: Record<SvgTag, readonly string[]> = {
  svg: ['viewBox'], g: [], path: ['d'], circle: ['cx','cy','r'], rect: ['x','y','width','height','rx','ry'],
  line: ['x1','y1','x2','y2'], polyline: ['points'], polygon: ['points'], ellipse: ['cx','cy','rx','ry'],
};
const required: Record<SvgTag, readonly string[]> = {
  svg: ['viewBox'], g: [], path: ['d'], circle: ['r'], rect: ['width','height'],
  line: ['x1','y1','x2','y2'], polyline: ['points'], polygon: ['points'], ellipse: ['rx','ry'],
};
const paints = ['fill','stroke','stroke-width','stroke-linecap','stroke-linejoin','fill-rule'];
const nonnegative = ['r','rx','ry','width','height','stroke-width'];
const numberPattern = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/;
// Exact decimal magnitude checks, independent of binary floating-point rounding.
function decimalParts(token:string){
  const [mantissa,exponent='0']=token.toLowerCase().split('e');
  const negative=mantissa.startsWith('-');
  const unsigned=mantissa.replace(/^[+-]/,'');
  const [whole,fraction='']=unsigned.split('.');
  const digits=(whole+fraction).replace(/^0+/,'');
  if(!digits)return {negative:false,digits:'0',scale:0n};
  const trailing=digits.length-digits.replace(/0+$/,'').length;
  const exp=BigInt(exponent);
  if(exp>2147483647n||exp< -2147483647n)invalidSymbol();
  return {negative,digits:digits.slice(0,digits.length-trailing),scale:exp-BigInt(fraction.length)+BigInt(trailing)};
}
function boundedDecimal(token:string,nonnegative:boolean){
  const {negative,digits,scale}=decimalParts(token);
  if(digits==='0')return;
  if(nonnegative&&negative)invalidSymbol();
  const order=BigInt(digits.length)+scale;
  if(order>4n)invalidSymbol();
  if(order===4n){
    const leading=digits.padEnd(4,'0').slice(0,4);
    if(leading>'4096'||leading==='4096'&&/[1-9]/.test(digits.slice(4)))invalidSymbol();
  }
}
function exactSmall(token:string,expected:'0'|'64'){
  const {negative,digits,scale}=decimalParts(token);
  return !negative&&digits===expected&&scale===0n;
}
const commands = 'MLHVCSQTAZmlhvcsqtaz';
type Budget = { elements: number; numbers: number; paths: number };
class Tokens {
  private offset = 0;
  constructor(private readonly value: string, private readonly budget: Budget, private readonly path = false) {}
  private space() { while (this.offset < this.value.length && /[ \t\r\n]/.test(this.value[this.offset])) this.offset++; }
  more() { const start = this.offset; this.space(); const more = this.offset < this.value.length; this.offset = start; return more; }
  commandAhead() { this.space(); return this.offset < this.value.length && commands.includes(this.value[this.offset]); }
  countPath() { if (this.path && ++this.budget.paths > 2048) invalidSymbol(); }
  command() { if (!this.commandAhead()) invalidSymbol(); this.countPath(); return this.value[this.offset++]; }
  number(comma = false, positive = false, flag = false): string {
    const start = this.offset; this.space(); let separated = start !== this.offset;
    if (this.value[this.offset] === ',') { if (!comma) invalidSymbol(); this.offset++; this.space(); separated = true; }
    if (!this.path && comma && !separated) invalidSymbol();
    if (++this.budget.numbers > 4096) invalidSymbol();
    this.countPath();
    if (flag) { const c = this.value[this.offset++]; if (c !== '0' && c !== '1') invalidSymbol(); return c; }
    const token = numberPattern.exec(this.value.slice(this.offset))?.[0];
    if (!token) invalidSymbol();
    this.offset += token.length;
    boundedDecimal(token,positive);
    // Keep the original decimal token (no rounding into a different geometry).
    return token;
  }
}
function sequence(value: string, budget: Budget, min: number, max: number, multiple: number) {
  const tokens = new Tokens(value, budget), result: string[] = [];
  while (tokens.more()) { if (result.length === max) invalidSymbol(); result.push(tokens.number(result.length > 0)); }
  if (result.length < min || result.length % multiple) invalidSymbol();
  return result;
}
function path(value: string, budget: Budget) {
  const tokens = new Tokens(value, budget, true), out: string[] = [];
  let command = '', first = true;
  while (tokens.more()) {
    const explicit = tokens.commandAhead();
    if (explicit) {
      command = tokens.command();
      if (first && !/[Mm]/.test(command)) invalidSymbol();
      if (/[Zz]/.test(command)) { out.push(command); command = ''; first = false; continue; }
    } else if (!command) invalidSymbol();
    const upper = command.toUpperCase();
    const arity = ({ M:2,L:2,T:2,H:1,V:1,C:6,S:4,Q:4,A:7 } as Record<string,number>)[upper];
    if (!arity) invalidSymbol();
    if (!explicit) tokens.countPath();
    out.push(command);
    for (let i=0;i<arity;i++) out.push(tokens.number(i>0 || !explicit, upper==='A' && i<2, upper==='A' && (i===3 || i===4)));
    if (command === 'M') command = 'L';
    if (command === 'm') command = 'l';
    first = false;
  }
  if (first) invalidSymbol();
  return out.join(' ');
}
function attribute(tag: SvgTag, key: string, value: string, budget: Budget): string {
  if (key === 'viewBox') {
    const values=sequence(value,budget,4,4,1);
    if(!values.every((token,i)=>exactSmall(token,i<2?'0':'64')))invalidSymbol();
    return '0 0 64 64';
  }
  if (key === 'd') return path(value,budget);
  if (key === 'points') return sequence(value,budget,tag==='polygon'?6:4,4096,2).join(' ');
  if (key === 'fill' || key === 'stroke') {
    const paint = value.trim();
    if (paint==='none') return paint;
    if (['currentColor','black','#000','#000000'].includes(paint)) return 'currentColor';
    invalidSymbol();
  }
  const choices = key==='stroke-linecap'?['butt','round','square']:key==='stroke-linejoin'?['miter','round','bevel']:key==='fill-rule'?['nonzero','evenodd']:null;
  if (choices) { const v=value.trim(); if (!choices.includes(v)) invalidSymbol(); return v; }
  const tokens=new Tokens(value,budget); const n=tokens.number(false,nonnegative.includes(key)); if(tokens.more()) invalidSymbol(); return n;
}
export function validateSvg(source: unknown): Geometry {
  // Lexical allowlist precedes the XML parser: no declarations, references or resource-bearing markup.
  if (typeof source !== 'string' || new TextEncoder().encode(source).length > svgByteLimit ||
      /[&]|<\s*[!?]/.test(source)) invalidSymbol();
  const tags=source.match(/<[^>]*>/g) ?? [];
  if (!tags.length || tags.length>256) invalidSymbol();
  for (const token of tags) {
    const match=/^<\/?([a-zA-Z][a-zA-Z0-9]*)([\s\S]*)>$/.exec(token);
    if (!match || !Object.hasOwn(geometry,match[1])) invalidSymbol();
    const tag=match[1] as SvgTag;
    let rest=match[2];
    if (token.startsWith('</')) { if(rest.trim()) invalidSymbol(); continue; }
    if (rest.endsWith('/')) rest=rest.slice(0,-1);
    while(rest.trim()) {
      const attr=/^\s+([A-Za-z][A-Za-z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(rest);
      if (!attr) invalidSymbol();
      const key=attr[1], value=attr[2]??attr[3];
      if (key==='xmlns') { if(tag!=='svg'||value!==svgNamespace) invalidSymbol(); }
      else if(!geometry[tag].includes(key)&&!paints.includes(key)) invalidSymbol();
      rest=rest.slice(attr[0].length);
    }
  }
  const doc=new DOMParser().parseFromString(source,'application/xml');
  const root=doc.documentElement;
  const budget: Budget={elements:0,numbers:0,paths:0};
  const whitespace=(n: Node)=>n.nodeType===3 && /^[ \t\r\n]*$/.test(n.nodeValue??'');
  for(const node of Array.from(doc.childNodes)) if(node!==root&&!whitespace(node)) invalidSymbol();
  function read(el: Element,depth: number): Geometry {
    if(++budget.elements>128||depth>8||el.namespaceURI!==svgNamespace||el.prefix!==null||
        !Object.hasOwn(geometry,el.localName)||(el.localName==='svg')!==(depth===1)) invalidSymbol();
    const tag=el.localName as SvgTag, attrs: Record<string,string>=Object.create(null);
    for(const a of Array.from(el.attributes)){
      if(a.namespaceURI==='http://www.w3.org/2000/xmlns/'){
        if(depth!==1||a.name!=='xmlns'||a.value!==svgNamespace) invalidSymbol();
      }else{
        if(a.namespaceURI!==null||(!geometry[tag].includes(a.name)&&!paints.includes(a.name))) invalidSymbol();
        attrs[a.name]=attribute(tag,a.name,a.value,budget);
      }
    }
    if(!required[tag].every(k=>Object.hasOwn(attrs,k))) invalidSymbol();
    const children:Geometry[]=[];
    for(const child of Array.from(el.childNodes)){
      if(child.nodeType===1&&(tag==='svg'||tag==='g')) children.push(read(child as Element,depth+1));
      else if(!whitespace(child)) invalidSymbol();
    }
    return Object.freeze({tag,attributes:Object.freeze(attrs),children:Object.freeze(children)});
  }
  const model=read(root,1,budget);
  function size(n:Geometry):number{
    return (n.tag==='svg'||n.tag==='g'?n.tag.length*2+5:n.tag.length+3)+Object.entries(n.attributes).reduce((sum,[k,v])=>sum+k.length+v.length+4,0)+n.children.reduce((sum,c)=>sum+size(c),0);
  }
  if(size(model)+svgNamespace.length+9>svgByteLimit) invalidSymbol();
  return model;
}

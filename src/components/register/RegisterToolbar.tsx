import { useCallback, useState } from 'react';
import type { Message, Translate } from '../../shared/i18n/i18n';
import { registerId, registerObject, registerText, validFilter, decodeRegisterPage, type RegisterFilterValue, type RegisterQuery } from '../../shared/presentation/registerPage';
import { useScopedRead } from '../../shared/hooks/useScopedRead';
import TuneIcon from '@mui/icons-material/Tune';
import CheckIcon from '@mui/icons-material/Check';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
type Choice = { id: string; label: string };
export type Filter = { key: string; label: Message; kind: RegisterFilterValue; lookup?: (company: string, cursor: string, values: Record<string, string>, search: string) => string | undefined; pageMode?: boolean; requires?: string; placement?: boolean; searchable?: boolean };
type Read = (path: string, signal: AbortSignal) => Promise<unknown>;
function decodeChoices(raw: unknown, pageMode: boolean, cursor: string) {
  const row = registerObject(raw), list = pageMode ? row.content : row.items;
  if (!Array.isArray(list)) throw new Error('Invalid lookup');
  const decode = (raw:unknown):Choice=>{const object=registerObject(raw);return {id:registerId(object.id),label:registerText(pageMode?object.name:object.label??object.code)};};
  const items = pageMode ? decodeRegisterPage(raw,{page:Number(cursor),size:25},decode).content : list.map(decode);
  if(!pageMode && items.some((item,index)=>BigInt(item.id)<=BigInt(index?items[index-1].id:cursor)))throw new Error('Invalid lookup order');
  const next = pageMode ? row.last === true ? null : String(Number(row.page) + 1) : row.nextAfterId === null ? null : registerId(row.nextAfterId);
  if(!pageMode && next && next!==items.at(-1)?.id)throw new Error('Invalid lookup continuation');
  return { items, next };
}
function FilterInput({ filter, value, values, change, company, read, scope, t }: { filter: Filter; value: string; values: Record<string,string>; change: (v: string) => void; company: string; read: Read; scope: string; t: Translate }) {
  const [open, setOpen] = useState(false), [cursor, setCursor] = useState('0'), [term, setTerm] = useState('');
  const [contextId,setContextId]=useState('');
  const [selectedLabel,setSelectedLabel]=useState('');
  const [typing,setTyping]=useState(false);
  const lookupValues=filter.requires?{...values,[filter.requires]:contextId||values[filter.requires]||''}:values;
  const path = open ? filter.lookup?.(company, cursor, lookupValues, term) : undefined;
  const pageMode = Boolean(filter.pageMode);
  const decode = useCallback((raw: unknown) => decodeChoices(raw, pageMode, cursor), [pageMode,cursor]);
  const choices = useScopedRead(read, scope, path, decode);
  return <div className="register-filter">
    <label>
      {filter.kind === 'installation' ? <select aria-label={t(filter.label)} value={value} onChange={e => change(e.target.value)}><option value="">{t(filter.label)}</option><option value="INSTALLED">{t('registerInstalled')}</option><option value="UNINSTALLED">{t('registerUninstalled')}</option></select> :
        <input aria-label={t(filter.label)} placeholder={t(filter.label)} title={t(filter.label)} type={filter.kind === 'date' ? 'date' : 'text'} maxLength={filter.kind === 'id' ? 160 : undefined} value={typing ? term : selectedLabel || value} onChange={event => { const text=event.target.value; setSelectedLabel(''); if(filter.lookup && text && !/^\d+$/.test(text)){setTyping(true);setTerm(text);setCursor('0');setOpen(true);change('');}else{setTyping(false);setTerm('');change(text);} }} />}
    </label>
    {filter.lookup && <button className="register-icon-action" type="button" aria-label={t('registerChoose') + ': ' + t(filter.label)} title={t('registerChoose')} aria-expanded={open} onClick={() => { setOpen(!open); setTyping(false); setCursor('0'); setTerm(''); setContextId(''); }}><SearchIcon fontSize="small" /></button>}
    {open && <div className="register-choices">
      {filter.requires && <label><input aria-label={t('registerLookupType')} placeholder={t('registerLookupType')} value={contextId || values[filter.requires] || ''} inputMode="numeric" maxLength={19} onChange={e=>{setContextId(e.target.value);setCursor('0');}} /></label>}
      {!typing && <label><input aria-label={t('orgSearch')} placeholder={t('orgSearch')} maxLength={160} value={term} onChange={e => { setTerm(e.target.value); setCursor('0'); }} /></label>}
      {choices.failure && <p role="alert">{t(choices.failure)} <button type="button" onClick={choices.retry}>{t('retry')}</button></p>}
      {choices.loading && <p role="status">{t('workspaceReadLoading')}</p>}
      {choices.value?.items.filter(item => filter.searchable || item.label.toLocaleLowerCase().includes(term.toLocaleLowerCase())).map(item => <button type="button" key={item.id} onClick={() => { change(item.id); setSelectedLabel(item.label); setTyping(false); setOpen(false); }}>{item.label}</button>)}
      {choices.value?.next && <button type="button" onClick={() => setCursor(choices.value!.next!)}>{t('orgNext')}</button>}
      {cursor !== '0' && <button type="button" onClick={() => setCursor('0')}>{t('orgFirst')}</button>}
    </div>}
  </div>;
}
export function RegisterToolbar({ query, filters, company, scope, read, change, t }: { query: RegisterQuery; filters: readonly Filter[]; company: string; scope: string; read: Read; change: (next: Partial<RegisterQuery>) => void; t: Translate }) {
  const [search, setSearch] = useState(query.search ?? ''), [values, setValues] = useState(query.filters);
  const [expanded,setExpanded]=useState(false);
  const invalid = filters.some(filter => values[filter.key] && !validFilter(values[filter.key], filter.kind));
  return <form className="register-toolbar" onSubmit={event => {
    event.preventDefault(); if (invalid) return;
    const selected: Record<string,string> = {};
    filters.forEach(filter => { const value = values[filter.key]; if (value) selected[filter.key] = value; });
    change({ search: search.trim() || undefined, filters: selected }); setExpanded(false);
  }}>
    <div className="register-quick"><label className="register-search"><input aria-label={t('orgSearch')} placeholder={t('orgSearch')} type="search" maxLength={160} value={search} onChange={e => setSearch(e.target.value)} /></label>
      <button className="register-icon-action" type="button" title={t('registerAdvanced')} aria-label={t('registerAdvanced')} aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}><TuneIcon fontSize="small" />{Object.keys(query.filters).length > 0 && <span className="register-filter-count">{Object.keys(query.filters).length}</span>}</button>
      <button className="register-icon-action" type="submit" title={t('registerApply')} aria-label={t('registerApply')} disabled={invalid}><CheckIcon fontSize="small" /></button>
      <button className="register-icon-action" type="button" title={t('registerClear')} aria-label={t('registerClear')} onClick={() => { setSearch(''); setValues({}); setExpanded(false); change({ search: undefined, filters: {} }); }}><RestartAltIcon fontSize="small" /></button>
    </div>
    {expanded && <div className="register-advanced">{filters.map(filter => <FilterInput key={filter.key} {...{ filter, values, company, scope, read, t }} value={values[filter.key] ?? ''} change={v => setValues(old => ({ ...old, [filter.key]: v }))} />)}</div>}
    {Object.keys(query.filters).length > 0 && <div className="register-active">{filters.filter(f=>query.filters[f.key]).map(f=><button type="button" key={f.key} title={t('registerRemove') + ': ' + t(f.label)} aria-label={t('registerRemove') + ': ' + t(f.label)} onClick={()=>{const next={...query.filters};delete next[f.key];change({filters:next});}}>{t(f.label)} <CloseIcon fontSize="inherit" /></button>)}</div>}
  </form>;
}

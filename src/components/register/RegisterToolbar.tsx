import { useCallback, useState } from 'react';
import type { Message, Translate } from '../../shared/i18n/i18n';
import { registerId, registerObject, registerText, validFilter, decodeRegisterPage, type RegisterFilterValue, type RegisterQuery } from '../../shared/presentation/registerPage';
import { useScopedRead } from '../../shared/hooks/useScopedRead';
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
  const lookupValues=filter.requires?{...values,[filter.requires]:contextId||values[filter.requires]||''}:values;
  const path = open ? filter.lookup?.(company, cursor, lookupValues, term) : undefined;
  const pageMode = Boolean(filter.pageMode);
  const decode = useCallback((raw: unknown) => decodeChoices(raw, pageMode, cursor), [pageMode,cursor]);
  const choices = useScopedRead(read, scope, path, decode);
  return <div className="register-filter">
    <label>{t(filter.label)}
      {filter.kind === 'installation' ? <select value={value} onChange={e => change(e.target.value)}><option value="">—</option><option value="INSTALLED">{t('registerInstalled')}</option><option value="UNINSTALLED">{t('registerUninstalled')}</option></select> :
        <input type={filter.kind === 'date' ? 'date' : 'text'} inputMode={filter.kind === 'id' ? 'numeric' : undefined} maxLength={filter.kind === 'id' ? 19 : undefined} value={value} onChange={event => change(event.target.value)} />}
    </label>
    {filter.lookup && <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); setCursor('0'); setTerm(''); setContextId(''); }}>{t('registerChoose')}</button>}
    {open && <div className="register-choices">
      {filter.requires && <label>{t('registerLookupType')}<input value={contextId || values[filter.requires] || ''} inputMode="numeric" maxLength={19} onChange={e=>{setContextId(e.target.value);setCursor('0');}} /></label>}
      {filter.searchable && <label>{t('orgSearch')}<input maxLength={160} value={term} onChange={e => { setTerm(e.target.value); setCursor('0'); }} /></label>}
      {choices.failure && <p role="alert">{t(choices.failure)} <button type="button" onClick={choices.retry}>{t('retry')}</button></p>}
      {choices.loading && <p role="status">{t('workspaceReadLoading')}</p>}
      {choices.value?.items.map(item => <button type="button" key={item.id} onClick={() => { change(item.id); setOpen(false); }}>{item.label}</button>)}
      {choices.value?.next && <button type="button" onClick={() => setCursor(choices.value!.next!)}>{t('orgNext')}</button>}
      {cursor !== '0' && <button type="button" onClick={() => setCursor('0')}>{t('orgFirst')}</button>}
    </div>}
  </div>;
}
export function RegisterToolbar({ query, filters, company, scope, read, change, t }: { query: RegisterQuery; filters: readonly Filter[]; company: string; scope: string; read: Read; change: (next: Partial<RegisterQuery>) => void; t: Translate }) {
  const [search, setSearch] = useState(query.search ?? ''), [values, setValues] = useState(query.filters);
  const invalid = filters.some(filter => values[filter.key] && !validFilter(values[filter.key], filter.kind));
  return <form className="register-toolbar" onSubmit={event => {
    event.preventDefault(); if (invalid) return;
    const selected: Record<string,string> = {};
    filters.forEach(filter => { const value = values[filter.key]; if (value) selected[filter.key] = value; });
    change({ search: search.trim() || undefined, filters: selected });
  }}>
    <label>{t('orgSearch')}<input type="search" maxLength={160} value={search} onChange={e => setSearch(e.target.value)} /></label>
    {filters.map(filter => <FilterInput key={filter.key} {...{ filter, values, company, scope, read, t }} value={values[filter.key] ?? ''} change={v => setValues(old => ({ ...old, [filter.key]: v }))} />)}
    <div className="register-actions"><button type="submit" disabled={invalid}>{t('registerApply')}</button><button type="button" onClick={() => { setSearch(''); setValues({}); change({ search: undefined, filters: {} }); }}>{t('registerClear')}</button></div>
  </form>;
}

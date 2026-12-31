import { useCallback, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { useScopedRead } from './useScopedRead';
import { decodeRegisterPage, registerPath, validFilter, type RegisterFilterValue, type RegisterQuery } from '../presentation/registerPage';

export function useRegisterQuery<T extends { id: string }>(read: ((path: string, signal: AbortSignal) => Promise<unknown>) | undefined,
  scope: string | undefined, company: string | undefined, root: string, sortFields: readonly string[],
  filters: Readonly<Record<string, RegisterFilterValue>>, decoder: (raw: unknown) => T, enabled: boolean) {
  const [params, setParams] = useSearchParams();
  const query = useMemo<RegisterQuery>(() => {
    const pageText = params.get('page') ?? '0', requested = Number(pageText);
    const requestedSize = Number(params.get('size') ?? '25');
    const size = [10, 25, 50, 100].includes(requestedSize) ? requestedSize : 25;
    const sort = params.get('sort') ?? 'code,asc';
    const selected: Record<string, string> = {};
    for (const [key, type] of Object.entries(filters)) {
      const value = params.get(key);
      if (value) { const accepted = validFilter(value, type); if (accepted) selected[key] = accepted; }
    }
    const stale = [...params.keys()].some(key=>!['page','size','sort','search'].includes(key) && !(key in selected)) ||
      !sortFields.some(field=>sort===field+',asc'||sort===field+',desc');
    return { page: stale ? 0 : /^\d+$/.test(pageText) && Number.isSafeInteger(requested) && requested * size <= 2147483647 ? requested : 0,
      size,
      sort: sortFields.some(field => sort === field + ',asc' || sort === field + ',desc') ? sort : 'code,asc',
      search: (params.get('search') ?? '').trim().slice(0, 160) || undefined, filters: selected };
  }, [params, sortFields, filters]);
  useEffect(()=>{
    if (!enabled) return;
    const stale=[...params.keys()].some(key=>!['page','size','sort','search'].includes(key)&&!(key in query.filters)) ||
      (params.has('sort')&&params.get('sort')!==query.sort);
    if(!stale)return;
    const url=new URLSearchParams({page:'0',size:String(query.size),sort:query.sort});
    if(query.search)url.set('search',query.search);
    Object.entries(query.filters).forEach(([key,value])=>url.set(key,value));
    setParams(url,{replace:true});
  },[enabled,params,query,setParams]);
  const page = query.page, size = query.size;
  const decode = useCallback((raw: unknown) => decodeRegisterPage(raw, { page, size }, decoder), [page, size, decoder]);
  const path = enabled && company ? registerPath(root, company, query) : undefined;
  const result = useScopedRead(read, scope, path, decode);
  function change(next: Partial<RegisterQuery>) {
    const updated = { ...query, ...next, page: next.page ?? 0 };
    const url = new URLSearchParams({ page: String(updated.page), size: String(updated.size), sort: updated.sort });
    if (updated.search) url.set('search', updated.search);
    Object.entries(updated.filters).forEach(([key, value]) => { if (value) url.set(key, value); });
    setParams(url);
  }
  return { query, change, result };
}

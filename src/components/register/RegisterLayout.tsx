import { useCallback, useMemo, type ReactNode } from 'react';
import { useLocation, useOutletContext } from 'react-router';
import type { WorkspaceContext } from '../../shell/Shell';
import type { Message } from '../../shared/i18n/i18n';
import { useScopedRead } from '../../shared/hooks/useScopedRead';
import { useRegisterQuery } from '../../shared/hooks/useRegisterQuery';
import type { RegisterFilterValue } from '../../shared/presentation/registerPage';
import { RegisterToolbar, type Filter } from './RegisterToolbar';
import { RegisterTable, type RegisterColumn } from './RegisterTable';
import { RegisterPagination } from './RegisterPagination';
import { RegisterFeedback } from './RegisterFeedback';
import { registerObject } from '../../shared/presentation/registerPage';
import './register.css';

type Config<T> = { title: Message; permission: string; root: string; sort: readonly string[]; filters: readonly Filter[];
  columns: readonly RegisterColumn<T>[]; decode: (raw: unknown) => T;
  destination: (row: T, origin: string) => ReactNode; create?: (origin: string, label:string) => ReactNode };
function actorDecode(raw: unknown) {
  const row = registerObject(raw);
  if (typeof row.companyId !== 'number' || !Number.isSafeInteger(row.companyId) || row.companyId <= 0 ||
    typeof row.userId !== 'number' || !Number.isSafeInteger(row.userId) || row.userId <= 0 || typeof row.username !== 'string' || typeof row.userTypeCode !== 'string') throw new Error('Invalid register actor');
  return { company: String(row.companyId), user: String(row.userId), username: row.username, human: row.userTypeCode === 'HUMAN' };
}
export function RegisterLayout<T extends { id: string }>({ config }: { config: Config<T> }) {
  const { t, language, profile, readWorkspace, commandWorkspace, demoMode } = useOutletContext<WorkspaceContext>();
  const location = useLocation(), origin = location.pathname + location.search;
  const read = useMemo(() => !demoMode && readWorkspace ? (path: string, signal: AbortSignal) => readWorkspace(path, signal, language) : undefined, [readWorkspace, language, demoMode, profile]);
  const actor = useScopedRead(read, profile?.username, '/me/profile', actorDecode);
  const admitted = actor.value?.human && actor.value.username === profile?.username ? actor.value : undefined;
  const company = admitted?.company, scope = admitted && admitted.user + ':' + admitted.company + ':' + language;
  const permissionsDecode = useCallback((raw: unknown) => {
    const row = registerObject(raw);
    if (String(row.companyId) !== company || !Array.isArray(row.permissionCodes) || row.permissionCodes.some(x => typeof x !== 'string')) throw new Error('Invalid grants');
    return row.permissionCodes as string[];
  }, [company]);
  const permissions = useScopedRead(read, scope, company && '/me/permissions?companyId=' + company, permissionsDecode);
  const allowed = Boolean(permissions.value?.includes(config.permission) && !permissions.loading && !permissions.failure);
  const filters = useMemo(() => config.filters.filter(filter => !filter.placement || permissions.value?.includes('facility.read')), [config.filters, permissions.value]);
  const filterTypes = useMemo(() => Object.fromEntries(filters.map(filter => [filter.key, filter.kind])) as Record<string, RegisterFilterValue>, [filters]);
  const { query, change, result } = useRegisterQuery(read, scope, company, config.root, config.sort, filterTypes, config.decode, allowed);
  const page = result.failure || result.loading ? undefined : result.value;
  const ownerRow=page?.content.map(row=>(row as {ownerOrganizationUnit?:{id:string;code:string|null;label:string|null}}).ownerOrganizationUnit).find(ref=>ref?.id===query.filters.ownerId);
  const ownerChoice=ownerRow?.code?{id:ownerRow.id,code:ownerRow.code,label:ownerRow.label??ownerRow.code}:undefined;
  const writable = allowed && Boolean(page) && Boolean(commandWorkspace && permissions.value?.includes(config.permission.replace('.read', '.manage')));
  return <section className="page page-wide asset-register"><header className="page-header register-heading"><h1>{t(config.title)}</h1>
    <div className="register-actions">{writable && config.create?.(origin,t("orgCreate"))}</div></header>
    {!allowed ? <RegisterFeedback {...{ t }} loading={actor.loading || permissions.loading} failure={actor.failure ?? permissions.failure ?? (!actor.loading && !permissions.loading ? 'workspaceReadDenied' : undefined)} retry={() => { actor.retry(); permissions.retry(); }} /> :
      company && scope && read && <section className="panel register-panel">
        <RegisterToolbar key={scope + location.pathname} {...{ t, query, filters, company, scope, read, change }} ownerChoice={ownerChoice} loading={result.loading} suggestions={page?.content.flatMap(row=>{const code=(row as {code?:unknown}).code;return typeof code==='string'?[code]:[];})??[]} />
        <RegisterFeedback {...{ t }} loading={result.loading} failure={result.failure} empty={page?.content.length === 0} retry={result.retry} />
        {page && <><RegisterTable rows={page.content} columns={config.columns} sort={query.sort} changeSort={sort => change({ sort })} destination={row => config.destination(row, origin)} t={t} />
          <RegisterPagination page={page} t={t} move={page => change({ page })} resize={size => change({ size })} /></>}
      </section>}
  </section>;
}

import { PageSizeSelector, usePageSize, sizedPath } from '../../components/register/PageSizeSelector';
import { useCallback, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ManagementCommand, ManagementDetail, ManagementPage, ManagementRegister } from '../../shell/ManagementLayout';
import { useOutletContext } from 'react-router';

import { identityText, type Message, type Translate } from '../../shared/i18n/i18n';
import { IdentityApiError } from '../../api/client/identityApi';
import { companyPermissions, managementProfile, positiveId, withQuery } from '../organization/organizationApi';
import { command, decode, employees, list, paths, systemId, type Context, type Kind, type Operation, type Query, type Row, type View } from './identityManagementApi';
import type { WorkspaceContext } from '../../shell/Shell';
import { useScopedRead } from '../../shared/hooks/useScopedRead';

type Screen = {
  view: View; company: number; id?: number; target?: number; targetNamed?: boolean; system?: string;
  section?: 'association' | 'direct' | 'memberships' | 'groupGrants' | 'assigned' | 'available';
  filters?: Query; after?: number;
};
type Selection = Omit<Screen, 'company'>;
type Session = Required<Pick<WorkspaceContext, 'readWorkspace' | 'commandWorkspace' | 'language' | 't'>>;
type Workspace = Session & {
  screen: Screen; go: (changes: Partial<Selection>, message?: Message) => void;
  can: (permission: string) => boolean; label: (key: string) => string;
  readDiscovery: Session['readWorkspace'];
};
type Action = { op: Operation; base: string; target: string; kind?: Kind; query?: Query; context?: Context };
const tabs: { key: string; views: View[] }[] = [
  { key: 'users', views: ['users', 'direct', 'platformAccounts'] },
  { key: 'groups', views: ['groups'] },
  { key: 'roleTab', views: ['roles', 'platformRoles'] },
  { key: 'permissionTab', views: ['permissions', 'actions', 'resources', 'statuses', 'platformPermissions'] },
  { key: 'history', views: ['authentication', 'lifecycle', 'associations', 'definitions', 'groupEvents', 'reconciliation', 'unattributed'] },
];
const historyViews: readonly View[] = tabs[4].views;
function needsReview(message: Message | undefined) {
  return message === 'orgCommandUnknown' || message === 'workspaceReadDenied' || message === 'orgCommandSession';
}
const required: Partial<Record<View, string>> = {
  users: 'user.read', direct: 'user-role-grant.read', roles: 'role.read', permissions: 'permission.read',
  statuses: 'identity-catalog.read', actions: 'permission.read', resources: 'permission.read',
  authentication: 'security-history.read', lifecycle: 'security-history.read', associations: 'security-history.read',
};
function title(row: Row) {
  return '#' + row.id + ' · ' + (row.username ?? row.code ?? row.eventCode ?? row.roleCode ?? row.userId ?? row.manifestId);
}
function State({ loading, failure, t }: { loading: boolean; failure?: Message; t: Translate }) {
  if (failure) return <p role="alert">{t(failure)}</p>;
  return loading ? <p role="status">{t('workspaceReadLoading')}</p> : null;
}
export function IdentityManagement() {
  const { readWorkspace, commandWorkspace, language, t } = useOutletContext<WorkspaceContext>();
  const profile = useScopedRead(readWorkspace, 'identity', '/me/profile', managementProfile);
  return <ManagementPage area={t('management')} title={t('idIdentity')} className="identity">
    <State {...profile} t={t} />
    {profile.failure && <button onClick={profile.retry}>{t('retry')}</button>}
    {profile.value && readWorkspace && commandWorkspace && (profile.value.userTypeCode === 'HUMAN'
      ? <Admin key={profile.value.userId + ':' + profile.value.companyId} {...{ readWorkspace, commandWorkspace, language, t }} own={profile.value.companyId} />
      : <p role="alert">{t('orgHumanOnly')}</p>)}
  </ManagementPage>;
}

function Admin({ own, ...session }: Session & { own: number }) {
  const { t, language } = session;
  const [navigation, setNavigation] = useState<{ language: Session['language']; selection: Selection }>({
    language, selection: { view: 'users' },
  });
  const selection = navigation.language === language ? navigation.selection : { view: navigation.selection.view };
  const screen: Screen = { ...selection, company: own };
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState<Message>();
  useLayoutEffect(() => {
    setNavigation(previous => previous.language === language ? previous : { language, selection: { view: previous.selection.view } });
    setMessage(previous => needsReview(previous) ? previous : undefined);
  }, [language]);
  const label = (key: string) => identityText(language, key);
  const go = useCallback((changes: Partial<Selection>, note?: Message) => {
    setNavigation(previous => {
      const current = previous.language === language ? previous.selection : { view: previous.selection.view };
      return { language, selection: changes.view
        ? { view: changes.view, target: changes.target, targetNamed: changes.targetNamed }
        : { ...current, ...changes } };
    });
    setRevision(value => value + 1);
    setMessage(note);
  }, [language]);
  const activeIndex = tabs.findIndex(group => group.views.includes(screen.view));
  const current = tabs[activeIndex];
  const tabId = useId();
  const tabList = useRef<HTMLDivElement>(null);
  const [focusedTab, setFocusedTab] = useState<number>();
  const blocked = needsReview(message);
  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step = language === 'ar' ? -1 : 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : event.key === 'ArrowRight' ? (index + step + tabs.length) % tabs.length
      : event.key === 'ArrowLeft' ? (index - step + tabs.length) % tabs.length : undefined;
    if (next === undefined) return;
    event.preventDefault();
    tabList.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }
  return <>
    <div className="identity-tabs" role="tablist" aria-label={t('idIdentity')} ref={tabList}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedTab(undefined); }}>
      {tabs.map((group, index) =>
        <button type="button" key={group.key} role="tab" id={tabId + '-' + group.key}
          aria-controls={tabId + '-panel-' + group.key} aria-selected={index === activeIndex}
          tabIndex={index === (focusedTab ?? activeIndex) ? 0 : -1}
          onFocus={() => setFocusedTab(index)} onKeyDown={event => moveTab(event, index)}
          onClick={() => { if (index !== activeIndex) go({ view: group.views[0] }); }}>
          {label(group.key)}
        </button>)}
    </div>
    {tabs.map(group => <section key={group.key} role="tabpanel" id={tabId + '-panel-' + group.key}
      aria-labelledby={tabId + '-' + group.key} hidden={group !== current} tabIndex={0}>
      {group === current && <>
        {current.views.length > 1 && <label className="identity-view">{label('view')}
          <select value={screen.view} onChange={event => go({ view: event.target.value as View })}>
            {current.views.map(view => <option key={view} value={view}>{label(view)}</option>)}
          </select></label>}
        <div className="org-actions">
          {(required[screen.view] || screen.view === 'groups' || screen.view === 'platformAccounts') && <p>{t('orgCurrentCompany')}: {own}</p>}
          <button onClick={() => go({ view: screen.view })}>{t('orgRefresh')}</button>
        </div>
        {!required[screen.view] && <p>{label('server')}</p>}
        {message && <p role={message === 'orgSaved' ? 'status' : 'alert'}>{t(message)}</p>}
        {!blocked && <Admission key={language + revision} {...session} {...{ screen, go, label }} />}
      </>}
    </section>)}
  </>;
}
function Numeric({ name, initial }: { name: string; initial?: number }) {
  return <input type="text" inputMode="numeric" name={name} pattern="[1-9][0-9]{0,15}" required defaultValue={initial}
    onInput={event => {
      const input = event.currentTarget;
      input.setCustomValidity(Number.isSafeInteger(Number(input.value)) ? '' : '1–9007199254740991');
    }} />;
}
function Admission(props: Omit<Workspace, 'can' | 'readDiscovery'>) {
  const { screen, t, language, readWorkspace } = props;
  const { view, company } = screen;
  const permission = required[view];
  const [denied, setDenied] = useState(false);
  const read = useCallback(async (path: string, signal: AbortSignal) => {
    try { return await readWorkspace(path, signal, language); }
    catch (error) {
      if (!signal.aborted && error instanceof IdentityApiError && [401,403].includes(error.status)) setDenied(true);
      throw error;
    }
  }, [language, readWorkspace]);
  // Optional company discovery must not deny an independently authorized platform workflow.
  const readDiscovery = useCallback(async (path: string, signal: AbortSignal) => {
    try { return await readWorkspace(path, signal, language); }
    catch (error) {
      if (!signal.aborted && error instanceof IdentityApiError && error.status === 401) setDenied(true);
      throw error;
    }
  }, [language, readWorkspace]);
  const permissions = useCompanyAccess(readDiscovery, company, Boolean(permission) || view === 'platformAccounts');
  const can = (code: string) => Boolean(permissions.value?.includes(code));
  useLayoutEffect(() => {
    if (denied && permission) permissions.retry();
  }, [denied]);
  if (denied || (permission && permissions.value && !can(permission))) return <p role="alert">{t('workspaceReadDenied')}</p>;
  if (permission && !permissions.value) return <State {...permissions} t={t} />;
  const workspace = { ...props, can, readWorkspace: read, readDiscovery };
  if (view === 'direct' || view === 'platformAccounts') return <TargetAccounts w={workspace} access={permissions} />;
  return <Directory {...workspace} kind={view} />;
}

function useCompanyAccess(read: Session['readWorkspace'], company: number, enabled: boolean) {
  return useScopedRead(read, String(company), enabled ? '/me/permissions?companyId=' + company : undefined,
    useCallback((value: unknown) => companyPermissions(value, company), [company]));
}
type CompanyAccess = ReturnType<typeof useCompanyAccess>;

function TargetAccounts({ w, access }: { w: Workspace; access: CompanyAccess }) {
  const { screen, label, go } = w;
  const company = screen.company;
  const named = useScopedRead(w.readWorkspace, String(screen.target),
    screen.targetNamed && screen.target && w.can('user.read')
      ? withQuery(paths.users + '/' + screen.target, { companyId: company }) : undefined,
    useCallback((raw: unknown) => decode('users', raw, { company, selected: screen.target }), [company, screen.target]));
  return <>
    <form className="org-actions" onSubmit={event => {
      event.preventDefault();
      const field = event.currentTarget.elements.namedItem('userId');
      go({ target: positiveId(Number(new FormData(event.currentTarget).get('userId'))),
        targetNamed: field instanceof HTMLSelectElement, system: undefined });
    }}>
      <TargetChoice w={w} name="userId" access={access} initial={screen.target} />
      <button disabled={access.loading}>{label('open')}</button>
    </form>
    <State {...named} t={w.t} />
    {screen.target && !named.loading && <Grants {...w} id={screen.target} kind={screen.view === 'direct' ? 'direct' : 'platformGrants'}
      targetLabel={named.value ? title(named.value) : undefined} />}
  </>;
}

function useRows(w: Workspace, kind: Kind, path: string, query: Query, context: Context, after: number, limit = 100) {
  const url = sizedPath(withQuery(path, { ...query, afterId: kind === 'statuses' ? undefined : after }), limit);
  const { company, group, user, system } = context;
  const parse = useCallback((raw: unknown) => list(kind, raw, { company, group, user, system }, after, limit),
    [kind, company, group, user, system, after, limit]);
  return useScopedRead(w.readWorkspace, kind, url, parse);
}
function Records({ w, kind, path, query = {}, context = {}, render, after = 0, change, children }: {
  w: Workspace; kind: Kind; path: string; query?: Query; context?: Context;
  children?: React.ReactNode; render: (row: Row) => React.ReactNode; after?: number; change?: (after: number) => void;
}) {
  const paging = usePageSize();
  const [cursor, setCursor] = useState(after);
  const data = useRows(w, kind, path, query, context, change ? after : cursor, paging.size);
  const move = change ?? setCursor;
  return <>
    <State {...data} t={w.t} />
    {data.value && <>
      {children}
      {!data.value.items.length && <p>{w.t('orgEmpty')}</p>}
      <ManagementRegister>{data.value.items.map(row => <li key={row.id}>{render(row)}</li>)}</ManagementRegister>
      <div className="org-actions">
        <PageSizeSelector size={paging.size} resize={size=>{paging.resize(size);move(0);}} t={w.t} />
        {(change ? after : cursor) > 0 && <button type="button" onClick={() => move(0)}>{w.t('orgFirst')}</button>}
        {data.value.nextAfterId && <button type="button" onClick={() => move(data.value!.nextAfterId!)}>{w.t('orgNext')}</button>}
      </div>
    </>}
  </>;
}
function Values({ w, row }: { w: Workspace; row: Row }) {
  return <dl className="org-values">{Object.entries(row).map(([key, value]) =>
    <div key={key}><dt>{w.label(key)}</dt><dd>{typeof value === 'boolean' ? w.label(String(value)) : value ?? '—'}</dd></div>)}</dl>;
}
function useStatusChoices(w: Workspace, enabled: boolean) {
  return useScopedRead(w.readWorkspace, String(w.screen.company),
    enabled && w.can('identity-catalog.read') ? withQuery(paths.statuses, { companyId: w.screen.company }) : undefined,
    useCallback((raw: unknown) => list('statuses', raw, {}, 0), []));
}

function Filters({ w, statuses }: { w: Workspace; statuses: ReturnType<typeof useStatusChoices> }) {
  const filters = w.screen.filters ?? {};
  return <form className="org-actions" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    w.go({ filters: Object.fromEntries(Array.from(data, ([key, value]) => [key, String(value).trim()])), after: 0, id: undefined, section: undefined });
  }}>
    {['usernamePrefix','email'].map(key => <label key={key}>{w.label(key)}
      <input name={key} defaultValue={filters[key]} type={key === 'email' ? 'email' : 'text'} maxLength={key === 'usernamePrefix' ? 20 : key === 'email' ? 100 : 64}
        pattern={key === 'usernamePrefix' ? '[a-zA-Z0-9._\\-]{1,20}' : undefined} />
    </label>)}
    <label>{w.label('userStatusCode')}{statuses.value
      ? <select name="userStatusCode" defaultValue={String(filters.userStatusCode ?? '')}>
        <option value="">—</option>
        {statuses.value.items.map(row => <option key={row.id} value={String(row.code)}>{row.displayName}</option>)}
      </select>
      : <select name="userStatusCode" disabled><option>{w.label('catalogUnavailable')}</option></select>}
    </label>
    {statuses.loading && <State {...statuses} t={w.t} />}
    {statuses.failure && <State {...statuses} t={w.t} />}
    {!w.can('identity-catalog.read') && <p>{w.label('catalogUnavailable')}</p>}
    <label>{w.label('userTypeCode')}<select name="userTypeCode" defaultValue={filters.userTypeCode}>
      <option value="">—</option><option>HUMAN</option><option>SERVICE</option>
    </select></label>
    <button>{w.t('orgSearch')}</button>
    <button type="button" onClick={() => w.go({ view: 'users' })}>{w.label('clear')}</button>
  </form>;
}

function Directory(w: Workspace & { kind: keyof typeof paths }) {
  const { screen, kind, go } = w;
  const base = paths[kind];
  const company = required[kind] ? screen.company : undefined;
  const statuses = useStatusChoices(w, kind === 'users');
  const { userStatusCode, ...filters } = screen.filters ?? {};
  const query = { companyId: company, ...filters,
    userStatusCode: statuses.value?.items.some(row => row.code === userStatusCode) ? userStatusCode : undefined };
  const selectable = ['users','roles','platformRoles','groups'].includes(kind);
  const create = kind === 'users' && w.can('user.create') ? 'createUser' :
    kind === 'groups' ? 'createGroup' : kind === 'platformRoles' ? 'createRole' : undefined;
  return <>
    {kind === 'users' && <Filters w={w} statuses={statuses} />}
    {!(kind === 'users' && userStatusCode && statuses.loading) && <Records key={kind+":"+company} w={w} kind={kind} path={base} query={query} context={{ company }} after={screen.after}
      change={after => go({ after, id: undefined, section: undefined })}
      render={row => selectable ? <>
        <button aria-pressed={screen.id === row.id} onClick={() => go({ id: row.id, section: undefined, system: undefined })}>{title(row)}</button>
        <span>{row.displayName ?? row.userStatusCode}</span>
        {row.id === screen.id && (kind === 'roles' || kind === 'platformRoles') && <Definition w={w} row={row} kind={kind} />}
      </> : historyViews.includes(kind) ? <article className="identity-history-record">
        <h3>{row.eventCode ?? row.manifestId} · #{row.id}</h3>
        <Values w={w} row={row} />
      </article> : <Values w={w} row={row} />}>
      {create && <Command w={w} action={{ op: create, base, kind, target: w.label(kind), query: { companyId: company }, context: { company } }} />}
    </Records>}
    {screen.id && (kind === 'users' || kind === 'groups') && <Detail w={w} kind={kind} id={screen.id} />}
  </>;
}

function Detail({ w, kind, id }: { w: Workspace; kind: 'users' | 'groups'; id: number }) {
  const company = kind === 'users' ? w.screen.company : undefined;
  const detail = useScopedRead(w.readWorkspace, String(id), withQuery(paths[kind] + '/' + id, { companyId: company }),
    useCallback((raw: unknown) => decode(kind, raw, { selected: id, company }), [kind, id, company]));
  if (!detail.value) return <State {...detail} t={w.t} />;
  const row = detail.value;
  if (kind === 'groups') return <Definition w={w} row={row} kind={kind} />;
  return <ManagementDetail>
    <h2>{title(row)}</h2><Values w={w} row={row} />
    <AccountActions w={w} id={id} row={row} />
    <div className="org-actions">
      {w.can('user-employee.read') && <button onClick={() => w.go({ section: 'association' })}>{w.label('association')}</button>}
      {w.can('user-role-grant.read') && <button onClick={() => w.go({ section: 'direct', system: undefined })}>{w.label('direct')}</button>}
      <button onClick={() => w.go({ view: 'platformAccounts', target: id, targetNamed: true })}>{w.label('platformAccounts')}</button>
    </div>
    {w.screen.section === 'association' && w.can('user-employee.read') && <Association w={w} row={row} />}
    {w.screen.section === 'direct' && w.can('user-role-grant.read') && <Grants {...w} id={id} kind="direct" targetLabel={title(row)} />}
  </ManagementDetail>;
}
function AccountActions({ w, id, row, targetLabel }: { w: Workspace; id: number; row?: Row; targetLabel?: string }) {
  const company = row ? w.screen.company : undefined;
  const base = paths.users + '/' + id + (row ? '' : '/platform-account');
  const actions: [Operation, string, string[]][] = [
    ['initialize','credential.initialize',['PENDING']], ['activate','user.activate',['PENDING']],
    ['suspend','user.suspend',['ACTIVE']], ['reactivate','user.reactivate',['SUSPENDED']],
    ['disable','user.disable',['ACTIVE','PENDING','SUSPENDED']], ['reset','credential.reset',['ACTIVE','SUSPENDED']],
    ['revokeSessions','login-session.revoke',['ACTIVE','SUSPENDED']],
  ];
  return <div className="org-actions">{actions.map(([op, permission, states]) => {
    if (row ? !w.can(permission) || !states.includes(String(row.userStatusCode)) : op === 'initialize' || op === 'activate') return null;
    return <Command key={op} w={w} action={{ op, base, target: row ? title(row) : targetLabel ?? '#' + id,
      kind: 'users', context: { company, selected: id }, query: { companyId: company } }} />;
  })}</div>;
}

function Association({ w, row }: { w: Workspace; row: Row }) {
  const query = { companyId: w.screen.company };
  const base = paths.users + '/' + row.id + '/employee';
  const association = useScopedRead(w.readWorkspace, String(row.id), withQuery(base, query),
    useCallback((value: unknown) => decode('association', value, { user: row.id }), [row.id]));
  return <>
    <State {...association} t={w.t} />
    {association.value && <>
      <p>{w.label('employeeId')} {association.value.employeeId ?? '—'}</p>
      {w.can('user-employee.associate') && <Command w={w} action={{ op: association.value.employeeId ? 'unlink' : 'link',
        base: paths.users + '/' + row.id, query, target: title(row) + ' · ' + (association.value.employeeId ?? '') }} />}
    </>}
  </>;
}

function Definition({ w, row, kind }: { w: Workspace; row: Row; kind: 'roles' | 'platformRoles' | 'groups' }) {
  const base = paths[kind] + '/' + row.id;
  const group = kind === 'groups';
  const platform = kind === 'platformRoles';
  const { section } = w.screen;
  const target = title(row);
  return <ManagementDetail>
    <h2>{target}</h2>
    <Values w={w} row={row} />
    <div className="org-actions">
      {kind !== 'roles' && row.enabled && (['rename','retire'] as const).map(op =>
        <Command key={op} w={w} action={{ op, base, kind, target, context: { selected: row.id } }} />)}
      {group ? <>
        <button onClick={() => w.go({ section: 'memberships' })}>{w.label('memberships')}</button>
        <button onClick={() => w.go({ section: 'groupGrants' })}>{w.label('groupGrants')}</button>
      </> : <>
        {(platform || w.can('permission.read')) && <button onClick={() => w.go({ section: 'assigned' })}>{w.label('assigned')}</button>}
        {platform && row.enabled && <button onClick={() => w.go({ section: 'available' })}>{w.label('available')}</button>}
      </>}
    </div>
    {group && (section === 'memberships' || section === 'groupGrants') && <Grants {...w} kind={section} id={row.id} targetLabel={target} />}
    {!group && (section === 'assigned' || (section === 'available' && platform)) && (platform || w.can('permission.read')) &&
      <Records key={section} w={w} path={section === 'assigned' ? base + '/permissions' : paths.platformPermissions}
        query={{ companyId: platform ? undefined : w.screen.company }} kind={platform ? 'platformPermissions' : 'permissions'}
        render={item => section === 'available' && (!item.supported || item.platformPermission !== row.platformRole) ? null : <>
          <Values w={w} row={item} />
          {platform && row.enabled && <Command w={w} action={{ op: section === 'assigned' ? 'remove' : 'associate',
            target: target + ' · ' + title(item), base: base + '/permissions/' + item.id }} />}
        </>} />}
  </ManagementDetail>;
}

function Grants(w: Workspace & { kind: 'direct' | 'memberships' | 'platformGrants' | 'groupGrants'; id: number; targetLabel?: string }) {
  const { kind, id, screen, label } = w;
  const direct = kind === 'direct';
  const membership = kind === 'memberships';
  const platform = kind === 'platformGrants';
  const group = membership || kind === 'groupGrants';
  const base = (group ? paths.groups : paths.users) + '/' + id +
    (membership ? '/memberships' : platform ? '/platform-role-grants' : '/role-grants');
  const company = direct || kind === 'groupGrants' ? screen.company : undefined;
  const system = direct ? screen.system : undefined;
  const query = { companyId: company, pipelineSystemId: system };
  const context = { company, system, group: group ? id : undefined, user: group ? undefined : id };
  const target = (w.targetLabel ?? label(group ? 'groupId' : 'userId') + ' #' + id) + (company ? ' · ' + label('companyId') + ' #' + company : '') +
    (company ? ' · ' + (system ? 'PIPELINE_SYSTEM ' + system : 'GLOBAL') : '');
  return <section>
    <h3>{target}</h3>
    {direct && <form className="org-actions" onSubmit={event => {
      event.preventDefault();
      const value = String(new FormData(event.currentTarget).get('system') ?? '');
      try { w.go({ system: value ? systemId(value) : undefined }); } catch { w.go({}, 'orgInvalid'); }
    }}>
      <label>{label('pipelineSystemId')} <input name="system" pattern="[1-9][0-9]{0,18}" defaultValue={system} /></label>
      <button>{label('open')}</button>
      <button type="button" onClick={() => w.go({ system: undefined })}>GLOBAL</button>
    </form>}
    <Records w={w} path={base} {...{ kind, context, query }} render={row => <>
      <Values w={w} row={row} />
      {!row.revokedAt && (!direct || w.can('user-role-grant.revoke')) && <Command w={w} action={{
        op: platform ? 'revokePlatform' : 'revoke', base: base + '/' + row.id, query, target: target + ' · ' + title(row),
      }} />}
    </>}>
      {(!direct || w.can('user-role-grant.assign')) && <Command w={w} action={{
        op: membership ? 'membership' : platform ? 'permanent' : 'assign', base, query, kind, context, target,
      }} />}
      {platform && <AccountActions w={w} id={id} targetLabel={w.targetLabel} />}
    </Records>
  </section>;
}

function EmployeeChoice({ w }: { w: Workspace }) {
  const [search, setSearch] = useState('');
  const [after, setAfter] = useState(0);
  const paging = usePageSize();
  const data = useScopedRead(w.readWorkspace, 'employee', sizedPath(withQuery('/organization/employees', {
    companyId: w.screen.company, search: search.trim(), afterId: after,
  }), paging.size), useCallback((raw: unknown) => employees(raw, after), [after]));
  return <>
    <label>{w.t('orgSearch')}<input maxLength={120} value={search} onChange={e => { setAfter(0); setSearch(e.target.value); }} /></label>
    <State {...data} t={w.t} />
    <label>{w.label('employeeId')}<select required name="employeeId" key={search + ':' + after + ":" + paging.size} defaultValue="">
      <option value="">—</option>
      {data.value?.items.map(item => <option key={item.id} value={item.id}>{item.employeeNumber} · {item.firstNameLt ?? item.firstNameAr} {item.lastNameLt ?? item.lastNameAr}</option>)}
    </select></label>
    <PageSizeSelector size={paging.size} resize={size=>{paging.resize(size);setAfter(0);}} t={w.t} />
    {after > 0 && <button type="button" onClick={() => setAfter(0)}>{w.t('orgFirst')}</button>}
    {data.value?.nextAfterId && <button type="button" onClick={() => setAfter(data.value!.nextAfterId!)}>{w.t('orgNext')}</button>}
  </>;
}

function RoleChoice({ w, platform }: { w: Workspace; platform: boolean }) {
  const [after, setAfter] = useState(0);
  const paging = usePageSize();
  const kind = platform ? 'platformRoles' : 'roles';
  const data = useRows(w, kind, paths[kind], { companyId: platform ? undefined : w.screen.company }, {}, after, paging.size);
  return <>
    <State {...data} t={w.t} />
    <label>{w.label('roleId')}<select key={after+":"+paging.size} required defaultValue="" name="roleId">
      <option value="">—</option>
      {data.value?.items.filter(item => item.enabled && (!platform || item.platformRole)).map(item =>
        <option value={item.id} key={item.id}>{title(item)} · {item.displayName}</option>)}
    </select></label>
    <PageSizeSelector size={paging.size} resize={size=>{paging.resize(size);setAfter(0);}} t={w.t} />
    {after > 0 && <button type="button" onClick={() => setAfter(0)}>{w.t('orgFirst')}</button>}
    {data.value?.nextAfterId && <button type="button" onClick={() => setAfter(data.value!.nextAfterId!)}>{w.t('orgNext')}</button>}
  </>;
}
function UserChoice({ w, membership, initial }: { w: Workspace; membership?: boolean; initial?: number }) {
  const [prefix, setPrefix] = useState('');
  const [after, setAfter] = useState(0);
  const paging = usePageSize();
  const valid = !prefix || /^[A-Za-z0-9._-]{1,20}$/.test(prefix);
  const company = w.screen.company;
  const query = { companyId: company, usernamePrefix: prefix || undefined,
    userTypeCode: membership ? 'HUMAN' : undefined, userStatusCode: membership ? 'ACTIVE' : undefined };
  const parse = useCallback((raw: unknown) => list('users', raw, { company }, after, paging.size), [company, after, paging.size]);
  const data = useScopedRead(w.readWorkspace, 'identity-target', valid
    ? sizedPath(withQuery(paths.users, { ...query, afterId: after }), paging.size) : undefined, parse);
  const items = data.value?.items.filter(row => !membership || (row.userTypeCode === 'HUMAN' && row.userStatusCode === 'ACTIVE'));
  return <>
    <label>{w.label('usernamePrefix')}<input type="search" maxLength={20} value={prefix}
      onChange={event => { setPrefix(event.target.value); setAfter(0); }} /></label>
    {!valid && <p role="alert">{w.t('orgInvalid')}</p>}
    <State {...data} t={w.t} />
    <label>{w.label('userId')}<select name="userId" required key={prefix + ':' + after + ':' + Boolean(data.value)}
      defaultValue={items?.some(row => row.id === initial) ? String(initial) : ''}>
      <option value="">—</option>
      {items?.map(row => <option key={row.id} value={row.id}>{title(row)}</option>)}
    </select></label>
    <PageSizeSelector size={paging.size} resize={size=>{paging.resize(size);setAfter(0);}} t={w.t} />
    {after > 0 && <button type="button" onClick={() => setAfter(0)}>{w.t('orgFirst')}</button>}
    {data.value?.nextAfterId && <button type="button" onClick={() => setAfter(data.value!.nextAfterId!)}>{w.t('orgNext')}</button>}
  </>;
}

function TargetChoice({ w, name, access, membership, initial }: {
  w: Workspace; name: 'userId' | 'roleId'; access: CompanyAccess; membership?: boolean; initial?: number;
}) {
  const [known, setKnown] = useState(false);
  const admitted = Boolean(access.value?.includes(name === 'userId' ? 'user.read' : 'role.read'));
  if (access.loading) return <State {...access} t={w.t} />;
  return <>
    {admitted && <label>{w.label('selectionMode')}<select value={known ? 'known' : 'named'} onChange={e => setKnown(e.target.value === 'known')}>
      <option value="named">{w.label('namedSelection')}</option>
      <option value="known">{w.label('knownSelection')}</option>
    </select></label>}
    {!admitted && <p>{access.failure === 'workspaceReadUnavailable' ? w.label('discoveryUnavailable') : w.label('catalogUnavailable')}</p>}
    {!admitted || known
      ? <label>{w.label(name)}<Numeric name={name} initial={initial} /></label>
      : name === 'userId' ? <UserChoice {...{ w, membership, initial }} /> : <RoleChoice w={w} platform={false} />}
  </>;
}

function Command({ w, action }: { w: Workspace; action: Action }) {
  const [open, setOpen] = useState(false);
  return open ? <Editor {...{ w, action }} close={() => setOpen(false)} /> :
    <button type="button" onClick={() => setOpen(true)}>{w.label(action.op)}</button>;
}

function Editor({ w, action, close }: { w: Workspace; action: Action; close: () => void }) {
  const { op, base, query, target, context, kind } = action;
  const { label, t } = w;
  const [error, setError] = useState<Message>();
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const pending = useRef<AbortController | null>(null);
  const optionalAccess = useCompanyAccess(w.readDiscovery, w.screen.company, op === 'membership' || op === 'assign');
  useLayoutEffect(() => () => pending.current?.abort(), []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    for (const input of form.querySelectorAll<HTMLInputElement>('input[type=password]')) input.value = '';
    let request;
    try { request = command(op, base, query ?? {}, data); }
    catch { setError('orgInvalid'); return; }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const result = await w.commandWorkspace(request, controller.signal, w.language);
      if (controller.signal.aborted) return;
      let changes: Partial<Selection> = {};
      if (request.expectedStatus !== 204 && kind) {
        const row = decode(kind, result, context);
        for (const key of ['roleId','userId']) {
          if (data.has(key) && Number(data.get(key)) !== row[key]) throw new Error('Unexpected target');
        }
        if (op.startsWith('create')) changes = { id: row.id, filters: undefined, after: 0, section: undefined };
      }
      w.go(changes, 'orgSaved');
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error instanceof IdentityApiError ? error.status : 0;
      if (status === 400 || status === 409) setError(status === 400 ? 'orgInvalid' : 'orgConflict');
      else w.go({ id: undefined, target: undefined, targetNamed: undefined, section: undefined, filters: undefined },
        status === 403 ? 'workspaceReadDenied' : status === 401 ? 'orgCommandSession' : 'orgCommandUnknown');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <ManagementCommand aria-label={label(op)} onSubmit={submit} autoComplete="off">
    <h4>{label(op)} · {target}</h4>
    <fieldset disabled={busy} className="org-fields" onChange={event => {
      const field = event.target as HTMLInputElement;
      if (field.type === 'checkbox') return;
      const checkbox = event.currentTarget.querySelector<HTMLInputElement>('input[type=checkbox]');
      if (checkbox) checkbox.checked = false;
      const values = new FormData(event.currentTarget.form!);
      const details = ['username', 'userId', 'roleId', 'employeeId', 'code', 'displayName', 'validTo']
        .filter(key => values.get(key))
        .map(key => {
          const field = event.currentTarget.form!.elements.namedItem(key);
          const chosen = (key === 'userId' || key === 'roleId') && field instanceof HTMLSelectElement
            ? field.selectedOptions[0]?.textContent : undefined;
          return (key === 'validTo' ? label('expiry') : label(key)) + ' ' + (chosen ?? values.get(key));
        });
      setConfirmation(details.join(' · '));
    }}>
      {op === 'createUser' && <>
        <label>{t('username')}<input name="username" required maxLength={64} /></label>
        <label>{t('email')}<input name="email" type="email" required maxLength={100} /></label>
        <label>{label('userTypeCode')}<select name="userTypeCode"><option>HUMAN</option><option>SERVICE</option></select></label>
      </>}
      {(op === 'reset' || op === 'initialize') && <>
        <p>{label('passwordRule')}</p>
        <label>{t('password')}<input type="password" required autoComplete="new-password" name="password" /></label>
        <label>{label('repeat')}<input type="password" required autoComplete="new-password" name="repeat" /></label>
      </>}
      {op === 'link' && (w.can('organization.read') ? <EmployeeChoice w={w} /> : <label>{label('employeeId')}<Numeric name="employeeId" /></label>)}
      {(op === 'createRole' || op === 'createGroup') && <label>{t('orgCode')}<input name="code" pattern="[A-Za-z0-9_\-]{1,64}" required /></label>}
      {op === 'createRole' && <label>{label('kind')}<select name="kind"><option value="company">{t('companyScope')}</option><option value="platform">{label('platformRole')}</option></select></label>}
      {(op === 'createRole' || op === 'createGroup' || op === 'rename') && <label>{label('displayName')}<input name="displayName" required maxLength={120} /></label>}
      {op === 'membership' && <TargetChoice w={w} name="userId" access={optionalAccess} membership />}
      {op === 'assign' && <TargetChoice w={w} name="roleId" access={optionalAccess} />}
      {op === 'permanent' && <RoleChoice w={w} platform />}
      {op === 'assign' && <label>{label('expiry')}<input type="datetime-local" name="validTo" required /></label>}
      {op !== 'membership' && op !== 'revoke' && <label>{t('orgReason')}<input name="reason" required maxLength={255} /></label>}
      <label><input type="checkbox" required />{label('confirm')} {label(op)} · {target} {confirmation}</label>
      <div className="org-actions"><button disabled={optionalAccess.loading}>{t('orgSubmit')}</button><button type="button" onClick={close}>{t('orgCancel')}</button></div>
    </fieldset>
    {error && <p role="alert">{t(error)}</p>}
  </ManagementCommand>;
}

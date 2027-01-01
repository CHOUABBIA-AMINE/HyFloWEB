import AccountTree from '@mui/icons-material/AccountTree';
import Assignment from '@mui/icons-material/Assignment';
import Business from '@mui/icons-material/Business';
import NotificationsActive from '@mui/icons-material/NotificationsActive';
import EngineeringIcon from '@mui/icons-material/Engineering';
import Hub from '@mui/icons-material/Hub';
import Insights from '@mui/icons-material/Insights';
import Search from '@mui/icons-material/Search';
import Waves from '@mui/icons-material/Waves';
import { useId, useState, type ReactNode } from 'react';
import { Link, useLocation, useOutletContext, useParams, useSearchParams } from 'react-router';

import { assignedToDemoOperator, demoOperator, demoEquipment, scopes, type Asset, type DemoScope } from '../../demo/demo';
import { Dialog } from '../../components/feedback/Dialog';
import type { AccountProfile } from '../../api/client/identityApi';
import type { Translate } from '../../shared/i18n/i18n';
import type { WorkspaceContext } from '../../shell/Shell';
import { useOperatingScopes } from '../../features/operating-context/useOperatingScopes';

export function useWorkspace() {
  return useOutletContext<WorkspaceContext>();
}

function uniqueById<T extends { id: string }>(items: readonly T[]) {
  return [...new Map(items.map(item => [item.id, item])).values()];
}

const demoAssets = uniqueById(scopes.flatMap(scope => scope.assets));
const demoSystems = uniqueById(scopes.flatMap(scope => scope.pipelineSystems));
const demoTasks = assignedToDemoOperator(uniqueById(scopes.flatMap(scope => scope.tasks)));
const demoAlarms = assignedToDemoOperator(uniqueById(scopes.flatMap(scope => scope.alarms)));
const demoVolumes = new Map<string, DemoScope['volumes'][number]>();
for (const { product, unit, amount } of scopes.flatMap(scope => scope.volumes)) {
  const key = product + ':' + unit;
  demoVolumes.set(key, { product, unit, amount: amount + (demoVolumes.get(key)?.amount ?? 0) });
}

function Page({ title, description, children, wide = false, hideTitle = false }: {
  title: string;
  description: string;
  children: ReactNode;
  wide?: boolean;
  hideTitle?: boolean;
}) {
  return (
    <div className={wide ? 'page page-wide' : 'page'}>
      {hideTitle ? <h1 className="sr-only">{title}</h1> : <header className="page-header">
        <h1>{title}</h1>
        <p>{description}</p>
      </header>}
      {children}
    </div>
  );
}

function AssetFields({ asset, t }: { asset: Asset; t: Translate }) {
  return (
    <dl className="record-fields">
      <div><dt>{t('reference')}</dt><dd>{asset.id}</dd></div>
      <div><dt>{t('kind')}</dt><dd>{t(asset.kind)}</dd></div>
      <div><dt>{t('revision')}</dt><dd>{asset.revision}</dd></div>
    </dl>
  );
}

function Inspector({ asset, onClose, t }: { asset: Asset; onClose: () => void; t: Translate }) {
  return (
    <Dialog title={t('detail')} onClose={onClose} t={t}>
      <div className="asset-detail">
        <h3>{asset.name}</h3>
        <AssetFields asset={asset} t={t} />
        <Link className="primary" to={`/network/assets/${asset.id}`} onClick={onClose}>{t('fullRecord')}</Link>
      </div>
    </Dialog>
  );
}

function Topology({ scope, onSelect, t }: {
  scope: DemoScope;
  onSelect: (asset: Asset) => void;
  t: Translate;
}) {
  return (
    <section className="panel topology-panel" aria-label={scope.name}>
      <header className="panel-heading">
        <div><h2>{scope.name}</h2><p>{t('topologyNote')}</p></div>
      </header>
      <ol className="topology" style={{ gridTemplateColumns: `repeat(${scope.assets.length}, minmax(0, 1fr))` }}>
        {scope.assets.map((asset) => {
          const Icon = asset.kind === 'terminal' ? Waves : asset.kind === 'station' ? Business : Hub;
          return (
            <li key={asset.id} className="topology-point">
              <button type="button" className="topology-node" onClick={() => onSelect(asset)} aria-haspopup="dialog">
                <span className="node-icon"><Icon fontSize="small" aria-hidden="true" /></span>
                <strong>{asset.name}</strong><span>{asset.id}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function ActivityItems({ t }: { t: Translate }) {
  return (
    <ul className="activity-list">
      <li><span className="activity-icon"><Insights fontSize="small" aria-hidden="true" /></span><Link to="/operations">{t('snapshot')}</Link></li>
      <li><span className="activity-icon"><EngineeringIcon fontSize="small" aria-hidden="true" /></span><Link to="/engineering">{t('revisionListed')}</Link></li>
    </ul>
  );
}

export function InventoryRow({ counts, language, t, heading }: {
  counts: { pipelineSystems: number; pipelines: number; stations: number; inletTerminals: number; outletTerminals: number; pumpingStations?: number; compressionStations?: number; productCounts: readonly { productId: string | null; productCode: string | null; nameEn: string | null; nameFr: string | null; nameAr: string | null; pipelineSystems: number; pipelines: number }[] };
  language: WorkspaceContext['language'];
  t: Translate;
  heading?: string;
}) {
  const id = useId();
  const number = new Intl.NumberFormat(language);
  const inventory = [
    { label: 'pipelineSystems', icon: AccountTree, value: counts.pipelineSystems },
    { label: 'pipelines', icon: Waves, value: counts.pipelines },
    { label: 'stations', icon: Business, value: counts.stations },
  ] as const;
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="sr-only">{heading ? <bdi>{heading}</bdi> : t('inventory')}</h2>

      <div className="inventory-grid">
        {inventory.map(({ label, icon: Icon, value }) => (
          <div className="panel summary-card" key={label}>
            <div className="inventory-card-heading"><span className="summary-label"><Icon fontSize="small" aria-hidden />{t(label)}</span>
              <strong>{number.format(value)}</strong></div>
            {label !== 'stations' && <dl className="station-counts product-counts">
              {counts.productCounts.filter(row=>row[label]>0).map(row=><div key={row.productId ?? 'unassigned'}>
                <dt><bdi>{(language==='ar'?row.nameAr:language==='fr'?row.nameFr:row.nameEn) || row.nameEn || row.nameFr || row.nameAr || t('assetNotRecorded')}</bdi></dt>
                <dd>{number.format(row[label])}</dd>
              </div>)}
            </dl>}
            {label === 'stations' && <dl className="station-counts">
              {(['pumpingStations', 'compressionStations'] as const).map(key =>
                <div key={key}><dt>{t(key)}</dt><dd>{counts[key] === undefined ? t('assetNotRecorded') : number.format(counts[key])}</dd></div>)}
            </dl>}
          </div>
        ))}
      </div>
    </section>
  );
}

export function Overview() {
  const { t, language } = useWorkspace();
  const number = new Intl.NumberFormat(language);
  const stations = demoAssets.filter(({ kind }) => kind === 'station').length;
  const terminals = demoAssets.filter(({ kind }) => kind === 'terminal');
  const pipelineIds = new Set(demoSystems.flatMap(({ pipelineIds }) => pipelineIds));
  return (
    <Page title={t('overview')} description={t('overviewIntro')} hideTitle>
      <div className="overview-rows">
        <InventoryRow t={t} language={language} counts={{
          pipelineSystems: demoSystems.length,
          pipelines: pipelineIds.size,
          stations,
          productCounts: (['naturalGas','liquid'] as const).map(product=>{
            const systems=uniqueById(scopes.filter(scope=>scope.product===product).flatMap(scope=>scope.pipelineSystems));
            return {productId:product,productCode:product,nameAr:language==='ar'?t(product):null,nameFr:language==='fr'?t(product):null,nameEn:language==='en'?t(product):null,
              pipelineSystems:systems.length,pipelines:new Set(systems.flatMap(system=>system.pipelineIds)).size};
          }),
          inletTerminals: terminals.filter((terminal) => terminal.direction === 'inlet').length,
          outletTerminals: terminals.filter((terminal) => terminal.direction === 'outlet').length,
        }} />

        <section className="panel volume-row" aria-labelledby="overview-volume">
          <header className="panel-heading">
            <h2 id="overview-volume">{t('transportedVolume')}</h2>
          </header>
          <dl className="volume-list">
            {[...demoVolumes].map(([key, { product, amount, unit }]) => (
              <div key={key}>
                <dt>{t(product)}</dt>
                <dd><bdi>{number.format(amount)} <span>{unit}</span></bdi></dd>
              </div>
            ))}
          </dl>
          {[...demoVolumes.values()].some(({ unit }) => unit === 'Sm³') && <p className="volume-note">{t('standardVolume')}</p>}
        </section>

        <section aria-labelledby="overview-assigned">
          <h2 id="overview-assigned">{t('assignments')}</h2>
          <div className="assignment-grid">
            <div className="panel summary-card">
              <span className="summary-label"><NotificationsActive fontSize="small" aria-hidden />{t('alarms')}</span>
              <strong>{number.format(demoAlarms.length)}</strong>
            </div>
            <Link className="panel summary-card" to="/work">
              <span className="summary-label"><Assignment fontSize="small" aria-hidden />{t('tasks')}</span>
              <strong>{number.format(demoTasks.length)}</strong>
            </Link>
          </div>
        </section>
      </div>
    </Page>
  );
}

function AssetTable({ assets, t, onSelect }: { assets: readonly Asset[]; t: Translate; onSelect?: (asset: Asset) => void }) {
  return (
    <div className="table-scroll">
      <table>
        <thead><tr><th scope="col">{t('asset')}</th><th scope="col">{t('reference')}</th><th scope="col">{t('kind')}</th><th scope="col">{t('revision')}</th></tr></thead>
        <tbody>
          {assets.map((asset) => (
            <tr key={asset.id}>
              <th scope="row">
                {onSelect
                  ? <button className="table-link" type="button" onClick={() => onSelect(asset)} aria-haspopup="dialog">{asset.name}</button>
                  : <Link className="table-link" to={`/network/assets/${asset.id}`}>{asset.name}</Link>}
              </th>
              <td>{asset.id}</td><td>{t(asset.kind)}</td><td>{asset.revision}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {assets.length === 0 && <p className="empty" role="status">{t('nothing')}</p>}
    </div>
  );
}

export function Network({ assetsOnly = false, mapDemo = false }: { assetsOnly?: boolean; mapDemo?: boolean }) {
  const { t } = useWorkspace();
  const [selected, setSelected] = useState<Asset>();
  return (
    <Page title={t(mapDemo ? 'navMap' : assetsOnly ? 'table' : 'network')}
      description={t(mapDemo ? 'navDemoMapHint' : assetsOnly ? 'assetListIntro' : 'networkIntro')} wide={!assetsOnly}>
      <div className="scope-actions">
        {mapDemo && <Link to="/network">{t('topology')}</Link>}
        {!assetsOnly && <Link to="/network/assets">{t('table')}</Link>}
        <Link to="/engineering">{t('engineering')}</Link>
      </div>
      {!assetsOnly && scopes.map(scope => <Topology key={scope.id} scope={scope} onSelect={setSelected} t={t} />)}
      <AssetSearch t={t} onSelect={setSelected} showHeading={!assetsOnly} />
      {selected && <Inspector asset={selected} onClose={() => setSelected(undefined)} t={t} />}
    </Page>
  );
}

// Demo register projections use only existing fixtures; they are not API records.
export function DemoNetworkRegister({ kind }: { kind: 'systems' | 'pipelines' | 'facilities' | 'equipment' }) {
  const { t } = useWorkspace();
  const [query,setQuery] = useSearchParams();
  const location=useLocation(), origin=location.pathname+location.search;
  const system=query.get('system')??'',term=query.get('search')??'',sort=query.get('sort')??'code,asc';
  const requestedSize=Number(query.get('size')??25), size=[10,25,50,100].includes(requestedSize)?requestedSize:25;
  const requestedPage=Number(query.get('page')??0), page=Number.isSafeInteger(requestedPage)&&requestedPage>=0?requestedPage:0;
  const update=(key:string,value:string)=>{const next=new URLSearchParams(query); if(value)next.set(key,value);else next.delete(key);if(key!=='page')next.delete('page');setQuery(next);};
  const heading=kind==='systems'?'navPipelineSystems':kind==='pipelines'?'navPipelines':kind==='facilities'?'navFacilities':'navEquipment';
  const systems=demoSystems.filter(row=>!system||row.id===system);
  const rows=kind==='systems'?demoSystems.map(row=>({id:row.id,name:row.id,context:''})):
    kind==='pipelines'?systems.flatMap(row=>row.pipelineIds.map(id=>({id,name:id,context:row.id}))):
    kind==='facilities'?demoAssets.filter(asset=>asset.kind!=='junction').map(row=>({id:row.id,name:row.name,context:t(row.kind)})):
    demoEquipment.map(row=>({id:row.id,name:row.name,context:row.facilityId}));
  const filtered=rows.filter(row=>[row.id,row.name,row.context].some(value=>value.toLocaleLowerCase().includes(term.toLocaleLowerCase())))
    .sort((left,right)=>(sort.endsWith(',desc')?-1:1)*(sort.startsWith('name,')?left.name.localeCompare(right.name):left.id.localeCompare(right.id)));
  const shown=filtered.slice(page*size,(page+1)*size);
  const base=kind==='systems'?'/network/pipeline-systems':kind==='pipelines'?'/network/pipelines':kind==='facilities'?'/network/assets':'/network/equipment';
  return <Page title={t(heading)} description={t('demo')}>
    <div className="scope-actions"><Link to="/network">{t('topology')}</Link><Link to="/network/assets">{t('table')}</Link><Link to="/engineering">{t('engineering')}</Link></div>
    <div className="panel register-toolbar"><label>{t('orgSearch')}<input type="search" maxLength={160} value={term} onChange={e=>update('search',e.target.value)}/></label>
      {kind==='pipelines'&&<label>{t('systemScope')}<select value={system} onChange={e=>update('system',e.target.value)}><option value="">—</option>{demoSystems.map(row=><option key={row.id} value={row.id}>{row.id}</option>)}</select></label>}
      <label>{t('registerPageSize')}<select value={size} onChange={e=>update('size',e.target.value)}>{[10,25,50,100].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
    </div>
    {kind==='systems'?<ul className="panel workspace-resource-list">{shown.map(row=><li key={row.id}><Link to={base+'/'+encodeURIComponent(row.id)} state={{registerOrigin:origin}}>{row.id}</Link>
      <Link to={'/network/pipelines?'+new URLSearchParams({system:row.id})}>{t('navPipelines')}</Link></li>)}</ul>:
      <div className="panel table-scroll"><table><thead><tr><th scope="col"><button onClick={()=>update('sort',sort==='code,asc'?'code,desc':'code,asc')}>{t('netCode')}</button></th><th scope="col"><button onClick={()=>update('sort',sort==='name,asc'?'name,desc':'name,asc')}>{t('netName')}</button></th><th scope="col">{kind==='pipelines'?t('systemScope'):kind==='facilities'?t('kind'):t('asset')}</th></tr></thead>
      <tbody>{shown.map(row=><tr key={row.id}><th scope="row"><Link to={base+'/'+encodeURIComponent(row.id)} state={{registerOrigin:origin}}>{row.id}</Link></th><td>{row.name}</td><td>{row.context}</td></tr>)}</tbody></table></div>}
    {!shown.length&&<p role="status">{t('orgEmpty')}</p>}
    <div className="register-pagination"><span>{filtered.length} {t('registerResults')}</span><button type="button" disabled={page===0} onClick={()=>update('page',String(page-1))}>{t('facPreviousPage')}</button><button type="button" disabled={(page+1)*size>=filtered.length} onClick={()=>update('page',String(page+1))}>{t('orgNext')}</button></div>
  </Page>;
}

export function DemoRegisterDetail({kind}:{kind:'systems'|'pipelines'|'equipment'}) {
  const {id,pipelineId}=useParams(), {t}=useWorkspace(), location=useLocation();
  const system=kind==='systems'?demoSystems.find(row=>row.id===id):kind==='pipelines'?demoSystems.find(row=>row.pipelineIds.some(value=>value===pipelineId)):undefined;
  const equipment=kind==='equipment'?demoEquipment.find(row=>row.id===id):undefined;
  if(!system&&!equipment)return <Missing/>;
  const base=kind==='systems'?'/network/pipeline-systems':kind==='pipelines'?'/network/pipelines':'/network/equipment';
  const requested=location.state?.registerOrigin;
  const back=typeof requested==='string'&&(requested===base||requested.startsWith(base+'?'))?requested:base;
  const title=equipment?.name??(kind==='systems'?system?.id:pipelineId)??'';
  return <Page title={title} description={t('demo')}><section className="panel asset-detail">
    <dl className="record-fields"><div><dt>{t('netCode')}</dt><dd>{equipment?.code??title}</dd></div>
      {system&&kind==='pipelines'&&<div><dt>{t('systemScope')}</dt><dd>{system.id}</dd></div>}
      {equipment&&<div><dt>{t('asset')}</dt><dd><Link to={'/network/assets/'+encodeURIComponent(equipment.facilityId)}>{equipment.facilityId}</Link></dd></div>}</dl>
    {system&&kind==='systems'&&<ul>{system.pipelineIds.map(value=><li key={value}><Link to={'/network/pipelines/'+encodeURIComponent(value)}>{value}</Link></li>)}</ul>}
    <Link to={back}>{t('orgBackToRecords')}</Link>
  </section></Page>;
}

function AssetSearch({ t, onSelect, showHeading }: {
  t: Translate;
  onSelect: (asset: Asset) => void;
  showHeading: boolean;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const assets = demoAssets.filter((asset) =>
    [asset.name, asset.id, t(asset.kind)].some((text) => text.toLowerCase().includes(term)),
  );

  return (
    <section className="panel table-panel">
      <header className="panel-heading">
        {showHeading && <h2>{t('table')}</h2>}
        <label className="search">
          <Search fontSize="small" aria-hidden="true" /><span className="sr-only">{t('search')}</span>
          <input type="search" placeholder={t('search')} value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
      </header>
      <AssetTable assets={assets} t={t} onSelect={onSelect} />
    </section>
  );
}

export function AssetRecord() {
  const { t } = useWorkspace();
  const { id } = useParams();
  const location=useLocation();
  const origin=location.state?.registerOrigin;
  const back=typeof origin==='string'&&(origin==='/network/facilities'||origin.startsWith('/network/facilities?'))?origin:'/network';
  const asset = demoAssets.find((item) => item.id === id);
  if (!asset) return <Missing />;
  return (
    <Page title={asset.name} description={t('detail')}>
      <section className="panel asset-detail"><AssetFields asset={asset} t={t} /><Link className="text-link" to={back}>{t('backNetwork')}</Link></section>
    </Page>
  );
}

export function Operations() {
  const { t, language } = useWorkspace();
  const formatter = new Intl.NumberFormat(language);
  return (
    <Page title={t('operations')} description={t('operationsIntro')}>
      <section className="panel table-scroll">
        <table>
          <thead><tr><th scope="col">{t('asset')}</th><th scope="col">{t('metric')}</th><th scope="col">{t('value')}</th><th scope="col">{t('observedAt')} (UTC)</th><th scope="col">{t('quality')}</th></tr></thead>
          <tbody>
            {scopes.flatMap(scope => scope.observations).map(({ assetId, metric, value, unit, time }) => (
              <tr key={`${assetId}:${metric}`}>
                <th scope="row">{demoAssets.find((asset) => asset.id === assetId)?.name ?? assetId}</th>
                <td>{t(metric)}</td><td><bdi>{formatter.format(value)} {unit}</bdi></td>
                <td><time dateTime={`2026-11-28T${time}:00Z`} dir="ltr">2026-11-28 {time}</time></td>
                <td>{t('good')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </Page>
  );
}

export function Engineering() {
  const { t } = useWorkspace();
  return (
    <Page title={t('engineering')} description={t('engineeringIntro')}>
      <section className="panel"><AssetTable assets={demoAssets} t={t} /></section>
    </Page>
  );
}

export function Work() {
  const { t } = useWorkspace();
  return (
    <Page title={t('work')} description={t('workIntro')}>
      <ul className="panel work-list">
        {demoTasks.map((item) => (
          <li key={item.id}><Link className="table-link" to={item.to}>{t(item.label)}</Link><span className="status-label">{t(item.status)}</span></li>
        ))}
      </ul>
    </Page>
  );
}

export function Updates() {
  const { t } = useWorkspace();
  return <Page title={t('notification')} description={t('noticeIntro')}><section className="panel"><ActivityItems t={t} /></section></Page>;
}

export function ScopeRegister() {
  const { t } = useWorkspace();
  return (
    <Page title={t('admin')} description={t('adminIntro')}>
      <section className="panel table-scroll">
        <table>
          <thead><tr><th scope="col">{t('scope')}</th><th scope="col">{t('product')}</th></tr></thead>
          <tbody>{scopes.map((scope) => <tr key={scope.id}><th scope="row">{scope.name}</th><td>{t(scope.product)}</td></tr>)}</tbody>
        </table>
      </section>
    </Page>
  );
}

export function ApiScopeRegister() {
  const { profile, readScopes, readCompanyScopes, t } = useWorkspace();
  const { items, error, systems, companies } = useOperatingScopes(profile, readScopes, readCompanyScopes);
  const loading = systems.loading || companies.loading;
  return (
    <div className="page">
      <header className="page-header"><h1>{t('scopeRegister')}</h1></header>
      {[systems, companies].filter(source => source.error).map(source => <div className="scope-actions"
        key={source === systems ? 'systems' : 'companies'}>
        <p role="alert">{source.error && t(source.error)}</p>
        <button type="button" className="secondary" onClick={source.retry}>{t('retryScopes')}</button>
      </div>)}
      {loading ? <p role="status">{t('scopeLoading')}</p> : !error && !items.length && <p role="status">{t('scopeEmpty')}</p>}
      {items.length > 0 && <section className="panel table-scroll">
        <table>
          <thead><tr><th scope="col">{t('scope')}</th><th scope="col">{t('scopeKind')}</th></tr></thead>
          <tbody>{items.map((item) => <tr key={item.scopeId}><th scope="row"><bdi>{item.label}</bdi></th>
            <td>{t(item.kind === 'company' ? 'companyScope' : 'systemScope')}</td></tr>)}</tbody>
        </table>
      </section>}
      <div className="scope-actions">
        {systems.nextAfterId !== null && !systems.error && <button type="button" className="secondary" disabled={systems.loading} onClick={systems.loadMore}>{t('loadMoreScopes')}</button>}
        {companies.nextAfterId !== null && !companies.error && <button type="button" className="secondary" disabled={companies.loading} onClick={companies.loadMore}>{t('loadMoreCompanies')}</button>}
        <button type="button" className="secondary" onClick={() => { systems.reload(); companies.reload(); }}>{t('reloadScopes')}</button>
        {error && <p>{t(systems.error && companies.error ? 'scopeKind' : systems.error ? 'systemScope' : 'companyScope')}</p>}
      </div>
    </div>
  );
}

export function Profile({ account }: { account?: AccountProfile }) {
  const { t } = useWorkspace();
  return (
    <div className="page">
      <header className="page-header"><h1>{t('profile')}</h1>{!account && <p>{t('demoIdentity')}</p>}</header>
      <section className="panel asset-detail">
        <dl className="record-fields"><div><dt>{t('username')}</dt><dd><bdi>{account?.username ?? demoOperator.username}</bdi></dd></div>{account?.email && <div><dt>{t('email')}</dt><dd><bdi>{account.email}</bdi></dd></div>}</dl>
      </section>
    </div>
  );
}

export function Missing() {
  const { t } = useWorkspace();
  return (
    <div className="page">
      <h1>{t('missing')}</h1><p>{t('missingHelp')}</p>
      <Link className="primary" to="/overview">{t('toOverview')}</Link>
    </div>
  );
}

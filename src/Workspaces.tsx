import AccountTree from '@mui/icons-material/AccountTree';
import Assignment from '@mui/icons-material/Assignment';
import Business from '@mui/icons-material/Business';
import CallMade from '@mui/icons-material/CallMade';
import EngineeringIcon from '@mui/icons-material/Engineering';
import Hub from '@mui/icons-material/Hub';
import Insights from '@mui/icons-material/Insights';
import Search from '@mui/icons-material/Search';
import Waves from '@mui/icons-material/Waves';
import { useState, type ReactNode } from 'react';
import { Link, useOutletContext, useParams } from 'react-router';

import { demoOperator, scopes, type Asset, type DemoScope } from './demo';
import { Dialog } from './Dialog';
import type { Translate } from './i18n';
import type { WorkspaceContext } from './Shell';

function useWorkspace() {
  return useOutletContext<WorkspaceContext>();
}

function Page({ title, description, children, wide = false }: {
  title: string;
  description: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const { scope, t } = useWorkspace();
  return (
    <div className={wide ? 'page page-wide' : 'page'}>
      <header className="page-header">
        <p className="page-context">{scope.name} <span aria-hidden="true">/</span> {t(scope.product)}</p>
        <h1>{title}</h1>
        <p>{description}</p>
      </header>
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

function Topology({ scope, onSelect, t, networkLink = false }: {
  scope: DemoScope;
  onSelect: (asset: Asset) => void;
  t: Translate;
  networkLink?: boolean;
}) {
  return (
    <section className="panel topology-panel" aria-label={t('topology')}>
      <header className="panel-heading">
        <div><h2>{t('topology')}</h2><p>{t('topologyNote')}</p></div>
        {networkLink && <Link className="text-link" to="/network">{t('openNetwork')}<CallMade fontSize="small" aria-hidden="true" /></Link>}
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

export function Overview() {
  const { scope, t } = useWorkspace();
  const [selected, setSelected] = useState<Asset>();
  const cards = [
    { label: 'assets', value: scope.assets.length, to: '/network', icon: AccountTree },
    { label: 'observations', value: scope.observations.length, to: '/operations', icon: Insights },
    { label: 'openTasks', value: scope.tasks.filter((item) => item.status === 'open').length, to: '/work', icon: Assignment },
  ] as const;

  return (
    <Page title={t('overview')} description={t('overviewIntro')}>
      <div className="summary-grid">
        {cards.map(({ label, value, to, icon: Icon }) => (
          <Link className="panel summary-card" key={label} to={to}>
            <span className="summary-label"><Icon fontSize="small" aria-hidden="true" />{t(label)}</span>
            <strong>{value}</strong><CallMade className="summary-arrow" fontSize="small" aria-hidden="true" />
          </Link>
        ))}
      </div>
      <div className="overview-grid">
        <Topology scope={scope} onSelect={setSelected} t={t} networkLink />
        <section className="panel activity-panel">
          <header className="panel-heading"><div><h2>{t('activity')}</h2><p>{t('activityNote')}</p></div></header>
          <ActivityItems t={t} />
          <Link className="text-link panel-link" to="/work">{t('openWork')}<CallMade fontSize="small" aria-hidden="true" /></Link>
        </section>
      </div>
      {selected && <Inspector asset={selected} onClose={() => setSelected(undefined)} t={t} />}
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

export function Network({ assetsOnly = false }: { assetsOnly?: boolean }) {
  const { scope, t } = useWorkspace();
  const [selected, setSelected] = useState<Asset>();
  return (
    <Page title={t(assetsOnly ? 'table' : 'network')}
      description={t(assetsOnly ? 'assetListIntro' : 'networkIntro')} wide={!assetsOnly}>
      {!assetsOnly && <Topology scope={scope} onSelect={setSelected} t={t} />}
      <AssetSearch scope={scope} t={t} onSelect={setSelected} showHeading={!assetsOnly} />
      {selected && <Inspector asset={selected} onClose={() => setSelected(undefined)} t={t} />}
    </Page>
  );
}

function AssetSearch({ scope, t, onSelect, showHeading }: {
  scope: DemoScope;
  t: Translate;
  onSelect: (asset: Asset) => void;
  showHeading: boolean;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const assets = scope.assets.filter((asset) =>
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
  const { scope, t } = useWorkspace();
  const { id } = useParams();
  const asset = scope.assets.find((item) => item.id === id);
  if (!asset) return <Missing />;
  return (
    <Page title={asset.name} description={t('detail')}>
      <section className="panel asset-detail"><AssetFields asset={asset} t={t} /><Link className="text-link" to="/network">{t('backNetwork')}</Link></section>
    </Page>
  );
}

export function Operations() {
  const { scope, t, language } = useWorkspace();
  const formatter = new Intl.NumberFormat(language);
  return (
    <Page title={t('operations')} description={t('operationsIntro')}>
      <section className="panel table-scroll">
        <table>
          <thead><tr><th scope="col">{t('asset')}</th><th scope="col">{t('metric')}</th><th scope="col">{t('value')}</th><th scope="col">{t('observedAt')} (UTC)</th><th scope="col">{t('quality')}</th></tr></thead>
          <tbody>
            {scope.observations.map(({ assetId, metric, value, unit, time }) => (
              <tr key={`${assetId}:${metric}`}>
                <th scope="row">{scope.assets.find((asset) => asset.id === assetId)?.name ?? assetId}</th>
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
  const { scope, t } = useWorkspace();
  return (
    <Page title={t('engineering')} description={t('engineeringIntro')}>
      <section className="panel"><AssetTable assets={scope.assets} t={t} /></section>
    </Page>
  );
}

export function Work() {
  const { scope, t } = useWorkspace();
  return (
    <Page title={t('work')} description={t('workIntro')}>
      <ul className="panel work-list">
        {scope.tasks.map((item) => (
          <li key={item.label}><Link className="table-link" to={item.to}>{t(item.label)}</Link><span className="status-label">{t(item.status)}</span></li>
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

export function Profile() {
  const { t } = useWorkspace();
  return (
    <div className="page">
      <header className="page-header"><h1>{t('profile')}</h1><p>{t('demoIdentity')}</p></header>
      <section className="panel asset-detail">
        <dl className="record-fields"><div><dt>{t('username')}</dt><dd><bdi>{demoOperator.username}</bdi></dd></div></dl>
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

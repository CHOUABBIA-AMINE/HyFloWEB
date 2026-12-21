import { Link } from 'react-router';
export function WorkspaceTabs({ label, tabs, disabledLabel, guard }: {
  label: string; tabs: { label: string; to: string; active: boolean; state?: unknown }[];
  disabledLabel?: string; guard?: () => boolean;
}) {
  return <nav className="asset-tabs" aria-label={label}>
    {tabs.map(tab => <Link key={tab.to} to={tab.to} state={tab.state} aria-current={tab.active ? 'page' : undefined}
      onClick={event => { if (guard && !guard()) event.preventDefault(); }}>{tab.label}</Link>)}
    {disabledLabel && <button type="button" disabled>{disabledLabel}</button>}
  </nav>;
}

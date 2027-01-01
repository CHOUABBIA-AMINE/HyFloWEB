import type { ReactNode } from 'react';
export function WorkspaceLayout({ title, children, mapFirst = false, hideTitle = false }: { title: string; children: ReactNode; mapFirst?: boolean; hideTitle?: boolean }) {
  return <div className={mapFirst ? 'page page-wide network-map-page' : 'page'}>
    {hideTitle ? <h1 className="sr-only">{title}</h1> : <header className="page-header"><h1>{title}</h1></header>}
    {children}
  </div>;
}

import type { ReactNode } from 'react';
export function WorkspaceLayout({ title, children, mapFirst = false }: { title: string; children: ReactNode; mapFirst?: boolean }) {
  return <div className={mapFirst ? 'page page-wide network-map-page' : 'page'}>
    <header className="page-header"><h1>{title}</h1></header>
    {children}
  </div>;
}

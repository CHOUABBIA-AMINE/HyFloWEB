import type { ReactNode } from 'react';
import type { Message, Translate } from '../../shared/i18n/i18n';
export type RegisterColumn<T> = { key: string; label: Message; value: (row: T) => ReactNode; sort?: string };
export function RegisterTable<T extends { id: string }>({ rows, columns, sort, changeSort, destination, t }: {
  rows: T[]; columns: readonly RegisterColumn<T>[]; sort: string; changeSort: (sort: string) => void;
  destination: (row: T) => ReactNode; t: Translate;
}) {
  return <div className="register-scroll"><table className="register-table">
    <thead><tr>{columns.map(column => {
      const direction = sort === column.sort + ',asc' ? 'ascending' : sort === column.sort + ',desc' ? 'descending' : undefined;
      return <th key={column.key} scope="col" aria-sort={column.sort ? direction ?? 'none' : undefined}>{column.sort
        ? <button type="button" onClick={() => changeSort(column.sort + (direction === 'ascending' ? ',desc' : ',asc'))}>{t(column.label)}{direction === 'ascending' ? ' ↑' : direction === 'descending' ? ' ↓' : ''}</button> : t(column.label)}</th>;
    })}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.id} onClick={event=>{if(event.target instanceof Element&&!event.target.closest("a,button,input,select"))event.currentTarget.querySelector<HTMLAnchorElement>("a")?.click();}}>{columns.map((column, index) => index === 0
      ? <th key={column.key} scope="row">{destination(row)}</th>
      : <td key={column.key}><bdi>{column.value(row) ?? '—'}</bdi></td>)}</tr>)}</tbody>
  </table></div>;
}

import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import UnfoldMoreIcon from '@mui/icons-material/UnfoldMore';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { engineeringDisplay } from '../../shared/presentation/engineeringDisplay';
import type { Language, Message, Translate } from '../../shared/i18n/i18n';
export type RegisterColumn<T> = { key: string; label: Message; value: (row: T) => ReactNode; sort?: string };
export function RegisterTable<T extends { id: string }>({ rows, columns, sort, changeSort, destination, t, language }: {
  rows: T[]; columns: readonly RegisterColumn<T>[]; sort: string; changeSort: (sort: string) => void;
  destination: (row: T) => ReactNode; t: Translate; language: Language;
}) {
  const top = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), table = useRef<HTMLTableElement>(null);
  const [width, setWidth] = useState(0), [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const viewport = body.current, content = table.current;
    if (!viewport || !content) return;
    const measure = () => { setWidth(viewport.scrollWidth); setOverflow(viewport.scrollWidth > viewport.clientWidth); };
    const observer = new ResizeObserver(measure);
    observer.observe(viewport); observer.observe(content); measure();
    return () => observer.disconnect();
  }, [rows, columns]);
  useLayoutEffect(() => { if (top.current && body.current) top.current.scrollLeft = body.current.scrollLeft; }, [width, overflow]);
  const display = (column: RegisterColumn<T>, row: T) => {
    const value = column.value(row);
    return column.key === 'lengthKm' && typeof value === 'string' ? engineeringDisplay(value, language, t) : value;
  };
  return <><div className="register-scroll-top" ref={top} role="region" aria-label={t('registerResults')} hidden={!overflow} tabIndex={overflow ? 0 : -1} onScroll={event => { if (body.current && body.current.scrollLeft !== event.currentTarget.scrollLeft) body.current.scrollLeft = event.currentTarget.scrollLeft; }}><div style={{ width, height: 1 }} /></div>
    <div className="register-scroll" ref={body} onScroll={event => { if (top.current && top.current.scrollLeft !== event.currentTarget.scrollLeft) top.current.scrollLeft = event.currentTarget.scrollLeft; }}><table className="register-table" ref={table}>
    <thead><tr>{columns.map(column => {
      const direction = sort === column.sort + ',asc' ? 'ascending' : sort === column.sort + ',desc' ? 'descending' : undefined;
      return <th className={column.key === 'lengthKm' || column.key === 'id' ? 'register-numeric' : undefined} key={column.key} scope="col" aria-sort={column.sort ? direction ?? 'none' : undefined}>{column.sort
        ? <button className="register-sort" aria-label={t(column.label)} type="button" onClick={() => changeSort(column.sort + (direction === 'ascending' ? ',desc' : ',asc'))}>{t(column.label)}{direction === 'ascending' ? <ArrowUpwardIcon aria-hidden="true" fontSize="inherit" /> : direction === 'descending' ? <ArrowDownwardIcon aria-hidden="true" fontSize="inherit" /> : <UnfoldMoreIcon aria-hidden="true" fontSize="inherit" />}</button> : t(column.label)}</th>;
    })}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.id} onClick={event=>{if(event.target instanceof Element&&!event.target.closest("a,button,input,select"))event.currentTarget.querySelector<HTMLAnchorElement>("a")?.click();}}>{columns.map((column, index) => index === 0
      ? <th key={column.key} scope="row">{destination(row)}</th>
      : <td data-column={column.key} className={column.key === 'lengthKm' || column.key === 'id' ? 'register-numeric' : undefined} key={column.key}><bdi>{display(column, row) ?? '—'}</bdi></td>)}</tr>)}</tbody>
  </table></div></>;
}

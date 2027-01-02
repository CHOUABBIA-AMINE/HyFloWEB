import { useState } from 'react';
import type { Translate } from '../../shared/i18n/i18n';

export type PageSizeControl = { size: number; resize: (size: number) => void };
export function usePageSize(initial = 100) {
  const [size, resize] = useState(initial);
  return { size, resize, initial };
}
export function sizedPath(path: string, size: number, initial?: number, parameter?: string): string;
export function sizedPath(path: string | undefined, size: number, initial?: number, parameter?: string): string | undefined;
export function sizedPath(path: string | undefined, size: number, initial = 100, parameter = 'limit') {
  if (!path || size === initial) return path;
  const [base, query = ''] = path.split('?');
  const params = new URLSearchParams(query);
  params.set(parameter, String(size));
  return base + '?' + params.toString();
}
export function PageSizeSelector({ size, resize, t, disabled = false }: PageSizeControl & { t: Translate; disabled?: boolean }) {
  return <label className="register-page-size"><select aria-label={t('registerPageSize')} title={t('registerPageSize')} value={size} disabled={disabled}
    onChange={event => resize(Number(event.target.value))}>{[10, 25, 50, 100].map(n => <option key={n} value={n}>{n}</option>)}</select></label>;
}

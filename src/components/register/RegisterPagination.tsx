import type { Translate } from '../../shared/i18n/i18n';
import type { RegisterPage } from '../../shared/presentation/registerPage';
export function RegisterPagination({ page, t, move, resize }: { page: RegisterPage<unknown>; t: Translate; move: (n: number) => void; resize: (n: number) => void }) {
  return <div className="register-pagination">
    <span><bdi>{page.totalElements}</bdi> {t('registerResults')}</span>
    <label>{t('registerPageSize')} <select value={page.size} onChange={event => resize(Number(event.target.value))}>{[10,25,50,100].map(size => <option key={size} value={size}>{size}</option>)}</select></label>
    <button type="button" disabled={page.first} onClick={() => move(Math.max(0, Math.min(page.page - 1, page.totalPages - 1)))}>{t('facPreviousPage')}</button>
    <span><bdi>{page.totalPages === 0 ? 0 : Math.min(page.page + 1, page.totalPages)} / {page.totalPages}</bdi></span>
    <button type="button" disabled={page.last} onClick={() => move(page.page + 1)}>{t('orgNext')}</button>
  </div>;
}

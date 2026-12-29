import FirstPageIcon from '@mui/icons-material/FirstPage';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import type { Translate } from '../../shared/i18n/i18n';
import type { RegisterPage } from '../../shared/presentation/registerPage';
export function RegisterPagination({ page, t, move, resize }: { page: RegisterPage<unknown>; t: Translate; move: (n: number) => void; resize: (n: number) => void }) {
  return <div className="register-pagination">
    <span><bdi>{page.totalElements}</bdi> {t('registerResults')}</span>
    <label><select aria-label={t('registerPageSize')} title={t('registerPageSize')} value={page.size} onChange={event => resize(Number(event.target.value))}>{[10,25,50,100].map(size => <option key={size} value={size}>{size}</option>)}</select></label>
    <button className="register-icon-action" type="button" aria-label={t('orgFirst')} title={t('orgFirst')} disabled={page.first} onClick={() => move(0)}><FirstPageIcon fontSize="small" /></button>
    <button className="register-icon-action" type="button" aria-label={t('facPreviousPage')} title={t('facPreviousPage')} disabled={page.first} onClick={() => move(Math.max(0, Math.min(page.page - 1, page.totalPages - 1)))}><ChevronLeftIcon fontSize="small" /></button>
    <span><bdi>{page.totalPages === 0 ? 0 : Math.min(page.page + 1, page.totalPages)} / {page.totalPages}</bdi></span>
    <button className="register-icon-action" type="button" aria-label={t('orgNext')} title={t('orgNext')} disabled={page.last} onClick={() => move(page.page + 1)}><ChevronRightIcon fontSize="small" /></button>
  </div>;
}

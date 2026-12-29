import type { Translate, Message } from '../../shared/i18n/i18n';
export function RegisterFeedback({ t, loading, failure, empty, retry }: { t: Translate; loading: boolean; failure?: Message; empty?: boolean; retry: () => void }) {
  if (failure) return <div className="register-feedback"><p role="alert">{t(failure)}</p><button type="button" onClick={retry}>{t('retry')}</button></div>;
  if (loading) return <p role="status">{t('workspaceReadLoading')}</p>;
  return empty ? <p role="status">{t('orgEmpty')}</p> : null;
}

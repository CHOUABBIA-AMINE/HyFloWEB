import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlined from '@mui/icons-material/VisibilityOffOutlined';
import { useState, type FormEvent } from 'react';

import { demoOperator } from '../../demo/demo';
import type { Language, Message, Translate } from '../../shared/i18n/i18n';
import { Brand, LanguagePicker } from '../../shell/Shell';

export function LoginPage({ language, onLanguage, onSignIn, demoMode, closing, notice, t }: {
  language: Language;
  onLanguage: (language: Language) => void;
  onSignIn: (username: string, password: string) => Promise<Message | undefined>;
  demoMode: boolean;
  closing: boolean;
  notice?: Message;
  t: Translate;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<Message>();
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || closing) return;
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError(undefined);
    try {
      setError(await onSignIn(String(data.get('username')), String(data.get('password'))));
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="entry">
      <div className="entry-toolbar"><Brand /><LanguagePicker language={language} onChange={onLanguage} t={t} /></div>
      <section className="entry-panel" aria-labelledby="login-title">
        {demoMode && <span className="demo-label">{t('demo')}</span>}
        <h1 id="login-title">{t('login')}</h1>
        {demoMode && <p>{t('demoIntro')}</p>}
        {notice && <p role="status">{t(notice)}</p>}
        <form onSubmit={submit} onChange={() => setError(undefined)}>
          <label htmlFor="username">{t('username')}</label>
          <input id="username" name="username" autoComplete={demoMode ? "off" : "username"} disabled={pending || closing} autoCapitalize="none" spellCheck={false} required dir="ltr" />
          <label htmlFor="password">{t('password')}</label>
          <div className="password-field">
            <input id="password" name="password" type={showPassword ? 'text' : 'password'} autoComplete={demoMode ? "off" : "current-password"} disabled={pending || closing} required dir="ltr" />
            <button className="icon-button" type="button" aria-label={t(showPassword ? 'hidePassword' : 'showPassword')} onClick={() => setShowPassword(!showPassword)}>
              {showPassword ? <VisibilityOffOutlined /> : <VisibilityOutlined />}
            </button>
          </div>
          {error && <p role="alert" className="login-error">{t(error)}</p>}
          <button className="primary" type="submit" disabled={pending || closing}>{t(pending ? 'signingIn' : 'signIn')}</button>
        </form>
        {demoMode && <p className="entry-hint">{t('demoCredentials')} <bdi>{demoOperator.username} / {demoOperator.password}</bdi></p>}
      </section>
    </main>
  );
}

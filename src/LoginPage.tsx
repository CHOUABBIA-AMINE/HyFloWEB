import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlined from '@mui/icons-material/VisibilityOffOutlined';
import { useState, type FormEvent } from 'react';

import { demoOperator } from './demo';
import type { Language, Translate } from './i18n';
import { Brand, LanguagePicker } from './Shell';

export function LoginPage({ language, onLanguage, onSignIn, t }: {
  language: Language;
  onLanguage: (language: Language) => void;
  onSignIn: () => void;
  t: Translate;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const [invalid, setInvalid] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (data.get('username') === demoOperator.username && data.get('password') === demoOperator.password) {
      onSignIn();
    } else {
      setInvalid(true);
    }
  }

  return (
    <main className="entry">
      <div className="entry-toolbar"><Brand /><LanguagePicker language={language} onChange={onLanguage} t={t} /></div>
      <section className="entry-panel" aria-labelledby="login-title">
        <span className="demo-label">{t('demo')}</span>
        <h1 id="login-title">{t('login')}</h1>
        <p>{t('demoIntro')}</p>
        <form onSubmit={submit} onChange={() => setInvalid(false)}>
          <label htmlFor="username">{t('username')}</label>
          <input id="username" name="username" autoComplete="off" autoCapitalize="none" spellCheck={false} required dir="ltr" />
          <label htmlFor="password">{t('password')}</label>
          <div className="password-field">
            <input id="password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="off" required dir="ltr" />
            <button className="icon-button" type="button" aria-label={t(showPassword ? 'hidePassword' : 'showPassword')} onClick={() => setShowPassword(!showPassword)}>
              {showPassword ? <VisibilityOffOutlined /> : <VisibilityOutlined />}
            </button>
          </div>
          {invalid && <p role="alert" className="login-error">{t('invalidLogin')}</p>}
          <button className="primary" type="submit">{t('signIn')}</button>
        </form>
        <p className="entry-hint">{t('demoCredentials')} <bdi>{demoOperator.username} / {demoOperator.password}</bdi></p>
      </section>
    </main>
  );
}

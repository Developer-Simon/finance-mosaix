import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { BookInfo } from '@mosaix/core';
import { ApiError, type Api } from '../api/client';
import { Logo } from '../shell/Logo';
import { errorText, t } from '../i18n';

type Props = {
  api: Api;
  book: BookInfo;
  /** Die übrigen Bücher, damit man den Sperrbildschirm ohne Passwort verlassen kann. */
  others: BookInfo[];
  onSwitch: (book: BookInfo) => void;
  onOpened: (book: BookInfo) => void;
};

export function UnlockScreen({ api, book, others, onSwitch, onOpened }: Props) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || password.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const opened = await api.openBook(book.id, password);
      onOpened(opened);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'wrong_password') {
        setError(t('unlock.wrong'));
        setPassword('');
        inputRef.current?.focus();
      } else {
        setError(errorText(err));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lockscreen on">
      <span className="lock-glow" aria-hidden="true" />
      <span className="lock-glow" aria-hidden="true" />
      <span className="lock-glow" aria-hidden="true" />
      <form className="lockcard" role="dialog" aria-label={t('unlock.title', { name: book.name })} onSubmit={submit}>
        <Logo />
        <h2>{t('unlock.title', { name: book.name })}</h2>
        <p className="hint">{t('unlock.text')}</p>
        <div className="field">
          <label htmlFor={inputId}>{t('books.password')}</label>
          <input
            id={inputId}
            ref={inputRef}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && <p role="alert" className="hint warn">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy || password.length === 0}>
          {t('unlock.open')}
        </button>
      </form>
      {others.length > 0 && (
        <nav className="lock-others" aria-label={t('unlock.other')}>
          <p className="hint">{t('unlock.other')}</p>
          {others.map((other) => (
            <button key={other.id} type="button" className="btn" onClick={() => onSwitch(other)}>
              {other.name}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}

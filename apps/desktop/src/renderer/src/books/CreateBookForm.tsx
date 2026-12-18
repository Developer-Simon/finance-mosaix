import { useId, useState, type FormEvent } from 'react';
import { ApiError, type Api } from '../api/client';
import type { BookInfo } from '@mosaix/core';
import { t } from '../i18n';
import { isValidPassword, passwordError } from './passwordRules';

type Props = {
  api: Api;
  onCreated: (book: BookInfo) => void;
};

export function CreateBookForm({ api, onCreated }: Props) {
  const ids = { name: useId(), encrypt: useId(), pw: useId(), repeat: useId() };
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [encrypt, setEncrypt] = useState(false);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = name.trim();
  const pwError = encrypt ? passwordError(password, repeat) : null;
  const valid = trimmed.length > 0 && (!encrypt || isValidPassword(password, repeat));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const book = await api.createBook(trimmed, encrypt ? password : null);
      onCreated(book);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'duplicate_book') setError(t('books.error.duplicate'));
      else setError(t('error.generic', { message: err instanceof Error ? err.message : '' }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="book-form" onSubmit={submit}>
      <div className="field">
        <label htmlFor={ids.name}>{t('books.name')}</label>
        <input
          id={ids.name}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => setNameTouched(true)}
          autoFocus
        />
        {nameTouched && trimmed.length === 0 && <p className="hint warn">{t('books.error.nameMissing')}</p>}
      </div>
      <label className="check" htmlFor={ids.encrypt}>
        <input
          id={ids.encrypt}
          type="checkbox"
          checked={encrypt}
          onChange={(e) => setEncrypt(e.target.checked)}
        />
        {t('books.encrypt')}
      </label>
      {encrypt && (
        <>
          <p className="hint warn">{t('books.passwordWarning')}</p>
          <div className="field">
            <label htmlFor={ids.pw}>{t('books.password')}</label>
            <input id={ids.pw} type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={ids.repeat}>{t('books.passwordRepeat')}</label>
            <input id={ids.repeat} type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          </div>
          {pwError && <p className="hint warn">{t(pwError)}</p>}
        </>
      )}
      {error && <p role="alert" className="hint warn">{error}</p>}
      <div className="actions">
        <button type="submit" className="btn primary" disabled={!valid || busy}>
          {t('books.create')}
        </button>
      </div>
    </form>
  );
}

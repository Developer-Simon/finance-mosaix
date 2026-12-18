import { useId, useState, type FormEvent } from 'react';
import type { BookInfo } from '@mosaix/core';
import type { Api } from '../api/client';
import { t } from '../i18n';
import { isValidPassword, passwordError } from './passwordRules';

type Props = {
  api: Api;
  book: BookInfo;
  onDone: () => void;
  onCancel: () => void;
};

export function PasswordDialog({ api, book, onDone, onCancel }: Props) {
  const ids = { pw: useId(), repeat: useId() };
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);

  const pwError = passwordError(password, repeat);
  const valid = isValidPassword(password, repeat);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    await api.setPassword(book.id, password);
    setBusy(false);
    onDone();
  }

  async function remove() {
    setBusy(true);
    await api.setPassword(book.id, null);
    setBusy(false);
    onDone();
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={book.encrypted ? t('password.change') : t('password.set')}>
        <h2>{book.encrypted ? t('password.change') : t('password.set')}</h2>
        {confirmRemove ? (
          <>
            <p className="hint warn">{t('password.removeConfirm')}</p>
            <div className="actions">
              <button type="button" className="btn" onClick={onCancel}>{t('common.cancel')}</button>
              <button type="button" className="btn primary" disabled={busy} onClick={remove}>
                {t('password.remove')}
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={save} className="book-form">
            <div className="field">
              <label htmlFor={ids.pw}>{t('books.password')}</label>
              <input id={ids.pw} type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor={ids.repeat}>{t('books.passwordRepeat')}</label>
              <input id={ids.repeat} type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
            </div>
            {pwError && <p className="hint warn">{t(pwError)}</p>}
            <div className="actions">
              {book.encrypted && (
                <button type="button" className="btn" onClick={() => setConfirmRemove(true)}>
                  {t('password.remove')}
                </button>
              )}
              <button type="button" className="btn" onClick={onCancel}>{t('common.cancel')}</button>
              <button type="submit" className="btn primary" disabled={!valid || busy}>{t('common.save')}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

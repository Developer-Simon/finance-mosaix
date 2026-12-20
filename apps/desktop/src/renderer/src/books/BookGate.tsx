import { useEffect, useState } from 'react';
import type { BookInfo } from '@mosaix/core';
import type { Api } from '../api/client';
import { AppShell } from '../shell/AppShell';
import { errorText, t, useLocale } from '../i18n';
import { Logo } from '../shell/Logo';
import { Modal } from '../ui/Modal';
import { Backdrop } from './Backdrop';
import { BookSwitcher } from './BookSwitcher';
import { CreateBookForm } from './CreateBookForm';
import { PasswordDialog } from './PasswordDialog';
import { UnlockScreen } from './UnlockScreen';

const LAST_BOOK_KEY = 'mosaix.lastBook';

type Props = {
  api: Api;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
};

type Phase =
  | { kind: 'loading' }
  | { kind: 'welcome' }
  | { kind: 'unlock'; book: BookInfo }
  | { kind: 'open'; book: BookInfo }
  | { kind: 'error'; message: string };

export function BookGate({ api, storage = window.localStorage }: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [books, setBooks] = useState<BookInfo[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);

  useLocale(); // re-render the whole tree below when the language changes

  const fail = (err: unknown) => setPhase({ kind: 'error', message: errorText(err) });

  function upsert(book: BookInfo) {
    setBooks((prev) => [...prev.filter((b) => b.id !== book.id), book]);
  }

  function show(book: BookInfo) {
    storage.setItem(LAST_BOOK_KEY, book.id);
    upsert(book);
    setPhase({ kind: 'open', book });
  }

  /** Opens a plain book, shows the unlock screen for a locked encrypted one. */
  async function enter(book: BookInfo) {
    try {
      if (book.open) show(book);
      else if (!book.encrypted) show(await api.openBook(book.id, null));
      else setPhase({ kind: 'unlock', book });
    } catch (err) {
      fail(err);
    }
  }

  async function reload(activeId: string) {
    const list = await api.listBooks();
    setBooks(list);
    const fresh = list.find((b) => b.id === activeId);
    if (fresh) setPhase({ kind: 'open', book: fresh });
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await api.listBooks();
        if (cancelled) return;
        setBooks(list);
        if (list.length === 0) {
          setPhase({ kind: 'welcome' });
          return;
        }
        const last = storage.getItem(LAST_BOOK_KEY);
        const target = list.find((b) => b.id === last) ?? list[0]!;
        await enter(target);
      } catch (err) {
        if (!cancelled) fail(err);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs once on mount: api and storage are stable for the app's lifetime.
  }, []);

  if (phase.kind === 'loading') return null;
  if (phase.kind === 'error') return <p role="alert" className="content">{phase.message}</p>;

  if (phase.kind === 'welcome') {
    return (
      <div className="lockscreen welcome">
        <Backdrop />
        <div className="lockcard">
          <Logo />
          <h2>{t('books.welcome.title')}</h2>
          <p className="hint">{t('books.welcome.text')}</p>
          <CreateBookForm api={api} onCreated={show} />
        </div>
      </div>
    );
  }

  if (phase.kind === 'unlock') {
    return (
      <UnlockScreen
        key={phase.book.id}
        api={api}
        book={phase.book}
        others={books.filter((b) => b.id !== phase.book.id)}
        onSwitch={(book) => void enter(book)}
        onOpened={show}
      />
    );
  }

  const active = phase.book;
  const lock = async () => {
    try {
      await api.closeBook(active.id);
      setPhase({ kind: 'unlock', book: { ...active, open: false } });
      setBooks((prev) => prev.map((b) => (b.id === active.id ? { ...b, open: false } : b)));
    } catch (err) {
      fail(err);
    }
  };

  return (
    <>
      <AppShell
        bookName={active.name}
        bookId={active.id}
        bookEncrypted={active.encrypted}
        api={api}
        bookSwitcher={
          <BookSwitcher
            books={books}
            active={active}
            onSwitch={(book) => book.id !== active.id && void enter(books.find((b) => b.id === book.id) ?? book)}
            onNew={() => setCreateOpen(true)}
            onPassword={() => setPasswordOpen(true)}
            onLock={() => void lock()}
          />
        }
      />
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} label={t('books.new')} className="book-dialog">
        <CreateBookForm
          api={api}
          onCreated={(book) => {
            setCreateOpen(false);
            show(book);
          }}
        />
        <div className="actions">
          <button type="button" className="btn" onClick={() => setCreateOpen(false)}>{t('common.cancel')}</button>
        </div>
      </Modal>
      <Modal open={passwordOpen} onClose={() => setPasswordOpen(false)} label={active.encrypted ? t('password.change') : t('password.set')} className="book-dialog">
        <PasswordDialog
          api={api}
          book={active}
          onCancel={() => setPasswordOpen(false)}
          onDone={() => {
            setPasswordOpen(false);
            void reload(active.id).catch(fail);
          }}
        />
      </Modal>
    </>
  );
}

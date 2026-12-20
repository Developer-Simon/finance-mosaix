import { useCallback, useRef, useState } from 'react';
import type { BookInfo } from '@mosaix/core';
import { t } from '../i18n';
import { Popover, useDismiss } from '../ui/Popover';

type Props = {
  books: BookInfo[];
  active: BookInfo;
  onSwitch: (book: BookInfo) => void;
  onNew: () => void;
  onPassword: () => void;
  onLock: () => void;
};

export function BookSwitcher({ books, active, onSwitch, onNew, onPassword, onLock }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const bookRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, ref, close);

  const pick = (fn: () => void) => () => {
    // Auslöser fokussieren, damit der Dialog ihn beim Schließen zurückbekommt.
    bookRef.current?.focus();
    setOpen(false);
    fn();
  };

  return (
    <div className="book-switcher" ref={ref}>
      <button ref={bookRef} type="button" className="book" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="mark" />
        {active.name}
        <span className="chev">▾</span>
      </button>
      <Popover open={open} className="popover" role="menu">
        {books.map((b) => (
          <button key={b.id} type="button" role="menuitem" className="menu-item" onClick={pick(() => onSwitch(b))}>
            <span className="tick">{b.id === active.id ? '✓' : ''}</span>
            {b.name}
            {b.encrypted && (
              <svg className="lock-icon" viewBox="0 0 16 16" aria-hidden="true">
                <rect x="3" y="7" width="10" height="7" rx="1.5" />
                <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            )}
          </button>
        ))}
        <div className="menu-sep" />
        <button type="button" role="menuitem" className="menu-item" onClick={pick(onNew)}>{t('books.new')}</button>
        <button type="button" role="menuitem" className="menu-item" onClick={pick(onPassword)}>{t('books.passwordMenu')}</button>
        {active.encrypted && (
          <button type="button" role="menuitem" className="menu-item" onClick={pick(onLock)}>{t('books.lock')}</button>
        )}
      </Popover>
    </div>
  );
}

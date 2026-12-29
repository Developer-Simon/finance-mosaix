import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import type { Api } from '../../src/renderer/src/api/client';
import { setLocale } from '../../src/renderer/src/i18n';
import { AppShell } from '../../src/renderer/src/shell/AppShell';

const api = {
  ledger: () => ({ categories: async () => [] }),
  reports: () => ({ overview: () => new Promise(() => {}), wealth: () => new Promise(() => {}), flow: () => new Promise(() => {}) }),
} as unknown as Api;
const monthOf = (locale: string, delta = 0) =>
  new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(new Date(new Date().getFullYear(), new Date().getMonth() + delta, 1));

test('the month label follows the interface language', () => {
  setLocale('en');
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={<button>Privat</button>} />);
  expect(screen.getByText(monthOf('en-US'))).toBeTruthy();
});

test('the month shortcut does nothing on screens without a month bar', async () => {
  const user = userEvent.setup();
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={<button>Privat</button>} />);
  await user.click(screen.getByRole('button', { name: 'Kategorien' }));
  fireEvent.keyDown(window, { key: 'PageDown', ctrlKey: true });
  await user.click(screen.getByRole('button', { name: 'Übersicht' }));
  expect(screen.getByText(monthOf('de-DE'))).toBeTruthy();
});

test('Alt+ArrowRight wechselt auf der Übersicht in den nächsten Monat', () => {
  setLocale('de');
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={<button>Privat</button>} />);
  fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true });
  expect(screen.getByText(monthOf('de-DE', 1))).toBeTruthy();
});

test('Alt+ArrowLeft in einem Textfeld wechselt den Monat nicht', () => {
  setLocale('de');
  render(
    <>
      <AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={<button>Privat</button>} />
      <input aria-label="Testfeld" />
    </>,
  );
  const input = screen.getByLabelText('Testfeld');
  input.focus();
  fireEvent.keyDown(input, { key: 'ArrowLeft', altKey: true });
  expect(screen.getByText(monthOf('de-DE'))).toBeTruthy();
});

test('der Monatshinweis zeigt auf dem Mac ⌥ statt Alt', () => {
  setLocale('de');
  const original = Object.getOwnPropertyDescriptor(globalThis.navigator, 'userAgent');
  Object.defineProperty(globalThis.navigator, 'userAgent', { value: 'Macintosh; Intel Mac OS X', configurable: true });
  try {
    render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={<button>Privat</button>} />);
    expect(screen.getByRole('button', { name: 'Vormonat' }).getAttribute('title')).toBe('Vormonat (⌥+←)');
    expect(screen.getByRole('button', { name: 'Nächster Monat' }).getAttribute('title')).toBe('Nächster Monat (⌥+→)');
  } finally {
    if (original) Object.defineProperty(globalThis.navigator, 'userAgent', original);
    else delete (globalThis.navigator as { userAgent?: string }).userAgent;
  }
});

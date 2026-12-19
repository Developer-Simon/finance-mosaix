import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import type { Api } from '../../src/renderer/src/api/client';
import { setLocale } from '../../src/renderer/src/i18n';
import { AppShell } from '../../src/renderer/src/shell/AppShell';

const api = {
  ledger: () => ({}),
  reports: () => ({ overview: () => new Promise(() => {}), flow: () => new Promise(() => {}) }),
} as unknown as Api;
const monthOf = (locale: string) => new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(new Date());

test('the month label follows the interface language', () => {
  setLocale('en');
  render(<AppShell bookName="Privat" bookId="privat" api={api} bookSwitcher={<button>Privat</button>} />);
  expect(screen.getByText(monthOf('en-US'))).toBeTruthy();
});

test('the month shortcut does nothing on screens without a month bar', async () => {
  const user = userEvent.setup();
  render(<AppShell bookName="Privat" bookId="privat" api={api} bookSwitcher={<button>Privat</button>} />);
  await user.click(screen.getByRole('button', { name: 'Kategorien' }));
  fireEvent.keyDown(window, { key: 'PageDown', ctrlKey: true });
  await user.click(screen.getByRole('button', { name: 'Übersicht' }));
  expect(screen.getByText(monthOf('de-DE'))).toBeTruthy();
});

import { act, render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { errorText, getLocale, setLocale } from '../../src/renderer/src/i18n';
import { ApiError, type Api } from '../../src/renderer/src/api/client';
import { AppShell } from '../../src/renderer/src/shell/AppShell';

const api = {
  ledger: () => ({ categories: async () => [] }),
  reports: () => ({ overview: () => new Promise(() => {}) }),
} as unknown as Api;

test('switches the whole shell between German and English', async () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={null} />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Übersicht');
  act(() => setLocale('en'));
  expect(getLocale()).toBe('en');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Overview');
  expect(screen.getByRole('button', { name: 'Transactions' })).toBeTruthy();
  expect(document.documentElement.lang).toBe('en');
  expect(localStorage.getItem('mosaix.locale')).toBe('en');
});

test('translates API errors by code and falls back to the generic text', () => {
  expect(errorText(new ApiError(401, 'wrong_password', 'The password is wrong.'))).toBe('Falsches Passwort');
  expect(errorText(new Error('boom'))).toBe('Etwas ist schiefgelaufen: boom');
});

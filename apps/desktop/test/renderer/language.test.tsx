import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { errorText, getLocale } from '../../src/renderer/src/i18n';
import { ApiError, type Api } from '../../src/renderer/src/api/client';
import { AppShell } from '../../src/renderer/src/shell/AppShell';

let previousBridge: typeof window.mosaix | undefined;
beforeEach(() => {
  previousBridge = window.mosaix;
});
afterEach(() => {
  window.mosaix = previousBridge as typeof window.mosaix;
});

const api = {
  ledger: () => ({ categories: async () => [] }),
  reports: () => ({ overview: () => new Promise(() => {}), wealth: () => new Promise(() => {}) }),
  // Die Einstellungen starten den Assistenten; der bleibt ohne Antworten.
  assistant: () => ({ view: () => new Promise(() => {}) }),
} as unknown as Api;

test('switches the whole shell between German and English in the settings', async () => {
  if (!window.mosaix) window.mosaix = {
    getSettings: async () => ({ theme: 'system', dataDir: '/x' }),
    setTheme: async () => {},
  } as unknown as typeof window.mosaix;
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={null} />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Übersicht');
  fireEvent.click(screen.getByRole('button', { name: 'Einstellungen' }));
  fireEvent.click(await screen.findByRole('button', { name: 'English' }));
  expect(getLocale()).toBe('en');
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Settings');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Overview');
  expect(screen.getByRole('button', { name: 'Overview' })).toBeTruthy();
  expect(document.documentElement.lang).toBe('en');
  expect(localStorage.getItem('mosaix.locale')).toBe('en');
});

test('translates API errors by code and falls back to the generic text', () => {
  expect(errorText(new ApiError(401, 'wrong_password', 'The password is wrong.'))).toBe('Falsches Passwort');
  expect(errorText(new Error('boom'))).toBe('Etwas ist schiefgelaufen: boom');
});

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import type { Api } from '../../src/renderer/src/api/client';
import { AppShell } from '../../src/renderer/src/shell/AppShell';

const api = {
  ledger: () => ({ categories: async () => [] }),
  reports: () => ({ overview: () => new Promise(() => {}), flow: () => new Promise(() => {}) }),
} as unknown as Api;

test('shows logo, book switcher and navigation in order', () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={<button>Privat</button>} />);
  expect(screen.getByRole('img', { name: 'finance mosaix' })).toBeTruthy();
  const labels = screen.getAllByRole('button', { name: /^(Übersicht|Buchungen|Verlauf|Geldfluss|Excel-Import|Excel erzeugen|Kategorien)$/ }).map((b) => b.textContent);
  expect(labels).toEqual(['Übersicht', 'Buchungen', 'Verlauf', 'Geldfluss', 'Excel-Import', 'Excel erzeugen', 'Kategorien']);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Übersicht');
});

test('switches screens immediately', async () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={null} />);
  await userEvent.click(screen.getByRole('button', { name: 'Geldfluss' }));
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Geldfluss');
  expect(screen.getByRole('button', { name: 'Geldfluss' }).getAttribute('aria-current')).toBe('page');
  expect(screen.queryByText('„Geldfluss“ folgt in einer der nächsten Etappen.')).toBeNull();
  expect(screen.getByRole('group', { name: 'Zeitraum' })).toBeTruthy();
});

test('Übersicht-Icon ist gefüllt', () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={null} />);
  const svg = screen.getByRole('button', { name: 'Übersicht' }).querySelector('svg');
  expect(svg?.getAttribute('fill')).toBe('currentColor');
});

test('Fuß zeigt Datenquelle und Schloss bei verschlüsseltem Buch', () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted api={api} bookSwitcher={null} />);
  expect(screen.getByText('Lokal · Privat')).toBeTruthy();
  expect(screen.getByTitle('Verschlüsselt')).toBeTruthy();
});

test('Fuß zeigt kein Schloss bei unverschlüsseltem Buch', () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={null} />);
  expect(screen.getByText('Lokal · Privat')).toBeTruthy();
  expect(screen.queryByTitle('Verschlüsselt')).toBeNull();
});

test('keinen DE/EN-Umschalter mehr in der Seitenleiste', () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={null} />);
  expect(screen.queryByRole('button', { name: 'EN' })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Sprache' })).toBeNull();
});

test('Zahnrad-Knopf hat das Label Einstellungen', () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={null} />);
  expect(screen.getByRole('button', { name: 'Einstellungen' })).toBeTruthy();
});

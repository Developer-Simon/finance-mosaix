import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { Api } from '../../src/renderer/src/api/client';
import { AppShell } from '../../src/renderer/src/shell/AppShell';
import { Modal } from '../../src/renderer/src/ui/Modal';
import { t } from '../../src/renderer/src/i18n';

const api = {
  ledger: () => ({ categories: async () => [] }),
  reports: () => ({ overview: () => new Promise(() => {}), flow: () => new Promise(() => {}) }),
} as unknown as Api;

test('shows logo, book switcher and navigation in order', () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={<button>Privat</button>} />);
  expect(screen.getByRole('img', { name: 'finance mosaix' })).toBeTruthy();
  const labels = screen.getAllByRole('button', { name: /^(Übersicht|Buchungen|Kontostände|Verlauf|Geldfluss|Import|Excel erzeugen|Kategorien)$/ }).map((b) => b.textContent);
  expect(labels).toEqual(['Übersicht', 'Buchungen', 'Kontostände', 'Verlauf', 'Geldfluss', 'Import', 'Excel erzeugen', 'Kategorien']);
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

test('the import screen has two tabs and keeps the state of each', async () => {
  const statements = {
    start: vi.fn(async () => ({ importId: 'imp-1' })),
    addFile: vi.fn(async (_id: string, file: File) => ({
      fileName: file.name,
      accepted: true,
      accounts: [{ iban: 'DE00', name: 'Girokonto', from: '2026-01-01', to: '2026-01-31', lines: 3 }],
      rejection: null,
    })),
    removeFile: vi.fn(async () => {}),
  };
  const importTabsApi = {
    ledger: () => ({ categories: async () => [], accounts: async () => [] }),
    reports: () => ({ overview: () => new Promise(() => {}), flow: () => new Promise(() => {}) }),
    imports: () => ({}),
    statements: vi.fn(() => statements),
  } as unknown as Api;
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={importTabsApi} bookSwitcher={null} />);
  await userEvent.click(screen.getByRole('button', { name: 'Import' }));

  const group = screen.getByRole('group', { name: t('import.tabs.label') });
  expect(within(group).getByRole('button', { name: 'Excel' }).getAttribute('aria-pressed')).toBe('true');
  // Die Kontoauszug-API entsteht erst beim ersten Öffnen des Reiters.
  expect(importTabsApi.statements).not.toHaveBeenCalled();

  await userEvent.click(within(group).getByRole('button', { name: 'Kontoauszüge' }));
  expect(importTabsApi.statements).toHaveBeenCalledTimes(1);
  const input = screen.getByLabelText(t('statements.choose'));
  await userEvent.upload(input, new File(['%PDF'], 'auszug.pdf', { type: 'application/pdf' }));
  expect(await screen.findByText('auszug.pdf')).toBeTruthy();

  await userEvent.click(within(group).getByRole('button', { name: 'Excel' }));
  expect(screen.getByText('auszug.pdf').closest('[hidden]')).not.toBeNull();

  await userEvent.click(within(group).getByRole('button', { name: 'Kontoauszüge' }));
  expect(screen.getByText('auszug.pdf').closest('[hidden]')).toBeNull();
  expect(importTabsApi.statements).toHaveBeenCalledTimes(1);
  expect(statements.start).toHaveBeenCalledTimes(1);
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
  expect(screen.getByRole('img', { name: 'Verschlüsselt' })).toBeTruthy();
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

test('ein Monatskürzel wirkt nicht bei Fokus in einem Dialog', () => {
  render(
    <AppShell
      bookName="Privat"
      bookId="privat"
      bookEncrypted={false}
      api={api}
      bookSwitcher={<Modal open onClose={() => {}} label="Testdialog"><button>Im Dialog</button></Modal>}
    />,
  );
  expect(fireEvent.keyDown(screen.getByRole('button', { name: 'Im Dialog' }), { key: 'ArrowLeft', altKey: true })).toBe(true);
});

test('Kürzel auf document.body wirken nicht, solange ein Dialog offen ist', () => {
  render(
    <AppShell
      bookName="Privat"
      bookId="privat"
      bookEncrypted={false}
      api={api}
      bookSwitcher={<Modal open onClose={() => {}} label="Testdialog"><button>Im Dialog</button></Modal>}
    />,
  );
  expect(fireEvent.keyDown(document.body, { key: 'ArrowLeft', altKey: true })).toBe(true);
});

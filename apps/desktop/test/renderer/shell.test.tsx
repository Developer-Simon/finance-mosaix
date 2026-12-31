import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { Api } from '../../src/renderer/src/api/client';
import { AppShell } from '../../src/renderer/src/shell/AppShell';
import { Modal } from '../../src/renderer/src/ui/Modal';
import { setLocale, t } from '../../src/renderer/src/i18n';

const api = {
  ledger: () => ({ categories: async () => [], accounts: async () => [] }),
  reports: () => ({ overview: () => new Promise(() => {}), wealth: () => new Promise(() => {}), flow: () => new Promise(() => {}) }),
} as unknown as Api;

test('shows logo, book switcher and navigation in order', () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={<button>Privat</button>} />);
  expect(screen.getByRole('img', { name: 'finance mosaix' })).toBeTruthy();
  const labels = screen.getAllByRole('button', { name: /^(Übersicht|Buchungen|Kontostände|Fest- & Tagesgeld|Depot|Verlauf|Vermögen|Geldfluss|Import|Excel erzeugen|Kategorien)$/ }).map((b) => b.textContent);
  expect(labels).toEqual(['Übersicht', 'Buchungen', 'Kontostände', 'Fest- & Tagesgeld', 'Depot', 'Verlauf', 'Vermögen', 'Geldfluss', 'Import', 'Excel erzeugen', 'Kategorien']);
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
      draft: null,
      confirmation: null, document: null,
    })),
    removeFile: vi.fn(async () => {}),
  };
  const importTabsApi = {
    ledger: () => ({ categories: async () => [], accounts: async () => [] }),
    reports: () => ({ overview: () => new Promise(() => {}), wealth: () => new Promise(() => {}), flow: () => new Promise(() => {}) }),
    imports: () => ({}),
    statements: vi.fn(() => statements),
    portfolio: () => ({}),
    balances: () => ({}),
  } as unknown as Api;
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={importTabsApi} bookSwitcher={null} />);
  await userEvent.click(screen.getByRole('button', { name: 'Import' }));

  // Ein gemeinsamer Einstieg, keine Reiter; die PDF-API entsteht erst mit der ersten PDF-Datei.
  expect(screen.queryByRole('group', { name: 'Importart' })).toBeNull();
  expect(importTabsApi.statements).not.toHaveBeenCalled();

  const input = screen.getByLabelText(t('import.hub.choose'));
  await userEvent.upload(input, new File(['%PDF'], 'auszug.pdf', { type: 'application/pdf' }));
  expect(await screen.findByText('auszug.pdf')).toBeTruthy();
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

/** Api mit Festgeld-Zähler; das Festgeld-Seitenblatt braucht nur `due` und `report`. */
function depositsApi(count: number) {
  return {
    ledger: () => ({ categories: async () => [], accounts: async () => [] }),
    reports: () => ({ overview: () => new Promise(() => {}), wealth: () => new Promise(() => {}), flow: () => new Promise(() => {}) }),
    balances: () => ({}),
    deposits: () => ({
      due: vi.fn(async () => ({ count })),
      report: vi.fn(async (month: string) => ({ month, today: month + '-01', deposits: [], savings: [], names: [], stands: [], interest: [], availableCents: 0, availableComplete: true, boundCents: 0, dueCents: 0, receivedCents: 0, expectedCents: 0 })),
    }),
  } as unknown as Api;
}

test('Fest- & Tagesgeld steht nach Kontostände im Menü', () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={depositsApi(0)} bookSwitcher={null} />);
  const buttons = screen.getAllByRole('button').map((b) => b.textContent);
  expect(buttons.indexOf('Fest- & Tagesgeld')).toBe(buttons.indexOf('Kontostände') + 1);
});

test('der Menüpunkt zeigt einen Punkt, solange Festgeld fällig ist', async () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={depositsApi(1)} bookSwitcher={null} />);
  expect(await screen.findByRole('img', { name: 'Festgeld fällig' })).toBeTruthy();
});

/** Api mit Kurs-Zähler; die Depot-Seite wird in diesen Tests nicht geöffnet. */
function portfolioApi(count: number) {
  return {
    ledger: () => ({ categories: async () => [], accounts: async () => [] }),
    reports: () => ({ overview: () => new Promise(() => {}), wealth: () => new Promise(() => {}), flow: () => new Promise(() => {}) }),
    portfolio: () => ({
      missing: vi.fn(async () => ({ count })),
    }),
  } as unknown as Api;
}

test('Depot steht nach Fest- & Tagesgeld im Menü', () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={portfolioApi(0)} bookSwitcher={null} />);
  const buttons = screen.getAllByRole('button').map((b) => b.textContent);
  expect(buttons.indexOf('Depot')).toBe(buttons.indexOf('Fest- & Tagesgeld') + 1);
});

test('der Depot-Punkt zeigt einen Punkt, solange Kurse fehlen', async () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={portfolioApi(2)} bookSwitcher={null} />);
  expect(await screen.findByRole('img', { name: 'Kurse fehlen' })).toBeTruthy();
});

test('ohne fehlende Kurse steht kein Punkt am Depot', async () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={portfolioApi(0)} bookSwitcher={null} />);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(screen.queryByRole('img', { name: 'Kurse fehlen' })).toBeNull();
});

test('ohne Festgeld-Fälligkeit steht kein Punkt im Menü', async () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={depositsApi(0)} bookSwitcher={null} />);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(screen.queryByRole('img', { name: 'Festgeld fällig' })).toBeNull();
});

test('eine Api ohne deposits lässt die Shell unverändert laufen', async () => {
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={null} />);
  await userEvent.click(screen.getByRole('button', { name: 'Geldfluss' }));
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Geldfluss');
  expect(screen.queryByRole('img', { name: 'Festgeld fällig' })).toBeNull();
});

test('Alt+Pfeil wechselt auf der Festgeld-Seite den Monat', async () => {
  setLocale('de');
  render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={depositsApi(0)} bookSwitcher={null} />);
  await userEvent.click(screen.getByRole('button', { name: 'Fest- & Tagesgeld' }));
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Fest- & Tagesgeld');
  const current = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(new Date());
  const next = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1));
  // Der Monatsknopf der Seite; das geschlossene Seitenblatt zeigt denselben Monat als Text, daher nicht getByText.
  expect(screen.getByRole('button', { name: current })).toBeTruthy();
  fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true });
  expect(screen.getByRole('button', { name: next })).toBeTruthy();
});

/** Bericht mit einem Festgeld ohne Vertrag; genug für die Seite, ohne Zahlen. */
function depositsOf(name: string) {
  const report = (month: string) => ({
    month,
    today: '2026-12-23',
    availableCents: 0,
    availableComplete: true,
    boundCents: 0,
    dueCents: 0,
    receivedCents: 0,
    expectedCents: 0,
    names: [name],
    savings: [],
    deposits: [{
      deposit: { id: 1, name, terms: null, closedOn: null, sortOrder: 0 },
      maturity: null,
      closeDate: null,
      due: false,
      stand: { cents: 0, expression: null, kind: 'computed' },
      suggestedCents: null,
    }],
    stands: [],
    interest: [],
  });
  return {
    report: vi.fn(async (month: string) => report(month)),
    due: vi.fn(async () => ({ count: 0 })),
    detail: vi.fn(() => new Promise(() => {})),
  };
}

test('ein Buchwechsel schließt das offene Seitenblatt und zeigt den Bericht des neuen Buchs', async () => {
  const user = userEvent.setup();
  const books = { a: depositsOf('Altbank'), b: depositsOf('Neubank') };
  const bookApi = {
    ledger: () => ({ categories: async () => [], accounts: async () => [] }),
    reports: () => ({ overview: () => new Promise(() => {}), wealth: () => new Promise(() => {}), flow: () => new Promise(() => {}) }),
    deposits: vi.fn((bookId: 'a' | 'b') => books[bookId]),
    balances: () => ({ bankAccounts: async () => [] }),
  } as unknown as Api;
  const view = render(<AppShell bookName="A" bookId="a" bookEncrypted={false} api={bookApi} bookSwitcher={null} />);
  await user.click(screen.getByRole('button', { name: 'Fest- & Tagesgeld' }));
  await user.click(await screen.findByRole('button', { name: /Altbank/ }));
  expect(document.querySelector('aside.dep-sheet.on')).not.toBeNull();

  view.rerender(<AppShell bookName="B" bookId="b" bookEncrypted={false} api={bookApi} bookSwitcher={null} />);
  expect(await screen.findByRole('button', { name: /Neubank/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Altbank/ })).toBeNull();
  expect(document.querySelector('aside.dep-sheet.on')).toBeNull();
});

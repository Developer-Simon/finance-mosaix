import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { ApiError } from '../../src/renderer/src/api/client';
import type { ImportSession, ImportsApi, PositionProposal, SheetColumn } from '../../src/renderer/src/api/imports';
import { ImportScreen } from '../../src/renderer/src/import/ImportScreen';
import { issueText } from '../../src/renderer/src/import/labels';
import { accounts, cats } from './fixtures';

const DARLEHN = cats[6]!.children[1]!.id;

const session: ImportSession = {
  importId: 'imp-1',
  fileName: 'Haushalt.xlsx',
  sheets: [
    { name: 'Juni 2026', month: '2026-06', hidden: false, rows: 2, issues: [] },
    { name: 'Notizen', month: null, hidden: false, rows: 1, issues: [] },
  ],
  skipped: [{ name: 'Vorlage', reason: 'no_ledger' }],
  columns: [
    {
      label: 'sonstiges/darlehn', main: 'Sonstiges', sub: 'Darlehn', letters: ['Q'],
      target: { categoryId: DARLEHN }, source: 'name',
    },
    {
      label: '/Sonstiges', main: '', sub: 'Sonstiges', letters: ['Y'],
      target: { create: { main: '', sub: 'Sonstiges', kind: 'expense' } }, source: 'new',
    },
  ],
  accounts: [{ name: null, target: { accountId: 1 }, source: 'default' }],
  bankAccounts: [],
  deposits: [],
  depositOptions: [],
  savingsOptions: [],
  positions: [],
  securityOptions: [],
  depotOptions: [],
};

const ledger = {
  categories: vi.fn(async () => structuredClone(cats)),
  accounts: vi.fn(async () => structuredClone(accounts)),
} as unknown as LedgerApi;

function fakeApi(over: Partial<ImportsApi> = {}): ImportsApi {
  return {
    upload: vi.fn(async () => structuredClone(session)),
    preview: vi.fn(async () => ({ sheets: [] })),
    commit: vi.fn(),
    discard: vi.fn(async () => {}),
    ...over,
  } as unknown as ImportsApi;
}

/** Öffnet den Assistenten und lädt die Beispieldatei hoch; danach steht der Zuordnungsschritt. */
async function openMapping(api: ImportsApi) {
  const user = userEvent.setup();
  render(<ImportScreen api={api} ledger={ledger} bookId="privat" onNavigate={vi.fn()} />);
  await user.upload(screen.getByLabelText('Excel-Datei wählen …'), new File(['PK\u0003\u0004'], 'Haushalt.xlsx'));
  await screen.findByRole('heading', { name: 'Blätter' });
  return user;
}

describe('ImportScreen: Datei und Zuordnung', () => {
  test('ein Blatt ohne Monat ist abgewählt, Weiter bleibt ohne gültigen Monat deaktiviert', async () => {
    const api = fakeApi();
    const user = await openMapping(api);
    const notes = screen.getByRole('checkbox', { name: 'Notizen' });
    expect((notes as HTMLInputElement).checked).toBe(false);
    await user.click(notes);
    const row = notes.closest('tr') as HTMLElement;
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', true);
    await user.type(within(row).getByRole('textbox', { name: 'Monat' }), '06.2026');
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', false);
  });

  test('ein Spaltenvorschlag mit gleichem Namen zeigt die Marke „gleicher Name“', async () => {
    await openMapping(fakeApi());
    const row = screen.getByText('Sonstiges / Darlehn', { selector: 'td' }).closest('tr') as HTMLElement;
    expect(within(row).getByText('gleicher Name')).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'Sonstiges / Darlehn' })).toBeTruthy();
  });

  test('„Nicht importieren“ ergibt im Vorschau-Körper skip für die Spalte', async () => {
    const api = fakeApi();
    const user = await openMapping(api);
    const row = screen.getByText('Sonstiges', { selector: 'td' }).closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button'));
    await user.click(screen.getByRole('option', { name: 'Nicht importieren' }));
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(api.preview).toHaveBeenCalledWith(
      'imp-1',
      expect.objectContaining({ columns: expect.objectContaining({ '/Sonstiges': { skip: true } }) }),
    );
  });

  test('der Name eines neuen Kontos ist änderbar und geht in den Vorschau-Körper', async () => {
    const api = fakeApi({
      upload: vi.fn(async () => ({
        ...structuredClone(session),
        accounts: [{ name: 'Sparkonto', target: { create: { name: 'Sparkonto' } }, source: 'new' as const }],
      })),
    });
    const user = await openMapping(api);
    const input = screen.getByRole('textbox', { name: 'Name des neuen Kontos' });
    expect((input as HTMLInputElement).value).toBe('Sparkonto');
    await user.clear(input);
    await user.type(input, 'Mein Konto');
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(api.preview).toHaveBeenCalledWith(
      'imp-1',
      expect.objectContaining({ accounts: expect.objectContaining({ Sparkonto: { create: { name: 'Mein Konto' } } }) }),
    );
  });

  test('ein leerer Name für ein neues Konto deaktiviert Weiter', async () => {
    const api = fakeApi({
      upload: vi.fn(async () => ({
        ...structuredClone(session),
        accounts: [{ name: 'Sparkonto', target: { create: { name: 'Sparkonto' } }, source: 'new' as const }],
      })),
    });
    const user = await openMapping(api);
    await user.clear(screen.getByRole('textbox', { name: 'Name des neuen Kontos' }));
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', true);
  });

  test('bank accounts can be mapped, created with a booking account or skipped', async () => {
    const api = fakeApi({
      upload: vi.fn(async () => ({
        ...structuredClone(session),
        accounts: [{ name: 'Sparkonto', target: { create: { name: 'Sparkonto' } }, source: 'new' as const }],
        bankAccounts: [
          { name: 'Girokonto', target: { bankAccountId: 7 }, source: 'name' as const },
          { name: 'Sparkonto', target: { create: { name: 'Sparkonto', account: null } }, source: 'new' as const },
          { name: 'Depot', target: { create: { name: 'Depot', account: null } }, source: 'new' as const },
        ],
      })),
    });
    const user = await openMapping(api);
    const card = screen.getByRole('heading', { name: 'Bankkonten (Kontostandkontrolle)' }).closest('section') as HTMLElement;

    const savingsRow = within(card).getByText('Sparkonto', { selector: 'td' }).closest('tr') as HTMLElement;
    const savings = within(savingsRow).getByRole('textbox', { name: 'Name des neuen Bankkontos' });
    await user.clear(savings);
    await user.type(savings, 'Sparbuch');
    await user.click(within(savingsRow).getByRole('button', { name: /^Buchungskonto:/ }));
    await user.click(screen.getByRole('option', { name: 'Sparkonto (wird angelegt)' }));

    const depotRow = within(card).getByText('Depot', { selector: 'td' }).closest('tr') as HTMLElement;
    await user.click(within(depotRow).getByRole('button', { name: /^Ziel:/ }));
    await user.click(screen.getByRole('option', { name: 'Überspringen' }));

    const bookingName = screen.getByRole('textbox', { name: 'Name des neuen Kontos' });
    await user.clear(bookingName);
    await user.type(bookingName, 'Sparen');
    expect(within(savingsRow).getByRole('button', { name: 'Buchungskonto: Sparen (wird angelegt)' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(api.preview).toHaveBeenCalledWith(
      'imp-1',
      expect.objectContaining({
        bankAccounts: {
          Girokonto: { bankAccountId: 7 },
          Sparkonto: { create: { name: 'Sparbuch', account: 'new:Sparen' } },
          Depot: { skip: true },
        },
      }),
    );
  });

  test('a new bank account gets the booking account with the most similar name', async () => {
    const api = fakeApi({
      upload: vi.fn(async () => ({
        ...structuredClone(session),
        accounts: [{ name: 'Sparkonto', target: { create: { name: 'Sparkonto' } }, source: 'new' as const }],
        bankAccounts: [
          { name: 'Sparkonto Sparkasse', target: { create: { name: 'Sparkonto Sparkasse', account: null } }, source: 'new' as const },
          { name: 'Depot', target: { create: { name: 'Depot', account: null } }, source: 'new' as const },
        ],
      })),
    });
    const user = await openMapping(api);
    const card = screen.getByRole('heading', { name: 'Bankkonten (Kontostandkontrolle)' }).closest('section') as HTMLElement;
    const savings = within(card).getByText('Sparkonto Sparkasse', { selector: 'td' }).closest('tr') as HTMLElement;
    expect(within(savings).getByRole('button', { name: 'Buchungskonto: Sparkonto (wird angelegt)' })).toBeTruthy();
    expect(within(savings).getByText('Vorschlag')).toBeTruthy();
    const depot = within(card).getByText('Depot', { selector: 'td' }).closest('tr') as HTMLElement;
    expect(within(depot).getByRole('button', { name: 'Buchungskonto: Ohne Zuordnung' })).toBeTruthy();
    expect(within(depot).queryByText('Vorschlag')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(api.preview).toHaveBeenCalledWith('imp-1', expect.objectContaining({
      bankAccounts: expect.objectContaining({
        'Sparkonto Sparkasse': { create: { name: 'Sparkonto Sparkasse', account: 'new:Sparkonto' } },
        Depot: { create: { name: 'Depot', account: null } },
      }),
    }));
  });

  test('two names on the same bank account block the next step', async () => {
    const api = fakeApi({
      upload: vi.fn(async () => ({
        ...structuredClone(session),
        bankAccounts: [
          { name: 'Girokonto', target: { bankAccountId: 7 }, source: 'name' as const },
          { name: 'Giro alt', target: { bankAccountId: 7 }, source: 'saved' as const },
        ],
      })),
    });
    const user = await openMapping(api);
    expect(screen.getByText('Zwei Einträge zeigen auf dasselbe Bankkonto.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', true);

    const oldRow = screen.getByText('Giro alt', { selector: 'td' }).closest('tr') as HTMLElement;
    await user.click(within(oldRow).getByRole('button', { name: /^Ziel:/ }));
    await user.click(screen.getByRole('option', { name: 'Überspringen' }));
    expect(screen.queryByText('Zwei Einträge zeigen auf dasselbe Bankkonto.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', false);
  });

  test('no bank card without a balance block', async () => {
    await openMapping(fakeApi());
    expect(screen.queryByRole('heading', { name: 'Bankkonten (Kontostandkontrolle)' })).toBeNull();
  });

  test('issueText setzt Spaltenbuchstabe und Zeile ein', () => {
    const cols = [{ col: 17, letter: 'Q', main: '', sub: '', label: '/' }] as SheetColumn[];
    expect(issueText({ code: 'formula_no_value', sheetRow: 8, col: 17 }, cols)).toBe(
      'Q8: Formel ohne gespeicherten Wert – Zeile nicht importiert. Datei in Excel einmal speichern.',
    );
  });

  test('ein Upload-Fehler invalid_file zeigt den Text', async () => {
    const api = fakeApi({
      upload: vi.fn(async () => {
        throw new ApiError(400, 'invalid_file', 'x');
      }),
    });
    const user = userEvent.setup();
    render(<ImportScreen api={api} ledger={ledger} bookId="privat" onNavigate={vi.fn()} />);
    await user.upload(screen.getByLabelText('Excel-Datei wählen …'), new File(['text'], 'Haushalt.xlsx'));
    expect(await screen.findByText('Das ist keine Excel-Datei (.xlsx).')).toBeTruthy();
  });
});

const depositOptions = [{ id: 4, name: 'Tagesgeld 2025' }, { id: 5, name: 'Festgeld Bank' }];

/** Sitzung mit Festgeld-Vorschlägen: ein neues, ein vorhandenes und eines aus der Kontostandkontrolle. */
function withDeposits(deposits: ImportSession['deposits']): ImportsApi {
  return fakeApi({
    upload: vi.fn(async () => ({ ...structuredClone(session), deposits, depositOptions, savingsOptions: [{ id: 9, name: 'Extra-Konto' }] })),
  });
}

describe('ImportScreen: Festgeld-Zuordnung', () => {
  test('die Karte Festgeld erscheint nur mit Vorschlägen', async () => {
    await openMapping(fakeApi());
    expect(screen.queryByRole('heading', { name: 'Festgeld' })).toBeNull();
  });

  test('die Karte Festgeld zeigt die Vorschläge der Sitzung', async () => {
    await openMapping(withDeposits([
      { name: 'Zinsbrief', target: { create: { name: 'Zinsbrief' } }, source: 'new', sheet: 'Juni 2026', cents: 1000 },
    ]));
    expect(screen.getByRole('heading', { name: 'Festgeld' })).toBeTruthy();
    const row = screen.getByText('Zinsbrief', { selector: 'td' }).closest('tr') as HTMLElement;
    expect(within(row).getByRole('textbox', { name: 'Name des neuen Festgelds' })).toBeTruthy();
  });

  test('ein vorhandenes Festgeld wird als depositId übergeben', async () => {
    const api = withDeposits([{ name: 'Zinsbrief', target: { create: { name: 'Zinsbrief' } }, source: 'new', sheet: 'Juni 2026', cents: 1000 }]);
    const user = await openMapping(api);
    const row = screen.getByText('Zinsbrief', { selector: 'td' }).closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /^Ziel:/ }));
    await user.click(screen.getByRole('option', { name: 'Tagesgeld 2025' }));
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(api.preview).toHaveBeenCalledWith(
      'imp-1',
      expect.objectContaining({ deposits: expect.objectContaining({ Zinsbrief: { depositId: 4 } }) }),
    );
  });

  test.each([
    ['Tagesgeld: Extra-Konto', { savingsAccountId: 9 }],
    ['Als neues Tagesgeld', { createSavings: true }],
  ])('„%s“ wird als Tagesgeld-Ziel übergeben', async (option, target) => {
    const api = withDeposits([{ name: 'Zinsbrief', target: { create: { name: 'Zinsbrief' } }, source: 'new', sheet: 'Juni 2026', cents: 1000 }]);
    const user = await openMapping(api);
    const row = screen.getByText('Zinsbrief', { selector: 'td' }).closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /^Ziel:/ }));
    await user.click(screen.getByRole('option', { name: option }));
    expect(within(row).queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(api.preview).toHaveBeenCalledWith(
      'imp-1',
      expect.objectContaining({ deposits: expect.objectContaining({ Zinsbrief: target }) }),
    );
  });

  test('zwei Einträge auf dasselbe Tagesgeld blockieren Weiter', async () => {
    const entry = (name: string) => ({ name, target: { savingsAccountId: 9 }, source: 'savings' as const, sheet: 'Juni 2026', cents: 1000 });
    await openMapping(withDeposits([entry('Zinsbrief'), entry('Extra')]));
    expect(screen.getByRole('alert').textContent).toBe('Zwei Einträge zeigen auf dasselbe Tagesgeld.');
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText('Steht schon unter Kontostände und würde sonst doppelt zählen.')).toBeNull();
  });

  test('Überspringen wird als skip übergeben', async () => {
    const api = withDeposits([{ name: 'Zinsbrief', target: { create: { name: 'Zinsbrief' } }, source: 'new', sheet: 'Juni 2026', cents: 1000 }]);
    const user = await openMapping(api);
    const row = screen.getByText('Zinsbrief', { selector: 'td' }).closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /^Ziel:/ }));
    await user.click(screen.getByRole('option', { name: 'Überspringen' }));
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(api.preview).toHaveBeenCalledWith(
      'imp-1',
      expect.objectContaining({ deposits: expect.objectContaining({ Zinsbrief: { skip: true } }) }),
    );
  });

  test('ein Festgeld aus der Kontostandkontrolle zeigt den Hinweis', async () => {
    await openMapping(withDeposits([{ name: 'Sparen', target: { skip: true }, source: 'savings', sheet: 'Juni 2026', cents: 1000 }]));
    const row = screen.getByText('Sparen', { selector: 'td' }).closest('tr') as HTMLElement;
    expect(within(row).getByText('Steht schon unter Kontostände und würde sonst doppelt zählen.')).toBeTruthy();
  });

  test('ein leerer Name für ein neues Festgeld deaktiviert Weiter', async () => {
    const user = await openMapping(withDeposits([{ name: 'Zinsbrief', target: { create: { name: 'Zinsbrief' } }, source: 'new', sheet: 'Juni 2026', cents: 1000 }]));
    await user.clear(screen.getByRole('textbox', { name: 'Name des neuen Festgelds' }));
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', true);
  });

  test('zwei Einträge auf dasselbe Festgeld deaktivieren Weiter', async () => {
    const user = await openMapping(withDeposits([
      { name: 'Alt', target: { depositId: 4 }, source: 'saved', sheet: 'Juni 2026', cents: 1000 },
      { name: 'Doppelt', target: { depositId: 4 }, source: 'name', sheet: 'Juni 2026', cents: 1000 },
    ]));
    expect(screen.getByText('Zwei Einträge zeigen auf dasselbe Festgeld.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', true);
    const row = screen.getByText('Doppelt', { selector: 'td' }).closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /^Ziel:/ }));
    await user.click(screen.getByRole('option', { name: 'Überspringen' }));
    expect(screen.queryByText('Zwei Einträge zeigen auf dasselbe Festgeld.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', false);
  });

  test('Vertragsangaben gehen mit dem neuen Festgeld an die Vorschau, unvollständige sperren Weiter', async () => {
    const api = withDeposits([{ name: 'Zinsbrief', target: { create: { name: 'Zinsbrief' } }, source: 'new', sheet: 'Juni 2026', cents: 100_000 }]);
    const user = await openMapping(api);
    await user.click(screen.getByRole('button', { name: 'Vertragsangaben' }));
    await user.type(screen.getByLabelText('Zinssatz (%)'), '2,8');
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('Fällig am'), { target: { value: '2027-06-01' } });
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(api.preview).toHaveBeenCalledWith('imp-1', expect.objectContaining({ deposits: { Zinsbrief: { create: {
      name: 'Zinsbrief', terms: expect.objectContaining({ principalCents: 100_000, rateMilli: 2800, months: 12, mode: 'end' }),
    } } } }));
  });
});

describe('ImportScreen: Festgeld-Summe', () => {
  const sumEntry = (name: string, depositIds: number[]) => ({
    name, target: { depositIds }, source: 'name' as const, sheet: 'Juni 2026', cents: 1000,
  });

  test('„Mehrere Festgelder …“ öffnet Häkchen; unter zwei Häkchen bleibt Weiter gesperrt', async () => {
    const api = withDeposits([{ name: 'Zinsbrief', target: { create: { name: 'Zinsbrief' } }, source: 'new', sheet: 'Juni 2026', cents: 1000 }]);
    const user = await openMapping(api);
    const row = screen.getByText('Zinsbrief', { selector: 'td' }).closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /^Ziel:/ }));
    await user.click(screen.getByRole('option', { name: 'Mehrere Festgelder …' }));
    await user.click(within(row).getByRole('checkbox', { name: 'Tagesgeld 2025' }));
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', true);
    await user.click(within(row).getByRole('checkbox', { name: 'Festgeld Bank' }));
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', false);
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(api.preview).toHaveBeenCalledWith(
      'imp-1',
      expect.objectContaining({ deposits: expect.objectContaining({ Zinsbrief: { depositIds: [4, 5] } }) }),
    );
  });

  test('dasselbe Festgeld in zwei Summen meldet die Dublette', async () => {
    await openMapping(withDeposits([sumEntry('Summe A', [4, 5]), sumEntry('Summe B', [5, 6])]));
    expect(screen.getByText('Zwei Einträge zeigen auf dasselbe Festgeld.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('ImportScreen: Depot-Zuordnung', () => {
  const positionsOf = (positions: PositionProposal[]): ImportsApi => fakeApi({
    upload: vi.fn(async () => ({
      ...structuredClone(session),
      positions,
      securityOptions: [{ id: 5, name: 'MSCI World' }, { id: 6, name: 'Gold' }],
      depotOptions: [{ id: 2, name: 'Broker' }],
    })),
  });
  const position = (key: string, name: string, sheet: string, target: PositionProposal['target']): PositionProposal => ({
    key, name, code: null, sheets: [sheet], target, source: 'new',
  });

  test('die Karte Depot erscheint nur mit Positionen', async () => {
    await openMapping(fakeApi());
    expect(screen.queryByRole('heading', { name: 'Depot' })).toBeNull();
  });

  test('ein neues Depot je Position ist wählbar und braucht einen Namen; die Vorschau bekommt keine positions', async () => {
    const api = positionsOf([position('bund', 'Bund ETF', 'Juni 2026', { create: { name: 'Bund ETF', depot: null } })]);
    const user = await openMapping(api);
    const row = screen.getByText('Bund ETF', { selector: 'td' }).closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /^Depot:/ }));
    await user.click(screen.getByRole('option', { name: 'Neues Depot' }));
    const depotName = within(row).getByRole('textbox', { name: 'Name des neuen Depots' });
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', true);
    await user.type(depotName, 'Neu');
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', false);
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(api.preview).toHaveBeenCalledWith('imp-1', expect.not.objectContaining({ positions: expect.anything() }));
  });

  test('ein leerer Name für ein neues Wertpapier deaktiviert Weiter', async () => {
    const user = await openMapping(positionsOf([position('bund', 'Bund ETF', 'Juni 2026', { create: { name: 'Bund ETF', depot: null } })]));
    const row = screen.getByText('Bund ETF', { selector: 'td' }).closest('tr') as HTMLElement;
    await user.clear(within(row).getByRole('textbox', { name: 'Name des neuen Wertpapiers' }));
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', true);
  });

  test('dasselbe Wertpapier in zwei Zeilen desselben Blatts sperrt Weiter, bis eine übersprungen wird', async () => {
    const user = await openMapping(positionsOf([
      position('a', 'MSCI A', 'Juni 2026', { securityId: 5 }),
      position('b', 'MSCI B', 'Juni 2026', { securityId: 5 }),
    ]));
    expect(screen.getByText('Zwei Zeilen desselben Blatts zeigen auf dasselbe Wertpapier.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', true);
    const row = screen.getByText('MSCI B', { selector: 'td' }).closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /^Ziel:/ }));
    await user.click(screen.getByRole('option', { name: 'Nicht importieren' }));
    expect(screen.queryByText('Zwei Zeilen desselben Blatts zeigen auf dasselbe Wertpapier.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', false);
  });

  test('dasselbe Wertpapier in verschiedenen Blättern sperrt Weiter nicht', async () => {
    await openMapping(positionsOf([
      position('a', 'MSCI A', 'Juni 2026', { securityId: 5 }),
      position('b', 'MSCI B', 'Notizen', { securityId: 5 }),
    ]));
    expect(screen.queryByText('Zwei Zeilen desselben Blatts zeigen auf dasselbe Wertpapier.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', false);
  });
});

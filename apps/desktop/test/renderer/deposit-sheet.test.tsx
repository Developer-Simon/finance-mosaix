import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Deposit, DepositDetail, DepositReport, DepositTerms, SavingsDetail } from '@mosaix/core';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { BalancesApi } from '../../src/renderer/src/api/balances';
import type { DepositsApi } from '../../src/renderer/src/api/deposits';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { DepositsScreen } from '../../src/renderer/src/deposits/DepositsScreen';
import { setLocale } from '../../src/renderer/src/i18n';

// Das Diagramm ist ECharts; im Blatt nicht gebraucht.
vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: ({ ariaLabel }: { ariaLabel: string }) => <div role="img" aria-label={ariaLabel} />,
}));

beforeEach(() => {
  setLocale('de');
});

/** Vertrag: 15.000 € zu 2,75 % ab 01.06.2026 für 12 Monate, Zinsen am Ende. Fällig am 01.06.2027. */
const TERMS: DepositTerms = { principalCents: 1500000, rateMilli: 2750, start: '2026-06-01', months: 12, mode: 'end' };
const SUEDBANK: Deposit = { id: 1, name: 'Südbank', terms: TERMS, closedOn: null, sortOrder: 0 };

/** Bericht für Dezember 2026, heute ist der 23.12.2026. Ein Festgeld: Südbank. */
function report(over: Partial<DepositReport> = {}): DepositReport {
  return {
    month: '2026-12',
    today: '2026-12-23',
    availableCents: 500000,
    availableComplete: true,
    boundCents: 1520000,
    dueCents: 0,
    receivedCents: 0,
    expectedCents: 0,
    savings: [{ bankAccountId: 2, name: 'Tagesgeld Nordbank', rateMilli: 1800, standCents: 500000, receivedCents: 0 }],
    deposits: [{
      deposit: SUEDBANK,
      maturity: '2027-06-01',
      closeDate: null,
      due: false,
      stand: { cents: 1520000, expression: null, kind: 'computed' },
      suggestedCents: null,
    }],
    stands: [],
    interest: [],
    names: ['Südbank'],
    ...over,
  } as unknown as DepositReport;
}

/** Einzelheiten zu Südbank im Dezember 2026. */
function detail(over: Partial<DepositDetail> = {}): DepositDetail {
  return {
    deposit: SUEDBANK,
    month: '2026-12',
    maturity: '2027-06-01',
    closeDate: null,
    due: false,
    totalInterestCents: 41250,
    stand: { cents: 1520000, expression: null, kind: 'computed' },
    months: [
      { month: '2026-12', stand: { cents: 1520000, expression: null, kind: 'computed' }, editable: true },
      { month: '2026-11', stand: { cents: 1510000, expression: '1.500.000+10.000', kind: 'manual' }, editable: true },
      { month: '2026-10', stand: { cents: 1490000, expression: null, kind: 'excel' }, editable: false },
    ],
    bookings: [],
    suggestions: [],
    ...over,
  } as DepositDetail;
}

const OK = { canUndo: true, canRedo: false };

function fakeApi(over: Record<string, unknown> = {}) {
  return {
    report: vi.fn(async (month: string) => report({ month })),
    due: vi.fn(async () => ({ count: 0 })),
    detail: vi.fn(async () => detail()),
    setStand: vi.fn(async () => OK),
    link: vi.fn(async () => OK),
    unlink: vi.fn(async () => OK),
    update: vi.fn(async () => OK),
    remove: vi.fn(async () => OK),
    create: vi.fn(async () => ({ ...OK, id: 9 })),
    savings: vi.fn(async () => savingsDetail()),
    virtualOpening: vi.fn(async () => OK),
    toSavings: vi.fn(async () => ({ ...OK, id: 2 })),
    toDeposit: vi.fn(async () => ({ ...OK, id: 1 })),
    ...over,
  };
}
type FakeApi = ReturnType<typeof fakeApi>;

/** Tagesgeld Nordbank im Dezember 2026: 5.000 €, 1,80 %, Gutschriften März und Juni 2026. */
function savingsDetail(over: Partial<SavingsDetail> = {}): SavingsDetail {
  return {
    bankAccountId: 2,
    name: 'Tagesgeld Nordbank',
    kind: 'savings',
    month: '2026-12',
    rateMilli: 1800,
    baseRateMilli: 1800,
    rateChanges: [],
    rateSuggestion: null,
    standCents: 500000,
    receivedCents: 5670,
    interest: [{ month: '2026-06', cents: 2850, bookings: [] }, { month: '2026-03', cents: 2820, bookings: [] }],
    excluded: [],
    interestGap: null,
    ...over,
  };
}

const ACCOUNTS = [{ id: 1, name: 'Girokonto', archived: false }, { id: 2, name: 'Sparkonto', archived: false }];

const leaf = (id: number, parentId: number, name: string, kind: string) => ({ id, parentId, name, kind, sortOrder: id });
const CATEGORIES = [
  { ...leaf(1, 0, 'Einnahmen', 'income'), parentId: null, children: [leaf(11, 1, 'Gehalt', 'income'), leaf(12, 1, 'Einnahmen', 'income')] },
  { ...leaf(2, 0, 'Investment', 'saving'), parentId: null, children: [leaf(21, 2, 'Costs', 'saving'), leaf(22, 2, 'Long-Pos', 'saving')] },
];

function fakeLedger() {
  return {
    history: vi.fn(async () => ({ canUndo: true, canRedo: false })),
    undo: vi.fn(async () => ({ canUndo: false, canRedo: true })),
    redo: vi.fn(async () => ({ canUndo: true, canRedo: false })),
    accounts: vi.fn(async () => ACCOUNTS),
    categories: vi.fn(async () => CATEGORIES),
  } as unknown as LedgerApi;
}

function fakeBalances() {
  return {
    bankAccounts: vi.fn(async () => []),
  } as unknown as BalancesApi;
}

function screenEl(api: FakeApi, month = '2026-12', registerActions = vi.fn()) {
  return (
    <DepositsScreen
      bookId="book"
      api={api as unknown as DepositsApi}
      ledger={fakeLedger()}
      balances={fakeBalances()}
      month={month}
      registerActions={registerActions}
      onOpenImport={vi.fn()}
      onChanged={vi.fn()}
    />
  );
}

function renderScreen(api: FakeApi) {
  const registerActions = vi.fn();
  const view = render(screenEl(api, '2026-12', registerActions));
  return { ...view, registerActions };
}

/** Öffnet das Blatt über die Zeile Südbank und wartet, bis die Einzelheiten da sind. */
async function openSheet(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(await screen.findByRole('button', { name: /Südbank/ }));
  const sheet = sheetEl();
  await waitFor(() => expect(sheet.querySelector('.dep-sheet-stand')).not.toBeNull());
  return sheet;
}

function sheetEl(): HTMLElement {
  return document.querySelector('aside.dep-sheet') as HTMLElement;
}

describe('Seitenblatt: Vertrag und Stände', () => {
  test('zeigt Vertrag, Fortschritt, Restzeit und Zinsen gesamt', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const sheet = await openSheet(user);
    const s = within(sheet);
    expect(s.getByText('15.000,00 €')).toBeTruthy();
    expect(s.getByText('2,75 %')).toBeTruthy();
    expect(s.getByText('noch 160 Tage')).toBeTruthy();
    expect(s.getByText('Zinsen gesamt, vor Steuern')).toBeTruthy();
    expect(s.getByText('412,50 €')).toBeTruthy();
    // 205 von 365 Tagen sind um: 0,56.
    const bar = sheet.querySelector('.dep-prog i') as HTMLElement;
    expect(bar.style.transform).toMatch(/scaleX\(0\.56/);
    expect(api.detail).toHaveBeenCalledWith(1, '2026-12');
  });

  test('Monatsstände zeigen berechnet, Hand und Excel', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    const s = within(await openSheet(user));
    expect(s.getByText('Stand je Monat')).toBeTruthy();
    expect(s.getByText('berechnet')).toBeTruthy();
    expect(s.getByText('Hand')).toBeTruthy();
    expect(s.getByText('Excel')).toBeTruthy();
  });

  test('Stand anklicken, 15.010 und Enter ruft setStand auf', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const s = within(await openSheet(user));
    await user.click(await s.findByRole('button', { name: 'Stand Dezember 2026' }));
    const input = s.getByLabelText('Stand Dezember 2026');
    await user.clear(input);
    await user.type(input, '15.010{Enter}');
    expect(api.setStand).toHaveBeenCalledWith(1, '2026-12', '15.010');
  });

  test('Leeren und Enter schickt einen leeren Text', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const s = within(await openSheet(user));
    await user.click(await s.findByRole('button', { name: 'Stand Dezember 2026' }));
    const input = s.getByLabelText('Stand Dezember 2026');
    await user.clear(input);
    await user.type(input, '{Enter}');
    expect(api.setStand).toHaveBeenCalledWith(1, '2026-12', '');
  });

  test('Anklicken und verlassen schickt nichts', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const s = within(await openSheet(user));
    await user.click(await s.findByRole('button', { name: 'Stand Dezember 2026' }));
    await user.tab();
    expect(api.setStand).not.toHaveBeenCalled();
  });

  test('ein ungültiger Betrag lässt das Feld offen und zeigt den Fehler', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      setStand: vi.fn(async () => { throw Object.assign(new Error('invalid'), { code: 'invalid_amount' }); }),
    });
    renderScreen(api);
    const sheet = await openSheet(user);
    const s = within(sheet);
    await user.click(await s.findByRole('button', { name: 'Stand Dezember 2026' }));
    const input = s.getByLabelText('Stand Dezember 2026');
    await user.clear(input);
    await user.type(input, 'abc{Enter}');
    expect(api.setStand).toHaveBeenCalledWith(1, '2026-12', 'abc');
    expect((await s.findByRole('alert')).textContent).toContain('Der Betrag ist ungültig.');
    expect(s.getByLabelText('Stand Dezember 2026')).toBeTruthy();
  });

  test('editable false: der Stand ist Text, keine Schaltfläche', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    const s = within(await openSheet(user));
    expect(s.queryByRole('button', { name: 'Stand Oktober 2026' })).toBeNull();
    expect(s.getByText('14.900,00 €')).toBeTruthy();
  });
});

describe('Seitenblatt: Ende und Löschen', () => {
  test('beendet durch Rückzahlung: zurückgezahlt, Dialog „Südbank 2“ mit Summe und Enddatum', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      detail: vi.fn(async () => detail({
        closeDate: '2026-12-16',
        bookings: [{ transactionId: 42, role: 'repayment', date: '2026-12-16', text: 'Rückzahlung Südbank', accountId: 2, cents: 1542000, totalCents: 1542000, check: false }],
      })),
    });
    renderScreen(api);
    const s = within(await openSheet(user));
    expect(await s.findByText('zurückgezahlt')).toBeTruthy();
    await user.click(s.getByRole('button', { name: 'Betrag neu anlegen …' }));
    const dialog = within(screen.getByRole('dialog'));
    expect((dialog.getByLabelText('Bezeichnung') as HTMLInputElement).value).toBe('Südbank 2');
    expect((dialog.getByLabelText('Betrag in €') as HTMLInputElement).value).toContain('15.420');
    expect((dialog.getByLabelText('Beginn') as HTMLInputElement).value).toBe('16.12.2026');
  });

  test('„Als beendet markieren …“ fragt nach dem Datum, belegt mit heute, und schickt closedOn', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const s = within(await openSheet(user));
    await user.click(s.getByRole('button', { name: 'Als beendet markieren …' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Als beendet markieren …' }));
    expect((dialog.getByLabelText('Beendet am') as HTMLInputElement).value).toBe('23.12.2026');
    await user.click(dialog.getByRole('button', { name: 'Speichern' }));
    expect(api.update).toHaveBeenCalledWith(1, { name: 'Südbank', terms: TERMS, closedOn: '2026-12-23' });
  });

  test('ist die Fälligkeit erreicht, ist sie das Vorgabedatum', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({
      detail: vi.fn(async () => detail({ maturity: '2026-12-16', due: true })),
    }));
    const s = within(await openSheet(user));
    await user.click(s.getByRole('button', { name: 'Als beendet markieren …' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Als beendet markieren …' }));
    expect((dialog.getByLabelText('Beendet am') as HTMLInputElement).value).toBe('16.12.2026');
  });

  test('von Hand beendet: „Ende aufheben“ schickt closedOn null', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      detail: vi.fn(async () => detail({ deposit: { ...SUEDBANK, closedOn: '2026-11-30' } })),
    });
    renderScreen(api);
    const s = within(await openSheet(user));
    await user.click(s.getByRole('button', { name: 'Ende aufheben' }));
    expect(api.update).toHaveBeenCalledWith(1, expect.objectContaining({ closedOn: null }));
    expect(within(screen.getByRole('status')).getByText('Ende aufgehoben')).toBeTruthy();
  });

  test('„Löschen“ ruft remove auf, schließt das Blatt und zeigt die Meldung', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Löschen' }));
    // Erst die Rückfrage; Abbrechen ändert nichts.
    const dialog = await screen.findByRole('dialog', { name: 'Festgeld löschen' });
    expect(within(dialog).getByText('„Südbank“ mit Ständen und Verknüpfungen löschen? Die Buchungen bleiben erhalten.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.remove).not.toHaveBeenCalled();

    await user.click(within(sheet).getByRole('button', { name: 'Löschen' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Festgeld löschen' })).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith(1));
    await waitFor(() => expect(sheet.hasAttribute('inert')).toBe(true));
    expect(within(screen.getByRole('status')).getByText('Festgeld gelöscht')).toBeTruthy();
  });

  test('ohne Vertragsdaten: „Angaben ergänzen“ statt Vertrag, keine Fortschrittsanzeige', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({
      detail: vi.fn(async () => detail({ deposit: { ...SUEDBANK, terms: null }, maturity: null, totalInterestCents: null })),
    }));
    const sheet = await openSheet(user);
    const s = within(sheet);
    expect(await s.findByRole('button', { name: 'Angaben ergänzen' })).toBeTruthy();
    expect(s.queryByText('Vertrag')).toBeNull();
    expect(sheet.querySelector('.dep-prog')).toBeNull();
  });
});

describe('Seitenblatt: Monatswechsel, Schließen und Fokus', () => {
  test('die späte Antwort des alten Monats wird verworfen, das Blatt bleibt offen', async () => {
    const user = userEvent.setup();
    const pending: Record<string, (d: DepositDetail) => void> = {};
    const api = fakeApi({
      detail: vi.fn((_id: number, month: string) => new Promise<DepositDetail>((resolve) => {
        pending[month] = resolve;
      })),
    });
    const view = render(screenEl(api as FakeApi, '2026-12'));
    await user.click(await screen.findByRole('button', { name: /Südbank/ }));
    await waitFor(() => expect(pending['2026-12']).toBeDefined());
    await act(async () => pending['2026-12']!(detail()));
    const sheet = sheetEl();
    await within(sheet).findByText('Vertrag');

    view.rerender(screenEl(api as FakeApi, '2026-11'));
    await waitFor(() => expect(pending['2026-11']).toBeDefined());
    view.rerender(screenEl(api as FakeApi, '2026-10'));
    await waitFor(() => expect(pending['2026-10']).toBeDefined());
    await act(async () => pending['2026-10']!(detail({ month: '2026-10', stand: { cents: 100000, expression: null, kind: 'computed' }, months: [] })));
    expect(await within(sheet).findByText('1.000,00 €')).toBeTruthy();

    await act(async () => pending['2026-11']!(detail({ month: '2026-11', stand: { cents: 200000, expression: null, kind: 'computed' }, months: [] })));
    expect(within(sheet).queryByText('2.000,00 €')).toBeNull();
    expect(sheet.hasAttribute('inert')).toBe(false);
  });

  test('Esc schließt das Blatt und gibt den Fokus an die Zeile zurück', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    const sheet = await openSheet(user);
    const close = within(sheet).getByRole('button', { name: 'Schließen' });
    await waitFor(() => expect(document.activeElement).toBe(close));
    await user.keyboard('{Escape}');
    expect(sheet.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Südbank/ }));
  });

  test('beim Öffnen geht der Fokus auf „Schließen“ mit preventScroll, damit die Seite nicht nach links rutscht', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    const spy = vi.spyOn(HTMLElement.prototype, 'focus');
    try {
      const sheet = await openSheet(user);
      const close = within(sheet).getByRole('button', { name: 'Schließen' });
      const calls = spy.mock.instances
        .map((el, k) => ({ el, args: spy.mock.calls[k] ?? [] }))
        .filter((c) => c.el === close);
      expect(calls.some((c) => (c.args[0] as FocusOptions | undefined)?.preventScroll === true)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  test('Esc im Standfeld bricht nur die Eingabe ab', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Stand Dezember 2026' }));
    expect(within(sheet).getByLabelText('Stand Dezember 2026')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(within(sheet).queryByRole('textbox', { name: 'Stand Dezember 2026' })).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Stand Dezember 2026' })).toBeTruthy();
    expect(sheet.hasAttribute('inert')).toBe(false);
  });

  test('Esc in einem Dialog schließt nur den Dialog', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Bearbeiten' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sheet.hasAttribute('inert')).toBe(false);
  });

  test('ein Klick auf die offene Zeile schließt das Blatt', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    const sheet = await openSheet(user);
    await user.click(screen.getByRole('button', { name: /Südbank/ }));
    expect(sheet.hasAttribute('inert')).toBe(true);
  });

  test('Undo entfernt das offene Festgeld: das Blatt schließt ohne Fehlermeldung', async () => {
    const user = userEvent.setup();
    let gone = false;
    const api = fakeApi({
      detail: vi.fn(async () => {
        if (gone) throw Object.assign(new Error('not found'), { code: 'not_found' });
        return detail();
      }),
    });
    const { registerActions } = renderScreen(api);
    const sheet = await openSheet(user);
    gone = true;
    const undo = registerActions.mock.calls.at(-1)?.[0]?.undo as () => void;
    act(() => undo());
    await waitFor(() => expect(sheet.hasAttribute('inert')).toBe(true));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Seitenblatt: Buchungen', () => {
  const REPAYMENT = { transactionId: 42, date: '2026-12-16', text: 'Rückzahlung Südbank', accountId: 1, cents: 1542000, openCents: 1542000, shares: [] };
  const SECOND = { transactionId: 43, date: '2026-12-17', text: 'Gutschrift Südbank', accountId: 1, cents: 1542000, openCents: 1542000, shares: [] };

  test('Vorschlag: „Passt diese Rückzahlung?“, Verknüpfen ruft link auf, die Meldung heißt „Rückzahlung verknüpft“', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      detail: vi.fn(async () => detail({
        due: true,
        maturity: '2026-12-16',
        suggestions: [{ role: 'repayment', date: '2026-12-16', candidates: [REPAYMENT] }],
      })),
    });
    renderScreen(api);
    const s = within(await openSheet(user));
    expect(s.getByText('Passt diese Rückzahlung?')).toBeTruthy();
    expect(s.getByText('Rückzahlung Südbank')).toBeTruthy();
    await user.click(s.getByRole('button', { name: 'Verknüpfen' }));
    expect(api.link).toHaveBeenCalledWith(1, 42, 'repayment');
    expect(within(screen.getByRole('status')).getByText('Rückzahlung verknüpft')).toBeTruthy();
  });

  test('zwei Kandidaten stehen beide da, jeder mit eigenem Knopf', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      detail: vi.fn(async () => detail({
        due: true,
        maturity: '2026-12-16',
        suggestions: [{ role: 'repayment', date: '2026-12-16', candidates: [REPAYMENT, SECOND] }],
      })),
    });
    renderScreen(api);
    const s = within(await openSheet(user));
    const buttons = s.getAllByRole('button', { name: 'Verknüpfen' });
    expect(buttons).toHaveLength(2);
    expect(s.getByText('Gutschrift Südbank')).toBeTruthy();
    await user.click(buttons[1]!);
    expect(api.link).toHaveBeenCalledWith(1, 43, 'repayment');
  });

  test('ein Fehler beim Verknüpfen steht oben im Blatt', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      detail: vi.fn(async () => detail({
        due: true,
        maturity: '2026-12-16',
        suggestions: [{ role: 'repayment', date: '2026-12-16', candidates: [REPAYMENT] }],
      })),
      link: vi.fn(async () => { throw Object.assign(new Error('invalid'), { code: 'invalid_amount' }); }),
    });
    renderScreen(api);
    const s = within(await openSheet(user));
    await user.click(s.getByRole('button', { name: 'Verknüpfen' }));
    expect(await s.findByRole('alert')).toBeTruthy();
  });

  test('„Verknüpfung lösen“ ruft unlink auf', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      detail: vi.fn(async () => detail({
        bookings: [{ transactionId: 42, role: 'open', date: '2026-06-02', text: 'Anlage Südbank', accountId: 1, cents: -1500000, totalCents: -1500000, check: false }],
      })),
    });
    renderScreen(api);
    const s = within(await openSheet(user));
    expect(s.getByText('Anlage Südbank')).toBeTruthy();
    await user.click(s.getByRole('button', { name: 'Verknüpfung lösen' }));
    expect(api.unlink).toHaveBeenCalledWith(1, 42);
    expect(within(screen.getByRole('status')).getByText('Verknüpfung gelöst')).toBeTruthy();
  });

  test('ohne Anlagebuchung steht „Noch keine Anlagebuchung verknüpft.“', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    const s = within(await openSheet(user));
    expect(s.getByText('Noch keine Anlagebuchung verknüpft.')).toBeTruthy();
  });
});

describe('Tagesgeld-Blatt', () => {
  async function openSavings(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    await user.click(await screen.findByRole('button', { name: /Tagesgeld Nordbank/ }));
    // Das Festgeld-Blatt steht davor und bleibt geschlossen im DOM; das Tagesgeld-Blatt ist das zweite.
    const sheet = document.querySelectorAll('aside.dep-sheet')[1] as HTMLElement;
    await waitFor(() => expect(sheet.querySelector('.dep-sheet-stand')).not.toBeNull());
    return sheet;
  }

  test('zeigt Stand, Zinssatz, Zinsen und Gutschriften', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const sheet = await openSavings(user);
    const s = within(sheet);
    expect(s.getByText('5.000,00 €')).toBeTruthy();
    expect(s.getByText('1,80 % variabel')).toBeTruthy();
    expect(s.getByText('56,70 €')).toBeTruthy();
    expect(s.getByText('Zinsgutschriften')).toBeTruthy();
    expect(s.getByText('28,50 €')).toBeTruthy();
    expect(s.getByText('28,20 €')).toBeTruthy();
    expect(s.getByText('Stände und Buchungen kommen aus „Kontostände“ und „Buchungen“. Hier wird nur ausgewertet.')).toBeTruthy();
    expect(api.savings).toHaveBeenCalledWith(2, '2026-12');
  });

  test('interestGap zeigt „nicht ermittelbar“ mit dem Grund', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({
      savings: vi.fn(async () => savingsDetail({ interestGap: 'no_account', interest: [], receivedCents: null })),
    }));
    const s = within(await openSavings(user));
    expect(s.getByText('nicht ermittelbar')).toBeTruthy();
    expect(s.getByText('Dem Bankkonto ist kein Buchungskonto zugeordnet.')).toBeTruthy();
    expect(s.queryByText('Keine Zinsen in diesem Jahr.')).toBeNull();
  });

  test('„Konten …“ öffnet den Dialog „Konten“, danach laden Bericht und Blatt neu', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const s = within(await openSavings(user));
    await user.click(s.getByRole('button', { name: 'Konten …' }));
    expect(screen.getByRole('dialog', { name: 'Konten' })).toBeTruthy();
    const reportCalls = api.report.mock.calls.length;
    const savingsCalls = api.savings.mock.calls.length;
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Konten' })).toBeNull());
    await waitFor(() => expect(api.report.mock.calls.length).toBeGreaterThan(reportCalls));
    await waitFor(() => expect(api.savings.mock.calls.length).toBeGreaterThan(savingsCalls));
  });

  test('ein Verrechnungskonto nennt seine Art und lässt sich nicht umwandeln', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({ savings: vi.fn(async () => savingsDetail({ kind: 'broker_cash' })) }));
    const s = within(await openSavings(user));
    expect(s.getByText('Verrechnungskonto · Dezember 2026')).toBeTruthy();
    expect(s.queryByRole('button', { name: 'In Festgeld umwandeln' })).toBeNull();
  });
});

describe('Fix-Runde: Seitenblatt bleibt beim gewählten Festgeld', () => {
  const NORD: Deposit = { id: 2, name: 'Nordbank', terms: TERMS, closedOn: null, sortOrder: 1 };
  const REPAYMENT = { transactionId: 42, date: '2026-12-16', text: 'Rückzahlung Südbank', accountId: 1, cents: 1542000, openCents: 1542000, shares: [] };

  /** Zwei Festgelder im Bericht: Südbank (id 1) und Nordbank (id 2). */
  function twoDeposits(over: Partial<DepositReport> = {}): DepositReport {
    const row = report().deposits[0]!;
    return report({
      names: ['Südbank', 'Nordbank'],
      deposits: [row, { ...row, deposit: NORD, maturity: '2027-06-01', stand: { cents: 900000, expression: null, kind: 'computed' } }],
      ...over,
    });
  }

  test('ein Fehler an Festgeld A steht nicht mehr bei Festgeld B', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      report: vi.fn(async (month: string) => twoDeposits({ month })),
      detail: vi.fn(async (id: number) => (id === 1
        ? detail({ due: true, maturity: '2026-12-16', suggestions: [{ role: 'repayment', date: '2026-12-16', candidates: [REPAYMENT] }] })
        : detail({ deposit: NORD }))),
      link: vi.fn(async () => { throw Object.assign(new Error('x'), { code: 'invalid_amount' }); }),
    });
    renderScreen(api);
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Verknüpfen' }));
    expect(await within(sheet).findByRole('alert')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^Nordbank/ }));
    await waitFor(() => expect(sheet.querySelector('.dep-sheet-head h2')?.textContent).toBe('Nordbank'));
    expect(sheet.querySelector('[role="alert"]')).toBeNull();
  });

  test('ein Doppelklick auf „Verknüpfen“ schickt link nur einmal', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      detail: vi.fn(async () => detail({ due: true, maturity: '2026-12-16', suggestions: [{ role: 'repayment', date: '2026-12-16', candidates: [REPAYMENT] }] })),
      link: vi.fn(() => new Promise(() => {})),
    });
    renderScreen(api);
    const s = within(await openSheet(user));
    const button = s.getByRole('button', { name: 'Verknüpfen' });
    await user.click(button);
    await user.click(button);
    expect(api.link).toHaveBeenCalledTimes(1);
  });

  test('ein Doppelklick auf „Verknüpfung lösen“ schickt unlink nur einmal', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      detail: vi.fn(async () => detail({
        bookings: [{ transactionId: 42, role: 'open', date: '2026-06-02', text: 'Anlage Südbank', accountId: 1, cents: -1500000, totalCents: -1500000, check: false }],
      })),
      unlink: vi.fn(() => new Promise(() => {})),
    });
    renderScreen(api);
    const s = within(await openSheet(user));
    const button = s.getByRole('button', { name: 'Verknüpfung lösen' });
    await user.click(button);
    await user.click(button);
    expect(api.unlink).toHaveBeenCalledTimes(1);
  });

  test('ein Doppelklick auf „Löschen“ schickt remove nur einmal', async () => {
    const user = userEvent.setup();
    const api = fakeApi({ remove: vi.fn(() => new Promise(() => {})) });
    renderScreen(api);
    const s = within(await openSheet(user));
    await user.click(s.getByRole('button', { name: 'Löschen' }));
    const button = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Löschen' });
    await user.click(button);
    await user.click(button);
    expect(api.remove).toHaveBeenCalledTimes(1);
  });

  test('ein Doppelklick auf „Ende aufheben“ schickt update nur einmal', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      detail: vi.fn(async () => detail({ deposit: { ...SUEDBANK, closedOn: '2026-11-30' } })),
      update: vi.fn(() => new Promise(() => {})),
    });
    renderScreen(api);
    const s = within(await openSheet(user));
    const button = s.getByRole('button', { name: 'Ende aufheben' });
    await user.click(button);
    await user.click(button);
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  test('beim Wechsel auf Festgeld B stehen die Daten von A nicht mehr da, bis B geladen ist', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      report: vi.fn(async (month: string) => twoDeposits({ month })),
      detail: vi.fn((id: number) => (id === 1
        ? Promise.resolve(detail())
        : new Promise<DepositDetail>(() => {}))),
    });
    renderScreen(api);
    const sheet = await openSheet(user);
    expect(within(sheet).getByRole('button', { name: 'Löschen' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^Nordbank/ }));
    await waitFor(() => expect(api.detail).toHaveBeenCalledWith(2, '2026-12'));
    expect(within(sheet).queryByRole('button', { name: 'Löschen' })).toBeNull();
    expect(within(sheet).queryByText('15.200,00 €')).toBeNull();
  });
});

describe('Fix-Runde: Namen, Meldung, beendetes Festgeld, Tagesgeld-Blatt', () => {
  const REPAY = { transactionId: 42, date: '2026-12-16', text: 'Rückzahlung Südbank', accountId: 1, cents: 1542000, openCents: 1542000, shares: [] };
  const failingLink = () => Promise.reject(Object.assign(new Error('invalid'), { code: 'invalid_amount' }));
  const dueDetail = () => detail({
    due: true,
    maturity: '2026-12-16',
    suggestions: [{ role: 'repayment', date: '2026-12-16', candidates: [REPAY] }],
  });

  test('Betrag neu anlegen übergeht einen Namen, den ein beendetes Festgeld im Bericht belegt', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      report: vi.fn(async (month: string) => report({ month, names: ['Südbank', 'Südbank 2'] })),
      detail: vi.fn(async () => detail({
        closeDate: '2026-12-16',
        bookings: [{ transactionId: 42, role: 'repayment', date: '2026-12-16', text: 'Rückzahlung Südbank', accountId: 2, cents: 1542000, totalCents: 1542000, check: false }],
      })),
    });
    renderScreen(api);
    const s = within(await openSheet(user));
    await user.click(s.getByRole('button', { name: 'Betrag neu anlegen …' }));
    const dialog = within(screen.getByRole('dialog'));
    expect((dialog.getByLabelText('Bezeichnung') as HTMLInputElement).value).toBe('Südbank 3');
  });

  test('ein Monatswechsel räumt die Fehlermeldung aus dem Blatt', async () => {
    const user = userEvent.setup();
    const api = fakeApi({ detail: vi.fn(async () => dueDetail()), link: vi.fn(failingLink) });
    const view = renderScreen(api);
    const s = within(await openSheet(user));
    await user.click(s.getByRole('button', { name: 'Verknüpfen' }));
    expect(await s.findByRole('alert')).toBeTruthy();
    view.rerender(screenEl(api, '2027-01'));
    await waitFor(() => expect(sheetEl().querySelector('[role="alert"]')).toBeNull());
  });

  test('Schließen räumt die Fehlermeldung; beim erneuten Öffnen steht sie nicht mehr da', async () => {
    const user = userEvent.setup();
    const api = fakeApi({ detail: vi.fn(async () => dueDetail()), link: vi.fn(failingLink) });
    renderScreen(api);
    const s = within(await openSheet(user));
    await user.click(s.getByRole('button', { name: 'Verknüpfen' }));
    expect(await s.findByRole('alert')).toBeTruthy();
    await user.click(s.getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(sheetEl().classList.contains('on')).toBe(false));
    await user.click(await screen.findByRole('button', { name: /Südbank/ }));
    await waitFor(() => expect(sheetEl().querySelector('.dep-sheet-stand')).not.toBeNull());
    expect(sheetEl().querySelector('[role="alert"]')).toBeNull();
  });

  test('ein beendetes Festgeld zeigt weder „noch N Tage“ noch einen Fortschrittsbalken', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({ detail: vi.fn(async () => detail({ closeDate: '2026-12-16' })) }));
    const sheet = await openSheet(user);
    expect(within(sheet).queryByText(/noch \d+ Tage/)).toBeNull();
    expect(sheet.querySelector('.dep-prog')).toBeNull();
  });

  test('ein Tagesgeld-Blatt schließt, wenn das Konto nicht mehr da ist', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      savings: vi.fn(async () => Promise.reject(Object.assign(new Error('gone'), { code: 'not_found' }))),
    });
    renderScreen(api);
    await user.click(await screen.findByRole('button', { name: /Tagesgeld Nordbank/ }));
    await waitFor(() => expect(api.savings).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelectorAll('aside.dep-sheet.on').length).toBe(0));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Seitenblatt: virtuelle Buchung und Umwandeln', () => {
  const PLAIN: Deposit = { ...SUEDBANK, terms: null };

  test('die virtuelle Buchung ist mit Einnahmen und Long-Pos vorbelegt und schickt Betrag und Konto', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'Virtuelle Buchung …' }));
    const dialog = await screen.findByRole('dialog', { name: 'Virtuelle Buchung' });
    expect(await within(dialog).findByRole('button', { name: 'Kategorie der Einnahme: Einnahmen' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Kategorie der Anlage: Long-Pos' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Buchen' }));
    await waitFor(() => expect(api.virtualOpening).toHaveBeenCalledWith(1, {
      date: '2026-06-01', amount: '15.000,00', accountId: 1, text: 'Anlage Südbank', incomeCategoryId: 12, investCategoryId: 22,
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  test('mit verknüpfter Anlage gibt es keine virtuelle Buchung', async () => {
    const user = userEvent.setup();
    const bookings = [{ transactionId: 7, role: 'open' as const, date: '2026-06-01', text: 'Anlage', accountId: 1, cents: -1500000, totalCents: -1500000, check: false }];
    renderScreen(fakeApi({ detail: vi.fn(async () => detail({ bookings })) }));
    const sheet = await openSheet(user);
    expect(within(sheet).queryByRole('button', { name: 'Virtuelle Buchung …' })).toBeNull();
  });

  test('ein Festgeld ohne Laufzeit wird zu Tagesgeld, das Blatt wechselt mit', async () => {
    const user = userEvent.setup();
    const api = fakeApi({ detail: vi.fn(async () => detail({ deposit: PLAIN, maturity: null })) });
    renderScreen(api);
    const sheet = await openSheet(user);
    await user.click(within(sheet).getByRole('button', { name: 'In Tagesgeld umwandeln' }));
    expect(api.toSavings).toHaveBeenCalledWith(1, '2026-12');
    await waitFor(() => expect(api.savings).toHaveBeenCalledWith(2, '2026-12'));
  });

  test('mit Laufzeit gibt es kein Umwandeln', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    const sheet = await openSheet(user);
    expect(within(sheet).queryByRole('button', { name: 'In Tagesgeld umwandeln' })).toBeNull();
  });

  test('ein Tagesgeld wird zu Festgeld', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    await user.click(await screen.findByRole('button', { name: /Tagesgeld Nordbank/ }));
    await user.click(await screen.findByRole('button', { name: 'In Festgeld umwandeln' }));
    expect(api.toDeposit).toHaveBeenCalledWith(2);
    await waitFor(() => expect(api.detail).toHaveBeenCalledWith(1, '2026-12'));
  });
});

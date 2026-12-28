import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DepositReport, InterestBooking, SavingsDetail } from '@mosaix/core';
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

const OK = { canUndo: true, canRedo: false };

/** Eine Gutschrift des Tagesgeldkontos; Id 31 zählt als Zins. */
const CREDIT: InterestBooking = { transactionId: 31, date: '2026-03-01', text: 'Zinsgutschrift', cents: 2820 };

function report(): DepositReport {
  return {
    month: '2026-12',
    today: '2026-12-23',
    availableCents: 0,
    availableComplete: true,
    boundCents: 0,
    dueCents: 0,
    receivedCents: 0,
    expectedCents: 0,
    savings: [{ bankAccountId: 2, name: 'Tagesgeld Nordbank', rateMilli: 1800, standCents: 500000, receivedCents: 2820 }],
    deposits: [],
    stands: [],
    interest: [],
    names: [],
  } as unknown as DepositReport;
}

/** Tagesgeld Nordbank im Dezember 2026 mit einer Gutschrift im März. */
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
    receivedCents: 2820,
    interest: [{ month: '2026-03', cents: 2820, bookings: [CREDIT] }],
    excluded: [],
    interestGap: null,
    ...over,
  };
}

function fakeApi(over: Record<string, unknown> = {}) {
  return {
    report: vi.fn(async () => report()),
    due: vi.fn(async () => ({ count: 0 })),
    detail: vi.fn(async () => null),
    savings: vi.fn(async () => savingsDetail()),
    setInterest: vi.fn(async () => OK),
    setRateChanges: vi.fn(async () => OK),
    interestCandidates: vi.fn(async (): Promise<InterestBooking[]> => []),
    toDeposit: vi.fn(async () => ({ ...OK, id: 1 })),
    ...over,
  };
}
type FakeApi = ReturnType<typeof fakeApi>;

function fakeLedger() {
  return {
    history: vi.fn(async () => OK),
    undo: vi.fn(async () => ({ canUndo: false, canRedo: true })),
    redo: vi.fn(async () => OK),
    accounts: vi.fn(async () => [{ id: 1, name: 'Girokonto', archived: false }]),
    categories: vi.fn(async () => []),
  } as unknown as LedgerApi;
}

function renderScreen(api: FakeApi) {
  return render(
    <DepositsScreen
      bookId="book"
      api={api as unknown as DepositsApi}
      ledger={fakeLedger()}
      balances={{ bankAccounts: vi.fn(async () => []) } as unknown as BalancesApi}
      month="2026-12"
      registerActions={vi.fn()}
      onOpenImport={vi.fn()}
      onChanged={vi.fn()}
    />,
  );
}

/** Öffnet das Tagesgeld-Blatt und wartet, bis der Stand da ist. */
async function openSavings(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(await screen.findByRole('button', { name: /Tagesgeld Nordbank/ }));
  // Das Festgeld-Blatt steht davor und bleibt geschlossen im DOM; das Tagesgeld-Blatt ist das zweite.
  const sheet = document.querySelectorAll('aside.dep-sheet')[1] as HTMLElement;
  await waitFor(() => expect(sheet.querySelector('.dep-sheet-stand')).not.toBeNull());
  return sheet;
}

describe('Tagesgeld-Blatt: Zinsen zuordnen', () => {
  test('„Kein Zins“ bei einer Gutschrift ruft setInterest mit none auf und meldet es', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const s = within(await openSavings(user));
    await user.click(s.getByRole('button', { name: 'Kein Zins' }));
    expect(api.setInterest).toHaveBeenCalledWith(31, 'none');
    expect(await screen.findByText('Als kein Zins markiert')).toBeTruthy();
  });

  test('ausgeschlossene Buchungen lassen sich wieder automatisch zählen', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      savings: vi.fn(async () => savingsDetail({ excluded: [{ transactionId: 40, date: '2026-05-02', text: 'Zins Kontoabschluss', cents: 1000 }] })),
    });
    renderScreen(api);
    const s = within(await openSavings(user));
    expect(s.getByText('Ausgeschlossen')).toBeTruthy();
    await user.click(s.getByRole('button', { name: 'Wieder automatisch' }));
    expect(api.setInterest).toHaveBeenCalledWith(40, null);
  });

  test('„Buchung zuordnen“ zeigt die Kandidaten und ordnet die gewählte dem Konto zu', async () => {
    const user = userEvent.setup();
    const candidate: InterestBooking = { transactionId: 50, date: '2026-06-30', text: 'Zinsen Juni', cents: 1500 };
    const api = fakeApi({ interestCandidates: vi.fn(async () => [candidate]) });
    renderScreen(api);
    const s = within(await openSavings(user));
    await user.click(s.getByRole('button', { name: 'Buchung zuordnen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Buchung als Zins zuordnen' });
    expect(api.interestCandidates).toHaveBeenCalledWith(2, '');
    await user.click(within(dialog).getByRole('button', { name: /Zinsen Juni/ }));
    expect(api.setInterest).toHaveBeenCalledWith(50, 2);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Buchung als Zins zuordnen' })).toBeNull());
  });

  test('„Buchung zuordnen“ bleibt sichtbar, wenn die Zinsen nicht ermittelbar sind', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({
      savings: vi.fn(async () => savingsDetail({ interestGap: 'no_account', interest: [], receivedCents: null })),
    }));
    const s = within(await openSavings(user));
    expect(s.getByRole('button', { name: 'Buchung zuordnen' })).toBeTruthy();
  });
});

describe('Tagesgeld-Blatt: Zinsverlauf', () => {
  test('zeigt den Satz zu Beginn und jede datierte Änderung', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({
      savings: vi.fn(async () => savingsDetail({ rateMilli: 2000, baseRateMilli: 1500, rateChanges: [{ from: '2026-03-01', rateMilli: 2000 }] })),
    }));
    const s = within(await openSavings(user));
    expect(s.getByText('Zinsverlauf')).toBeTruthy();
    expect(s.getByText('zu Beginn').nextElementSibling?.textContent).toBe('1,50 %');
    expect(s.getByText('ab 01.03.2026').nextElementSibling?.textContent).toBe('2,00 %');
  });

  test('ohne Änderungen fehlt der Abschnitt', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    const s = within(await openSavings(user));
    expect(s.queryByText('Zinsverlauf')).toBeNull();
  });
});

describe('Tagesgeld-Blatt: Zinssatz prüfen', () => {
  const suggestion = { from: '2026-03-01', rateMilli: 1750, payments: 3 };

  test('„Eintragen“ speichert die Änderung zusätzlich zu den vorhandenen', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      savings: vi.fn(async () => savingsDetail({ rateChanges: [{ from: '2025-06-01', rateMilli: 2000 }], rateSuggestion: suggestion })),
    });
    renderScreen(api);
    const s = within(await openSavings(user));
    await user.click(s.getByRole('button', { name: 'Eintragen' }));
    expect(api.setRateChanges).toHaveBeenCalledWith(2, [{ from: '2025-06-01', rateMilli: 2000 }, { from: '2026-03-01', rateMilli: 1750 }]);
  });

  test('ein eigener Wert ersetzt den vorgeschlagenen Satz', async () => {
    const user = userEvent.setup();
    const api = fakeApi({ savings: vi.fn(async () => savingsDetail({ rateSuggestion: suggestion })) });
    renderScreen(api);
    const s = within(await openSavings(user));
    const field = s.getByRole('textbox', { name: /Satz|Zins/ });
    expect((field as HTMLInputElement).value).toBe('1,75');
    await user.clear(field);
    expect((s.getByRole('button', { name: 'Eintragen' }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(field, '1,9');
    await user.click(s.getByRole('button', { name: 'Eintragen' }));
    expect(api.setRateChanges).toHaveBeenCalledWith(2, [{ from: '2026-03-01', rateMilli: 1900 }]);
  });

  test('„Nicht jetzt“ blendet den Hinweis aus', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({ savings: vi.fn(async () => savingsDetail({ rateSuggestion: suggestion })) }));
    const s = within(await openSavings(user));
    await user.click(s.getByRole('button', { name: 'Nicht jetzt' }));
    expect(s.queryByText('Zinssatz prüfen')).toBeNull();
  });

  test('der Verlauf zeigt nur, was für das Jahr und das Folgejahr gilt', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({
      savings: vi.fn(async () => savingsDetail({
        baseRateMilli: 1000,
        rateChanges: [{ from: '2024-01-01', rateMilli: 1100 }, { from: '2025-06-01', rateMilli: 1200 }, { from: '2027-02-01', rateMilli: 1300 }, { from: '2028-01-01', rateMilli: 1400 }],
      })),
    }));
    const s = within(await openSavings(user));
    expect(s.getByText('ab 01.06.2025')).toBeTruthy();
    expect(s.getByText('ab 01.02.2027')).toBeTruthy();
    for (const gone of ['ab 01.01.2024', 'ab 01.01.2028', 'zu Beginn']) expect(s.queryByText(gone)).toBeNull();
  });
});

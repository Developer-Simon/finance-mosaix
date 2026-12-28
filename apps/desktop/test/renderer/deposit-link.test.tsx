import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Deposit, DepositDetail, DepositReport, DepositTerms, LinkCandidate, SavingsDetail } from '@mosaix/core';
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
const NORD: Deposit = { id: 2, name: 'Nordbank', terms: TERMS, closedOn: null, sortOrder: 1 };
const OHNE_VERTRAG: Deposit = { ...SUEDBANK, terms: null };

const ANLAGE: LinkCandidate = { transactionId: 12, date: '2025-12-15', text: 'Anlage Südbank', accountId: 1, cents: -1500000, openCents: -1500000, shares: [] };
const RUECK: LinkCandidate = { transactionId: 11, date: '2026-12-16', text: 'Rückzahlung Südbank', accountId: 1, cents: 1542000, openCents: 1542000, shares: [] };
const TEIL: LinkCandidate = { transactionId: 31, date: '2026-10-02', text: 'Sparen Oktober', accountId: 1, cents: 2500000, openCents: 500000, shares: [{ depositId: 2, name: 'Nordbank', role: 'repayment', cents: 2000000 }] };
const MIETE: LinkCandidate = { transactionId: 21, date: '2026-11-03', text: 'Miete Dezember', accountId: 1, cents: -95000, openCents: -95000, shares: [] };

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
    ...over,
  } as unknown as DepositReport;
}

/** Einzelheiten zu Südbank im Dezember 2026, ohne Buchungen. */
function detail(over: Partial<DepositDetail> = {}): DepositDetail {
  return {
    deposit: SUEDBANK,
    month: '2026-12',
    maturity: '2027-06-01',
    closeDate: null,
    due: false,
    totalInterestCents: 41250,
    stand: { cents: 1520000, expression: null, kind: 'computed' },
    months: [{ month: '2026-12', stand: { cents: 1520000, expression: null, kind: 'computed' }, editable: true }],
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
    candidates: vi.fn(async () => [ANLAGE, RUECK, MIETE]),
    setStand: vi.fn(async () => OK),
    link: vi.fn(async () => OK),
    unlink: vi.fn(async () => OK),
    shareBooking: vi.fn(async () => OK),
    update: vi.fn(async () => OK),
    remove: vi.fn(async () => OK),
    create: vi.fn(async () => ({ ...OK, id: 9 })),
    savings: vi.fn(async (): Promise<SavingsDetail> => ({
      bankAccountId: 2,
      name: 'Tagesgeld Nordbank',
      kind: 'savings',
      month: '2026-12',
      rateMilli: 1800,
      baseRateMilli: 1800,
      rateChanges: [],
      rateSuggestion: null,
      standCents: 500000,
      receivedCents: 0,
      interest: [],
      excluded: [],
      interestGap: null,
    })),
    ...over,
  };
}
type FakeApi = ReturnType<typeof fakeApi>;

const ACCOUNTS = [{ id: 1, name: 'Girokonto', archived: false }, { id: 2, name: 'Sparkonto', archived: false }];

function fakeLedger() {
  return {
    history: vi.fn(async () => OK),
    undo: vi.fn(async () => OK),
    redo: vi.fn(async () => OK),
    accounts: vi.fn(async () => ACCOUNTS),
  } as unknown as LedgerApi;
}

function fakeBalances() {
  return { bankAccounts: vi.fn(async () => []) } as unknown as BalancesApi;
}

function renderScreen(api: FakeApi) {
  return render(
    <DepositsScreen
      bookId="book"
      api={api as unknown as DepositsApi}
      ledger={fakeLedger()}
      balances={fakeBalances()}
      month="2026-12"
      registerActions={vi.fn()}
      onOpenImport={vi.fn()}
      onChanged={vi.fn()}
    />,
  );
}

function sheetEl(): HTMLElement {
  return document.querySelector('aside.dep-sheet') as HTMLElement;
}

/** Öffnet das Blatt über die Zeile Südbank und wartet, bis die Einzelheiten da sind. */
async function openSheet(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(await screen.findByRole('button', { name: /Südbank/ }));
  const sheet = sheetEl();
  await waitFor(() => expect(sheet.querySelector('.dep-sheet-stand')).not.toBeNull());
  return sheet;
}

/** Öffnet das Blatt und danach den Dialog „Buchung verknüpfen“. */
async function openDialog(user: ReturnType<typeof userEvent.setup>, button = 'Buchung verknüpfen …') {
  const s = within(await openSheet(user));
  await user.click(s.getByRole('button', { name: button }));
  return within(await screen.findByRole('dialog'));
}

const dialogEl = () => screen.queryByRole('dialog');

describe('Buchung wählen: Einstieg im Seitenblatt', () => {
  test('„Buchung verknüpfen …“ steht ohne Vorschlag und ohne Vertragsdaten und öffnet den Dialog', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({
      detail: vi.fn(async () => detail({ deposit: OHNE_VERTRAG, suggestions: [] })),
      report: vi.fn(async (month: string) => report({
        month,
        deposits: [{ deposit: OHNE_VERTRAG, maturity: null, closeDate: null, due: false, stand: { cents: 1520000, expression: null, kind: 'computed' }, suggestedCents: null }],
      } as Partial<DepositReport>)),
    }));
    const s = within(await openSheet(user));
    await user.click(s.getByRole('button', { name: 'Buchung verknüpfen …' }));
    expect(within(await screen.findByRole('dialog')).getByRole('heading', { name: 'Buchung verknüpfen' })).toBeTruthy();
  });

  test('„Andere wählen …“ steht neben einem Vorschlag und öffnet denselben Dialog', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({
      detail: vi.fn(async () => detail({
        suggestions: [{ role: 'repayment', date: '2026-12-16', candidates: [RUECK] }],
      })),
    }));
    const dlg = await openDialog(user, 'Andere wählen …');
    expect(dlg.getByRole('heading', { name: 'Buchung verknüpfen' })).toBeTruthy();
  });
});

describe('Buchung wählen: Liste und Suche', () => {
  test('beim Öffnen stehen die neuesten Buchungen da', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const dlg = await openDialog(user);
    expect(api.candidates).toHaveBeenCalledWith('');
    expect(await dlg.findByText('Rückzahlung Südbank')).toBeTruthy();
    expect(dlg.getByText('Miete Dezember')).toBeTruthy();
    expect(dlg.getAllByText('15.12.2025 · Girokonto', { exact: false }).length).toBeGreaterThan(0);
  });

  test('Tippen sucht nach 200 ms einmal mit dem ganzen Text', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const dlg = await openDialog(user);
    await dlg.findByText('Miete Dezember');
    api.candidates.mockClear();
    await user.type(dlg.getByLabelText('Text oder Betrag suchen'), 'Miete');
    expect(api.candidates).not.toHaveBeenCalled();
    await waitFor(() => expect(api.candidates).toHaveBeenCalledTimes(1));
    expect(api.candidates).toHaveBeenCalledWith('Miete');
  });

  test('eine späte Antwort einer älteren Suche wird verworfen', async () => {
    const user = userEvent.setup();
    let late: (rows: LinkCandidate[]) => void = () => undefined;
    const api = fakeApi({
      candidates: vi.fn(async (q: string) => {
        if (q === '') return [ANLAGE];
        if (q === 'Alt') return new Promise<LinkCandidate[]>((resolve) => { late = resolve; });
        return [MIETE];
      }),
    });
    renderScreen(api);
    const dlg = await openDialog(user);
    await dlg.findByText('Anlage Südbank');
    await user.type(dlg.getByLabelText('Text oder Betrag suchen'), 'Alt');
    await waitFor(() => expect(api.candidates).toHaveBeenCalledWith('Alt'));
    await user.clear(dlg.getByLabelText('Text oder Betrag suchen'));
    await user.type(dlg.getByLabelText('Text oder Betrag suchen'), 'Miete');
    expect(await dlg.findByText('Miete Dezember')).toBeTruthy();
    await act(async () => late([RUECK]));
    expect(dlg.queryByText('Rückzahlung Südbank')).toBeNull();
    expect(dlg.getByText('Miete Dezember')).toBeTruthy();
  });

  test('keine Treffer: „Keine passende Buchung gefunden.“', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({ candidates: vi.fn(async (q: string) => (q === '' ? [MIETE] : [])) }));
    const dlg = await openDialog(user);
    await user.type(dlg.getByLabelText('Text oder Betrag suchen'), 'xyz');
    expect(await dlg.findByText('Keine passende Buchung gefunden.')).toBeTruthy();
  });

  test('bei genau 50 Treffern steht der Hinweis auf die neuesten 50', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 50 }, (_, i) => ({ ...MIETE, transactionId: 100 + i, text: `Buchung ${i}` }));
    renderScreen(fakeApi({ candidates: vi.fn(async () => many) }));
    const dlg = await openDialog(user);
    expect(await dlg.findByText('Nur die neuesten 50 werden gezeigt.')).toBeTruthy();
  });
});

describe('Buchung wählen: Rolle und Verknüpfen', () => {
  test('Abgang setzt „Anlage“, Zugang „Rückzahlung“; eine andere Auswahl setzt die Rolle neu', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    const dlg = await openDialog(user);
    await user.click(await dlg.findByRole('radio', { name: /Anlage Südbank/ }));
    expect(dlg.getByRole('button', { name: 'Anlage' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(dlg.getByRole('radio', { name: /Rückzahlung Südbank/ }));
    expect(dlg.getByRole('button', { name: 'Rückzahlung' }).getAttribute('aria-pressed')).toBe('true');
    // Die Rolle lässt sich ändern …
    await user.click(dlg.getByRole('button', { name: 'Zinsen' }));
    expect(dlg.getByRole('button', { name: 'Zinsen' }).getAttribute('aria-pressed')).toBe('true');
    // … und eine andere Auswahl setzt sie neu.
    await user.click(dlg.getByRole('radio', { name: /Anlage Südbank/ }));
    expect(dlg.getByRole('button', { name: 'Anlage' }).getAttribute('aria-pressed')).toBe('true');
  });

  test('bei „Rückzahlung“ steht der Hinweis auf das Ende; „Verknüpfen“ ist ohne Auswahl deaktiviert', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    const dlg = await openDialog(user);
    const link = dlg.getByRole('button', { name: 'Verknüpfen' }) as HTMLButtonElement;
    expect(link.disabled).toBe(true);
    await user.click(await dlg.findByRole('radio', { name: /Rückzahlung Südbank/ }));
    expect(dlg.getByText('Beendet das Festgeld zum 16.12.2026.')).toBeTruthy();
    expect(link.disabled).toBe(false);
  });

  test('Verknüpfen ruft link mit Rolle auf; der Dialog schließt sich', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const dlg = await openDialog(user);
    await user.click(await dlg.findByRole('radio', { name: /Anlage Südbank/ }));
    await user.click(dlg.getByRole('button', { name: 'Verknüpfen' }));
    await waitFor(() => expect(dialogEl()).toBeNull());
    expect(api.link).toHaveBeenCalledTimes(1);
    expect(api.link).toHaveBeenCalledWith(1, 12, 'open');
  });

  test('Doppelklick auf „Verknüpfen“ verknüpft nur einmal', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    const api = fakeApi({ link: vi.fn(() => new Promise((resolve) => { finish = () => resolve(OK); })) });
    renderScreen(api);
    const dlg = await openDialog(user);
    await user.click(await dlg.findByRole('radio', { name: /Anlage Südbank/ }));
    const link = dlg.getByRole('button', { name: 'Verknüpfen' });
    await user.dblClick(link);
    expect(api.link).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  test('Pfeiltasten wechseln die Auswahl; Enter im Suchfeld verknüpft nichts', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api);
    const dlg = await openDialog(user);
    const first = await dlg.findByRole('radio', { name: /Anlage Südbank/ });
    await user.click(first);
    await user.keyboard('{ArrowDown}');
    expect((dlg.getByRole('radio', { name: /Rückzahlung Südbank/ }) as HTMLInputElement).checked).toBe(true);
    expect(dlg.getByRole('button', { name: 'Rückzahlung' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(dlg.getByLabelText('Text oder Betrag suchen'));
    await user.keyboard('{Enter}');
    expect(api.link).not.toHaveBeenCalled();
    expect(dialogEl()).not.toBeNull();
  });
});

describe('Buchung wählen: Fehler und Schließen', () => {
  test('booking_linked: die Meldung steht im Dialog, der Dialog bleibt offen', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      link: vi.fn(async () => { throw Object.assign(new Error('linked'), { code: 'booking_linked' }); }),
    });
    renderScreen(api);
    const dlg = await openDialog(user);
    await user.click(await dlg.findByRole('radio', { name: /Anlage Südbank/ }));
    await user.click(dlg.getByRole('button', { name: 'Verknüpfen' }));
    expect((await dlg.findByRole('alert')).textContent).toContain('Die Buchung gehört schon zu einem anderen Festgeld.');
    expect(dialogEl()).not.toBeNull();
  });

  test('Esc schließt nur den Dialog, das Seitenblatt bleibt offen', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi());
    await openDialog(user);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(dialogEl()).toBeNull());
    expect(sheetEl().classList.contains('on')).toBe(true);
  });
});

/** Zwei Festgelder im Bericht: Südbank und Nordbank. */
function zwei(month = '2026-12'): DepositReport {
  const entry = (deposit: Deposit) => ({
    deposit,
    maturity: '2027-06-01',
    closeDate: null,
    due: false,
    stand: { cents: 1520000, expression: null, kind: 'computed' },
    suggestedCents: null,
  });
  return report({ month, deposits: [entry(SUEDBANK), entry(NORD)] } as Partial<DepositReport>);
}

describe('Buchung verteilen: Aufteilung im Dialog', () => {
  test('Betragsfelder tragen den Festgeldnamen sichtbar; das aktuelle ist mit dem offenen Rest vorausgefüllt', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({ report: vi.fn(async (month: string) => zwei(month)), candidates: vi.fn(async () => [RUECK]) }));
    const dlg = await openDialog(user);
    await user.click(await dlg.findByRole('radio', { name: /Rückzahlung Südbank/ }));
    await user.click(dlg.getByRole('button', { name: 'Auf mehrere verteilen' }));
    expect((dlg.getByRole('textbox', { name: 'Südbank' }) as HTMLInputElement).value).toBe('15.420,00');
    expect((dlg.getByRole('textbox', { name: 'Nordbank' }) as HTMLInputElement).value).toBe('');
  });

  test('Speichern ruft shareBooking mit Beträgen im Vorzeichen der Buchung', async () => {
    const user = userEvent.setup();
    const api = fakeApi({ report: vi.fn(async (month: string) => zwei(month)) });
    renderScreen(api);
    const dlg = await openDialog(user);
    await user.click(await dlg.findByRole('radio', { name: /Anlage Südbank/ }));
    await user.click(dlg.getByRole('button', { name: 'Auf mehrere verteilen' }));
    await user.clear(dlg.getByRole('textbox', { name: 'Südbank' }));
    await user.type(dlg.getByRole('textbox', { name: 'Südbank' }), '-10.000,00');
    await user.type(dlg.getByRole('textbox', { name: 'Nordbank' }), '-5.000,00');
    await user.click(dlg.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(dialogEl()).toBeNull());
    expect(api.shareBooking).toHaveBeenCalledWith(12, [
      { depositId: 1, role: 'open', cents: -1000000 },
      { depositId: 2, role: 'open', cents: -500000 },
    ]);
    expect(api.link).not.toHaveBeenCalled();
  });

  test('„Offen“ rechnet die Eingaben mit; eine zu große Summe sperrt „Speichern“', async () => {
    const user = userEvent.setup();
    const api = fakeApi({ report: vi.fn(async (month: string) => zwei(month)), candidates: vi.fn(async () => [RUECK]) });
    renderScreen(api);
    const dlg = await openDialog(user);
    await user.click(await dlg.findByRole('radio', { name: /Rückzahlung Südbank/ }));
    await user.click(dlg.getByRole('button', { name: 'Auf mehrere verteilen' }));
    const save = dlg.getByRole('button', { name: 'Speichern' }) as HTMLButtonElement;
    await user.type(dlg.getByRole('textbox', { name: 'Nordbank' }), '1,00');
    expect(save.disabled).toBe(true);
    await user.clear(dlg.getByRole('textbox', { name: 'Südbank' }));
    await user.type(dlg.getByRole('textbox', { name: 'Südbank' }), '10.000,00');
    await user.clear(dlg.getByRole('textbox', { name: 'Nordbank' }));
    await user.type(dlg.getByRole('textbox', { name: 'Nordbank' }), '5.000,00');
    expect(dlg.getByText('Offen: 420,00 €')).toBeTruthy();
    expect(save.disabled).toBe(false);
    await user.click(save);
    await waitFor(() => expect(dialogEl()).toBeNull());
    expect(api.shareBooking).toHaveBeenCalledWith(11, [
      { depositId: 1, role: 'repayment', cents: 1000000 },
      { depositId: 2, role: 'repayment', cents: 500000 },
    ]);
  });

  test('teilweise verteilte Buchung zeigt „offen 5.000,00 € von 25.000,00 €“', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({ candidates: vi.fn(async () => [TEIL]) }));
    const dlg = await openDialog(user);
    expect(await dlg.findByText('offen 5.000,00 € von 25.000,00 €')).toBeTruthy();
  });
});

describe('Buchung verteilen: Vorschläge und Anzeige', () => {
  const SPLIT: LinkCandidate = {
    ...RUECK,
    shares: [
      { depositId: 1, name: 'Südbank', role: 'repayment', cents: 1000000 },
      { depositId: 2, name: 'Nordbank', role: 'repayment', cents: 542000 },
    ],
  };

  test('Vorschlag mit shares nennt alle Festgelder mit Betrag; „Verknüpfen“ ruft shareBooking mit genau diesen Teilen', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      report: vi.fn(async (month: string) => zwei(month)),
      detail: vi.fn(async () => detail({
        suggestions: [{
          role: 'repayment',
          date: '2026-12-16',
          candidates: [SPLIT],
          shares: [{ depositId: 1, role: 'repayment', cents: 1000000 }, { depositId: 2, role: 'repayment', cents: 542000 }],
        }],
      })),
    });
    renderScreen(api);
    const s = within(await openSheet(user));
    expect(s.getByText('Nordbank')).toBeTruthy();
    await user.click(s.getByRole('button', { name: 'Verknüpfen' }));
    await waitFor(() => expect(api.shareBooking).toHaveBeenCalledTimes(1));
    expect(api.shareBooking).toHaveBeenCalledWith(11, [
      { depositId: 1, role: 'repayment', cents: 1000000 },
      { depositId: 2, role: 'repayment', cents: 542000 },
    ]);
    expect(api.link).not.toHaveBeenCalled();
  });

  test('Vorschlag ohne Anteile des anderen Festgelds behält dessen Anteile', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      report: vi.fn(async (month: string) => zwei(month)),
      detail: vi.fn(async () => detail({
        suggestions: [{ role: 'repayment', date: '2026-12-16', candidates: [SPLIT], shares: [{ depositId: 1, role: 'repayment', cents: 1000000 }] }],
      })),
    });
    renderScreen(api);
    const s = within(await openSheet(user));
    await user.click(s.getByRole('button', { name: 'Verknüpfen' }));
    await waitFor(() => expect(api.shareBooking).toHaveBeenCalledTimes(1));
    expect(api.shareBooking).toHaveBeenCalledWith(11, [
      { depositId: 1, role: 'repayment', cents: 1000000 },
      { depositId: 2, role: 'repayment', cents: 542000 },
    ]);
  });

  test('verknüpfte Buchung mit Teilbetrag zeigt „Teil von 15.420,00 €“ und bei check „Aufteilung prüfen“', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi({
      detail: vi.fn(async () => detail({
        bookings: [{ transactionId: 11, role: 'repayment', date: '2026-12-16', text: 'Rückzahlung Südbank', accountId: 1, cents: 1000000, totalCents: 1542000, check: true }],
      })),
    }));
    const s = within(await openSheet(user));
    expect(await s.findByText(/Teil von 15\.420,00 €/)).toBeTruthy();
    expect(s.getByText('Aufteilung prüfen')).toBeTruthy();
  });
});

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Deposit, DepositDetail, DepositReport, DepositTerms, SplitInput, SplitPreview } from '@mosaix/core';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { BalancesApi } from '../../src/renderer/src/api/balances';
import type { DepositsApi } from '../../src/renderer/src/api/deposits';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { DepositsScreen } from '../../src/renderer/src/deposits/DepositsScreen';
import { SplitDialog } from '../../src/renderer/src/deposits/SplitDialog';
import { setLocale } from '../../src/renderer/src/i18n';

// Das Diagramm ist ECharts; hier nicht gebraucht.
vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: ({ ariaLabel }: { ariaLabel: string }) => <div role="img" aria-label={ariaLabel} />,
}));

beforeEach(() => {
  setLocale('de');
});

/** Stand vor dem Aufteilen: 30.000,00 €. */
const STAND = 3000000;
const TERMS: DepositTerms = { principalCents: STAND, rateMilli: 2750, start: '2025-06-01', months: 24, mode: 'end' };
const RAISIN: Deposit = { id: 1, name: 'Raisin', terms: TERMS, closedOn: null, sortOrder: 0 };
const SPARPLAN: Deposit = {
  id: 2,
  name: 'Sparplan',
  terms: { principalCents: 0, rateMilli: 2750, start: '2025-06-01', months: 0, mode: 'compound', saving: { cents: 10000, everyMonths: 1 } },
  closedOn: null,
  sortOrder: 0,
};

/** Nur aus Excel bekannt: eine Summe ohne Vertragsdaten. */
const SUMME: Deposit = { ...RAISIN, terms: null };

/** Eine Anlage von 10.000 €, auf Bank A verteilt; die Buchung gehört zu Raisin. */
const ANLAGE = { transactionId: 11, role: 'open' as const, date: '2025-06-01', text: 'Anlage Raisin', cents: -1000000 };

/** Vorschau wie der Server sie rechnet: Summe der Teile gegen den Stand, eine Buchung mit Vorschlag. */
function previewFor(input: SplitInput, over: Partial<SplitPreview> = {}): SplitPreview {
  const partsCents = input.parts.reduce((sum, p) => sum + p.terms.principalCents, 0);
  const slots = input.parts.length + (input.keepRest ? 1 : 0);
  const shares = Array.from({ length: slots }, (_, i) => (i === 0 ? ANLAGE.cents : 0));
  return {
    standCents: STAND,
    partsCents,
    restCents: STAND - partsCents,
    deviations: [],
    bookings: [{ ...ANLAGE, shares }],
    ...over,
  };
}

const OK = { canUndo: true, canRedo: false };

function fakeApi(over: Record<string, unknown> = {}) {
  return {
    report: vi.fn(async (month: string) => report(month)),
    due: vi.fn(async () => ({ count: 0 })),
    detail: vi.fn(async () => detail()),
    candidates: vi.fn(async () => []),
    setStand: vi.fn(async () => OK),
    link: vi.fn(async () => OK),
    unlink: vi.fn(async () => OK),
    update: vi.fn(async () => OK),
    remove: vi.fn(async () => OK),
    create: vi.fn(async () => ({ ...OK, id: 9 })),
    splitPreview: vi.fn(async (_id: number, input: SplitInput) => previewFor(input)),
    split: vi.fn(async () => ({ ...OK, ids: [3, 4] })),
    ...over,
  };
}
type FakeApi = ReturnType<typeof fakeApi>;

function report(month: string, deposit: Deposit = RAISIN): DepositReport {
  return {
    month,
    today: '2026-12-27',
    availableCents: 500000,
    availableComplete: true,
    boundCents: STAND,
    dueCents: 0,
    receivedCents: 0,
    expectedCents: 0,
    savings: [],
    names: [deposit.name],
    deposits: [{
      deposit,
      maturity: '2027-06-01',
      closeDate: null,
      due: false,
      stand: { cents: STAND, expression: null, kind: 'computed' },
      suggestedCents: null,
    }],
    stands: [],
    interest: [],
  } as unknown as DepositReport;
}

function detail(deposit: Deposit = RAISIN): DepositDetail {
  return {
    deposit,
    month: '2026-12',
    maturity: '2027-06-01',
    closeDate: null,
    due: false,
    totalInterestCents: 0,
    stand: { cents: STAND, expression: null, kind: 'computed' },
    months: [{ month: '2026-12', stand: { cents: STAND, expression: null, kind: 'computed' }, editable: true }],
    bookings: [],
    suggestions: [],
  } as DepositDetail;
}

function fakeLedger() {
  return {
    history: vi.fn(async () => OK),
    undo: vi.fn(async () => OK),
    redo: vi.fn(async () => OK),
    accounts: vi.fn(async () => []),
  } as unknown as LedgerApi;
}

function fakeBalances() {
  return { bankAccounts: vi.fn(async () => []) } as unknown as BalancesApi;
}

/** Das Dialogfeld allein: die erste Zeile ist das bisherige Festgeld, die zweite leer. */
function renderDialog(api: FakeApi, onSplit = vi.fn(async (_input: SplitInput & { shares: Record<string, number[]> }) => undefined), deposit: Deposit = RAISIN) {
  const onClose = vi.fn();
  render(
    <SplitDialog
      api={api as unknown as DepositsApi}
      deposit={deposit}
      month="2026-12"
      standCents={STAND}
      today="2026-12-27"
      names={['Raisin']}
      onSplit={onSplit}
      onClose={onClose}
    />,
  );
  return { onSplit, onClose };
}

/** Füllt eine Zeile aus. Zeilen nummeriert ab 0. */
async function fillRow(user: ReturnType<typeof userEvent.setup>, row: number, name: string, amount: string) {
  const rows = screen.getAllByRole('group').filter((g) => g.classList.contains('dep-split-row'));
  const r = within(rows[row]!);
  for (const label of ['Bezeichnung', 'Betrag in €', 'Zinssatz in % pro Jahr']) await user.clear(r.getByLabelText(label));
  await user.type(r.getByLabelText('Bezeichnung'), name);
  await user.type(r.getByLabelText('Betrag in €'), amount);
  await user.type(r.getByLabelText('Zinssatz in % pro Jahr'), '2,75');
  await user.clear(r.getByLabelText('Laufzeit in Monaten'));
  await user.type(r.getByLabelText('Laufzeit in Monaten'), '24');
}

/** Bei der Excel-Summe: zwei Verträge neben der ersten Zeile, die den Rest behält. */
async function fillTwoNew(user: ReturnType<typeof userEvent.setup>) {
  await fillRow(user, 1, 'Bank A', '10.000,00');
  await user.click(screen.getByRole('button', { name: 'Vertrag hinzufügen' }));
  await fillRow(user, 2, 'Bank B', '15.000,00');
}

const amountOfRow = (row: number) => (screen.getAllByLabelText(/Betrag in €|Startkapital/)[row] as HTMLInputElement).value;

const splitButton = () => screen.getByRole('button', { name: 'Aufteilen' });

describe('Dialog Aufteilen: Zeilen und Vorschau', () => {
  test('die erste Zeile ist mit dem bisherigen Festgeld vorausgefüllt, die zweite leer', () => {
    renderDialog(fakeApi());
    const names = screen.getAllByLabelText('Bezeichnung') as HTMLInputElement[];
    expect(names.map((n) => n.value)).toEqual(['Raisin', '']);
    expect(amountOfRow(0)).toBe('30.000,00');
    expect((screen.getAllByLabelText('Zinssatz in % pro Jahr')[0] as HTMLInputElement).value).toBe('2,75');
    expect((splitButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  test('die erste Zeile bekommt, was die anderen übrig lassen, bis sie selbst getippt wird', async () => {
    const user = userEvent.setup();
    renderDialog(fakeApi());
    await fillRow(user, 1, 'Bank B', '10.000,00');
    expect(amountOfRow(0)).toBe('20.000,00');
    expect(await screen.findByText('Verteilt 30.000,00 € · Rest 0,00 €')).toBeTruthy();
    expect((splitButton() as HTMLButtonElement).disabled).toBe(false);
    await user.clear(screen.getAllByLabelText('Betrag in €')[0]!);
    await user.type(screen.getAllByLabelText('Betrag in €')[0]!, '5.000,00');
    expect(await screen.findByText('15.000,00 € noch auf keinen Vertrag verteilt.')).toBeTruthy();
    expect((splitButton() as HTMLButtonElement).disabled).toBe(true);
  });

  test('ohne Vertragsdaten bleibt die erste Zeile als Rest, ein Vertrag genügt', async () => {
    const user = userEvent.setup();
    const onSplit = vi.fn(async (_input: SplitInput & { shares: Record<string, number[]> }) => undefined);
    renderDialog(fakeApi(), onSplit, SUMME);
    await fillRow(user, 1, 'Bank A', '10.000,00');
    expect(amountOfRow(0)).toBe('20.000,00');
    expect(await screen.findByText('Verteilt 10.000,00 € · Rest 20.000,00 €')).toBeTruthy();
    await user.click(splitButton());
    await waitFor(() => expect(onSplit).toHaveBeenCalledTimes(1));
    expect(onSplit.mock.calls[0]![0].parts.map((part) => part.name)).toEqual(['Bank A']);
    expect(onSplit.mock.calls[0]![0].keepRest).toBe(true);
  });

  test('eine hinzugefügte Zeile lässt sich wieder entfernen', async () => {
    const user = userEvent.setup();
    renderDialog(fakeApi());
    expect(screen.queryByRole('button', { name: 'Entfernen' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Vertrag hinzufügen' }));
    await user.click(screen.getByRole('button', { name: 'Entfernen' }));
    expect(screen.getAllByLabelText('Bezeichnung')).toHaveLength(2);
  });

  test('der Rest bleibt stehen oder geht an einen der Verträge, und zurück', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderDialog(api, undefined, SUMME);
    await user.click(screen.getByRole('button', { name: 'Vertrag hinzufügen' }));
    await fillRow(user, 1, 'Bank B', '10.000,00');
    await fillRow(user, 2, 'Bank C', '15.000,00');
    expect(screen.getByText(/^Rest 5\.000,00\s€$/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Bank C' }));
    expect(screen.getByText(/^Mit dem Rest von 5\.000,00\s€\.$/)).toBeTruthy();
    await waitFor(() => expect(api.splitPreview).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      parts: [
        expect.objectContaining({ name: 'Bank B', terms: expect.objectContaining({ principalCents: 1000000 }) }),
        expect.objectContaining({ name: 'Bank C', terms: expect.objectContaining({ principalCents: 2000000 }) }),
      ],
    })));

    await user.click(screen.getByText('Bleibt stehen'));
    await waitFor(() => expect(api.splitPreview).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      parts: [expect.anything(), expect.objectContaining({ terms: expect.objectContaining({ principalCents: 1500000 }) })],
      keepRest: true,
    })));
  });

  test('abweichende Monate stehen mit altem und neuem Betrag da', async () => {
    const user = userEvent.setup();
    renderDialog(fakeApi({
      splitPreview: vi.fn(async (_id: number, input: SplitInput) => previewFor(input, {
        deviations: [{ month: '2025-12', oldCents: 3000000, newCents: 2500000 }],
      })),
    }));
    await fillRow(user, 1, 'Bank B', '10.000,00');
    expect(await screen.findByText('In diesen Monaten weicht die Summe vom bisherigen Stand ab')).toBeTruthy();
    expect(screen.getByText(/30\.000,00 €.*25\.000,00 €/)).toBeTruthy();
  });

  test('späte Vorschau überschreibt keine neuere', async () => {
    const user = userEvent.setup();
    const answers: { input: SplitInput; resolve: (p: SplitPreview) => void }[] = [];
    const api = fakeApi({
      splitPreview: vi.fn((_id: number, input: SplitInput) => new Promise<SplitPreview>((resolve) => {
        answers.push({ input, resolve });
      })),
    });
    renderDialog(api, undefined, SUMME);
    await fillTwoNew(user);
    await waitFor(() => expect(answers.length).toBe(1));
    // Ein weiterer Tastendruck löst eine zweite, neuere Vorschau aus.
    await user.type(screen.getAllByLabelText('Bezeichnung')[1]!, 'x');
    await waitFor(() => expect(answers.length).toBe(2));
    const [older, last] = answers as [typeof answers[number], typeof answers[number]];
    last.resolve(previewFor(last.input));
    expect(await screen.findByText('Verteilt 25.000,00 € · Rest 5.000,00 €')).toBeTruthy();
    older.resolve(previewFor(older.input, { partsCents: 1000000, restCents: 2000000 }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText('Verteilt 25.000,00 € · Rest 5.000,00 €')).toBeTruthy();
  });
});

describe('Dialog Aufteilen: Buchungen und Absenden', () => {
  test('ein geänderter Buchungsanteil geht mit in split', async () => {
    const user = userEvent.setup();
    const onSplit = vi.fn(async (_input: SplitInput & { shares: Record<string, number[]> }) => undefined);
    renderDialog(fakeApi(), onSplit, SUMME);
    await fillTwoNew(user);
    await screen.findByText('Verteilt 25.000,00 € · Rest 5.000,00 €');
    const share = await screen.findByRole('textbox', { name: 'Bank A' });
    await user.clear(share);
    await user.type(share, '-4.000,00');
    await user.click(splitButton());
    await waitFor(() => expect(onSplit).toHaveBeenCalledTimes(1));
    const input = onSplit.mock.calls[0]![0] as SplitInput & { shares: Record<string, number[]> };
    expect(input.parts.map((p) => p.name)).toEqual(['Bank A', 'Bank B']);
    expect(input.keepRest).toBe(true);
    expect(input.shares['11']![0]).toBe(-400000);
  });

  test('jedes Anteilsfeld trägt den Namen des Vertrags als sichtbare Beschriftung', async () => {
    const user = userEvent.setup();
    renderDialog(fakeApi(), undefined, SUMME);
    await fillTwoNew(user);
    await screen.findByText('Verteilt 25.000,00 € · Rest 5.000,00 €');
    const fields = Array.from(document.querySelectorAll<HTMLLabelElement>('.dep-share .dep-share-field'));
    // Zwei Verträge und der behaltene Rest, je mit sichtbarem Namen direkt vor dem Eingabefeld.
    expect(fields.map((f) => f.querySelector('span')?.textContent)).toEqual(['Bank A', 'Bank B', 'Raisin']);
    for (const field of fields) expect(field.querySelector('input')).not.toBeNull();
  });

  test('ein Serverfehler bleibt im Dialog, die Eingaben bleiben', async () => {
    const user = userEvent.setup();
    const onSplit = vi.fn(async () => {
      throw new Error('boom');
    });
    renderDialog(fakeApi(), onSplit, SUMME);
    await fillTwoNew(user);
    await screen.findByText('Verteilt 25.000,00 € · Rest 5.000,00 €');
    await user.click(splitButton());
    expect((await screen.findByRole('alert')).textContent).toContain('boom');
    expect((screen.getAllByLabelText('Bezeichnung')[1] as HTMLInputElement).value).toBe('Bank A');
  });
});

describe('Seitenblatt: Aufteilen', () => {
  function sheetEl(): HTMLElement {
    return document.querySelector('aside.dep-sheet') as HTMLElement;
  }

  function renderScreen(api: FakeApi, deposit: Deposit) {
    const reportFor = (month: string) => report(month, deposit);
    return render(
      <DepositsScreen
        bookId="book"
        api={{ ...api, report: vi.fn(async (m: string) => reportFor(m)), detail: vi.fn(async () => detail(deposit)) } as unknown as DepositsApi}
        ledger={fakeLedger()}
        balances={fakeBalances()}
        month="2026-12"
        registerActions={vi.fn()}
        onOpenImport={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
  }

  test('„Aufteilen …“ steht bei einem Festgeld', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi(), RAISIN);
    await user.click(await screen.findByRole('button', { name: /Raisin/ }));
    await waitFor(() => expect(sheetEl().querySelector('.dep-sheet-stand')).not.toBeNull());
    expect(within(sheetEl()).getByRole('button', { name: 'Aufteilen …' })).toBeTruthy();
  });

  test('bei einem Sparplan steht „Aufteilen …“ auch', async () => {
    const user = userEvent.setup();
    renderScreen(fakeApi(), SPARPLAN);
    await user.click(await screen.findByRole('button', { name: /Sparplan/ }));
    await waitFor(() => expect(sheetEl().querySelector('.dep-sheet-stand')).not.toBeNull());
    expect(within(sheetEl()).getByRole('button', { name: 'Aufteilen …' })).toBeTruthy();
  });

  test('ohne Vertragsdaten (Excel-Summe) gibt es „Aufteilen …“, und der Dialog teilt', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    const ohneVertrag: Deposit = { ...RAISIN, terms: null };
    renderScreen(api, ohneVertrag);
    await user.click(await screen.findByRole('button', { name: /Raisin/ }));
    await waitFor(() => expect(sheetEl().querySelector('.dep-sheet-stand')).not.toBeNull());
    await user.click(within(sheetEl()).getByRole('button', { name: 'Aufteilen …' }));
    const dlg = within(await screen.findByRole('dialog'));
    await fillTwoNew(user);
    await dlg.findByText('Verteilt 25.000,00 € · Rest 5.000,00 €');
    expect(api.splitPreview).toHaveBeenCalled();
    await user.click(dlg.getByRole('button', { name: 'Aufteilen' }));
    await waitFor(() => expect(api.split).toHaveBeenCalledTimes(1));
  });

  test('nach dem Aufteilen schließt das Blatt, die Meldung bietet Rückgängig', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    renderScreen(api, RAISIN);
    await user.click(await screen.findByRole('button', { name: /Raisin/ }));
    await waitFor(() => expect(sheetEl().querySelector('.dep-sheet-stand')).not.toBeNull());
    await user.click(within(sheetEl()).getByRole('button', { name: 'Aufteilen …' }));
    const dlg = within(await screen.findByRole('dialog'));
    await fillRow(user, 1, 'Bank B', '10.000,00');
    await dlg.findByText('Verteilt 30.000,00 € · Rest 0,00 €');
    await user.click(dlg.getByRole('button', { name: 'Aufteilen' }));
    await waitFor(() => expect(api.split).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Festgeld aufgeteilt')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Rückgängig' }).length).toBeGreaterThan(0);
    await waitFor(() => expect(sheetEl().classList.contains('on')).toBe(false));
  });
});

describe('Dialog Aufteilen: Sparpläne', () => {
  const rowsOf = () => screen.getAllByRole('group').filter((g) => g.classList.contains('dep-split-row'));

  test('ein Festgeld startet mit zwei Festgeld-Zeilen', () => {
    renderDialog(fakeApi());
    for (const row of rowsOf()) expect(within(row).queryByLabelText('Rate in €')).toBeNull();
  });

  test('ein Sparplan startet mit zwei Sparplan-Zeilen', () => {
    render(
      <SplitDialog api={fakeApi() as unknown as DepositsApi} deposit={SPARPLAN} month="2026-12" standCents={STAND} today="2026-12-27" names={['Sparplan']} onSplit={vi.fn()} onClose={vi.fn()} />,
    );
    expect(rowsOf()).toHaveLength(2);
    for (const row of rowsOf()) expect(within(row).getByLabelText('Rate in €')).toBeTruthy();
  });

  test('eine neue Zeile übernimmt die Art der vorigen', async () => {
    const user = userEvent.setup();
    render(
      <SplitDialog api={fakeApi() as unknown as DepositsApi} deposit={SPARPLAN} month="2026-12" standCents={STAND} today="2026-12-27" names={['Sparplan']} onSplit={vi.fn()} onClose={vi.fn()} />,
    );
    await user.click(screen.getByRole('button', { name: 'Vertrag hinzufügen' }));
    expect(rowsOf()).toHaveLength(3);
    expect(within(rowsOf()[2]!).getByLabelText('Rate in €')).toBeTruthy();
  });

  test('eine Zeile als Sparplan teilt; die Vorschau und das Teilen schicken die Rate mit', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    const { onSplit } = renderDialog(api);
    await user.click(within(rowsOf()[1]!).getByRole('button', { name: 'Sparplan' }));
    const r = within(rowsOf()[1]!);
    await user.type(r.getByLabelText('Bezeichnung'), 'Bank B');
    await user.type(r.getByLabelText('Rate in €'), '100');
    await user.type(r.getByLabelText('Zinssatz in % pro Jahr'), '2,75');
    await waitFor(() => expect(api.splitPreview).toHaveBeenLastCalledWith(1, expect.objectContaining({
      parts: [expect.any(Object), expect.objectContaining({ name: 'Bank B', terms: expect.objectContaining({ saving: { cents: 10000, everyMonths: 1 } }) })],
    })));
    await user.click(screen.getByRole('button', { name: 'Aufteilen' }));
    await waitFor(() => expect(onSplit).toHaveBeenCalledTimes(1));
    expect(onSplit.mock.calls[0]![0].parts[1]!.terms.saving).toEqual({ cents: 10000, everyMonths: 1 });
  });
});

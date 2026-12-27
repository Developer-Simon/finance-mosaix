import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Deposit, DepositDetail, DepositReport } from '@mosaix/core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { BalancesApi } from '../../src/renderer/src/api/balances';
import type { DepositsApi } from '../../src/renderer/src/api/deposits';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { DepositDialog } from '../../src/renderer/src/deposits/DepositDialog';
import { type DepositForm, emptyForm, formOf } from '../../src/renderer/src/deposits/formModel';
import { DepositsScreen } from '../../src/renderer/src/deposits/DepositsScreen';
import { UndoToast } from '../../src/renderer/src/deposits/UndoToast';
import { setLocale } from '../../src/renderer/src/i18n';

// Das Diagramm ist ECharts; hier nicht gebraucht.
vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: ({ ariaLabel }: { ariaLabel: string }) => <div role="img" aria-label={ariaLabel} />,
}));

beforeEach(() => {
  setLocale('de');
});

afterEach(() => {
  vi.useRealTimers();
});

/** Eingaben wie getippt: 15.000 € zu 2,8 % ab 15.12.2025 für 12 Monate, Zinsen am Ende. */
const FILLED: DepositForm = {
  name: 'Südbank',
  amount: '15.000',
  rate: '2,8',
  start: '2025-12-15',
  months: '12',
  mode: 'end',
};

/** Bericht mit einem Tagesgeldkonto und einem Festgeld. */
function report(): DepositReport {
  return {
    month: '2026-12',
    today: '2026-12-23',
    availableCents: 500000,
    availableComplete: true,
    boundCents: 1500000,
    dueCents: 0,
    receivedCents: 0,
    expectedCents: 0,
    savings: [{ bankAccountId: 1, name: 'Tagesgeld', rateMilli: 1800, standCents: 500000, receivedCents: 0 }],
    deposits: [{
      deposit: {
        id: 10,
        name: 'Nordbank',
        terms: { principalCents: 1500000, rateMilli: 2800, start: '2026-06-01', months: 12, mode: 'end' },
        closedOn: null,
        sortOrder: 0,
      },
      maturity: '2027-06-01',
      closeDate: null,
      due: false,
      stand: { cents: 1500000, expression: null, kind: 'computed' },
      suggestedCents: null,
    }],
    stands: [],
    interest: [],
  } as unknown as DepositReport;
}

/** Einzelheiten zu Nordbank, damit das Blatt öffnet. */
function detail(): DepositDetail {
  return {
    deposit: report().deposits[0]!.deposit,
    month: '2026-12',
    maturity: '2027-06-01',
    closeDate: null,
    due: false,
    totalInterestCents: 0,
    stand: { cents: 1500000, expression: null, kind: 'computed' },
    months: [],
    bookings: [],
    suggestions: [],
  } as DepositDetail;
}

function fakeDeposits(createImpl?: () => Promise<unknown>) {
  return {
    report: vi.fn(async () => report()),
    due: vi.fn(async () => ({ count: 0 })),
    detail: vi.fn(async () => detail()),
    create: vi.fn(createImpl ?? (async () => ({ canUndo: true, canRedo: false, id: 11 }))),
    update: vi.fn(async () => ({ canUndo: true, canRedo: false })),
  } as unknown as DepositsApi & {
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
}

function fakeLedger() {
  return {
    accounts: vi.fn(async () => []),
    history: vi.fn(async () => ({ canUndo: true, canRedo: false })),
    undo: vi.fn(async () => ({ canUndo: false, canRedo: true })),
    redo: vi.fn(async () => ({ canUndo: true, canRedo: false })),
  } as unknown as LedgerApi & { undo: ReturnType<typeof vi.fn> };
}

function renderScreen(api: DepositsApi, ledger: LedgerApi) {
  const registerActions = vi.fn();
  const onChanged = vi.fn();
  render(
    <DepositsScreen
      bookId="book"
      api={api}
      ledger={ledger}
      balances={{} as BalancesApi}
      month="2026-12"
      registerActions={registerActions}
      onOpenImport={vi.fn()}
      onChanged={onChanged}
    />,
  );
  return { registerActions, onChanged };
}

/** Füllt die Felder des Dialogs aus einem Formular. */
async function fill(user: ReturnType<typeof userEvent.setup>, form: DepositForm) {
  await user.type(screen.getByLabelText('Bezeichnung'), form.name);
  await user.type(screen.getByLabelText('Betrag in €'), form.amount);
  await user.type(screen.getByLabelText('Zinssatz in % pro Jahr'), form.rate);
  const start = screen.getByLabelText('Beginn') as HTMLInputElement;
  await user.clear(start);
  await user.type(start, form.start);
  const months = screen.getByLabelText('Laufzeit in Monaten');
  await user.clear(months);
  await user.type(months, form.months);
}

describe('DepositDialog: Vorschau', () => {
  test('zeigt Fälligkeit, Zinsen und Endstand', async () => {
    const user = userEvent.setup();
    render(<DepositDialog mode="create" initial={emptyForm('2026-12-23')} allowNoTerms={false} onSubmit={vi.fn()} onClose={vi.fn()} />);
    await fill(user, FILLED);
    expect(screen.getByText('15.12.2026')).toBeTruthy();
    expect(screen.getByText('420,00 €')).toBeTruthy();
    expect(screen.getByText('15.420,00 €')).toBeTruthy();
  });

  test('bei jährlicher Auszahlung heißt das dritte Feld „Rückzahlung“ und zeigt den Anlagebetrag', async () => {
    const user = userEvent.setup();
    render(<DepositDialog mode="create" initial={emptyForm('2026-12-23')} allowNoTerms={false} onSubmit={vi.fn()} onClose={vi.fn()} />);
    await fill(user, FILLED);
    await user.click(screen.getByRole('button', { name: 'Zinsen: am Ende der Laufzeit' }));
    await user.click(screen.getByRole('option', { name: 'jährlich auf das Girokonto ausgezahlt' }));
    expect(screen.getByText('Rückzahlung')).toBeTruthy();
    expect(screen.getByText('15.000,00 €')).toBeTruthy();
  });

  test('unvollständig: in allen drei Feldern „–“ und „Anlegen“ deaktiviert', async () => {
    const user = userEvent.setup();
    render(<DepositDialog mode="create" initial={emptyForm('2026-12-23')} allowNoTerms={false} onSubmit={vi.fn()} onClose={vi.fn()} />);
    await user.type(screen.getByLabelText('Bezeichnung'), 'Südbank');
    expect(screen.getAllByText('–')).toHaveLength(3);
    expect((screen.getByRole('button', { name: 'Anlegen' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('DepositDialog: Absenden', () => {
  test('ruft onSubmit mit den Vertragsdaten auf', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    render(<DepositDialog mode="create" initial={emptyForm('2026-12-23')} allowNoTerms={false} onSubmit={onSubmit} onClose={vi.fn()} />);
    await fill(user, FILLED);
    await user.click(screen.getByRole('button', { name: 'Anlegen' }));
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'Südbank',
      terms: { principalCents: 1500000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' },
    });
  });

  test('Doppelklick schickt nur einmal', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(() => new Promise<void>(() => undefined));
    render(<DepositDialog mode="create" initial={{ ...FILLED }} allowNoTerms={false} onSubmit={onSubmit} onClose={vi.fn()} />);
    await user.dblClick(screen.getByRole('button', { name: 'Anlegen' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test('ein abgelehnter Name lässt den Dialog offen, die Eingaben bleiben und die Meldung steht im Dialog', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => {
      throw Object.assign(new Error('duplicate'), { code: 'duplicate_name' });
    });
    const onClose = vi.fn();
    render(<DepositDialog mode="create" initial={{ ...FILLED }} allowNoTerms={false} onSubmit={onSubmit} onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'Anlegen' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Dieser Name ist schon vergeben');
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Bezeichnung') as HTMLInputElement).value).toBe('Südbank');
    expect((screen.getByLabelText('Betrag in €') as HTMLInputElement).value).toBe('15.000');
  });
});

describe('DepositDialog: Bearbeiten', () => {
  const noTerms: Deposit = { id: 3, name: 'Altbank', terms: null, closedOn: null, sortOrder: 0 };

  test('ohne Vertragsdaten ist nur der Name änderbar und es wird terms null geschickt', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    render(<DepositDialog mode="edit" initial={formOf(noTerms)} allowNoTerms onSubmit={onSubmit} onClose={vi.fn()} />);
    const name = screen.getByLabelText('Bezeichnung');
    await user.clear(name);
    await user.type(name, 'Neubank');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Neubank', terms: null });
  });
});

describe('DepositsScreen: anlegen', () => {
  test('Absenden legt an, schließt und meldet „Festgeld angelegt“; „Rückgängig“ ruft ledger.undo auf', async () => {
    const user = userEvent.setup();
    const api = fakeDeposits();
    const ledger = fakeLedger();
    const { onChanged } = renderScreen(api, ledger);
    await user.click(await screen.findByRole('button', { name: 'Festgeld anlegen' }));
    await fill(user, FILLED);
    await user.click(screen.getByRole('button', { name: 'Anlegen' }));

    expect(api.create).toHaveBeenCalledWith({
      name: 'Südbank',
      terms: { principalCents: 1500000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    const status = screen.getByRole('status');
    expect(within(status).getByText('Festgeld angelegt')).toBeTruthy();
    expect(onChanged).toHaveBeenCalled();

    await user.click(within(status).getByRole('button', { name: 'Rückgängig' }));
    expect(ledger.undo).toHaveBeenCalledTimes(1);
    expect(within(screen.getByRole('status')).queryByText('Festgeld angelegt')).toBeNull();
  });

  test('die Meldung verschwindet bei jeder weiteren Änderung, auch bei Strg+Z', async () => {
    const user = userEvent.setup();
    const api = fakeDeposits();
    const ledger = fakeLedger();
    const { registerActions } = renderScreen(api, ledger);
    await user.click(await screen.findByRole('button', { name: 'Festgeld anlegen' }));
    await fill(user, FILLED);
    await user.click(screen.getByRole('button', { name: 'Anlegen' }));
    expect(screen.getByText('Festgeld angelegt')).toBeTruthy();

    const undo = registerActions.mock.calls.at(-1)?.[0]?.undo as () => void;
    await act(async () => undo());
    expect(ledger.undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Festgeld angelegt')).toBeNull();
  });
});

describe('DepositsScreen: bearbeiten', () => {
  test('Bearbeiten im Blatt behält closedOn', async () => {
    const user = userEvent.setup();
    const api = fakeDeposits();
    const closed: Deposit = {
      id: 10,
      name: 'Nordbank',
      terms: { principalCents: 1500000, rateMilli: 2800, start: '2026-06-01', months: 12, mode: 'end' },
      closedOn: '2026-11-30',
      sortOrder: 0,
    };
    api.detail = vi.fn(async () => ({ ...detail(), deposit: closed })) as unknown as DepositsApi['detail'];
    renderScreen(api, fakeLedger());
    await user.click(await screen.findByRole('button', { name: /Nordbank/ }));
    await user.click(await screen.findByRole('button', { name: 'Bearbeiten' }));
    const name = screen.getByLabelText('Bezeichnung');
    await user.clear(name);
    await user.type(name, 'Nordbank neu');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(api.update).toHaveBeenCalledWith(10, expect.objectContaining({
      name: 'Nordbank neu',
      closedOn: '2026-11-30',
    }));
    expect(within(screen.getByRole('status')).getByText('Festgeld geändert')).toBeTruthy();
  });
});

describe('UndoToast', () => {
  test('verschwindet nach 6 s', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(<UndoToast toast={{ id: 1, text: 'Festgeld angelegt' }} onUndo={vi.fn()} onDismiss={onDismiss} />);
    act(() => vi.advanceTimersByTime(5900));
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(200));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  test('ohne Meldung bleibt der Statusbereich leer', () => {
    render(<UndoToast toast={null} onUndo={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.getByRole('status').textContent).toBe('');
  });
});

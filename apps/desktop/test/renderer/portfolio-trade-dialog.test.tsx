import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Trade } from '@mosaix/core/portfolio';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { PortfolioApi } from '../../src/renderer/src/api/portfolio';
import { TradeDialog, type TradeDialogProps } from '../../src/renderer/src/portfolio/TradeDialog';
import { setLocale } from '../../src/renderer/src/i18n';

const today = '2026-12-28';
const month = '2026-12';

const securities = [{ id: 1, name: 'Apple', isin: null, symbol: null, excelCode: null, sortOrder: 0 }];
const depots = [
  { id: 2, name: 'Trade Republic', bankAccountId: null, used: true },
  { id: 3, name: 'Leer', bankAccountId: null, used: false },
];

beforeEach(() => {
  setLocale('de');
});

/** Vorgang mit allen Feldern, für den Bestand im Dialog. */
function row(patch: Partial<Trade>): Trade & { booking: null } {
  return {
    id: 10, securityId: 1, depotId: 2, kind: 'buy', date: '2026-10-01', quantity: 500_000_000,
    amountCents: 50000, feeCents: 0, priceMicro: 10_000_000, split: null,
    source: 'manual', estimated: false, transactionId: null, booking: null, ...patch,
  };
}

/** Api mit Optionen und einem Wertpapierbericht; `trades` sind die Vorgänge des Wertpapiers 1. */
function apiOf(trades: (Trade & { booking: null })[] = []) {
  const api = {
    options: vi.fn(async () => ({ securities, depots })),
    detail: vi.fn(async () => ({
      security: securities[0], month, quantity: 0, price: null, valueCents: 0, investCents: 0, performance: null,
      dividendsByYear: [], depotNames: [], depots: [], trades, prices: [], chart: [],
    })),
    removeDepot: vi.fn(async () => ({ canUndo: true, canRedo: false })),
  };
  return api;
}

function setup(over: { api?: ReturnType<typeof apiOf>; props?: Partial<TradeDialogProps> } = {}) {
  const api = over.api ?? apiOf();
  const onSubmit = vi.fn(async (): Promise<void> => undefined);
  const onClose = vi.fn();
  render(<TradeDialog api={api as unknown as PortfolioApi} mode="create" securityId={1} month={month} today={today} onSubmit={onSubmit} onClose={onClose} {...over.props} />);
  return { api, onSubmit, onClose };
}

/** Wählt eine Option aus einem Auswahlfeld, das seinen Namen mit dem gewählten Wert trägt. */
async function pick(user: ReturnType<typeof userEvent.setup>, trigger: string, option: string) {
  await user.click(screen.getByRole('button', { name: trigger }));
  await user.click(screen.getByRole('option', { name: option }));
}

describe('Dialog: Vorgang eintragen', () => {
  test('Kauf schickt den Vorgang mit dem berechneten Betrag', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup();
    await user.type(await screen.findByLabelText('Stück'), '3');
    await user.type(screen.getByLabelText('Kurs in €'), '33,33');
    await user.type(screen.getByLabelText('Gebühren in €'), '1');
    expect(screen.getByLabelText('Bezahlter Betrag in €')).toHaveProperty('value', '100,99');
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      kind: 'buy', security: { id: 1 }, depot: null, date: today,
      quantity: 300_000_000, amountCents: 10099, feeCents: 100, priceMicro: 33_330_000, split: null,
    });
  });

  test('Verkauf rechnet den Erlös nach Gebühr', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup({ api: apiOf([row({ quantity: 500_000_000 })]) });
    await pick(user, 'Art: Kauf', 'Verkauf');
    await user.type(await screen.findByLabelText('Stück'), '3');
    await user.type(screen.getByLabelText('Kurs in €'), '33,33');
    await user.type(screen.getByLabelText('Gebühren in €'), '1');
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sell', amountCents: 9899, feeCents: 100 }));
  });

  test('Dividende nimmt den Betrag nach Steuern', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup();
    await pick(user, 'Art: Kauf', 'Dividende');
    await user.type(await screen.findByLabelText('Betrag nach Steuern in €'), '12,50');
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      kind: 'dividend', security: { id: 1 }, depot: null, date: today,
      quantity: 0, amountCents: 1250, feeCents: 0, priceMicro: null, split: null,
    });
  });

  test('ein Betrag von Hand überlebt den Artwechsel nicht', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup();
    await pick(user, 'Art: Kauf', 'Dividende');
    await user.type(await screen.findByLabelText('Betrag nach Steuern in €'), '20');
    await pick(user, 'Art: Dividende', 'Kauf');
    await user.type(await screen.findByLabelText('Stück'), '3');
    await user.type(screen.getByLabelText('Kurs in €'), '33,33');
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ kind: 'buy', amountCents: 9999 }));
  });

  test('Dividenden-Vorschau zählt einen Vorgang nach dem gezeigten Monat nicht', async () => {
    const user = userEvent.setup();
    const api = apiOf();
    api.detail.mockImplementation(async () => ({
      security: securities[0], month: '2026-11', quantity: 0, price: null, valueCents: 0, investCents: 0, performance: null,
      dividendsByYear: [{ year: 2026, cents: 1000 }], depotNames: [], depots: [], trades: [], prices: [], chart: [],
    }) as never);
    setup({ api, props: { month: '2026-11' } });
    await pick(user, 'Art: Kauf', 'Dividende');
    await user.type(await screen.findByLabelText('Betrag nach Steuern in €'), '12,50');
    // Das Datum ist heute (28.12.2026), der Monat 2026-11: die 12,50 zählen nicht.
    expect(await screen.findByText('10,00 €')).toBeTruthy();
    expect(screen.queryByText('22,50 €')).toBeNull();
  });

  test('Verkauf ist gesperrt, solange die Vorschau fehlt', async () => {
    const user = userEvent.setup();
    const api = apiOf();
    api.detail.mockImplementation(async () => { throw new Error('offline'); });
    const { onSubmit } = setup({ api });
    await pick(user, 'Art: Kauf', 'Verkauf');
    await user.type(await screen.findByLabelText('Stück'), '1');
    await user.type(screen.getByLabelText('Kurs in €'), '10');
    await screen.findByText(/offline/);
    expect((screen.getByRole('button', { name: 'Eintragen' }) as HTMLButtonElement).disabled).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('Split schickt „aus … werden …“', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup();
    await pick(user, 'Art: Kauf', 'Split');
    await user.type(await screen.findByLabelText('aus'), '1');
    await user.type(screen.getByLabelText('werden'), '2');
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      kind: 'split', security: { id: 1 }, depot: null, date: today,
      quantity: 0, amountCents: null, feeCents: 0, priceMicro: null, split: { new: 2, old: 1 },
    });
  });

  test('Anfangsbestand setzt den Stichtag auf den Ersten des Monats und nimmt das Invest', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup();
    await pick(user, 'Art: Kauf', 'Anfangsbestand');
    await user.type(await screen.findByLabelText('Stück'), '50');
    await user.type(screen.getByLabelText('Invest in € (optional)'), '2000');
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'open', date: '2026-12-01', quantity: 5_000_000_000, amountCents: 200000,
    }));
  });

  test('neues Wertpapier und neues Depot gehen in einem Aufruf', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup({ props: { securityId: undefined } });
    await user.type(await screen.findByLabelText('Name'), 'Tesla');
    await pick(user, 'Depot: Ohne Depot', 'Neues Depot');
    // Zwei Felder heißen „Name“: zuerst das Wertpapier, dann das Depot.
    const names = screen.getAllByLabelText('Name');
    await user.type(names[1]!, 'Zweites');
    await user.type(screen.getByLabelText('Stück'), '1');
    await user.type(screen.getByLabelText('Kurs in €'), '10');
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      security: { create: { name: 'Tesla', isin: null, symbol: null } },
      depot: { create: { name: 'Zweites' } },
    }));
  });

  test('zu wenig Stücke sperrt „Eintragen“ und nennt Depot und Stückzahl', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup({ api: apiOf([row({ quantity: 500_000_000, depotId: 2 })]) });
    await pick(user, 'Art: Kauf', 'Verkauf');
    await user.type(await screen.findByLabelText('Stück'), '9');
    await user.type(screen.getByLabelText('Kurs in €'), '10');
    expect(await screen.findByText('Bei Trade Republic liegen nur 5 Stück.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Eintragen' }) as HTMLButtonElement).disabled).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('späterer Verkauf nennt sein Datum', async () => {
    const user = userEvent.setup();
    setup({
      api: apiOf([
        row({ id: 11, kind: 'sell', date: '2026-12-05', quantity: 500_000_000, amountCents: 60000, depotId: null }),
        row({ quantity: 500_000_000, date: '2026-10-01', depotId: null }),
      ]),
    });
    await pick(user, 'Art: Kauf', 'Verkauf');
    await user.type(await screen.findByLabelText('Stück'), '1');
    await user.type(screen.getByLabelText('Kurs in €'), '10');
    const date = screen.getByLabelText('Datum') as HTMLInputElement;
    await user.clear(date);
    await user.type(date, '15.11.2026');
    expect(await screen.findByText('Für den Verkauf am 05.12.2026 fehlen Stücke.')).toBeTruthy();
  });

  test('ein Doppelklick trägt einen Vorgang ein', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup();
    await user.type(await screen.findByLabelText('Stück'), '1');
    await user.type(screen.getByLabelText('Kurs in €'), '10');
    const submit = screen.getByRole('button', { name: 'Eintragen' });
    onSubmit.mockImplementation(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    await user.dblClick(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });

  test('eine Ablehnung bleibt sichtbar, der Dialog bleibt offen', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => { throw Object.assign(new Error('duplicate'), { code: 'duplicate_name' }); });
    const { onClose } = setup({ props: { onSubmit } });
    await user.type(await screen.findByLabelText('Stück'), '1');
    await user.type(screen.getByLabelText('Kurs in €'), '10');
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    expect(await screen.findByText('Dieser Name ist schon vergeben')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('„Leeres Depot löschen“ entfernt ein ungenutztes Depot und lädt die Auswahl neu', async () => {
    const user = userEvent.setup();
    const { api } = setup();
    await pick(user, 'Depot: Ohne Depot', 'Leer');
    await user.click(await screen.findByRole('button', { name: 'Leeres Depot löschen' }));
    await waitFor(() => expect(api.removeDepot).toHaveBeenCalledWith(3));
    await waitFor(() => expect(api.options).toHaveBeenCalledTimes(2));
  });
});

test('ein Kauf lässt sich in eine kostenlose Gutschrift umstellen', async () => {
  const user = userEvent.setup();
  const bought = row({ quantity: 500_000_000, amountCents: 50000, priceMicro: 100_000_000 });
  const { onSubmit } = setup({ api: apiOf([bought]), props: { mode: 'edit', trade: bought } });
  await user.click(await screen.findByRole('button', { name: 'Gutschrift (0 €)' }));
  expect(screen.queryByLabelText('Kurs in €')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ kind: 'buy', quantity: 500_000_000, amountCents: 0, feeCents: 0, priceMicro: null }));
});

describe('Dialog: Übertrag', () => {
  test('Übertrag zeigt Von, Nach, Datum und Stück, aber keinen Kurs, keine Gebühr und keinen Betrag', async () => {
    const user = userEvent.setup();
    setup();
    await pick(user, 'Art: Kauf', 'Übertrag');
    expect(await screen.findByText('Von Depot')).toBeTruthy();
    expect(screen.getByText('Nach Depot')).toBeTruthy();
    expect(screen.getByLabelText('Stück')).toBeTruthy();
    expect(screen.queryByLabelText('Kurs')).toBeNull();
    expect(screen.queryByLabelText('Gebühr')).toBeNull();
    expect(screen.queryByLabelText('Bezahlter Betrag in €')).toBeNull();
  });

  test('Übertrag schickt Quelle, Ziel und Stück', async () => {
    const user = userEvent.setup();
    // Im Quelldepot liegen Stücke, sonst wäre der Übertrag unterdeckt.
    const { onSubmit } = setup({ api: apiOf([row({})]) });
    await pick(user, 'Art: Kauf', 'Übertrag');
    await user.click(screen.getByRole('button', { name: /^Von Depot/ }));
    await user.click(screen.getByRole('option', { name: 'Trade Republic' }));
    await user.click(screen.getByRole('button', { name: 'Nach Depot: Auswählen …' }));
    await user.click(screen.getAllByRole('option', { name: 'Leer' }).at(-1) as HTMLElement);
    await user.type(screen.getByLabelText('Stück'), '2');
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      kind: 'transfer', security: { id: 1 }, depot: { id: 2 }, toDepot: { id: 3 }, date: today,
      quantity: 200_000_000, amountCents: null, feeCents: 0, priceMicro: null, split: null,
    });
  });
});

describe('Dialog: Übertrag, gültige Depot-Auswahl', () => {
  test('ein neues Quelldepot, das bisherige Ziel war, setzt das Ziel zurück', async () => {
    const user = userEvent.setup();
    setup({ api: apiOf([row({})]) });
    await pick(user, 'Art: Kauf', 'Übertrag');
    await user.click(screen.getByRole('button', { name: /^Nach Depot/ }));
    await user.click(screen.getAllByRole('option', { name: 'Leer' }).at(-1) as HTMLElement);
    expect(screen.getByRole('button', { name: /^Nach Depot: Leer/ })).toBeTruthy();
    // Als Quelle wird das gewählte Ziel gewählt: das Ziel muss danach wieder leer sein.
    await user.click(screen.getByRole('button', { name: /^Von Depot/ }));
    await user.click(screen.getAllByRole('option', { name: 'Leer' })[0] as HTMLElement);
    expect(screen.getByRole('button', { name: /^Von Depot: Leer/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Nach Depot: Auswählen …' })).toBeTruthy();
  });

  test('Übertrag in ein neues Depot schickt dessen Namen', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup({ api: apiOf([row({})]) });
    await pick(user, 'Art: Kauf', 'Übertrag');
    await user.click(screen.getByRole('button', { name: /^Von Depot/ }));
    await user.click(screen.getByRole('option', { name: 'Trade Republic' }));
    await user.click(screen.getByRole('button', { name: 'Nach Depot: Auswählen …' }));
    await user.click(screen.getByRole('option', { name: 'Neues Depot' }));
    await user.type(screen.getByLabelText('Stück'), '2');
    expect((screen.getByRole('button', { name: 'Eintragen' }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByLabelText('Name'), 'Zweitdepot');
    await user.click(screen.getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'transfer', depot: { id: 2 }, toDepot: { create: { name: 'Zweitdepot' } }, quantity: 200_000_000,
    }));
  });

  test('Wechsel auf Übertrag ohne Quelldepot übernimmt das erste Depot, das nicht Ziel ist', async () => {
    const user = userEvent.setup();
    setup();
    await pick(user, 'Art: Kauf', 'Übertrag');
    expect(await screen.findByRole('button', { name: 'Von Depot: Trade Republic' })).toBeTruthy();
  });

  test('Wechsel auf Übertrag mit „Neues Depot“ übernimmt ein vorhandenes Depot', async () => {
    const user = userEvent.setup();
    setup();
    // Der Kauf wählt „Neues Depot“; der Wechsel auf Übertrag darf dann kein neues Depot übernehmen.
    await user.click(screen.getByRole('button', { name: /^Depot:/ }));
    await user.click(screen.getByRole('option', { name: 'Neues Depot' }));
    await pick(user, 'Art: Kauf', 'Übertrag');
    expect(await screen.findByRole('button', { name: 'Von Depot: Trade Republic' })).toBeTruthy();
  });

  test('ohne vorhandenes Depot bleibt Eintragen bei einem Übertrag gesperrt', async () => {
    const user = userEvent.setup();
    setup({ api: { ...apiOf(), options: vi.fn(async () => ({ securities, depots: [] })) } });
    await pick(user, 'Art: Kauf', 'Übertrag');
    await user.type(await screen.findByLabelText('Stück'), '2');
    expect((screen.getByRole('button', { name: 'Eintragen' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

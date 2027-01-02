import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Trade } from '@mosaix/core/portfolio';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { PortfolioApi } from '../../src/renderer/src/api/portfolio';
import { InvestDialog } from '../../src/renderer/src/portfolio/InvestDialog';
import { setLocale } from '../../src/renderer/src/i18n';

beforeEach(() => {
  setLocale('de');
});

/** Anfangsbestand ohne Invest. */
function opening(patch: Partial<Trade>): Trade & { booking: null } {
  return {
    id: 1, securityId: 1, depotId: 2, kind: 'open', date: '2026-01-01', quantity: 5_000_000_000,
    amountCents: null, feeCents: 0, priceMicro: null, split: null,
    source: 'manual', estimated: false, transactionId: null, booking: null, ...patch,
  };
}

/** Wertpapierbericht mit den gegebenen Vorgängen; nur die Felder des Dialogs zählen. */
function detailOf(trades: (Trade & { booking: null })[]): Awaited<ReturnType<PortfolioApi['detail']>> {
  return {
    security: { id: 1, name: 'Apple', isin: null, symbol: null, excelCode: null, sortOrder: 0 },
    month: '2026-12', quantity: 0, price: null, valueCents: 0, investCents: 0, performance: null,
    dividendsByYear: [], depotNames: [], depots: [{ depotId: 2, name: 'Trade Republic', quantity: 0, investCents: 0 }], trades, prices: [], chart: [],
  };
}

/** Zwei Anfangsbestände ohne Invest: 50 Stück bei Depot 2 und 10 Stück ohne Depot. */
const twoOpenings = () => detailOf([
  opening({ id: 1, quantity: 5_000_000_000 }),
  opening({ id: 2, depotId: null, quantity: 1_000_000_000, date: '2026-02-01' }),
]);

/** Feld einer Zeile: das n-te Feld mit diesem Namen. */
function field(label: string, index: number): HTMLElement {
  const el = screen.getAllByLabelText(label)[index];
  if (el === undefined) throw new Error(`no field ${label} at ${index}`);
  return el;
}

function setup(detail = twoOpenings()) {
  const onSubmit = vi.fn(async (): Promise<void> => undefined);
  const onClose = vi.fn();
  render(<InvestDialog detail={detail} onSubmit={onSubmit} onClose={onClose} />);
  return { onSubmit, onClose };
}

describe('Dialog: Invest nachtragen', () => {
  test('je Stück rechnet den Gesamtbetrag aus; leere Zeilen fallen weg', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup();
    expect(screen.getAllByLabelText('Invest je Stück in €')).toHaveLength(2);
    await user.type(field('Invest je Stück in €', 0), '40');
    expect(field('oder Kaufwert gesamt in €', 0)).toHaveProperty('value', '2000');
    expect(field('oder Kaufwert gesamt in €', 1)).toHaveProperty('value', '');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith([{ tradeId: 1, amountCents: 200_000 }]);
  });

  test('der Gesamtbetrag rechnet den Kurs je Stück aus und speichert den gesamten Betrag', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup();
    await user.type(field('oder Kaufwert gesamt in €', 1), '150');
    // 10 Stück zu 150 Euro gesamt: 15 je Stück.
    expect(field('Invest je Stück in €', 1)).toHaveProperty('value', '15');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith([{ tradeId: 2, amountCents: 15_000 }]);
  });

  test('ohne eine ausgefüllte Zeile ist Speichern gesperrt', async () => {
    const user = userEvent.setup();
    setup();
    const save = screen.getByRole('button', { name: 'Speichern' });
    expect(save).toHaveProperty('disabled', true);
    await user.type(field('Invest je Stück in €', 0), '40');
    expect(save).toHaveProperty('disabled', false);
  });

  test('eine Ablehnung bleibt sichtbar und der Dialog bleibt offen', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async (): Promise<void> => { throw Object.assign(new Error('rejected'), { code: 'duplicate_name' }); });
    render(<InvestDialog detail={twoOpenings()} onSubmit={onSubmit} onClose={vi.fn()} />);
    await user.type(field('Invest je Stück in €', 0), '40');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect((await screen.findByRole('alert')).textContent).not.toBe('');
    expect(screen.getByRole('button', { name: 'Speichern' })).toHaveProperty('disabled', false);
  });
});

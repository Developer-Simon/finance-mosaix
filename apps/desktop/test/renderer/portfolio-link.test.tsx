import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SecurityDetail, TradeLinkCandidate } from '@mosaix/core';
import type { Trade } from '@mosaix/core/portfolio';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PortfolioApi } from '../../src/renderer/src/api/portfolio';
import { setLocale } from '../../src/renderer/src/i18n';
import { SecuritySheet } from '../../src/renderer/src/portfolio/SecuritySheet';

beforeEach(() => {
  setLocale('de');
});

afterEach(() => {
  document.querySelectorAll('.modal-scrim').forEach((el) => el.remove());
});

type Row = Trade & { booking: TradeLinkCandidate | null };

const MIETE: TradeLinkCandidate = { transactionId: 900, date: '2026-02-11', text: 'Miete Konto', accountId: 1, cents: -50_000 };
const SUCHT: TradeLinkCandidate = { transactionId: 901, date: '2026-02-20', text: 'Dauerauftrag Depot', accountId: 1, cents: -50_000 };

/** Ein Kauf mit Betrag; `patch` ändert Art, Verknüpfung und Ähnliches. */
function trade(patch: Partial<Row>): Row {
  return {
    id: 2, securityId: 1, depotId: 2, kind: 'buy', date: '2026-02-10', quantity: 1_000_000_000,
    amountCents: 50_000, feeCents: 0, priceMicro: null, split: null,
    source: 'manual', estimated: false, transactionId: null, booking: null, ...patch,
  };
}

function detailOf(trades: Row[]): SecurityDetail {
  return {
    security: { id: 1, name: 'Apple', isin: null, symbol: null, excelCode: null, sortOrder: 0 },
    month: '2026-03', quantity: 1_000_000_000, price: null, valueCents: 0, investCents: 50_000, performance: null,
    dividendsByYear: [], depotNames: [], depots: [{ depotId: 2, name: 'Trade Republic', quantity: 1_000_000_000, investCents: 50_000 }],
    trades, prices: [], chart: [],
  };
}

function setup(trades: Row[], candidates: TradeLinkCandidate[] = [MIETE]) {
  const api = {
    detail: vi.fn(async () => detailOf(trades)),
    candidates: vi.fn(async () => candidates),
    link: vi.fn(async () => ({ canUndo: true, canRedo: false })),
  };
  const commit = vi.fn(async (step: () => Promise<unknown>) => {
    await step();
  });
  const onInvest = vi.fn();
  render(
    <SecuritySheet
      selected={1} api={api as unknown as PortfolioApi} month="2026-03" revision={0}
      commit={commit} onClose={vi.fn()} onSelect={vi.fn()} onTrade={vi.fn()} onInvest={onInvest}
    />,
  );
  return { api, commit };
}

/** Klappt den Vorgang mit dem Text `label` auf (über den Knopf mit aria-expanded). */
async function expand(label: string) {
  const head = (await screen.findByText(label)).closest('button') as HTMLElement;
  await userEvent.click(head);
  return head;
}

describe('Verknüpfung am Vorgang', () => {
  test('Vorschläge werden erst beim Aufklappen geholt und lassen sich verknüpfen', async () => {
    const { api, commit } = setup([trade({})]);
    await screen.findByRole('heading', { name: 'Apple' });
    expect(api.candidates).not.toHaveBeenCalled();

    await expand('Kauf · 10 Stück');
    expect(api.candidates).toHaveBeenCalledWith(2);
    expect(await screen.findByText('11.02.2026 · Miete Konto')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Verknüpfen' }));
    expect(commit).toHaveBeenCalledTimes(1);
    expect(api.link).toHaveBeenCalledWith(2, 900);
  });

  test('„Buchung verknüpfen“ sucht mit Text und verknüpft die gewählte Buchung', async () => {
    const { api } = setup([trade({})]);
    await screen.findByRole('heading', { name: 'Apple' });
    await expand('Kauf · 10 Stück');
    await userEvent.click(await screen.findByRole('button', { name: 'Buchung verknüpfen' }));

    const dialog = await screen.findByRole('dialog', { name: 'Buchung verknüpfen' });
    await waitFor(() => expect(api.candidates).toHaveBeenLastCalledWith(2, '', false));

    // Die nächste Suche (nach der Verzögerung) liefert nur den Dauerauftrag.
    api.candidates.mockResolvedValueOnce([SUCHT]);
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Text oder Betrag suchen' }), 'Dauer');
    await waitFor(() => expect(api.candidates).toHaveBeenLastCalledWith(2, 'Dauer', false));
    await userEvent.click(await within(dialog).findByRole('radio', { name: /Dauerauftrag Depot/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Verknüpfen' }));

    await waitFor(() => expect(api.link).toHaveBeenCalledWith(2, 901));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Buchung verknüpfen' })).toBeNull());
  });

  test('verknüpft zeigt Datum, Text und „Lösen“, Lösen hebt die Verknüpfung auf', async () => {
    const booking = { ...MIETE };
    const { api } = setup([trade({ transactionId: 900, booking })]);
    await screen.findByRole('heading', { name: 'Apple' });
    await expand('Kauf · 10 Stück');

    expect(await screen.findByText('11.02.2026 · Miete Konto')).toBeTruthy();
    expect(api.candidates).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Lösen' }).querySelector('svg')).not.toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Lösen' }));
    expect(api.link).toHaveBeenCalledWith(2, null);
  });

  test('Anfangsbestand und Split haben keine Verknüpfung', async () => {
    setup([
      trade({ id: 3, kind: 'split', date: '2026-02-01', amountCents: null, split: { old: 1, new: 2 } }),
      trade({ id: 4, kind: 'open', date: '2026-01-01', amountCents: null }),
    ]);
    await screen.findByRole('heading', { name: 'Apple' });
    await expand('Split · 1 → 2');
    await expand('Anfangsbestand · 10 Stück');
    expect(screen.queryByRole('button', { name: 'Buchung verknüpfen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Verknüpfen' })).toBeNull();
  });

  test('eine Auswahl, die die neue Suche nicht mehr zeigt, ist aufgehoben und Verknüpfen gesperrt', async () => {
    const { api } = setup([trade({})], [MIETE, SUCHT]);
    await screen.findByRole('heading', { name: 'Apple' });
    await expand('Kauf · 10 Stück');
    await userEvent.click(await screen.findByRole('button', { name: 'Buchung verknüpfen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Buchung verknüpfen' });
    const pick = await within(dialog).findByRole('radio', { name: /Dauerauftrag Depot/ });
    await userEvent.click(pick);
    expect((within(dialog).getByRole('button', { name: 'Verknüpfen' }) as HTMLButtonElement).disabled).toBe(false);

    // Die neue Suche liefert die gewählte Buchung nicht mehr.
    api.candidates.mockResolvedValueOnce([MIETE]);
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Text oder Betrag suchen' }), 'Miete');
    await waitFor(() => expect(api.candidates).toHaveBeenLastCalledWith(2, 'Miete', false));
    await waitFor(() => expect((within(dialog).getByRole('button', { name: 'Verknüpfen' }) as HTMLButtonElement).disabled).toBe(true));
    expect(api.link).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Buchung verknüpfen' })).toBeNull());
  });

  test('Doppelklick auf Verknüpfen ruft einmal auf', async () => {
    const { api } = setup([trade({})]);
    await screen.findByRole('heading', { name: 'Apple' });
    await expand('Kauf · 10 Stück');
    let release: () => void = () => undefined;
    api.link.mockImplementation(() => new Promise((resolve) => { release = () => resolve({ canUndo: true, canRedo: false }); }));
    const link = await screen.findByRole('button', { name: 'Verknüpfen' });
    await userEvent.click(link);
    await userEvent.click(link);
    expect(api.link).toHaveBeenCalledTimes(1);
    release();
  });
});

describe('Geschätzter Vorgang und Buchung', () => {
  const estimated = () => trade({ estimated: true, amountCents: 51_400 });

  test('der Vorgang trägt die Marke „geschätzt“', async () => {
    setup([estimated()]);
    const head = (await screen.findByText('Kauf · 10 Stück')).closest('button') as HTMLElement;
    expect(within(head).getByText('geschätzt').className).toBe('pf-estimated');
  });

  test('bei abweichendem Betrag lässt sich die Schätzung angleichen', async () => {
    const { api } = setup([estimated()]);
    await screen.findByRole('heading', { name: 'Apple' });
    await expand('Kauf · 10 Stück');
    await userEvent.click(await screen.findByRole('button', { name: 'Verknüpfen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Schätzung und Buchung weichen ab' });
    expect(api.link).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Angleichen' }));
    expect(api.link).toHaveBeenCalledWith(2, 900, true);
  });

  test('„Nur verknüpfen“ behält die Schätzung', async () => {
    const { api } = setup([estimated()]);
    await screen.findByRole('heading', { name: 'Apple' });
    await expand('Kauf · 10 Stück');
    await userEvent.click(await screen.findByRole('button', { name: 'Verknüpfen' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Nur verknüpfen' }));
    expect(api.link).toHaveBeenCalledWith(2, 900);
  });
});

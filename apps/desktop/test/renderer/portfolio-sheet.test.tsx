import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SecurityDetail } from '@mosaix/core';
import type { Trade } from '@mosaix/core/portfolio';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PortfolioApi } from '../../src/renderer/src/api/portfolio';
import { setLocale } from '../../src/renderer/src/i18n';
import { SecuritySheet, type SecuritySheetProps } from '../../src/renderer/src/portfolio/SecuritySheet';

beforeEach(() => {
  setLocale('de');
});

type Row = Trade & { booking: null };

/** Vorgang mit Vorgabewerten; die Stückzahl 10 ist 1 000 000 000 Hundertmillionstel. */
function trade(patch: Partial<Row>): Row {
  return {
    id: 1, securityId: 1, depotId: 2, kind: 'buy', date: '2026-02-10', quantity: 1_000_000_000,
    amountCents: 50_000, feeCents: 0, priceMicro: null, split: null,
    source: 'manual', estimated: false, transactionId: null, booking: null, ...patch,
  };
}

/** Anfangsbestand ohne Invest, ein Kauf im Monat, ein Kauf nach dem Monat. */
function sample(): Row[] {
  return [
    trade({ id: 1, kind: 'open', date: '2026-01-01', amountCents: null }),
    trade({ id: 2, kind: 'buy', date: '2026-02-10' }),
    trade({ id: 3, kind: 'buy', date: '2026-05-01' }),
  ];
}

/** Wertpapierbericht: ohne Invest, also mit dem Knopf „Invest nachtragen“. */
function detailOf(trades: Row[], prices: SecurityDetail['prices'] = []): SecurityDetail {
  return {
    security: { id: 1, name: 'Apple', isin: null, symbol: null, excelCode: null, sortOrder: 0 },
    month: '2026-03', quantity: 1_000_000_000, price: null, valueCents: 0, investCents: 0, performance: null,
    dividendsByYear: [], depots: [{ depotId: 2, name: 'Trade Republic', quantity: 1_000_000_000, investCents: 0 }],
    depotNames: [{ id: 2, name: 'Trade Republic' }],
    trades, prices, chart: [],
  };
}

function sheet(props: Partial<SecuritySheetProps> & { api: PortfolioApi }) {
  const full: SecuritySheetProps = {
    selected: 1, month: '2026-03', revision: 0,
    commit: vi.fn(async (step: () => Promise<unknown>) => {
      await step();
    }),
    onClose: vi.fn(), onTrade: vi.fn(), onInvest: vi.fn(), onSelect: vi.fn(),
    ...props,
  };
  return { full, element: <SecuritySheet {...full} /> };
}

/** Fünf Kurse von November 2025 bis März 2026. */
function fivePrices(): SecurityDetail['prices'] {
  return ['2025-11', '2025-12', '2026-01', '2026-02', '2026-03'].map((month) => ({
    month, value: { micro: 12_000_000, expression: null }, date: null, source: 'excel' as const, provider: null, excel: null,
  }));
}

const DONE = { canUndo: true, canRedo: false };

function setup(detail = detailOf(sample())) {
  const api = {
    detail: vi.fn(async () => detail),
    removeTrade: vi.fn(async () => DONE),
    candidates: vi.fn(async () => []),
    options: vi.fn(async () => ({
      securities: [
        { id: 1, name: 'Apple', isin: null, symbol: null, excelCode: null, sortOrder: 0 },
        { id: 5, name: 'Microsoft', isin: null, symbol: null, excelCode: null, sortOrder: 1 },
      ],
      depots: [],
    })),
    merge: vi.fn(async () => DONE),
    removeSecurity: vi.fn(async () => DONE),
    renameDepot: vi.fn(async () => DONE),
    updateSecurity: vi.fn(async () => DONE),
  };
  const { full, element } = sheet({ api: api as unknown as PortfolioApi });
  const view = render(element);
  return {
    api,
    props: full,
    rerender: (next: Partial<SecuritySheetProps>) => view.rerender(<SecuritySheet {...full} {...next} />),
  };
}

afterEach(() => {
  document.querySelectorAll('.modal-scrim').forEach((el) => el.remove());
});

describe('Seitenblatt: Inhalt', () => {
  test('zeigt Vorgänge bis zum Monatsende und den Knopf für das fehlende Invest', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: 'Apple' })).toBeTruthy();
    expect(screen.getByText('Invest fehlt')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Invest nachtragen' })).toBeTruthy();
    expect(screen.getByText('Kauf · 10 Stück')).toBeTruthy();
    // Der Kauf im Mai liegt nach dem Monat und fehlt in der Liste.
    expect(screen.queryByText('01.05.2026')).toBeNull();
  });

  test('Kurse zeigen die Quelle je Monat, ein fehlender Kurs heißt „fehlt“', async () => {
    setup(detailOf(sample(), [
      { month: '2026-03', value: { micro: 12_500_000, expression: null }, date: null, source: 'excel', provider: null, excel: null },
    ]));
    expect(await screen.findByText('Excel')).toBeTruthy();
    expect(screen.getByText('12,50 €')).toBeTruthy();
    // Februar und Januar haben keinen Kurs.
    expect(screen.getAllByText('fehlt')).toHaveLength(2);
  });
});

describe('Seitenblatt: Vorgänge', () => {
  test('Verkauf und Split stehen mit Stückzahl und Verhältnis in der Liste', async () => {
    setup(detailOf([
      trade({ id: 1, kind: 'open', date: '2026-01-01', amountCents: null }),
      trade({ id: 2, kind: 'buy', date: '2026-02-10' }),
      trade({ id: 3, kind: 'split', date: '2026-02-20', quantity: 0, amountCents: null, split: { old: 1, new: 2 } }),
      trade({ id: 4, kind: 'sell', date: '2026-03-05', quantity: 400_000_000, amountCents: 30_000 }),
    ]));
    expect(await screen.findByText('Verkauf · 4 Stück')).toBeTruthy();
    expect(screen.getByText('Split · 1 → 2')).toBeTruthy();
    expect(screen.getByText('300,00 €')).toBeTruthy();
  });

  test('Vorgang aufklappen zeigt Bearbeiten; Bearbeiten reicht den Vorgang an die Seite weiter', async () => {
    const { props } = setup();
    const head = await screen.findByText('Kauf · 10 Stück');
    await userEvent.click(head);
    expect(head.closest('button')?.getAttribute('aria-expanded')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }));
    expect(props.onTrade).toHaveBeenCalledWith({ mode: 'edit', trade: expect.objectContaining({ id: 2 }) });
  });

  test('Löschen fragt nicht nach und meldet den Vorgang mit Rückgängig', async () => {
    const { api, props } = setup();
    await userEvent.click(await screen.findByText('Kauf · 10 Stück'));
    await userEvent.click(screen.getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(api.removeTrade).toHaveBeenCalledWith(2));
    expect(props.commit).toHaveBeenCalledWith(expect.any(Function), 'Kauf gelöscht');
  });

  test('eine Ablehnung „oversold“ steht am Vorgang und nennt das Datum', async () => {
    const detail = detailOf(sample());
    const api = {
      detail: vi.fn(async () => detail),
      removeTrade: vi.fn(async () => {
        throw Object.assign(new Error('oversold'), { code: 'oversold', date: '2026-03-05' });
      }),
      candidates: vi.fn(async () => []),
    };
    const { full, element } = sheet({ api: api as unknown as PortfolioApi });
    render(element);
    await userEvent.click(await screen.findByText('Kauf · 10 Stück'));
    await userEvent.click(screen.getByRole('button', { name: 'Löschen' }));
    expect((await screen.findByRole('alert')).textContent).toContain('05.03.2026');
    expect(full.commit).toHaveBeenCalledTimes(1);
  });

  test('undo that removes the open security closes the sheet', async () => {
    const { api, props, rerender } = setup();
    expect(await screen.findByRole('heading', { name: 'Apple' })).toBeTruthy();
    // Nach Rückgängig gibt es das Wertpapier nicht mehr: die Einzelheiten melden „not_found“.
    api.detail.mockImplementation(async () => {
      throw Object.assign(new Error('not found'), { code: 'not_found' });
    });
    rerender({ revision: 1 });
    await waitFor(() => expect(props.onClose).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Seitenblatt: Tastatur und Fokus', () => {
  test('Escape schließt das Blatt und gibt den Fokus an den Auslöser zurück', async () => {
    const onClose = vi.fn();
    const api = { detail: vi.fn(async () => detailOf(sample())), removeTrade: vi.fn() } as unknown as PortfolioApi;
    const page = (selected: number | null) => (
      <>
        <button type="button">Auslöser</button>
        <SecuritySheet
          selected={selected} api={api} month="2026-03" revision={0} commit={vi.fn()}
          onClose={onClose} onTrade={vi.fn()} onInvest={vi.fn()} onSelect={vi.fn()}
        />
      </>
    );
    const view = render(page(null));
    const trigger = screen.getByRole('button', { name: 'Auslöser' });
    trigger.focus();
    view.rerender(page(1));
    await screen.findByRole('heading', { name: 'Apple' });
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  test('Escape schließt nicht, solange ein Dialog offen ist', async () => {
    const { props } = setup();
    await screen.findByRole('heading', { name: 'Apple' });
    const scrim = document.createElement('div');
    scrim.className = 'modal-scrim';
    document.body.append(scrim);
    await userEvent.keyboard('{Escape}');
    expect(props.onClose).not.toHaveBeenCalled();
  });
});

describe('Seitenblatt: Wertpapier pflegen', () => {
  /** Öffnet das Menü des Wertpapiers und wählt einen Eintrag. */
  async function menu(name: string) {
    await userEvent.click(await screen.findByRole('button', { name: 'Weitere Aktionen' }));
    await userEvent.click(screen.getByRole('menuitem', { name }));
  }

  test('Zusammenführen nennt die Vorgänge, wechselt aufs Ziel und meldet es', async () => {
    const { api, props } = setup();
    await menu('Zusammenführen');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('3 Vorgänge wechseln zum gewählten Wertpapier. Gibt es für einen Monat zwei Kurse, bleibt der des Ziels.')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: /^Ziel/ }));
    await userEvent.click(screen.getByRole('option', { name: 'Microsoft' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Zusammenführen' }));
    await waitFor(() => expect(api.merge).toHaveBeenCalledWith(1, 5));
    expect(props.commit).toHaveBeenCalledWith(expect.any(Function), 'Wertpapiere zusammengeführt');
    expect(props.onSelect).toHaveBeenCalledWith(5);
  });

  test('Löschen nennt Vorgänge und Kurse und schließt das Blatt', async () => {
    const { api, props } = setup(detailOf(sample(), fivePrices()));
    await menu('Löschen');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Gelöscht werden 3 Vorgänge und 5 Kurse. Die Buchungen bleiben.')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(api.removeSecurity).toHaveBeenCalledWith(1));
    expect(props.commit).toHaveBeenCalledWith(expect.any(Function), 'Wertpapier gelöscht');
    expect(props.onClose).toHaveBeenCalled();
  });

  test('Bearbeiten öffnet den Dialog gefüllt und speichert Name, ISIN und Symbol', async () => {
    const { api } = setup();
    await menu('Bearbeiten');
    const dialog = await screen.findByRole('dialog', { name: 'Wertpapier bearbeiten' });
    const name = within(dialog).getByLabelText('Name') as HTMLInputElement;
    expect(name.value).toBe('Apple');
    await userEvent.clear(name);
    await userEvent.type(name, 'Apple Inc');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(api.updateSecurity).toHaveBeenCalledWith(1, { name: 'Apple Inc', isin: null, symbol: null }));
  });

  test('Depot umbenennen geschieht als Feld in der Zeile', async () => {
    const { api, props } = setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Umbenennen' }));
    const field = screen.getByLabelText('Name des Depots') as HTMLInputElement;
    expect(field.value).toBe('Trade Republic');
    await userEvent.clear(field);
    await userEvent.type(field, 'Neu');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(api.renameDepot).toHaveBeenCalledWith(2, 'Neu'));
    expect(props.commit).toHaveBeenCalledWith(expect.any(Function));
  });

  test('Escape schließt zuerst das Menü, dann den Dialog, dann das Blatt', async () => {
    const { props } = setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Weitere Aktionen' }));
    expect(screen.getByRole('menuitem', { name: 'Löschen' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Löschen' })).toBeNull());
    expect(props.onClose).not.toHaveBeenCalled();

    await menu('Zusammenführen');
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(props.onClose).not.toHaveBeenCalled();

    await userEvent.keyboard('{Escape}');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  test('Doppelklick auf Speichern beim Umbenennen ruft einmal auf', async () => {
    const { api } = setup();
    let release: () => void = () => undefined;
    api.renameDepot.mockImplementation(() => new Promise((resolve) => { release = () => resolve(DONE); }));
    await userEvent.click(await screen.findByRole('button', { name: 'Umbenennen' }));
    await userEvent.clear(screen.getByLabelText('Name des Depots'));
    await userEvent.type(screen.getByLabelText('Name des Depots'), 'Neu');
    const save = screen.getByRole('button', { name: 'Speichern' });
    await userEvent.click(save);
    await userEvent.click(save);
    expect(api.renameDepot).toHaveBeenCalledTimes(1);
    release();
  });

  test('Escape im Menü gibt den Fokus an den Menüknopf zurück', async () => {
    setup();
    const button = await screen.findByRole('button', { name: 'Weitere Aktionen' });
    await userEvent.click(button);
    const first = await screen.findByRole('menuitem', { name: 'Bearbeiten' });
    expect(document.activeElement).toBe(first);
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(button);
  });

  test('nach Löschen geht der Fokus an den Auslöser des Blatts zurück', async () => {
    const api = {
      detail: vi.fn(async () => detailOf(sample())),
      removeSecurity: vi.fn(async () => DONE),
    } as unknown as PortfolioApi;
    const commit = vi.fn(async (step: () => Promise<unknown>) => {
      await step();
    });
    const onClose = vi.fn();
    const page = (selected: number | null) => (
      <>
        <button type="button">Auslöser</button>
        <SecuritySheet
          selected={selected} api={api} month="2026-03" revision={0} commit={commit}
          onClose={onClose} onSelect={vi.fn()} onTrade={vi.fn()} onInvest={vi.fn()}
        />
      </>
    );
    const view = render(page(null));
    const trigger = screen.getByRole('button', { name: 'Auslöser' });
    trigger.focus();
    view.rerender(page(1));
    await screen.findByRole('heading', { name: 'Apple' });
    await userEvent.click(screen.getByRole('button', { name: 'Weitere Aktionen' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Löschen' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(document.activeElement).toBe(trigger);
  });
});

describe('Seitenblatt: Übertrag', () => {
  test('Übertrag zeigt Quelle und Ziel ohne Knopf zum Verknüpfen', async () => {
    setup(detailOf([
      trade({ id: 1, kind: 'open', date: '2026-01-01', amountCents: null }),
      trade({ id: 5, kind: 'transfer', date: '2026-02-20', quantity: 100_000_000, amountCents: null, depotId: 2, toDepotId: 3 }),
    ]));
    await userEvent.click(await screen.findByRole('button', { name: /Übertrag/ }));
    expect(screen.getByText(/Trade Republic → Depot 3/)).toBeTruthy();
    expect(screen.queryByText('Buchung verknüpfen')).toBeNull();
  });
});

test('a transfer names depots that no longer hold the security', async () => {
  const detail = {
    ...detailOf([trade({ id: 1, kind: 'transfer', depotId: 2, toDepotId: 3, amountCents: null })]),
    depots: [], depotNames: [{ id: 2, name: 'Bank A' }, { id: 3, name: 'Bank B' }],
  };
  setup(detail);
  expect(await screen.findByText(/Bank A → Bank B/)).toBeTruthy();
});

describe('Blatt: verkaufte Position', () => {
  test('zeigt den realisierten Gewinn statt des Kursgewinns von 0', async () => {
    setup({
      ...detailOf(sample()), quantity: 0,
      performance: { gainCents: 0, realisedCents: 2_000, dividendCents: 0, investCents: 0, soldInvestCents: 4_000 },
    });
    expect(await screen.findByText('Verkaufsgewinn')).toBeTruthy();
    expect(screen.getAllByText('Verkaufsgewinn')).toHaveLength(1);
    expect(screen.queryByText('Kursgewinn')).toBeNull();
  });
});

describe('Blatt: Verknüpfung in der Liste', () => {
  test('Kauf zeigt den Zustand ohne Aufklappen, der Anfangsbestand nicht', async () => {
    const booking = { transactionId: 7, date: '2026-02-10', text: 'Order', accountId: 1, cents: -50_000 };
    setup(detailOf([
      trade({ id: 1, kind: 'open', date: '2026-01-01', amountCents: null }),
      trade({ id: 2, date: '2026-02-10', transactionId: 7, booking: booking as never }),
      trade({ id: 3, date: '2026-03-01' }),
    ]));
    expect(await screen.findByText('Verknüpft')).toBeTruthy();
    expect(screen.getAllByText('Ohne Buchung')).toHaveLength(1);
  });
});

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { PortfolioApi } from '../../src/renderer/src/api/portfolio';
import type { PortfolioPosition } from '@mosaix/core';
import { PortfolioScreen, type PortfolioScreenProps } from '../../src/renderer/src/portfolio/PortfolioScreen';
import { setLocale, t } from '../../src/renderer/src/i18n';

vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: (props: { ariaLabel: string }) => <div role="img" aria-label={props.ariaLabel} />,
}));

/** Laufender Monat als „YYYY-MM“, wie die Seite ihn selbst bildet. */
function thisMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Bericht mit den gegebenen Monaten; die Seite liest nur `months` und `today`, das Diagramm die Zahlen. */
function reportOf(months: string[], positions: unknown[] = []) {
  const zero = { gainCents: 0, realisedCents: 0, dividendCents: 0, investCents: 0, soldInvestCents: 0 };
  return {
    months: months.map((month) => ({
      month, valueCents: 0, investCents: 0, flowCents: 0, priceChangeCents: null, dividendCents: 0,
      performance: zero, unpriced: 0, withoutInvest: 0, incomplete: 0,
    })),
    positions,
    missingPrices: 0,
    withoutInvest: [],
    today: '2026-12-28',
  };
}

function setup(over: { months?: string[]; canUndo?: boolean; canRedo?: boolean; month?: string; positions?: unknown[]; detail?: unknown; depots?: unknown[] } = {}) {
  const portfolio = {
    report: vi.fn(async () => reportOf(over.months ?? [], over.positions ?? [])),
    options: vi.fn(async () => ({ securities: [], depots: over.depots ?? [] })),
    detail: vi.fn(async () => over.detail),
    candidates: vi.fn(async () => []),
    createTrade: vi.fn(async () => ({ canUndo: true, canRedo: false, id: 1, securityId: 1 })),
    updateTrade: vi.fn(async () => ({ canUndo: true, canRedo: false })),
  };
  const ledger = {
    history: vi.fn(async () => ({ canUndo: over.canUndo ?? false, canRedo: over.canRedo ?? false })),
    undo: vi.fn(async () => ({ canUndo: false, canRedo: true })),
    redo: vi.fn(async () => ({ canUndo: true, canRedo: false })),
  };
  const props: PortfolioScreenProps = {
    api: portfolio as unknown as PortfolioApi,
    ledger: ledger as unknown as LedgerApi,
    balances: { bankAccounts: vi.fn(async () => []) } as unknown as PortfolioScreenProps['balances'],
    month: over.month ?? '2026-03',
    setMonth: vi.fn(),
    registerActions: vi.fn(),
    onOpenImport: vi.fn(),
    onChanged: vi.fn(),
  };
  const view = render(<PortfolioScreen {...props} />);
  return { ...view, portfolio, ledger, props };
}

beforeEach(() => {
  setLocale('de');
});

describe('Depot-Seite', () => {
  test('ohne Monate steht der leere Zustand mit beiden Knöpfen', async () => {
    const { props } = setup({ months: [] });
    expect(await screen.findByText('Noch keine Positionen')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Vorgang eintragen' }).length).toBeGreaterThan(0);
    await userEvent.click(screen.getAllByRole('button', { name: 'Dokumente importieren' })[0]!);
    expect(props.onOpenImport).toHaveBeenCalledTimes(1);
  });

  test('mit Monaten steht der Knopf „Dokumente importieren“ neben „Vorgang eintragen“', async () => {
    const { props } = setup({ months: ['2026-03'], month: '2026-03' });
    await userEvent.click(await screen.findByRole('button', { name: 'Dokumente importieren' }));
    expect(props.onOpenImport).toHaveBeenCalledTimes(1);
  });

  test('vor dem ersten Monat steht der Hinweis mit Sprung zum ersten Monat', async () => {
    const { props } = setup({ months: ['2026-03', '2026-04'], month: '2026-01' });
    expect(await screen.findByText('Die Aufzeichnung beginnt im März 2026.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Zum ersten Monat' }));
    expect(props.setMonth).toHaveBeenCalledWith('2026-03');
  });

  test('ein künftiger Monat fragt den laufenden Monat und zeigt den Hinweis', async () => {
    const { portfolio } = setup({ months: ['2026-03'], month: '2999-01' });
    expect(await screen.findByText(/Künftige Monate haben noch keine Kurse\. Gezeigt wird /)).toBeTruthy();
    await waitFor(() => expect(portfolio.report).toHaveBeenLastCalledWith(thisMonth()));
  });

  test('ein laufender Monat zeigt keinen Zukunftshinweis', async () => {
    const { portfolio } = setup({ months: ['2026-03'], month: thisMonth() });
    await waitFor(() => expect(portfolio.report).toHaveBeenCalledWith(thisMonth()));
    expect(screen.queryByText(/Künftige Monate/)).toBeNull();
  });

  test('Rückgängig und Wiederholen folgen dem Verlauf', async () => {
    const user = userEvent.setup();
    const { ledger } = setup({ months: ['2026-03'], canUndo: true, canRedo: false });
    const undo = screen.getByRole('button', { name: 'Rückgängig' });
    const redo = screen.getByRole('button', { name: 'Wiederholen' });
    await waitFor(() => expect((undo as HTMLButtonElement).disabled).toBe(false));
    expect((redo as HTMLButtonElement).disabled).toBe(true);
    await user.click(undo);
    expect(ledger.undo).toHaveBeenCalledTimes(1);
  });

  test('„Vorgang eintragen“ öffnet den Dialog', async () => {
    const user = userEvent.setup();
    setup({ months: ['2026-03'] });
    expect(screen.queryByRole('dialog', { name: 'Vorgang eintragen' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Vorgang eintragen' }));
    expect(await screen.findByRole('dialog', { name: 'Vorgang eintragen' })).toBeTruthy();
  });

  test('Monatswechsel schließt den Bearbeiten-Dialog', async () => {
    const user = userEvent.setup();
    const UNITS = 1_000_000_000;
    const position = {
      security: { id: 1, name: 'Fonds 1', isin: null, symbol: null, excelCode: null, sortOrder: 1 },
      quantity: UNITS, price: { micro: 2_000_000, month: '2026-03', kind: 'actual' }, valueCents: 20_000, investCents: 15_000,
      performance: { gainCents: 5_000, realisedCents: 0, dividendCents: 0, investCents: 15_000, soldInvestCents: 0 },
      dividends12Cents: 0, estimated: false, depots: [{ depotId: null, name: null, quantity: UNITS, investCents: 15_000 }],
      history: [], lastSale: null, priceExpression: null,
    } as unknown as PortfolioPosition;
    const detail = {
      security: position.security, month: '2026-03', quantity: UNITS, price: null, valueCents: 0, investCents: 15_000,
      performance: null, dividendsByYear: [], depotNames: [], depots: [], prices: [], chart: [],
      trades: [{
        id: 2, securityId: 1, depotId: null, kind: 'buy', date: '2026-02-10', quantity: UNITS, amountCents: 50_000,
        feeCents: 0, priceMicro: null, split: null, source: 'manual', estimated: false, transactionId: null, booking: null,
      }],
    };
    const view = setup({ months: ['2026-03'], positions: [position], detail });
    await user.click(await screen.findByRole('button', { name: 'Fonds 1' }));
    await user.click(await screen.findByText('Kauf · 10 Stück'));
    await user.click(screen.getByRole('button', { name: 'Bearbeiten' }));
    expect(await screen.findByRole('dialog', { name: 'Vorgang bearbeiten' })).toBeTruthy();

    view.rerender(<PortfolioScreen {...view.props} month="2026-02" />);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Vorgang bearbeiten' })).toBeNull());
  });

  test('Ein geändertes Zieldepot wird beim Bearbeiten eines Übertrags gespeichert', async () => {
    const user = userEvent.setup();
    const UNITS = 1_000_000_000;
    const security = { id: 1, name: 'Fonds 1', isin: null, symbol: null, excelCode: null, sortOrder: 1 };
    const position = {
      security, quantity: UNITS, price: null, valueCents: 0, investCents: 15_000, performance: null,
      dividends12Cents: 0, estimated: false, depots: [{ depotId: 1, name: 'Depot A', quantity: UNITS, investCents: 15_000 }],
      history: [], lastSale: null, priceExpression: null,
    } as unknown as PortfolioPosition;
    const detail = {
      security, month: '2026-03', quantity: UNITS, price: null, valueCents: 0, investCents: 15_000,
      performance: null, dividendsByYear: [], depotNames: [], depots: [], prices: [], chart: [],
      trades: [{
        id: 1, securityId: 1, depotId: 1, kind: 'buy', date: '2026-01-10', quantity: UNITS, amountCents: 50_000,
        feeCents: 0, priceMicro: null, split: null, source: 'manual', estimated: false, transactionId: null, booking: null,
      }, {
        id: 2, securityId: 1, depotId: 1, toDepotId: 2, kind: 'transfer', date: '2026-02-10', quantity: UNITS,
        amountCents: 0, feeCents: 0, priceMicro: null, split: null, source: 'manual', estimated: false,
        transactionId: null, booking: null,
      }],
    };
    const depots = [{ id: 1, name: 'Depot A' }, { id: 2, name: 'Depot B' }, { id: 3, name: 'Depot C' }];
    const view = setup({ months: ['2026-03'], positions: [position], detail, depots });
    await user.click(await screen.findByRole('button', { name: 'Fonds 1' }));
    await user.click(await screen.findByText(/^Übertrag/));
    await user.click(screen.getByRole('button', { name: 'Bearbeiten' }));
    const dialog = await screen.findByRole('dialog', { name: 'Vorgang bearbeiten' });
    await user.click(within(dialog).getByRole('button', { name: /Nach Depot/ }));
    await user.click(await screen.findByRole('option', { name: 'Depot C' }));
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(view.portfolio.updateTrade).toHaveBeenCalled());
    expect(view.portfolio.updateTrade).toHaveBeenCalledWith(2, expect.objectContaining({ toDepot: { id: 3 } }));
  });
});

describe('Depots verwalten', () => {
  const depot = (id: number, name: string, over: Record<string, unknown> = {}) => ({ id, name, bankAccountId: null, archived: false, used: false, ...over });

  test('der Knopf öffnet den Dialog; archivieren geht immer, löschen nur ohne Vorgänge', async () => {
    const user = userEvent.setup();
    const view = setup({ depots: [depot(1, 'Scalable', { used: true }), depot(2, 'Leer')] });
    const updateDepot = vi.fn(async () => ({ canUndo: true, canRedo: false }));
    Object.assign(view.portfolio, { updateDepot });

    await user.click(await screen.findByRole('button', { name: t('portfolio.depots.manage') }));
    const used = within(await screen.findByRole('listitem', { name: 'Scalable' }));
    expect((used.getByRole('button', { name: t('portfolio.depots.deleteUsed') }) as HTMLButtonElement).disabled).toBe(true);
    const empty = within(screen.getByRole('listitem', { name: 'Leer' }));
    expect((empty.getByRole('button', { name: t('portfolio.depots.delete') }) as HTMLButtonElement).disabled).toBe(false);

    await user.click(used.getByRole('button', { name: t('portfolio.depots.archive') }));
    expect(updateDepot).toHaveBeenCalledWith(1, { archived: true });
  });
});

test('undo and redo name the keys in the chosen language', async () => {
  setLocale('en');
  setup({ months: ['2026-03'] });
  expect((await screen.findByRole('button', { name: 'Undo' })).getAttribute('title')).toBe('Undo (Ctrl+Z)');
  expect(screen.getByRole('button', { name: 'Redo' }).getAttribute('title')).toBe('Redo (Ctrl+Shift+Z)');
});

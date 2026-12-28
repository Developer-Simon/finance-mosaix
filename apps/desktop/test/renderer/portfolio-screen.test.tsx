import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { PortfolioApi } from '../../src/renderer/src/api/portfolio';
import { PortfolioScreen, type PortfolioScreenProps } from '../../src/renderer/src/portfolio/PortfolioScreen';
import { setLocale } from '../../src/renderer/src/i18n';

vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: (props: { ariaLabel: string }) => <div role="img" aria-label={props.ariaLabel} />,
}));

/** Laufender Monat als „YYYY-MM“, wie die Seite ihn selbst bildet. */
function thisMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Bericht mit den gegebenen Monaten; die Seite liest nur `months` und `today`, das Diagramm die Zahlen. */
function reportOf(months: string[]) {
  const zero = { gainCents: 0, realisedCents: 0, dividendCents: 0, investCents: 0, soldInvestCents: 0 };
  return {
    months: months.map((month) => ({
      month, valueCents: 0, investCents: 0, flowCents: 0, priceChangeCents: null, dividendCents: 0,
      performance: zero, unpriced: 0, withoutInvest: 0, incomplete: 0,
    })),
    positions: [],
    missingPrices: 0,
    withoutInvest: [],
    today: '2026-12-28',
  };
}

function setup(over: { months?: string[]; canUndo?: boolean; canRedo?: boolean; month?: string } = {}) {
  const portfolio = {
    report: vi.fn(async () => reportOf(over.months ?? [])),
    options: vi.fn(async () => ({ securities: [], depots: [] })),
    createTrade: vi.fn(async () => ({ canUndo: true, canRedo: false, id: 1, securityId: 1 })),
  };
  const ledger = {
    history: vi.fn(async () => ({ canUndo: over.canUndo ?? false, canRedo: over.canRedo ?? false })),
    undo: vi.fn(async () => ({ canUndo: false, canRedo: true })),
    redo: vi.fn(async () => ({ canUndo: true, canRedo: false })),
  };
  const props: PortfolioScreenProps = {
    api: portfolio as unknown as PortfolioApi,
    ledger: ledger as unknown as LedgerApi,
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
    await userEvent.click(screen.getByRole('button', { name: 'Excel importieren' }));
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
});

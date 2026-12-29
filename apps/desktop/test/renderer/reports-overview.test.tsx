import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { BreakdownGroup, CategoryNode, MonthTotals, OverviewReport, Totals, WealthPoint, WealthReport } from '@mosaix/core';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { ReportsApi } from '../../src/renderer/src/api/reports';
import type { Palette } from '../../src/renderer/src/reports/chartTheme';
import { formatEuro } from '../../src/renderer/src/reports/format';
import {
  breakdownRows,
  monthBarsOption,
  overviewKpis,
} from '../../src/renderer/src/reports/overviewModel';
import { OverviewScreen } from '../../src/renderer/src/reports/OverviewScreen';
import { setLocale, t } from '../../src/renderer/src/i18n';

const chartProps = vi.hoisted(() => ({
  last: null as null | { ariaLabel: string; onClick?: (p: { dataIndex: number }) => void },
}));
vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: (props: { ariaLabel: string; onClick?: (p: { dataIndex: number }) => void }) => {
    chartProps.last = props;
    return <div role="img" aria-label={props.ariaLabel} />;
  },
}));

const palette: Palette = {
  income: '#0a0',
  expense: '#a00',
  accent: '#00a',
  warn: '#fa0',
  text: '#000',
  textMuted: '#666',
  line: '#ccc',
  series: ['#1', '#2', '#3', '#4', '#5', '#6'],
  liquid: '#l',
  cash: '#k',
  surface: '#s',
  depot: '#d',
  dividend: '#v',
  compare: '#c',
  fixed: '#f',
};

const EMPTY: Totals = { incomeCents: 0, expenseCents: 0, investedCents: 0 };

function months12(): MonthTotals[] {
  const out: MonthTotals[] = [];
  for (let i = 0; i < 12; i++) {
    const month = `2026-${String(i + 1).padStart(2, '0')}`;
    out.push({ month, incomeCents: 100 * (i + 1), expenseCents: 50 * (i + 1), investedCents: 0 });
  }
  return out;
}

const juni: OverviewReport = {
  month: '2026-06',
  current: { incomeCents: 385000, expenseCents: 221018, investedCents: 22000 },
  previous: { incomeCents: 377000, expenseCents: 203000, investedCents: 0 },
  months: months12(),
  breakdown: [],
  balance: null,
};

test('overviewKpis derives changes, saved amount and savings rate', () => {
  const kpis = overviewKpis(juni);
  expect(kpis.income.cents).toBe(385000);
  expect(kpis.income.change).toBeCloseTo(0.02122, 4);
  expect(kpis.expense.cents).toBe(221018);
  expect(kpis.expense.change).toBeCloseTo(0.08876, 4);
  expect(kpis.saved.cents).toBe(163982);
  expect(kpis.savingsRate).toBeCloseTo(0.42593, 4);
});

test('overviewKpis gives null changes when the previous month is zero', () => {
  const kpis = overviewKpis({ ...juni, previous: EMPTY });
  expect(kpis.income.change).toBeNull();
  expect(kpis.expense.change).toBeNull();
  expect(kpis.saved.change).toBeNull();
});

test('overviewKpis averages only months with bookings and is null for an empty report', () => {
  const sparse: MonthTotals[] = [
    { month: '2026-01', incomeCents: 0, expenseCents: 1000, investedCents: 0 },
    { month: '2026-02', incomeCents: 0, expenseCents: 0, investedCents: 0 },
    { month: '2026-03', incomeCents: 0, expenseCents: 3001, investedCents: 0 },
  ];
  expect(overviewKpis({ ...juni, months: sparse }).averageExpenseCents).toBe(2001);

  const empty: OverviewReport = {
    ...juni,
    current: EMPTY,
    previous: EMPTY,
    months: [],
    breakdown: [],
  };
  const kpis = overviewKpis(empty);
  expect(kpis.averageExpenseCents).toBeNull();
  expect(kpis.savingsRate).toBeNull();
  expect(kpis.saved.cents).toBe(0);
});

test('monthBarsOption carries the cent values of both series', () => {
  const months = months12();
  const option = monthBarsOption(months, '2026-06', palette) as {
    series: { name: string; type: string; data: unknown[] }[];
  };
  expect(option.series).toHaveLength(2);
  expect(option.series[0]!.name).toBe(t('reports.series.income'));
  expect(option.series[1]!.name).toBe(t('reports.series.expense'));
  const values = (s: { data: unknown[] }) =>
    s.data.map((d) => (typeof d === 'object' && d !== null ? (d as { value: number }).value : d));
  expect(values(option.series[0]!)).toEqual(months.map((m) => m.incomeCents));
  expect(values(option.series[1]!)).toEqual(months.map((m) => m.expenseCents));
});

test('monthBarsOption keeps the selected month opaque and dims the others', () => {
  const option = monthBarsOption(months12(), '2026-06', palette) as {
    series: { data: { itemStyle: { opacity: number } }[] }[];
  };
  const opacities = option.series[0]!.data.map((d) => d.itemStyle.opacity);
  expect(opacities[5]).toBe(1);
  expect(opacities.filter((o, i) => i !== 5).every((o) => o === 0.55)).toBe(true);
});

test('monthBarsOption tooltip formats with formatEuro', () => {
  const option = monthBarsOption(months12(), '2026-06', palette) as {
    tooltip: { formatter: (p: unknown) => string };
  };
  const text = option.tooltip.formatter({ seriesName: 'x', value: 123456 });
  expect(text).toContain(formatEuro(123456));
});

const groups: BreakdownGroup[] = [
  {
    categoryId: 1,
    name: 'Wohnen & Leben',
    cents: 60000,
    children: [
      { categoryId: 2, name: 'Lebensmittel', cents: 40000 },
      { categoryId: null, name: 'Rest', cents: 0 },
    ],
  },
  { categoryId: 3, name: 'Mobilität', cents: 40000, children: [] },
  { categoryId: 4, name: 'Geschenkt', cents: 0, children: [] },
  { categoryId: null, name: 'Ohne', cents: 0, children: [] },
];

test('breakdownRows drops groups without a positive amount', () => {
  const rows = breakdownRows(groups, new Set());
  expect(rows.map((r) => r.categoryId)).toEqual([1, 3]);
});

test('breakdownRows shares add up to one', () => {
  const rows = breakdownRows(groups, new Set());
  const total = rows.reduce((sum, r) => sum + r.share, 0);
  expect(total).toBeCloseTo(1, 10);
  expect(rows[0]!.share).toBeCloseTo(0.6, 10);
});

test('breakdownRows shows children only for expanded groups', () => {
  const collapsed = breakdownRows(groups, new Set());
  expect(collapsed.some((r) => r.childOf !== undefined)).toBe(false);

  const expanded = breakdownRows(groups, new Set([1]));
  const child = expanded.find((r) => r.childOf === 1);
  expect(child?.categoryId).toBe(2);
  expect(child?.expanded).toBe(false);
  expect(child?.expandable).toBe(false);
  expect(expanded[0]!.expanded).toBe(true);
  expect(expanded[0]!.expandable).toBe(true);
});

test('breakdownRows marks a group without children as not expandable', () => {
  const rows = breakdownRows(groups, new Set());
  expect(rows.find((r) => r.categoryId === 3)!.expandable).toBe(false);
});

test('breakdownRows keeps keys unique when a child shares its parent categoryId', () => {
  const same: BreakdownGroup[] = [
    {
      categoryId: 5,
      name: 'Auto',
      cents: 9000,
      children: [{ categoryId: 5, name: 'Auto', cents: 9000 }],
    },
  ];
  const rows = breakdownRows(same, new Set([5]));
  expect(rows).toHaveLength(2);
  expect(new Set(rows.map((r) => r.key)).size).toBe(2);
});

// --- Seite -----------------------------------------------------------------

const withBreakdown: OverviewReport = {
  ...juni,
  breakdown: [
    {
      categoryId: 1,
      name: 'Wohnen & Leben',
      cents: 60000,
      children: [{ categoryId: 2, name: 'Lebensmittel', cents: 40000 }],
    },
    { categoryId: 3, name: 'Mobilität', cents: 30000, children: [] },
    { categoryId: null, name: 'Ohne', cents: 10000, children: [] },
  ],
};

function reportsApi(over: Partial<ReportsApi> = {}): ReportsApi {
  return {
    overview: vi.fn(async () => withBreakdown),
    trend: vi.fn(),
    flow: vi.fn(),
    wealth: vi.fn(async () => ({ points: [], change: null, recorded: false, hasDeposits: false, hasPortfolio: false })),
    ...over,
  } as unknown as ReportsApi;
}

// Zwei Hauptkategorien: Wohnen (ID 1, --c1) und Mobilität (ID 3, --c2).
const categoryTree: CategoryNode[] = [1, 3].map((id) => ({
  id,
  parentId: null,
  name: id === 1 ? 'Wohnen & Leben' : 'Mobilität',
  kind: 'expense',
  sortOrder: id,
  children: [],
}));

function ledgerApi(tree: CategoryNode[] = categoryTree): LedgerApi {
  return { categories: vi.fn(async () => tree) } as unknown as LedgerApi;
}

function renderPage(api: ReportsApi, setMonth = vi.fn(), ledger = ledgerApi(), onOpenBalances = vi.fn(), onOpenWealth = vi.fn()) {
  render(<OverviewScreen api={api} ledger={ledger} month="2026-06" setMonth={setMonth} onOpenBalances={onOpenBalances} onOpenWealth={onOpenWealth} />);
  return { setMonth, onOpenBalances, onOpenWealth };
}

const tile = () => screen.queryByRole('button', { name: /Kontostand-Differenz/ });

const barOf = (name: string) => screen.getByText(name).closest('.crumb-row')?.querySelector<HTMLElement>('.crumb-bar > i');

test('a main category row gets a bar in its category colour, subcategories get none', async () => {
  setLocale('de');
  renderPage(reportsApi());
  await waitFor(() => expect(barOf('Mobilität')?.style.background).toBe('var(--c2)'));
  expect(barOf('Lebensmittel')).toBeNull();
});

test('the bar length follows the share of the largest main category', async () => {
  setLocale('de');
  renderPage(reportsApi());
  await screen.findByText('Mobilität');
  // Wohnen & Leben (60.000) ist die größte Hauptkategorie, Mobilität (30.000) ist halb so breit.
  expect(barOf('Wohnen & Leben')?.style.transform).toBe('scaleX(1)');
  expect(barOf('Mobilität')?.style.transform).toBe('scaleX(0.5)');
});

test('the page shows the three key figures, the savings rate and the changes', async () => {
  setLocale('de');
  renderPage(reportsApi());
  expect(await screen.findByText('3.850,00 €')).toBeTruthy();
  expect(screen.getByText('2.210,18 €')).toBeTruthy();
  expect(screen.getByText('1.639,82 €')).toBeTruthy();
  expect(screen.getByText('Sparquote 42,6 %')).toBeTruthy();
  expect(screen.getByText('+2,1 %')).toBeTruthy();
  expect(screen.getByText('+8,9 %')).toBeTruthy();
  expect(screen.getAllByText('ggü. Mai').length).toBeGreaterThan(0);
});

test('a group expands and collapses with a click and with Enter', async () => {
  setLocale('de');
  const user = userEvent.setup();
  renderPage(reportsApi());
  const group = await screen.findByRole('button', { name: 'Wohnen & Leben' });
  const panel = () => screen.getByText('Lebensmittel').closest('.collapse');
  expect(group.getAttribute('aria-expanded')).toBe('false');
  expect(panel()?.getAttribute('aria-hidden')).toBe('true');

  await user.click(group);
  expect(group.getAttribute('aria-expanded')).toBe('true');
  expect(panel()?.getAttribute('aria-hidden')).toBe('false');
  expect(panel()?.classList.contains('open')).toBe(true);

  await user.click(group);
  expect(group.getAttribute('aria-expanded')).toBe('false');
  expect(panel()?.getAttribute('aria-hidden')).toBe('true');

  group.focus();
  await user.keyboard('{Enter}');
  expect(panel()?.getAttribute('aria-hidden')).toBe('false');
  await user.keyboard('{Enter}');
  expect(panel()?.getAttribute('aria-hidden')).toBe('true');
});

test('uncategorized amounts are named by the translation', async () => {
  setLocale('de');
  renderPage(reportsApi());
  expect(await screen.findByText(t('reports.uncategorized'))).toBeTruthy();
});

test('clicking a bar selects that month', async () => {
  setLocale('de');
  const { setMonth } = renderPage(reportsApi());
  await screen.findByText('3.850,00 €');
  act(() => chartProps.last?.onClick?.({ dataIndex: 2 }));
  expect(setMonth).toHaveBeenCalledWith(juni.months[2]!.month);
});

test('a month without bookings shows the empty message instead of the cards', async () => {
  setLocale('de');
  renderPage(reportsApi({ overview: vi.fn(async () => ({ ...juni, current: EMPTY, previous: EMPTY, months: [], breakdown: [] })) }));
  expect(await screen.findByText('Noch keine Buchungen in diesem Monat.')).toBeTruthy();
  expect(screen.queryByText('3.850,00 €')).toBeNull();
});

test('a load error shows the error text and no chart', async () => {
  setLocale('de');
  renderPage(reportsApi({ overview: vi.fn(async () => { throw new Error('boom'); }) }));
  expect((await screen.findByRole('alert')).textContent).toContain('boom');
  expect(screen.queryByRole('img')).toBeNull();
});

test('all rows reserve the same amount width, so the bar tracks are equally long', async () => {
  setLocale('de');
  renderPage(reportsApi());
  const list = await vi.waitFor(() => {
    const found = document.querySelector<HTMLElement>('ul.breakdown');
    if (!found) throw new Error('breakdown not rendered');
    return found;
  });
  expect(list.style.getPropertyValue('--amount-width')).toMatch(/^[1-9]\d*ch$/);
});

test('the balance tile shows the difference and opens the balances screen', async () => {
  setLocale('de');
  const user = userEvent.setup();
  const balance = { recorded: 4, expected: 4, diffCents: -1832 };
  const { onOpenBalances } = renderPage(reportsApi({ overview: vi.fn(async () => ({ ...withBreakdown, balance })) }));
  const button = await screen.findByRole('button', { name: /Kontostand-Differenz/ });
  expect(button.textContent).toContain(formatEuro(-1832));
  await user.click(button);
  expect(onOpenBalances).toHaveBeenCalledTimes(1);
});

test('the balance tile shows progress while incomplete', async () => {
  setLocale('de');
  renderPage(reportsApi({ overview: vi.fn(async () => ({ ...withBreakdown, balance: { recorded: 3, expected: 4, diffCents: null } })) }));
  expect(await screen.findByText('3 von 4 erfasst')).toBeTruthy();
  expect(tile()?.textContent).toContain('3 von 4 erfasst');
});

test('no tile without balances, but a tile in a month without bookings', async () => {
  setLocale('de');
  const { unmount } = render(<OverviewScreen api={reportsApi()} ledger={ledgerApi()} month="2026-06" setMonth={vi.fn()} onOpenBalances={vi.fn()} onOpenWealth={vi.fn()} />);
  await screen.findByText('3.850,00 €');
  expect(tile()).toBeNull();
  unmount();

  const empty = { ...juni, current: EMPTY, previous: EMPTY, months: [], breakdown: [], balance: { recorded: 0, expected: 2, diffCents: null } };
  renderPage(reportsApi({ overview: vi.fn(async () => empty) }));
  expect(await screen.findByText('Noch keine Buchungen in diesem Monat.')).toBeTruthy();
  expect(tile()?.textContent).toContain('0 von 2 erfasst');
});

function wealthPoint(month: string, cashCents: number): WealthPoint {
  return {
    month, cashCents, savingsCents: 0, depositCents: 0, cashCarried: false, savingsCarried: false,
    portfolioCents: 0, portfolio: { positions: 0, carriedPrices: 0, unpriced: 0 },
    deltaCents: null, averageExpenseCents: null, items: [],
  };
}

function wealthReport(point: WealthPoint): WealthReport {
  return { points: [point], change: null, recorded: true, hasDeposits: true, hasPortfolio: false };
}

test('the overview asks for the header month only', async () => {
  setLocale('de');
  const wealth = vi.fn(async () => wealthReport(wealthPoint('2026-06', 1_000_000)));
  renderPage(reportsApi({ wealth }));
  await screen.findByRole('button', { name: /Vermögen, Juni 2026/ });
  expect(wealth).toHaveBeenCalledWith({ from: '2026-06', to: '2026-06' });
});

test('while the next month loads, the card keeps month and sum together', async () => {
  setLocale('de');
  let resolveJuli!: (r: WealthReport) => void;
  const wealth = vi.fn()
    .mockResolvedValueOnce(wealthReport(wealthPoint('2026-06', 1_000_000)))
    .mockReturnValueOnce(new Promise<WealthReport>((resolve) => { resolveJuli = resolve; }));
  const api = reportsApi({ wealth });
  const page = (month: string) => (
    <OverviewScreen api={api} ledger={ledgerApi()} month={month} setMonth={vi.fn()} onOpenBalances={vi.fn()} onOpenWealth={vi.fn()} />
  );
  const { rerender } = render(page('2026-06'));
  await screen.findByRole('button', { name: /Vermögen, Juni 2026/ });

  rerender(page('2026-07'));
  const card = screen.getByRole('button', { name: /Vermögen, Juni 2026/ });
  expect(card.textContent).toContain(formatEuro(1_000_000));

  await act(async () => resolveJuli(wealthReport(wealthPoint('2026-07', 2_000_000))));
  const next = await screen.findByRole('button', { name: /Vermögen, Juli 2026/ });
  await waitFor(() => expect(next.textContent).toContain(formatEuro(2_000_000)));
});

test('a failing wealth report leaves the overview alone', async () => {
  setLocale('de');
  renderPage(reportsApi({ wealth: vi.fn(async () => { throw new Error('boom'); }) }));
  expect((await screen.findByRole('alert')).textContent).toContain('boom');
  expect(screen.getByText('3.850,00 €')).toBeTruthy();
});

test('a month without bookings still shows the card', async () => {
  setLocale('de');
  const empty = { ...juni, current: EMPTY, previous: EMPTY, months: [], breakdown: [] };
  renderPage(reportsApi({
    overview: vi.fn(async () => empty),
    wealth: vi.fn(async () => wealthReport(wealthPoint('2026-06', 1_000_000))),
  }));
  expect(await screen.findByText('Noch keine Buchungen in diesem Monat.')).toBeTruthy();
  expect(await screen.findByRole('button', { name: /Vermögen, Juni 2026/ })).toBeTruthy();
});

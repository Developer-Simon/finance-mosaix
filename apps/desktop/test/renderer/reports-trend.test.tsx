import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { EChartsCoreOption } from 'echarts/core';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Account, CategoryNode, TrendPoint, TrendReport, WealthPoint, WealthReport } from '@mosaix/core';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { ReportsApi } from '../../src/renderer/src/api/reports';
import type { Palette } from '../../src/renderer/src/reports/chartTheme';
import { categoryOptions, flowAndRateOptions, trendRange } from '../../src/renderer/src/reports/trendModel';
import { TrendScreen } from '../../src/renderer/src/reports/TrendScreen';
import { setLocale } from '../../src/renderer/src/i18n';

beforeEach(() => setLocale('de'));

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

type Series = { name: string; type: string; data: unknown[]; yAxisIndex?: number; connectNulls?: boolean };
const seriesOf = (option: EChartsCoreOption) => option.series as unknown as Series[];

function point(month: string, income: number, expense: number, cumulative: number): TrendPoint {
  const saved = income - expense;
  return {
    month,
    incomeCents: income,
    expenseCents: expense,
    investedCents: 0,
    savedCents: saved,
    savingsRate: income > 0 ? saved / income : null,
    cumulativeSavedCents: cumulative,
  };
}

const points: TrendPoint[] = [
  point('2026-01', 300000, 200000, 100000),
  point('2026-02', 0, 5000, 95000),
  point('2026-03', 250000, 150000, 195000),
];

test('trendRange: 12 months end with the selected month', () => {
  expect(trendRange('12', '2026-06')).toEqual({ from: '2025-07', to: '2026-06' });
});

test('trendRange: 12 months across the year boundary', () => {
  expect(trendRange('12', '2026-01')).toEqual({ from: '2025-02', to: '2026-01' });
});

test('trendRange: 24 months', () => {
  expect(trendRange('24', '2026-06')).toEqual({ from: '2024-07', to: '2026-06' });
});

test('trendRange: calendar year covers January to December of the selected month', () => {
  expect(trendRange('year', '2026-06')).toEqual({ from: '2026-01', to: '2026-12' });
  expect(trendRange('year', '2026-12')).toEqual({ from: '2026-01', to: '2026-12' });
});

test('flowAndRateOptions: cash series are Einnahmen, Ausgaben and Saldo in cents', () => {
  const { cash } = flowAndRateOptions(points, palette, { showRate: true });
  const series = seriesOf(cash);
  expect(series.map((s) => s.name)).toEqual(['Einnahmen', 'Ausgaben', 'Saldo']);
  expect(series[0]!.data).toEqual([300000, 0, 250000]);
  expect(series[1]!.data).toEqual([200000, 5000, 150000]);
  expect(series[2]!.data).toEqual([100000, -5000, 100000]);
});

test('flowAndRateOptions: savings rate has null for a month without income', () => {
  const { savings } = flowAndRateOptions(points, palette, { showRate: true });
  const series = seriesOf(savings);
  const rate = series.find((s) => s.name === 'Sparquote');
  expect(rate).toBeDefined();
  expect(rate!.yAxisIndex).toBe(1);
  expect(rate!.data[1]).toBeNull();
  expect(rate!.connectNulls).toBe(false);
  expect(series.find((s) => s.name === 'Ersparnis kumuliert')?.data).toEqual([100000, 95000, 195000]);
});

test('flowAndRateOptions: cumulative savings is filled to the axis, the savings rate is not', () => {
  const { savings } = flowAndRateOptions(points, palette, { showRate: true });
  const series = seriesOf(savings);
  const cumulative = series.find((s) => s.name === 'Ersparnis kumuliert') as unknown as {
    areaStyle?: { color: string; opacity: number };
    lineStyle?: { width: number };
  };
  expect(cumulative.areaStyle).toEqual({ color: palette.accent, opacity: 0.12 });
  expect(cumulative.lineStyle?.width).toBe(2.5);
  const rate = series.find((s) => s.name === 'Sparquote') as unknown as { areaStyle?: unknown };
  expect(rate.areaStyle).toBeUndefined();
});

test('flowAndRateOptions: showRate false drops the rate series and the second axis', () => {
  const { savings } = flowAndRateOptions(points, palette, { showRate: false });
  expect(seriesOf(savings).map((s) => s.name)).toEqual(['Ersparnis kumuliert']);
  expect(Array.isArray(savings.yAxis) ? savings.yAxis.length : 1).toBe(1);
});

test('categoryOptions: all categories first, parents depth 0, children depth 1', () => {
  const tree: CategoryNode[] = [
    {
      id: 1,
      parentId: null,
      name: 'Wohnen',
      kind: 'expense',
      sortOrder: 0,
      children: [{ id: 2, parentId: 1, name: 'Miete', kind: 'expense', sortOrder: 0 }],
    },
    { id: 3, parentId: null, name: 'Gehalt', kind: 'income', sortOrder: 1, children: [] },
  ];
  expect(categoryOptions(tree)).toEqual([
    { value: null, label: 'Alle Kategorien', depth: 0 },
    { value: 1, label: 'Wohnen', depth: 0 },
    { value: 2, label: 'Miete', depth: 1 },
    { value: 3, label: 'Gehalt', depth: 0 },
  ]);
});

// --- Seite -----------------------------------------------------------------

const chartProps = vi.hoisted(() => ({
  byLabel: new Map<string, { option: EChartsCoreOption }>(),
}));
vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: (props: { ariaLabel: string; option: EChartsCoreOption }) => {
    chartProps.byLabel.set(props.ariaLabel, props);
    return <div role="img" aria-label={props.ariaLabel} />;
  },
}));

const accounts: Account[] = [
  { id: 1, name: 'Girokonto', archived: false },
  { id: 2, name: 'Altkonto', archived: true },
];

const categories: CategoryNode[] = [
  {
    id: 1,
    parentId: null,
    name: 'Wohnen',
    kind: 'expense',
    sortOrder: 0,
    children: [{ id: 2, parentId: 1, name: 'Miete', kind: 'expense', sortOrder: 0 }],
  },
];

function wealthPoint(month: string, cashCents: number, savingsCents: number, depositCents: number): WealthPoint {
  return {
    month,
    cashCents,
    savingsCents,
    depositCents,
    cashCarried: false,
    savingsCarried: false,
    portfolioCents: 0,
    portfolio: { positions: 0, carriedPrices: 0, unpriced: 0 },
    deltaCents: null,
    averageExpenseCents: null,
    items: [],
  };
}

const wealthPoints: WealthPoint[] = [
  wealthPoint('2025-07', 100000, 200000, 0),
  wealthPoint('2025-08', 100000, 210000, 0),
  wealthPoint('2025-09', 120000, 210000, 0),
];

function trendApi(report: TrendReport = { points }, wealth: WealthReport = { points: [], change: null, recorded: false, hasDeposits: false, hasPortfolio: false }) {
  const trend = vi.fn(async () => report);
  const wealthCall = vi.fn(async () => wealth);
  const api = { trend, wealth: wealthCall, overview: vi.fn(), flow: vi.fn() } as unknown as ReportsApi;
  return { api, trend, wealth: wealthCall };
}

function ledgerApi(): LedgerApi {
  return {
    accounts: vi.fn(async () => accounts),
    categories: vi.fn(async () => categories),
  } as unknown as LedgerApi;
}

function renderTrend(api: ReportsApi, month = '2026-06', onKind = vi.fn()) {
  return render(<TrendScreen api={api} ledger={ledgerApi()} month={month} setMonth={vi.fn()} kind="bars" onKind={onKind} />);
}

test('the page loads the last 12 months ending with the selected month by default', async () => {
  setLocale('de');
  const { api, trend } = trendApi();
  renderTrend(api);
  expect(await screen.findByRole('img', { name: 'Einnahmen, Ausgaben und Saldo pro Monat' })).toBeTruthy();
  expect(trend).toHaveBeenCalledWith({ from: '2025-07', to: '2026-06' });
});

test('choosing the calendar year reloads the January to December range', async () => {
  setLocale('de');
  const user = userEvent.setup();
  const { api, trend } = trendApi();
  renderTrend(api);
  await screen.findByRole('img', { name: 'Einnahmen, Ausgaben und Saldo pro Monat' });
  await user.click(screen.getByRole('button', { name: 'Kalenderjahr' }));
  expect(trend).toHaveBeenLastCalledWith({ from: '2026-01', to: '2026-12' });
});

test('the account filter passes the account id', async () => {
  setLocale('de');
  const user = userEvent.setup();
  const { api, trend } = trendApi();
  renderTrend(api);
  await screen.findByRole('img', { name: 'Einnahmen, Ausgaben und Saldo pro Monat' });
  await user.click(await screen.findByRole('button', { name: 'Konto: Alle Konten' }));
  await user.click(screen.getByRole('option', { name: 'Girokonto' }));
  expect(trend).toHaveBeenLastCalledWith({ from: '2025-07', to: '2026-06', accountId: 1 });
});

test('a category filter passes the category id and hides the savings rate with a hint', async () => {
  setLocale('de');
  const user = userEvent.setup();
  const { api, trend } = trendApi();
  renderTrend(api);
  await screen.findByRole('img', { name: 'Kumulierte Ersparnis und Sparquote pro Monat' });
  expect(screen.queryByText('Sparquote nur ohne Kategorie-Filter')).toBeNull();

  await user.click(await screen.findByRole('button', { name: 'Kategorie: Alle Kategorien' }));
  await user.click(screen.getByRole('option', { name: 'Wohnen' }));
  expect(trend).toHaveBeenLastCalledWith({ from: '2025-07', to: '2026-06', categoryId: 1 });
  expect(screen.getByText('Sparquote nur ohne Kategorie-Filter')).toBeTruthy();
  const series = (chartProps.byLabel.get('Kumulierte Ersparnis und Sparquote pro Monat')!.option.series as unknown as Series[]);
  expect(series.map((s) => s.name)).toEqual(['Ersparnis kumuliert']);
});

test('a month in the bar moves the range along', async () => {
  setLocale('de');
  const { api, trend } = trendApi();
  const { rerender } = renderTrend(api);
  await screen.findByRole('img', { name: 'Einnahmen, Ausgaben und Saldo pro Monat' });
  rerender(<TrendScreen api={api} ledger={ledgerApi()} month="2026-03" setMonth={vi.fn()} kind="bars" onKind={vi.fn()} />);
  expect(trend).toHaveBeenLastCalledWith({ from: '2025-04', to: '2026-03' });
});

test('a period without bookings shows the empty message and no charts', async () => {
  setLocale('de');
  const zero: TrendPoint[] = points.map((p) => point(p.month, 0, 0, 0));
  const { api } = trendApi({ points: zero });
  renderTrend(api);
  expect(await screen.findByText('Noch keine Buchungen in diesem Zeitraum.')).toBeTruthy();
  expect(screen.queryByRole('img')).toBeNull();
});

test('the wealth chart uses the same period', async () => {
  setLocale('de');
  const { api, wealth } = trendApi({ points }, { points: wealthPoints, change: null, recorded: true, hasDeposits: false, hasPortfolio: false });
  renderTrend(api);
  expect(await screen.findByRole('heading', { name: 'Vermögen' })).toBeTruthy();
  expect(wealth).toHaveBeenCalledWith({ from: '2025-07', to: '2026-06' });
});

test('a filter replaces the wealth chart by a note and asks for nothing', async () => {
  setLocale('de');
  const user = userEvent.setup();
  const { api, wealth } = trendApi({ points }, { points: wealthPoints, change: null, recorded: true, hasDeposits: false, hasPortfolio: false });
  renderTrend(api);
  await screen.findByRole('heading', { name: 'Vermögen' });
  const calls = wealth.mock.calls.length;

  await user.click(await screen.findByRole('button', { name: 'Konto: Alle Konten' }));
  await user.click(screen.getByRole('option', { name: 'Girokonto' }));
  expect(await screen.findByText(/Das Diagramm erscheint nur ohne Konto- und Kategoriefilter/)).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Vermögen' })).toBeNull();
  expect(wealth.mock.calls.length).toBe(calls);
});

test('without balances the wealth chart is left out', async () => {
  setLocale('de');
  const { api } = trendApi();
  renderTrend(api);
  await screen.findByRole('img', { name: 'Einnahmen, Ausgaben und Saldo pro Monat' });
  expect(screen.queryByRole('heading', { name: 'Vermögen' })).toBeNull();
});

test('the wealth chart also appears in a period without bookings', async () => {
  setLocale('de');
  const zero: TrendPoint[] = points.map((p) => point(p.month, 0, 0, 0));
  const { api } = trendApi({ points: zero }, { points: wealthPoints, change: null, recorded: true, hasDeposits: false, hasPortfolio: false });
  renderTrend(api);
  expect(await screen.findByText('Noch keine Buchungen in diesem Zeitraum.')).toBeTruthy();
  expect(await screen.findByRole('img', { name: 'Vermögen je Monat' })).toBeTruthy();
});

test('a failing wealth report leaves the other charts alone', async () => {
  setLocale('de');
  const { api, wealth } = trendApi({ points }, { points: wealthPoints, change: null, recorded: true, hasDeposits: false, hasPortfolio: false });
  vi.mocked(wealth).mockRejectedValueOnce(new Error('boom'));
  renderTrend(api);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByRole('img', { name: 'Einnahmen, Ausgaben und Saldo pro Monat' })).toBeTruthy();
  expect(screen.getByRole('img', { name: 'Kumulierte Ersparnis und Sparquote pro Monat' })).toBeTruthy();
});

test('the table button replaces the wealth chart by the table', async () => {
  setLocale('de');
  const user = userEvent.setup();
  const { api } = trendApi({ points }, { points: wealthPoints, change: null, recorded: true, hasDeposits: false, hasPortfolio: false });
  renderTrend(api);
  await screen.findByRole('img', { name: 'Vermögen je Monat' });
  await user.click(screen.getByRole('button', { name: 'Als Tabelle' }));
  expect(screen.getByRole('table')).toBeTruthy();
  expect(screen.queryByRole('img', { name: 'Vermögen je Monat' })).toBeNull();
});

test('switching to lines reports the choice', async () => {
  setLocale('de');
  const user = userEvent.setup();
  const onKind = vi.fn();
  const { api } = trendApi({ points }, { points: wealthPoints, change: null, recorded: true, hasDeposits: false, hasPortfolio: false });
  renderTrend(api, '2026-06', onKind);
  await screen.findByRole('img', { name: 'Vermögen je Monat' });
  await user.click(screen.getByRole('button', { name: 'Linien' }));
  expect(onKind).toHaveBeenCalledWith('lines');
});

test('archived accounts are not offered in the account filter', async () => {
  setLocale('de');
  const { api } = trendApi();
  renderTrend(api);
  await userEvent.setup().click(await screen.findByRole('button', { name: 'Konto: Alle Konten' }));
  const names = screen.getAllByRole('option').map((o) => o.textContent?.replace('✓', ''));
  expect(names).toEqual(['Alle Konten', 'Girokonto']);
});

test('the trend shows the portfolio layer only for a book with a portfolio', async () => {
  setLocale('de');
  const { api } = trendApi({ points }, { points: wealthPoints, change: null, recorded: true, hasDeposits: false, hasPortfolio: true });
  renderTrend(api);
  await screen.findByRole('img', { name: 'Vermögen je Monat' });
  const head = screen.getByRole('heading', { name: 'Vermögen' }).closest('.trend-wealth-head') as HTMLElement;
  expect(within(head).getByText('Depot')).toBeTruthy();
});

test('without a portfolio the trend shows no portfolio layer', async () => {
  setLocale('de');
  const { api } = trendApi({ points }, { points: wealthPoints, change: null, recorded: true, hasDeposits: false, hasPortfolio: false });
  renderTrend(api);
  await screen.findByRole('img', { name: 'Vermögen je Monat' });
  const head = screen.getByRole('heading', { name: 'Vermögen' }).closest('.trend-wealth-head') as HTMLElement;
  expect(within(head).queryByText('Depot')).toBeNull();
});

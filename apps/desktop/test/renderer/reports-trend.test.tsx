import type { EChartsCoreOption } from 'echarts/core';
import { beforeEach, expect, test } from 'vitest';
import type { CategoryNode, TrendPoint } from '@mosaix/core';
import type { Palette } from '../../src/renderer/src/reports/chartTheme';
import { categoryOptions, flowAndRateOptions, trendRange } from '../../src/renderer/src/reports/trendModel';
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

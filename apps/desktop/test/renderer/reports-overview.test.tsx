import { expect, test } from 'vitest';
import type { BreakdownGroup, MonthTotals, OverviewReport, Totals } from '@mosaix/core';
import type { Palette } from '../../src/renderer/src/reports/chartTheme';
import { formatEuro } from '../../src/renderer/src/reports/format';
import {
  breakdownRows,
  monthBarsOption,
  overviewKpis,
} from '../../src/renderer/src/reports/overviewModel';
import { t } from '../../src/renderer/src/i18n';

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

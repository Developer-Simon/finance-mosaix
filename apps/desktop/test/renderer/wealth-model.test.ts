import type { EChartsCoreOption } from 'echarts/core';
import type { WealthChange, WealthPoint } from '@mosaix/core';
import { expect, test } from 'vitest';
import type { Palette } from '../../src/renderer/src/reports/chartTheme';
import {
  changeRows,
  fillRange,
  indexAt,
  reachMonths,
  selectedPoint,
  wealthOption,
  wealthScale,
  wealthTotal,
  yOf,
} from '../../src/renderer/src/reports/wealthModel';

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
  fixed: '#f',
  cash: '#k',
  surface: '#s',
  depot: '#d',
  dividend: '#v',
  compare: '#c',
};

const pt = (month: string, cash: number, savings: number, deposit: number, extra: Partial<WealthPoint> = {}): WealthPoint => ({
  month, cashCents: cash, savingsCents: savings, depositCents: deposit, cashCarried: false, savingsCarried: false,
  deltaCents: null, averageExpenseCents: 200_000, items: [], ...extra,
});
const points = [
  pt('2026-01', 300_000, 2_000_000, 0),
  pt('2026-02', 250_000, 2_000_000, 500_000, { cashCarried: true }),
  pt('2026-03', 280_000, 2_100_000, 500_000),
];
const byId = (o: EChartsCoreOption) => new Map((o.series as any[]).map((s) => [s.id, s]));

test('the scale has round steps and at most five sections', () => {
  expect(wealthScale([pt('2026-01', 387_750, 2_832_480, 3_862_800)])).toEqual({ min: 0, max: 8_000_000, step: 2_000_000 });
});
test('a negative account extends the scale below zero', () => {
  expect(wealthScale([pt('2026-01', -500_000, 1_000_000, 0)])).toEqual({ min: -500_000, max: 1_000_000, step: 500_000 });
});
test('without amounts the scale falls back to a fixed range', () => {
  expect(wealthScale([])).toEqual({ min: 0, max: 100_000, step: 20_000 });
});
test('wealthTotal adds all three layers', () => {
  expect(wealthTotal(points[1]!)).toBe(2_750_000);
});
test('yOf maps the scale to the plot', () => {
  const scale = { min: 0, max: 100, step: 50 };
  expect(yOf(100, scale)).toBe(14);
  expect(yOf(0, scale)).toBe(224);
});
test('indexAt finds the month below the pointer', () => {
  expect(indexAt(66, 674, 12)).toBe(0);
  expect(indexAt(665, 674, 12)).toBe(11);
  expect(indexAt(60, 674, 12)).toBeNull();
  expect(indexAt(670, 674, 12)).toBeNull();
});
test('a month outside the points falls back to the nearest one', () => {
  expect(selectedPoint(points, '2026-02')!.month).toBe('2026-02');
  expect(selectedPoint(points, '2030-01')!.month).toBe('2026-03');
  expect(selectedPoint(points, '2020-01')!.month).toBe('2026-01');
  expect(selectedPoint([], '2026-01')).toBeNull();
});
test('reach divides accounts and savings by the average expenses, rounded down', () => {
  expect(reachMonths(points[0]!)).toBe(11);
  expect(reachMonths(pt('2026-01', -1, 0, 0))).toBeNull();
  expect(reachMonths(pt('2026-01', 100, 0, 0, { averageExpenseCents: 0 }))).toBeNull();
  expect(reachMonths(pt('2026-01', 100, 0, 0, { averageExpenseCents: null }))).toBeNull();
});
test('change rows build up the sum and drop empty rows except saved and unexplained', () => {
  const rows = changeRows({ from: '2026-01', to: '2026-03', savedCents: 1000, interestCents: 0, investedCents: -500, transferCents: 0, newCents: 0, newNames: [], unexplainedCents: 0, totalCents: 500 } satisfies WealthChange);
  expect(rows).toEqual([
    { key: 'saved', cents: 1000, left: 0, width: 100 },
    { key: 'invested', cents: -500, left: 50, width: 50 },
    { key: 'unexplained', cents: 0, left: 50, width: 0 },
  ]);
});
test('bars show each layer and hatch a carried one', () => {
  const s = byId(wealthOption(points, 'bars', palette, '2026-03', wealthScale(points)));
  expect([...s.keys()]).toEqual(['cash', 'savings', 'deposit']);
  expect(s.get('savings').data.map((d: any) => d.value)).toEqual([2_000_000, 2_000_000, 2_100_000]);
  expect(s.get('cash').data.map((d: any) => d.itemStyle?.decal !== undefined)).toEqual([false, true, false]);
});
test('lines are cumulative, the top one is the total', () => {
  const s = byId(wealthOption(points, 'lines', palette, '2026-03', wealthScale(points)));
  expect(s.get('deposit-carried').data).toEqual([2_300_000, 2_750_000, 2_880_000]);
  expect(s.get('deposit').data).toEqual([2_300_000, null, 2_880_000]);
  expect(s.get('cash-carried').lineStyle.type).toEqual([3, 5]);
});
test('a carried savings balance leaves the account line solid', () => {
  const p = [pt('2026-01', 1, 1, 0), pt('2026-02', 1, 1, 0, { savingsCarried: true })];
  const s = byId(wealthOption(p, 'lines', palette, '2026-02', wealthScale(p)));
  expect(s.get('cash').data).toEqual([1, 1]);
  expect(s.get('savings').data).toEqual([2, null]);
});

test('beyond twelve months every other label shows, the selected one always', () => {
  const many = Array.from({ length: 24 }, (_, i) => pt(`${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`, 1, 0, 0));
  const axis = wealthOption(many, 'bars', palette, '2025-05', wealthScale(many)).xAxis as any;
  const shown = many.map((_, i) => i).filter((i) => axis.axisLabel.interval(i));
  expect(shown).toContain(4);
  expect(shown).toContain(23);
  expect(shown).not.toContain(3);
  expect(shown).not.toContain(5);
});

test('the period is filled with zeros before the first stand and carries the last one into the future', () => {
  const filled = fillRange([pt('2026-03', 1, 0, 0)], '2026-01', '2026-05', '2026-03');
  expect(filled.map((p) => [p.month, p.cashCents, p.empty ?? false, p.future ?? false])).toEqual([
    ['2026-01', 0, true, false], ['2026-02', 0, true, false], ['2026-03', 1, false, false],
    ['2026-04', 1, false, true], ['2026-05', 1, false, true],
  ]);
  const bars = byId(wealthOption(filled, 'bars', palette, '2026-03', wealthScale(filled)));
  expect(bars.get('cash').data.map((d: any) => d.value)).toEqual([0, 0, 1, 1, 1]);
  expect(bars.get('cash').data.map((d: any) => d.itemStyle !== undefined)).toEqual([false, false, false, true, true]);
  const lines = byId(wealthOption(filled, 'lines', palette, '2026-03', wealthScale(filled)));
  expect(lines.get('deposit-carried').data).toEqual([0, 0, 1, 1, 1]);
  expect(lines.get('deposit').data).toEqual([0, 0, 1, null, null]);
});

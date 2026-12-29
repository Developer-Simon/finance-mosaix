import { beforeEach, describe, expect, test } from 'vitest';
import type { DepositReport } from '@mosaix/core';
import { setLocale } from '../../src/renderer/src/i18n';
import { chartOption, tableRows } from '../../src/renderer/src/deposits/chartModel';
import type { Palette } from '../../src/renderer/src/reports/chartTheme';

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

const MONTH = '2026-12';

function report(): DepositReport {
  const stands = Array.from({ length: 12 }, (_, i) => ({
    month: `2026-${String(i + 1).padStart(2, '0')}`,
    savingsCents: (i + 1) * 100,
    depositCents: i === 0 ? 5000 : 0,
  }));
  const interest = Array.from({ length: 24 }, (_, i) => ({
    month: `${i < 12 ? 2026 : 2027}-${String((i % 12) + 1).padStart(2, '0')}`,
    savingsCents: i === 2 ? 7 : 0,
    depositCents: 0,
    expectedCents: i === 5 ? 42_000 : 0,
  }));
  return { month: MONTH, stands, interest } as unknown as DepositReport;
}

type Series = { type: string; stack?: string; data: unknown[]; itemStyle?: { decal?: unknown; color?: string } };
const seriesOf = (option: unknown) => (option as { series: Series[] }).series;

describe('deposit chart model', () => {
  beforeEach(() => setLocale('de'));

  test('stands: two stacked bar series with twelve values each', () => {
    const option = chartOption(report(), 'stands', palette) as { animation: boolean; series: Series[] };
    const series = seriesOf(option);
    expect(option.animation).toBe(false);
    expect(series).toHaveLength(2);
    expect(series.every((s) => s.type === 'bar' && s.stack !== undefined && s.data.length === 12)).toBe(true);
    expect(series[0]!.data[11]).toBe(1200);
    expect(series[1]!.data[0]).toBe(5000);
  });

  test('interest: three series with 24 values, the third hatched', () => {
    const option = chartOption(report(), 'interest', palette) as { color: string[]; series: Series[] };
    const series = seriesOf(option);
    expect(series).toHaveLength(3);
    expect(series.every((s) => s.data.length === 24)).toBe(true);
    expect(series[2]!.itemStyle?.decal).toBeDefined();
    expect(series[0]!.itemStyle?.decal).toBeUndefined();
    expect(option.color).toEqual(expect.arrayContaining([palette.liquid, palette.fixed]));
  });

  test('the report month is bold on the axis', () => {
    const option = chartOption(report(), 'stands', palette) as {
      xAxis: { data: string[]; axisLabel: { formatter: (v: string) => string; rich: Record<string, unknown> } };
    };
    const { formatter, rich } = option.xAxis.axisLabel;
    expect(formatter(MONTH)).toContain('{current|');
    expect(formatter('2026-01')).not.toContain('{current|');
    expect(rich).toHaveProperty('current');
    expect(option.xAxis.data).toHaveLength(12);
  });

  test('stands table: one row per month with the sum', () => {
    const rows = tableRows(report(), 'stands');
    expect(rows).toHaveLength(12);
    expect(rows[0]).toEqual({ month: '2026-01', savingsCents: 100, depositCents: 5000, lastCents: 5100 });
  });

  test('interest table: only months with an amount, expected as last value', () => {
    const rows = tableRows(report(), 'interest');
    expect(rows.map((r) => r.month)).toEqual(['2026-03', '2026-06']);
    expect(rows[0]).toEqual({ month: '2026-03', savingsCents: 7, depositCents: 0, lastCents: 0 });
    expect(rows[1]!.lastCents).toBe(42_000);
  });
});

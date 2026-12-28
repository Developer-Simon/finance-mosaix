import type { PerformanceParts, PortfolioMonth } from '@mosaix/core';
import { expect, test } from 'vitest';
import {
  barsOf,
  performanceOf,
  yearTotals,
  type Filters,
} from '../../src/renderer/src/portfolio/chartModel';

const NONE: Filters = { sales: false, dividends: false };
const SALES: Filters = { sales: true, dividends: false };
const DIVIDENDS: Filters = { sales: false, dividends: true };
const BOTH: Filters = { sales: true, dividends: true };

const parts = (extra: Partial<PerformanceParts> = {}): PerformanceParts => ({
  gainCents: 0, realisedCents: 0, dividendCents: 0, investCents: 0, soldInvestCents: 0, ...extra,
});

const monthOf = (month: string, performance: PerformanceParts, dividendCents = 0): PortfolioMonth => ({
  month, valueCents: 0, investCents: 0, flowCents: 0, priceChangeCents: null,
  dividendCents, performance, unpriced: 0, withoutInvest: 0, incomplete: 0,
});

/** Drei Jahre Monate mit wechselnden, deterministischen Ständen. */
function threeYears(): PortfolioMonth[] {
  const out: PortfolioMonth[] = [];
  let realised = 0;
  let dividends = 0;
  for (let i = 0; i < 36; i++) {
    const year = 2024 + Math.floor(i / 12);
    const month = `${year}-${String((i % 12) + 1).padStart(2, '0')}`;
    realised += Math.round(4_000 * Math.sin(i * 0.7)) + 900;
    dividends += (i % 3 === 0 ? 12_345 : 0);
    out.push(monthOf(month, parts({
      gainCents: Math.round(90_000 * Math.cos(i * 0.4)) + i * 1_000,
      realisedCents: realised,
      dividendCents: dividends,
      investCents: 1_410_00 + i * 500,
      soldInvestCents: 200_00 + i * 150,
    }), i % 3 === 0 ? 12_345 : 0));
  }
  return out;
}

test('performance adds the filtered parts and takes the matching base', () => {
  const p = parts({ gainCents: 150_00, realisedCents: 60_00, dividendCents: 10_00, investCents: 1410_00, soldInvestCents: 200_00 });

  expect(performanceOf(p, NONE)).toEqual({ totalCents: 150_00, baseCents: 1410_00 });
  expect(performanceOf(p, BOTH)).toEqual({ totalCents: 220_00, baseCents: 1610_00 });
  expect(performanceOf(p, SALES)).toEqual({ totalCents: 210_00, baseCents: 1610_00 });
  expect(performanceOf(p, DIVIDENDS)).toEqual({ totalCents: 160_00, baseCents: 1410_00 });
});

test('the bars add up to the change of the line', () => {
  const months = threeYears();
  for (const f of [NONE, SALES, DIVIDENDS, BOTH]) {
    const bars = barsOf(months, 'performance', f);
    // Der erste Monat mit Daten hat keinen Balken.
    expect(bars.map((b) => b.month)).toEqual(months.slice(1).map((m) => m.month));
    bars.forEach((bar, k) => {
      const cur = performanceOf(months[k + 1]!.performance, f).totalCents;
      const prev = performanceOf(months[k]!.performance, f).totalCents;
      const sum = bar.parts.reduce((s, part) => s + part.cents, 0);
      expect(sum).toBe(cur - prev);
    });
  }
});

test('yearTotals counts sales from the December before and dividends of the year', () => {
  const months = threeYears();
  const at = (month: string) => months.find((m) => m.month === month)!;

  // Im ersten Datenjahr ist der Stand selbst der Verkaufsgewinn.
  const first = yearTotals(months, '2024-06');
  expect(first.realisedCents).toBe(at('2024-06').performance.realisedCents);
  expect(first.dividendCents).toBe(
    months.filter((m) => m.month.startsWith('2024') && m.month <= '2024-06').reduce((s, m) => s + m.dividendCents, 0),
  );

  // Über den Jahreswechsel: Stand minus Dezember des Vorjahres.
  const next = yearTotals(months, '2025-03');
  expect(next.realisedCents).toBe(at('2025-03').performance.realisedCents - at('2024-12').performance.realisedCents);
  expect(next.dividendCents).toBe(
    months.filter((m) => m.month.startsWith('2025') && m.month <= '2025-03').reduce((s, m) => s + m.dividendCents, 0),
  );
});

import { describe, expect, test } from 'vitest';
import { changePercent, savedCents, savingsRate } from '../src/analytics/metrics';
import { lastMonths, monthsBetween, previousMonth } from '../src/analytics/months';

describe('months', () => {
  test('monthsBetween is closed and ascending', () => {
    expect(monthsBetween('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(monthsBetween('2026-03', '2026-03')).toEqual(['2026-03']);
  });

  test('lastMonths ends with the given month', () => {
    const months = lastMonths('2026-06', 12);
    expect(months[0]).toBe('2025-07');
    expect(months).toHaveLength(12);
    expect(months[11]).toBe('2026-06');
  });

  test('previousMonth crosses the year boundary', () => {
    expect(previousMonth('2026-01')).toBe('2025-12');
  });
});

describe('metrics', () => {
  const totals = { incomeCents: 385000, expenseCents: 221018, investedCents: 22000 };

  test('savedCents ignores investments', () => {
    expect(savedCents(totals)).toBe(163982);
  });

  test('savingsRate is saved / income, null for income <= 0', () => {
    expect(savingsRate(totals)).toBeCloseTo(163982 / 385000, 5);
    expect(savingsRate({ ...totals, incomeCents: 0 })).toBeNull();
    expect(savingsRate({ ...totals, incomeCents: -100 })).toBeNull();
  });

  test('changePercent', () => {
    expect(changePercent(385000, 377000)).toBeCloseTo(0.02122, 5);
    expect(changePercent(221018, 203000)).toBeCloseTo(0.08876, 5);
    expect(changePercent(5, 0)).toBeNull();
    expect(changePercent(-50, -100)).toBe(0.5);
  });
});

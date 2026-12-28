import type { Db } from '../db/database';
import { balanceSummary } from '../balances/report';
import { InvalidPeriodError } from '../errors';
import { buildCashFlow } from './cashflow';
import { lastMonths } from './months';
import { savedCents, savingsRate } from './metrics';
import { expenseBreakdown, monthlyTotals, totalsBefore } from './queries';
import type { MonthRange, ReportFilter } from './queries';
import type { BreakdownGroup, CashFlow, MonthTotals, Totals } from './types';

export interface OverviewReport { month: string; current: Totals; previous: Totals; months: MonthTotals[]; breakdown: BreakdownGroup[]; balance: ReturnType<typeof balanceSummary> }
export interface TrendPoint extends MonthTotals { savedCents: number; savingsRate: number | null; cumulativeSavedCents: number }
export interface TrendReport { points: TrendPoint[] }

const MAX_MONTHS = 600;
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

function assertMonth(month: string): void {
  if (!MONTH_PATTERN.test(month)) throw new InvalidPeriodError(`Invalid month: ${month}`);
}

/** Laufender Monatsindex, damit Bereiche ohne Array-Aufbau gezählt werden können. */
function monthIndex(month: string): number {
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
}

/** Prüft Format, Reihenfolge und Länge eines Bereichs, bevor eine Abfrage läuft. */
export function assertRange(range: MonthRange): void {
  assertMonth(range.from);
  assertMonth(range.to);
  const from = monthIndex(range.from);
  const to = monthIndex(range.to);
  if (from > to) throw new InvalidPeriodError(`Invalid period: ${range.from} is after ${range.to}`);
  if (to - from + 1 > MAX_MONTHS) throw new InvalidPeriodError(`Period exceeds ${MAX_MONTHS} months`);
}

function toTotals(t: Totals): Totals {
  return { incomeCents: t.incomeCents, expenseCents: t.expenseCents, investedCents: t.investedCents };
}

export function overviewReport(db: Db, month: string): OverviewReport {
  assertMonth(month);
  const months = monthlyTotals(db, { from: lastMonths(month, 12)[0]!, to: month });
  const current = months[months.length - 1]!;
  const previous = months[months.length - 2]!;
  return {
    month,
    current: toTotals(current),
    previous: toTotals(previous),
    months,
    breakdown: expenseBreakdown(db, { from: month, to: month }),
    balance: balanceSummary(db, month),
  };
}

export function trendReport(db: Db, range: MonthRange, filter: ReportFilter = {}): TrendReport {
  assertRange(range);
  let cumulative = savedCents(totalsBefore(db, range.from, filter));
  const points = monthlyTotals(db, range, filter).map((point): TrendPoint => {
    const saved = savedCents(point);
    cumulative += saved;
    return {
      ...point,
      savedCents: saved,
      savingsRate: filter.categoryId === undefined ? savingsRate(point) : null,
      cumulativeSavedCents: cumulative,
    };
  });
  return { points };
}

export function flowReport(db: Db, range: MonthRange): CashFlow {
  assertRange(range);
  const totals = monthlyTotals(db, range).reduce<Totals>(
    (sum, month) => ({
      incomeCents: sum.incomeCents + month.incomeCents,
      expenseCents: sum.expenseCents + month.expenseCents,
      investedCents: sum.investedCents + month.investedCents,
    }),
    { incomeCents: 0, expenseCents: 0, investedCents: 0 },
  );
  return buildCashFlow(totals, expenseBreakdown(db, range));
}

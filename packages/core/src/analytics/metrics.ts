import type { Totals } from './types';

/** Gespart = Einnahmen − Ausgaben. Investments mindern das Ergebnis nicht. */
export function savedCents(t: Totals): number {
  return t.incomeCents - t.expenseCents;
}

/** Sparquote als Bruch; `null` bei Einnahmen ≤ 0. */
export function savingsRate(t: Totals): number | null {
  if (t.incomeCents <= 0) return null;
  return savedCents(t) / t.incomeCents;
}

/** Veränderung als Bruch gegenüber dem Vorwert; `null` bei Vorwert 0. */
export function changePercent(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return (current - previous) / Math.abs(previous);
}

const hasBookings = (t: Totals): boolean => t.incomeCents !== 0 || t.expenseCents !== 0 || t.investedCents !== 0;

/** Mittel der Ausgaben über Monate mit mindestens einer Buchung; `null` ohne solche Monate. */
export function averageExpense(months: Totals[]): number | null {
  const active = months.filter(hasBookings);
  if (active.length === 0) return null;
  return Math.round(active.reduce((sum, m) => sum + m.expenseCents, 0) / active.length);
}

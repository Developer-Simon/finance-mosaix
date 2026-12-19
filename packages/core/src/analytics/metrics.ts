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

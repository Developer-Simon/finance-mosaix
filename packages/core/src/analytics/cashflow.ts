import type { BreakdownChild, BreakdownGroup, CashFlow, Totals } from './types';

/**
 * Baut den Geldfluss aus Summen und Ausgaben-Hauptkategorien.
 * Bilanz: incomeCents + reservesCents = Σ groups + investedCents + keptCents.
 */
export function buildCashFlow(totals: Totals, groups: BreakdownGroup[]): CashFlow {
  const cleaned: BreakdownGroup[] = [];
  for (const group of groups) {
    const children: BreakdownChild[] = group.children.filter((c) => c.cents > 0);
    const cents = group.children.length > 0
      ? children.reduce((sum, c) => sum + c.cents, 0)
      : group.cents;
    if (cents > 0) cleaned.push({ ...group, cents, children });
  }

  const expenses = cleaned.reduce((sum, g) => sum + g.cents, 0);
  const income = Math.max(totals.incomeCents, 0);
  const invested = totals.investedCents;
  const remainder = income - expenses - invested;

  return {
    incomeCents: income,
    reservesCents: Math.max(-invested, 0) + Math.max(-remainder, 0),
    groups: cleaned,
    investedCents: Math.max(invested, 0),
    keptCents: Math.max(remainder, 0),
  };
}

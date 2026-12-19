export interface DataMonths { months: string[] }
export interface Totals { incomeCents: number; expenseCents: number; investedCents: number }
export interface MonthTotals extends Totals { month: string }
export interface BreakdownChild { categoryId: number | null; name: string; cents: number }
export interface BreakdownGroup { categoryId: number | null; name: string; cents: number; children: BreakdownChild[] }
export interface CashFlow {
  incomeCents: number; reservesCents: number;       // Quellen
  groups: BreakdownGroup[];                          // Ziele: Ausgaben-Hauptkategorien, nur cents > 0
  investedCents: number; keptCents: number;          // Ziele: „Gespart“ = invested + kept
}

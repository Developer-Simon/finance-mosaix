import type { Db } from '../db/database';
import { suggestAll } from '../suggestions/suggest.ts';
import type { StatementPlan } from './plan.ts';

/** Füllt den Vorschlag jeder Zeile der Vorschau. Ändert die Zeilen des Plans und gibt ihn zurück. */
export async function attachSuggestions(db: Db, plan: StatementPlan): Promise<StatementPlan> {
  const rows = plan.statements.flatMap((st) => st.rows);
  const suggestions = await suggestAll(db, rows.map((row) => ({
    counterparty: row.counterparty,
    operation: row.operation,
    purpose: row.purpose,
    cents: row.cents,
  })));
  rows.forEach((row, i) => { row.suggestion = suggestions[i]!; });
  return plan;
}

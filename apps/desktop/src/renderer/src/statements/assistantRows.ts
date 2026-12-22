import type { CategoryNode } from '@mosaix/core';
import type { StatementPlan } from '@mosaix/core/statements';
import { effective, type Decisions } from './rowsModel';

/** Legt Vorschläge des Assistenten über den Plan. Unbekannte Zeilen und Kategorien entfallen, der Plan selbst bleibt unverändert. */
export function withAssistant(plan: StatementPlan, suggestions: ReadonlyMap<string, number>, categories: CategoryNode[]): StatementPlan {
  const known = new Set(categories.flatMap((main) => [main, ...main.children]).map((c) => c.id));
  return {
    ...plan,
    statements: plan.statements.map((statement) => ({
      ...statement,
      rows: statement.rows.map((row) => {
        const categoryId = suggestions.get(row.key);
        if (categoryId === undefined || !known.has(categoryId)) return row;
        return { ...row, suggestion: { ...row.suggestion, categoryId, categorySource: { kind: 'assistant' as const } } };
      }),
    })),
  };
}

/** Zeilen für die nächste Nachricht und wie viele davon noch keine Kategorie haben. */
export function assistantRows(plan: StatementPlan, decisions: Decisions): { keys: string[]; withoutCategory: number } {
  const rows = plan.statements.flatMap((statement) => statement.rows).filter((row) => {
    const decision = decisions[row.key];
    const eff = effective(row, decision);
    return eff.booking === 'new'
      && !eff.transfer
      && decision?.categoryId === undefined
      && !row.suggestionsOff
      && (row.suggestion.categoryId === null || row.suggestion.categorySource?.kind === 'assistant');
  });
  return {
    keys: rows.map((row) => row.key),
    withoutCategory: rows.filter((row) => row.suggestion.categoryId === null).length,
  };
}

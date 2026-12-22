import type { CategoryNode } from '@mosaix/core';
import type { StatementPlan, StatementRow } from '@mosaix/core/statements';
import type { RowSuggestion } from '../api/assistant';
import { effective, type Decisions } from './rowsModel';

const SOURCE = { kind: 'assistant' as const };

/**
 * Legt Vorschläge des Assistenten über den Plan, Text und Kategorie je für sich. Ein Feld aus einer eigenen Regel
 * bleibt, außer mit replaceRules. Unbekannte Zeilen und Kategorien entfallen, der Plan selbst bleibt unverändert.
 */
export function withAssistant(
  plan: StatementPlan,
  suggestions: ReadonlyMap<string, RowSuggestion>,
  categories: CategoryNode[],
  replaceRules: boolean,
): StatementPlan {
  const known = new Set(categories.flatMap((main) => [main, ...main.children]).map((c) => c.id));
  const apply = (row: StatementRow): StatementRow => {
    const proposed = suggestions.get(row.key);
    if (proposed === undefined) return row;
    const { text, categoryId } = proposed;
    const suggestion = { ...row.suggestion };
    if (text !== undefined && (replaceRules || suggestion.textSource?.kind !== 'rule')) {
      suggestion.text = text;
      suggestion.textSource = SOURCE;
    }
    if (categoryId !== undefined && known.has(categoryId) && (replaceRules || suggestion.categorySource?.kind !== 'rule')) {
      suggestion.categoryId = categoryId;
      suggestion.categorySource = SOURCE;
    }
    return { ...row, suggestion };
  };
  return {
    ...plan,
    statements: plan.statements.map((statement) => ({ ...statement, rows: statement.rows.map(apply) })),
  };
}

/**
 * Zeilen für die nächste Nachricht. count ist die Zahl am Knopf: bei „uncategorised“ die Zeilen ohne Kategorie,
 * bei „all“ alle angehängten.
 */
export function assistantRows(
  plan: StatementPlan,
  decisions: Decisions,
  mode: 'uncategorised' | 'all',
): { keys: string[]; count: number } {
  const rows = plan.statements.flatMap((statement) => statement.rows).filter((row) => {
    const decision = decisions[row.key];
    const eff = effective(row, decision);
    if (eff.booking !== 'new' || eff.transfer || row.suggestionsOff) return false;
    return mode === 'all' || (decision?.categoryId === undefined
      && (row.suggestion.categoryId === null || row.suggestion.categorySource?.kind === 'assistant'));
  });
  const counted = mode === 'all' ? rows : rows.filter((row) => row.suggestion.categoryId === null);
  return { keys: rows.map((row) => row.key), count: counted.length };
}

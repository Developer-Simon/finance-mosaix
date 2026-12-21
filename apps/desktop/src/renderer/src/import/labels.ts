import type { SheetColumn, SheetIssue } from '@mosaix/core/import';
import { t, type MessageKey } from '../i18n';

const ISSUE_KEYS: Record<SheetIssue['code'], MessageKey> = {
  text_number: 'import.issue.text_number',
  formula_flattened: 'import.issue.formula_flattened',
  formula_cached: 'import.issue.formula_cached',
  link_chain: 'import.issue.link_chain',
  missing_nr: 'import.issue.missing_nr',
  duplicate_nr: 'import.issue.duplicate_nr',
  no_end_marker: 'import.issue.no_end_marker',
  split_ambiguous: 'import.issue.split_ambiguous',
  formula_no_value: 'import.issue.formula_no_value',
  not_a_number: 'import.issue.not_a_number',
  balance_duplicate: 'import.issue.balance_duplicate',
};

/** Spaltenbuchstabe zu einer 1-basierten Spaltennummer (1 → A, 27 → AA). */
function columnLetter(col: number): string {
  let n = col;
  let letters = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    letters = String.fromCharCode(65 + rest) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/** Deutscher Hinweistext zu einem Blatt-Issue; `{cell}` ist z. B. „Q8“. */
export function issueText(issue: SheetIssue, columns: SheetColumn[] | null): string {
  const letter = issue.col === null
    ? ''
    : (columns?.find((c) => c.col === issue.col)?.letter ?? columnLetter(issue.col));
  const cell = issue.col === null ? '' : `${letter}${issue.sheetRow ?? ''}`;
  return t(ISSUE_KEYS[issue.code], { cell, row: issue.sheetRow ?? '' });
}

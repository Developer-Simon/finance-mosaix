import type { DiffAction, DiffStatus, LinkAction, RowAction, SheetColumn, SheetIssue } from '@mosaix/core/import';
import { t, type MessageKey } from '../i18n';

export const STATUS_KEYS: Record<Exclude<DiffStatus, 'unchanged'>, MessageKey> = {
  new: 'import.status.new',
  excel_changed: 'import.status.excel_changed',
  app_changed: 'import.status.app_changed',
  conflict: 'import.status.conflict',
  missing_in_excel: 'import.status.missing_in_excel',
};

export const ACTION_KEYS: Record<DiffAction, MessageKey> = {
  add: 'import.action.add',
  skip: 'import.action.skip',
  ignore: 'import.action.ignore',
  take_excel: 'import.action.take_excel',
  keep_app: 'import.action.keep_app',
  keep: 'import.action.keep',
  delete: 'import.action.delete',
  end: 'import.action.end',
};

/** Eigene Bezeichnungen für eine Korrektur-Konflikt-Zeile (DiffRow.correction). */
export const ROW_CLASS: Record<Exclude<DiffStatus, 'unchanged'>, string> = {
  new: 'd-add',
  excel_changed: 'd-chg',
  app_changed: 'd-chg',
  conflict: 'd-conflict',
  missing_in_excel: 'd-del',
};

const CORRECTION_KEYS: Partial<Record<DiffAction, MessageKey>> = {
  take_excel: 'import.action.correction',
  add: 'import.action.newBooking',
};

/** Verknüpfung mit einer Buchung aus einem Auszug (`link:<id>`). */
export function isLinkAction(action: RowAction | null): action is LinkAction {
  return typeof action === 'string' && action.startsWith('link:');
}

/** Text einer Aktion; Korrektur-Zeilen bekommen ihre eigenen Bezeichnungen. */
export function actionLabel(action: DiffAction, correction: boolean): string {
  return t((correction && CORRECTION_KEYS[action]) || ACTION_KEYS[action]);
}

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
  position_duplicate: 'import.issue.position_duplicate',
  portfolio_header: 'import.issue.portfolio_header',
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

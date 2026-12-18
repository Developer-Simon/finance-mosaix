import { formatCents, parseAmountInput } from '@mosaix/core/money';
import type { CategoryNode, Line, LedgerOp, Transaction, TransactionInput } from '@mosaix/core';
import type { CellValue, EditResult, Lookups } from './listModel';
import { defaultDate, toInput } from './listModel';

export interface MatrixColumn { categoryId: number; title: string; group: string }

/** Je Unterkategorie eine Spalte; Hauptkategorie ohne Kinder bekommt eine eigene Spalte mit leerer Gruppe. */
export function matrixColumns(categories: CategoryNode[]): MatrixColumn[] {
  return categories.flatMap((top) =>
    top.children.length === 0
      ? [{ categoryId: top.id, title: top.name, group: '' }]
      : top.children.map((child) => ({ categoryId: child.id, title: child.name, group: top.name })),
  );
}

/** Summe der Teilzeilen dieser Kategorie; ohne Teilzeile leer. */
export function matrixCell(tx: Transaction, categoryId: number): CellValue {
  const rows = tx.lines.filter((line) => line.categoryId === categoryId);
  if (rows.length === 0) return { display: '', raw: '', tone: 'normal' };
  const sum = rows.reduce((total, line) => total + line.amountCents, 0);
  const single = rows.length === 1 ? rows[0] : undefined;
  const raw = single?.expression ?? formatCents(sum);
  return { display: formatCents(sum), raw, tone: sum > 0 ? 'positive' : 'normal' };
}

/** Summe in ganzen Cent je Spalte, über alle Buchungen. */
export function matrixColumnTotals(txs: Transaction[], columns: MatrixColumn[]): number[] {
  return columns.map((column) =>
    txs.reduce(
      (total, tx) =>
        tx.lines
          .filter((line) => line.categoryId === column.categoryId)
          .reduce((sum, line) => sum + line.amountCents, total),
      0,
    ),
  );
}

type Amount = { amountCents: number | undefined; expression: string | null };

function parseMatrixAmount(value: string): Amount | null {
  let parsed;
  try {
    parsed = parseAmountInput(value);
  } catch {
    return null;
  }
  return parsed.expression !== null
    ? { amountCents: undefined, expression: parsed.expression }
    : { amountCents: parsed.cents, expression: null };
}

function withAmount(line: Pick<Line, 'categoryId'>, amount: Amount) {
  return { categoryId: line.categoryId, amountCents: amount.amountCents, expression: amount.expression };
}

/** Wendet eine Eingabe in der Monatsmatrix an; die Regeln laufen in fester Reihenfolge. */
export function applyMatrixEdit(
  tx: Transaction | null,
  categoryId: number,
  raw: string,
  lk: Lookups,
  defaults: { accountId: number },
): EditResult {
  const value = raw.trim();
  const rows = tx !== null ? tx.lines.filter((line) => line.categoryId === categoryId) : [];
  const split = tx !== null && tx.totalCents !== null;
  const update = (input: TransactionInput): EditResult =>
    ({ op: { type: 'update', id: tx!.id, input } as LedgerOp });

  // 1. Zelle leeren
  if (value === '') {
    if (tx === null || rows.length === 0) return { noop: true };
    if (tx.lines.length === 1) return { op: { type: 'delete', id: tx.id } };
    if (split && rows.some((line) => line.position === 0)) return { error: 'ledger.error.matrixRemainder' };
    // Eine Aufteilung braucht mindestens zwei Teilzeilen; der Server lehnt weniger ab.
    if (split && tx.lines.length - rows.length < 2) return { error: 'ledger.error.matrixRemainder' };
    const input = toInput(tx);
    const removed = new Set(rows.map((line) => line.id));
    input.lines = input.lines.filter((line) => !removed.has(line.id!));
    return update(input);
  }

  // 2. Betrag nicht parsbar
  const amount = parseMatrixAmount(value);
  if (amount === null) return { error: 'ledger.error.amount' };

  // 3. Genau eine Teilzeile in dieser Kategorie
  if (tx !== null && rows.length === 1) {
    const only = rows[0]!;
    if (split && only.position === 0) return { error: 'ledger.error.matrixRemainder' };
    if (only.linkedLineId !== null) return { error: 'ledger.error.linkedAmount' };
    const input = toInput(tx);
    input.lines = input.lines.map((line) =>
      line.id === only.id ? { ...line, ...withAmount(only, amount) } : line,
    );
    return update(input);
  }

  // 4. Mehrere Teilzeilen in dieser Kategorie
  if (rows.length > 1) return { error: 'ledger.error.matrixMulti' };

  // 5. Einzige Teilzeile ohne Kategorie, ohne Aufteilung
  if (tx !== null && !split && tx.lines.length === 1 && tx.lines[0]!.categoryId === null) {
    const input = toInput(tx);
    input.lines = input.lines.map((line) => ({ ...line, ...withAmount({ categoryId }, amount) }));
    return update(input);
  }

  // 6. Neue Teilzeile anhängen (ohne id, der Rest ändert sich serverseitig)
  if (tx !== null) {
    const input = toInput(tx);
    input.lines = [...input.lines, withAmount({ categoryId }, amount)];
    return update(input);
  }

  // 7. Neue Buchung mit leerem Text
  const input: TransactionInput = {
    date: defaultDate(lk.month),
    dateIsEstimated: false,
    accountId: defaults.accountId,
    text: '',
    note: '',
    totalCents: null,
    lines: [withAmount({ categoryId }, amount)],
  };
  return { op: { type: 'create', input } };
}

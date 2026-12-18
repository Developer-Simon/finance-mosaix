import type { LedgerOp, Transaction, TransactionInput } from '@mosaix/core';
import { applyListEdit, defaultDate, LIST_COLUMNS, toInput, type ListColumn, type EditResult, type Lookups } from './listModel';
import { applyMatrixEdit } from './matrixModel';

/** Spalte der Matrix: eine Kategorie, Zellen werden über applyMatrixEdit angewendet. */
export interface MatrixTarget { categoryId: number }
/** Zielspalte einer Bearbeitung: Listenspalte (Text, Konto, …) oder Matrix-Kategorie. */
export type EditColumn = ListColumn | MatrixTarget;
export interface CellEdit { row: number; col: EditColumn; raw: string }

/** Zwischenstand einer Buchung während mehrere Zellen einer Zeile nacheinander angewendet werden. */
function draftOf(input: TransactionInput, id: number): Transaction {
  return {
    id,
    date: input.date,
    dateIsEstimated: input.dateIsEstimated ?? false,
    accountId: input.accountId,
    text: input.text,
    note: input.note ?? '',
    totalCents: input.totalCents ?? null,
    excelNr: null,
    lines: input.lines.map((line, index) => ({
      id: line.id ?? -(index + 1),
      position: index,
      categoryId: line.categoryId,
      amountCents: line.amountCents ?? 0,
      expression: line.expression ?? null,
      linkedLineId: line.linkedLineId ?? null,
    })),
  };
}

/** Negative Zeilen-Ids sind nur Platzhalter des Entwurfs und gehen nicht an den Server. */
export function withoutDraftIds(input: TransactionInput): TransactionInput {
  return {
    ...input,
    lines: input.lines.map((line) => {
      const { id, ...rest } = line;
      return id !== undefined && id < 0 ? rest : line;
    }),
  };
}

/**
 * Übersetzt einen eingefügten Block (Ziel = [Spalte, Zeile], Werte zeilenweise) in Zellbearbeitungen.
 * Zeilen ohne nichtleeren Wert werden ignoriert, Spalten über das Ende hinaus abgeschnitten.
 * Zeilen jenseits der vorhandenen Buchungen bleiben erhalten; editsToOps macht sie zu neuen Buchungen.
 */
export function pasteToEdits(
  target: readonly [number, number],
  values: readonly (readonly string[])[],
  columns: readonly EditColumn[] = LIST_COLUMNS.map((c) => c.id),
): CellEdit[] {
  const edits: CellEdit[] = [];
  values.forEach((cells, offset) => {
    if (cells.every((raw) => raw.trim() === '')) return;
    cells.forEach((raw, index) => {
      const column = columns[target[0] + index];
      if (column === undefined) return;
      edits.push({ row: target[1] + offset, col: column, raw });
    });
  });
  return edits;
}

/** Eine Zelle anwenden: Listenspalten über applyListEdit, Matrixspalten über applyMatrixEdit. */
export function applyCell(current: Transaction | null, edit: CellEdit, lk: Lookups, defaults: { accountId: number }): EditResult {
  return typeof edit.col === 'string'
    ? applyListEdit(current, edit.col, edit.raw, lk, defaults)
    : applyMatrixEdit(current, edit.col.categoryId, edit.raw, lk, defaults);
}

/** Leere Buchung für „Anhängen“ oder die Zeile unter dem letzten Eintrag. */
export function blankBookingOp(month: string, accountId: number, last?: { date: string; accountId: number }): LedgerOp {
  // Neue Zeilen erben Datum und Konto der Zeile darüber: sie landen unten, und das Konto muss selten geändert werden.
  const date = last !== undefined && last.date.startsWith(month) ? last.date : defaultDate(month);
  return {
    type: 'create',
    input: { date, accountId: last?.accountId ?? accountId, text: '', lines: [{ categoryId: null, amountCents: 0 }] },
  };
}

/**
 * Wandelt eingefügte oder geänderte Zellen in Ops um: pro Zeile werden alle Spalten nacheinander
 * auf denselben Entwurf angewendet, eine fehlerhafte Zelle wird übersprungen und gezählt.
 * Zeilen ≥ txs.length sind neue Buchungen und werden zu 'create'.
 */
export function editsToOps(
  edits: readonly CellEdit[],
  txs: readonly Transaction[],
  lk: Lookups,
  defaults: { accountId: number },
): { ops: LedgerOp[]; skipped: number } {
  const byRow = new Map<number, CellEdit[]>();
  for (const edit of edits) {
    const list = byRow.get(edit.row) ?? [];
    list.push(edit);
    byRow.set(edit.row, list);
  }

  const ops: LedgerOp[] = [];
  let skipped = 0;
  for (const row of [...byRow.keys()].sort((a, b) => a - b)) {
    const base: Transaction | null = row < txs.length ? (txs[row] ?? null) : null;
    let current: Transaction | null = base;
    let op: LedgerOp | null = null;

    for (const edit of byRow.get(row) ?? []) {
      // Leere Zelle auf einer neuen Zeile bedeutet „nichts eintragen“.
      if (base === null && edit.raw.trim() === '') continue;

      const result = applyCell(current, edit, lk, defaults);
      if ('error' in result) {
        skipped++;
        continue;
      }
      if ('noop' in result) continue;
      if (result.op.type === 'delete' || result.op.type === 'tombstone') {
        // Letzte Teilzeile geleert: die ganze Buchung entfällt, weitere Zellen dieser Zeile entfallen mit.
        op = result.op;
        break;
      }

      const input = result.op.input;
      current = draftOf(input, base?.id ?? 0);
      op = base === null
        ? { type: 'create', input: withoutDraftIds(input) }
        : { type: 'update', id: base.id, input: withoutDraftIds(input) };
    }

    if (op !== null) ops.push(op);
  }
  return { ops, skipped };
}

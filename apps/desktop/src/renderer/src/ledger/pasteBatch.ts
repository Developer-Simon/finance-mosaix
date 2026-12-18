import type { LedgerOp, Transaction, TransactionInput } from '@mosaix/core';
import { applyListEdit, LIST_COLUMNS, toInput, type ListColumn, type Lookups } from './listModel';

export interface CellEdit { row: number; col: ListColumn; raw: string }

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
function withoutDraftIds(input: TransactionInput): TransactionInput {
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
export function pasteToEdits(target: readonly [number, number], values: readonly (readonly string[])[]): CellEdit[] {
  const edits: CellEdit[] = [];
  values.forEach((cells, offset) => {
    if (cells.every((raw) => raw.trim() === '')) return;
    cells.forEach((raw, index) => {
      const column = LIST_COLUMNS[target[0] + index];
      if (column === undefined) return;
      edits.push({ row: target[1] + offset, col: column.id, raw });
    });
  });
  return edits;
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

      const result = applyListEdit(current, edit.col, edit.raw, lk, defaults);
      if ('error' in result) {
        skipped++;
        continue;
      }
      if ('noop' in result || result.op.type === 'delete') continue;

      const input = result.op.input;
      current = draftOf(input, base?.id ?? 0);
      op = base === null
        ? { type: 'create', input: withoutDraftIds(input) }
        : { type: 'update', id: base.id, input };
    }

    if (op !== null) ops.push(op);
  }
  return { ops, skipped };
}

import type { Db } from '../db/database';
import { listTransactions } from '../ledger/transactions';
import type { Line, Transaction } from '../ledger/types';
import type { ExportCell, ExportColumn } from './types';

/**
 * Nummern der Buchungen eines Monats. Importierte Buchungen behalten ihre Excel-Nr. (nur wenn der
 * Import-Monat dem Monat entspricht); alle anderen bekommen fortlaufende Nummern ab max(behalten)+1.
 */
export function numberRows(db: Db, month: string): { tx: Transaction; nr: number }[] {
  const txs = listTransactions(db, { month });
  const kept = new Map<number, number>();
  const sources = db.prepare(
    'SELECT transaction_id, excel_nr FROM import_sources WHERE month = ? AND excel_nr > 0',
  ).all(month) as { transaction_id: number; excel_nr: number }[];
  for (const s of sources) kept.set(s.transaction_id, s.excel_nr);

  const keptTxs = txs.filter((t) => kept.has(t.id));
  const others = txs.filter((t) => !kept.has(t.id));
  let next = keptTxs.reduce((max, t) => Math.max(max, kept.get(t.id)!), 0);
  const result = keptTxs.map((tx) => ({ tx, nr: kept.get(tx.id)! }));
  for (const tx of others) {
    next += 1;
    result.push({ tx, nr: next });
  }
  return result.sort((a, b) => a.nr - b.nr);
}

/** Ziel einer Verknüpfung im Blatt: Zeile (Index in ExportMonth.rows), Spalte; plain = genau eine Teilzeile, weder Rest noch Gegenbuchung. */
export interface LinkTarget { rowIndex: number; col: number; plain: boolean }

/** Euro-Literal für Excel-Formeln in ganzen Cent: -89347 → '-893.47', -64500 → '-645', 1050 → '10.5'. */
export function euroLiteral(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  if (frac === 0) return `${sign}${whole}`;
  if (frac % 10 === 0) return `${sign}${whole}.${frac / 10}`;
  return `${sign}${whole}.${String(frac).padStart(2, '0')}`;
}

/** Excel-Ausdruck aus dem gespeicherten Ausdruck: führendes '=' entfernen, Komma durch Punkt ersetzen. */
export function excelFormulaOf(expression: string): string {
  return expression.replace(/^=/, '').replace(/,/g, '.');
}

const columnOf = (columns: ExportColumn[], categoryId: number | null): number => {
  const idx = columns.findIndex((c) => c.categoryId === categoryId);
  if (idx < 0) throw new Error(`export column missing for category ${categoryId}`);
  return idx;
};

/**
 * Zellen einer Buchung je Spalte. Eine Teilzeile wird Rest, Verknüpfung, Ausdruck oder Wert;
 * mehrere Teilzeilen derselben Spalte werden zu einer Zelle zusammengefasst.
 */
export function cellsFor(
  tx: Transaction,
  columns: ExportColumn[],
  locate: (lineId: number) => LinkTarget | null,
): { cells: ExportCell[]; merged: number; flattened: number } {
  const groups = new Map<number, Line[]>();
  for (const line of tx.lines) {
    const col = columnOf(columns, line.categoryId);
    groups.set(col, [...(groups.get(col) ?? []), line]);
  }
  const ownLineIds = new Set(tx.lines.map((l) => l.id));
  const isRemainder = (line: Line) => tx.totalCents !== null && line.position === 0;
  let merged = 0;
  let flattened = 0;
  const cells: ExportCell[] = [];

  for (const [col, lines] of groups) {
    if (lines.length === 1) {
      const line = lines[0]!;
      if (isRemainder(line)) {
        cells.push({ kind: 'remainder', col, cents: line.amountCents, totalCents: tx.totalCents! });
      } else if (line.linkedLineId !== null) {
        const target = locate(line.linkedLineId);
        if (target && target.plain && !ownLineIds.has(line.linkedLineId)) {
          cells.push({ kind: 'link', col, cents: line.amountCents, target: { rowIndex: target.rowIndex, col: target.col } });
        } else {
          flattened += 1;
          cells.push({ kind: 'value', col, cents: line.amountCents });
        }
      } else if (line.expression !== null) {
        cells.push({ kind: 'expression', col, cents: line.amountCents, formula: excelFormulaOf(line.expression) });
      } else {
        cells.push({ kind: 'value', col, cents: line.amountCents });
      }
      continue;
    }

    merged += 1;
    const cents = lines.reduce((sum, l) => sum + l.amountCents, 0);
    flattened += lines.filter((l) => l.linkedLineId !== null).length;
    const expressible = lines.every((l) => !isRemainder(l) && l.linkedLineId === null);
    if (expressible) {
      const parts = lines.map((l) =>
        l.expression !== null ? `(${excelFormulaOf(l.expression)})` : euroLiteral(l.amountCents),
      );
      const formula = parts.join('+').replace(/\+-/g, '-');
      cells.push({ kind: 'expression', col, cents, formula });
    } else {
      cells.push({ kind: 'value', col, cents });
    }
  }

  cells.sort((a, b) => a.col - b.col);
  return { cells, merged, flattened };
}

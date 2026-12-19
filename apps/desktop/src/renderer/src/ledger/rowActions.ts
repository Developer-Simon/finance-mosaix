import type { LedgerOp, Transaction } from '@mosaix/core';
import { toInput } from './listModel';

/** Kopien der Buchungen: Zeilen ohne Verknüpfung, ohne Excel-Nummer und ohne Herkunft. */
export function duplicateOps(txs: Transaction[]): LedgerOp[] {
  return txs.map((tx) => {
    const input = toInput(tx);
    return {
      type: 'create',
      input: {
        ...input,
        lines: input.lines.map(({ id: _id, ...line }) => ({ ...line, linkedLineId: null })),
      },
    };
  });
}

/** Gleicher Tag im Zielmonat (YYYY-MM), begrenzt auf dessen letzten Tag. */
export function moveToMonthOp(tx: Transaction, month: string): LedgerOp {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const day = Math.min(Number(tx.date.slice(8, 10)), lastDay);
  const date = `${month}-${String(day).padStart(2, '0')}`;
  return { type: 'update', id: tx.id, input: { ...toInput(tx), date } };
}

export function deleteOps(txs: Transaction[]): LedgerOp[] {
  return txs.map((tx) => ({ type: 'delete', id: tx.id }));
}

/** Ist die angeklickte Zeile markiert, gilt die ganze Markierung, sonst nur die Zeile. */
export function menuTargets(clickedRow: number, selectedRows: number[], txs: Transaction[]): Transaction[] {
  const rows = selectedRows.includes(clickedRow) ? selectedRows : [clickedRow];
  return rows.map((row) => txs[row]).filter((tx): tx is Transaction => tx !== undefined);
}

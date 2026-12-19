import type { Db } from '../db/database';
import { listTransactions } from '../ledger/transactions';
import type { Transaction } from '../ledger/types';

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

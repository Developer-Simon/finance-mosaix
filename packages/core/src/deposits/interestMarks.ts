import type { Db } from '../db/database';
import { getBankAccount, isInterestBearing } from '../balances/bankAccounts';
import { InvalidDepositError, NotFoundError } from '../errors';
import type { InterestMark } from '../ledger/types';

/** Hat die Buchung eine Zeile, die Zins sein kann (Einnahme oder Sparen/Investment), und gehört sie zu keinem Festgeld? */
export function canBeInterest(db: Db, transactionId: number): boolean {
  return db.prepare(
    `SELECT 1 FROM transaction_lines l
       JOIN transactions t ON t.id = l.transaction_id AND t.is_correction = 0
       JOIN categories c ON c.id = l.category_id AND c.kind IN ('income', 'saving')
      WHERE t.id = ? AND NOT EXISTS (SELECT 1 FROM deposit_links d WHERE d.transaction_id = t.id)`,
  ).get(transactionId) !== undefined;
}

export function applyInterestMark(db: Db, transactionId: number, mark: InterestMark): void {
  if (mark === null) {
    db.prepare('DELETE FROM interest_marks WHERE transaction_id = ?').run(transactionId);
    return;
  }
  if (!db.prepare('SELECT 1 FROM transactions WHERE id = ?').get(transactionId)) throw new NotFoundError('The booking was not found.');
  if (mark !== 'none' && (!isInterestBearing(getBankAccount(db, mark)) || !canBeInterest(db, transactionId))) {
    throw new InvalidDepositError('The booking cannot be interest of this account.');
  }
  db.prepare('INSERT OR REPLACE INTO interest_marks (transaction_id, bank_account_id) VALUES (?, ?)')
    .run(transactionId, mark === 'none' ? null : mark);
}

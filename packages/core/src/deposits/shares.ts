import type { Db } from '../db/database';
import { InvalidDepositError, NotFoundError } from '../errors';
import type { LedgerHistory } from '../ledger/history';
import type { LedgerOp } from '../ledger/types';
import type { DepositRole } from './types';

export interface BookingShare { depositId: number; role: DepositRole; cents: number }

/** Offener Rest einer Buchung als SQL-Ausdruck über `t.id`: 0 bei ganzer Verknüpfung, sonst Betrag minus Anteile. */
export const OPEN_CENTS_SQL = `CASE WHEN EXISTS (SELECT 1 FROM deposit_links dl WHERE dl.transaction_id = t.id AND dl.amount_cents IS NULL) THEN 0
  ELSE COALESCE((SELECT SUM(l.amount_cents) FROM transaction_lines l WHERE l.transaction_id = t.id), 0)
       - COALESCE((SELECT SUM(dl.amount_cents) FROM deposit_links dl WHERE dl.transaction_id = t.id), 0) END`;

/** Anteile einer Buchung mit dem Namen des Festgelds; eine ganze Verknüpfung zählt mit dem Buchungsbetrag. */
export function sharesOf(db: Db, transactionId: number): (BookingShare & { name: string })[] {
  return db.prepare(
    `SELECT dl.deposit_id AS depositId, dl.role, d.name,
            COALESCE(dl.amount_cents, (SELECT COALESCE(SUM(l.amount_cents), 0) FROM transaction_lines l WHERE l.transaction_id = dl.transaction_id)) AS cents
       FROM deposit_links dl JOIN deposits d ON d.id = dl.deposit_id
      WHERE dl.transaction_id = ? ORDER BY dl.deposit_id`,
  ).all(transactionId) as (BookingShare & { name: string })[];
}

/** Setzt alle Verknüpfungen einer Buchung neu, ein Undo-Schritt. Leere Liste löst alle. */
export function shareBooking(db: Db, history: LedgerHistory, transactionId: number, shares: readonly BookingShare[]): void {
  if (!db.prepare('SELECT 1 FROM transactions WHERE id = ?').get(transactionId)) throw new NotFoundError('The booking was not found.');
  const depositIds = shares.map((share) => share.depositId);
  if (new Set(depositIds).size !== depositIds.length) throw new InvalidDepositError('A deposit can share a booking only once.');
  const ops: LedgerOp[] = [{ type: 'unlinkDeposit', transactionId }];
  for (const share of shares) {
    ops.push({ type: 'linkDeposit', depositId: share.depositId, transactionId, role: share.role, cents: share.cents });
  }
  history.apply(ops);
}

/** Buchungsbetrag minus alle Teile; 0 bei ganzer Verknüpfung. */
export function openCentsOf(db: Db, transactionId: number): number {
  const row = db.prepare(
    `SELECT (SELECT COALESCE(SUM(amount_cents), 0) FROM transaction_lines WHERE transaction_id = ?) AS total,
            EXISTS (SELECT 1 FROM deposit_links WHERE transaction_id = ? AND amount_cents IS NULL) AS whole,
            (SELECT COALESCE(SUM(amount_cents), 0) FROM deposit_links WHERE transaction_id = ?) AS parts`,
  ).get(transactionId, transactionId, transactionId) as { total: number; whole: number; parts: number };
  return row.whole ? 0 : row.total - row.parts;
}

/** Teile zusammen größer als die Buchung oder mit anderem Vorzeichen. */
export function sharesExceed(db: Db, transactionId: number): boolean {
  const total = (db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS total FROM transaction_lines WHERE transaction_id = ?')
    .get(transactionId) as { total: number }).total;
  const parts = (db.prepare('SELECT amount_cents FROM deposit_links WHERE transaction_id = ? AND amount_cents IS NOT NULL')
    .all(transactionId) as { amount_cents: number }[]).map((r) => r.amount_cents);
  if (parts.length === 0) return false;
  const sum = parts.reduce((acc, p) => acc + p, 0);
  return Math.abs(sum) > Math.abs(total) || parts.some((p) => Math.sign(p) !== Math.sign(total));
}

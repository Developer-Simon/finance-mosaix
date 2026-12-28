import type { Db } from '../db/database';
import type { LinkCandidate } from '../deposits/suggest';
import { getTrade } from './store';

/** Wie beim Festgeld, ohne Anteile: ein Vorgang nimmt immer die ganze Buchung. */
export type TradeLinkCandidate = Pick<LinkCandidate, 'transactionId' | 'date' | 'text' | 'accountId' | 'cents'>;

const DAYS = 5;

/** Buchungen, die zu einem Vorgang passen: gleicher Betrag, höchstens 5 Tage Abstand, noch nicht verknüpft. */
export function suggestTradeBookings(db: Db, tradeId: number): TradeLinkCandidate[] {
  const trade = getTrade(db, tradeId);
  if (trade.transactionId !== null || trade.amountCents === null || trade.kind === 'open' || trade.kind === 'split') return [];
  const cents = trade.kind === 'buy' ? -trade.amountCents : trade.amountCents;
  return db.prepare(
    `SELECT t.id AS transactionId, t.date, t.text, t.account_id AS accountId, SUM(l.amount_cents) AS cents
       FROM transactions t JOIN transaction_lines l ON l.transaction_id = t.id
      WHERE t.is_correction = 0 AND abs(julianday(t.date) - julianday(?)) <= ?
        AND t.id NOT IN (SELECT transaction_id FROM deposit_links)
        AND NOT EXISTS (SELECT 1 FROM trades x WHERE x.transaction_id = t.id)
      GROUP BY t.id HAVING SUM(l.amount_cents) = ?
      ORDER BY abs(julianday(t.date) - julianday(?)), t.id`,
  ).all(trade.date, DAYS, cents, trade.date) as TradeLinkCandidate[];
}

import type { Db } from '../db/database';
import type { LinkCandidate } from '../deposits/suggest';
import { AmountParseError, parseAmountInput } from '../money';
import { getTrade } from './store';

/** Wie beim Festgeld, ohne Anteile: ein Vorgang nimmt immer die ganze Buchung. */
export type TradeLinkCandidate = Pick<LinkCandidate, 'transactionId' | 'date' | 'text' | 'accountId' | 'cents'> & {
  /** Nur bei Buchungen, die schon mit einem Vorgang verknüpft sind. */
  securityName?: string;
};

const DAYS = 5;

/** Buchungen, die zu einem Vorgang passen: gleicher Betrag, höchstens 5 Tage Abstand, noch nicht verknüpft. */
export function suggestTradeBookings(db: Db, tradeId: number): TradeLinkCandidate[] {
  const trade = getTrade(db, tradeId);
  if (trade.transactionId !== null || trade.amountCents === null || ['open', 'split', 'transfer'].includes(trade.kind)) return [];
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

const MAX_TRADE_CANDIDATES = 50;

/**
 * Buchungen für die Verknüpfung eines Vorgangs: Text, Notiz oder Betrag wie bei Festgeld. Korrekturen und Buchungen
 * eines Festgelds fallen weg; neueste zuerst. Schon verknüpfte Buchungen nur mit `includeLinked`.
 */
export function searchTradeBookings(db: Db, q: string, includeLinked = false): TradeLinkCandidate[] {
  const needle = q.trim().toLowerCase();
  let amount: number | null = null;
  if (needle !== '') {
    try {
      amount = Math.abs(parseAmountInput(q.trim()).cents);
    } catch (err) {
      if (!(err instanceof AmountParseError)) throw err;
    }
  }
  const rows = db.prepare(
    `SELECT t.id, t.date, t.text, t.note, t.account_id, COALESCE(SUM(l.amount_cents), 0) AS cents,
            (SELECT s.name FROM trades x JOIN securities s ON s.id = x.security_id WHERE x.transaction_id = t.id LIMIT 1) AS security
       FROM transactions t LEFT JOIN transaction_lines l ON l.transaction_id = t.id
      WHERE t.is_correction = 0 AND NOT EXISTS (SELECT 1 FROM deposit_links dl WHERE dl.transaction_id = t.id)
      GROUP BY t.id`,
  ).all() as { id: number; date: string; text: string; note: string; account_id: number; cents: number; security: string | null }[];
  return rows
    .filter((r) => includeLinked || r.security === null)
    .filter((r) => needle === ''
      || r.text.toLowerCase().includes(needle)
      || r.note.toLowerCase().includes(needle)
      || (amount !== null && Math.abs(r.cents) === amount))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id))
    .slice(0, MAX_TRADE_CANDIDATES)
    .map((r) => ({
      transactionId: r.id, date: r.date, text: r.text, accountId: r.account_id, cents: r.cents,
      ...(r.security === null ? {} : { securityName: r.security }),
    }));
}

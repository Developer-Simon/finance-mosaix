import type { Db } from '../db/database';

/** Summe aller gespeicherten Anfangskapitalien eines Monats; account = Kontoname, wenn genau ein Konto einen Wert hat. */
export function storedOpening(db: Db, month: string): { cents: number; account: string | null } | null {
  const rows = db.prepare(
    `SELECT a.name AS name, o.amount_cents AS cents FROM opening_balances o
       JOIN accounts a ON a.id = o.account_id WHERE o.month = ? ORDER BY a.id`,
  ).all(month) as { name: string; cents: number }[];
  if (rows.length === 0) return null;
  return { cents: rows.reduce((sum, r) => sum + r.cents, 0), account: rows.length === 1 ? rows[0]!.name : null };
}

/** Konto des spätesten gespeicherten Anfangskapitals ≤ month; bei mehreren Konten das mit der kleinsten Id. */
export function openingAccountOf(db: Db, month: string): string | null {
  const row = db.prepare(
    `SELECT a.name AS name FROM opening_balances o JOIN accounts a ON a.id = o.account_id
      WHERE o.month = (SELECT max(month) FROM opening_balances WHERE month <= ?)
      ORDER BY a.id LIMIT 1`,
  ).get(month) as { name: string } | undefined;
  return row?.name ?? null;
}

/** Summe aller Teilzeilen mit Datum in [from, to). */
function lineSum(db: Db, from: string, to: string, accountId: number | null): number {
  const row = db.prepare(
    `SELECT COALESCE(SUM(l.amount_cents), 0) AS cents FROM transaction_lines l
       JOIN transactions t ON t.id = l.transaction_id
      WHERE t.date >= ? AND t.date < ? AND (? IS NULL OR t.account_id = ?)`,
  ).get(from, to, accountId, accountId) as { cents: number };
  return row.cents;
}

/**
 * Anfangskapital am ersten Tag von month: gespeicherter Stand des spätesten Monats M ≤ month plus alle
 * Teilzeilen in [M-01, month-01). Ohne ein solches M: Summe aller Teilzeilen vor month.
 * Mit `accountId` der Stand dieses Kontos; M bleibt dasselbe, so ergeben die Konten zusammen die Summe.
 */
export function openingCents(db: Db, month: string, accountId: number | null = null): number {
  const first = `${month}-01`;
  const latest = (db.prepare('SELECT max(month) AS m FROM opening_balances WHERE month <= ?').get(month) as { m: string | null }).m;
  if (latest === null) return lineSum(db, '0000-01-01', first, accountId);
  const stored = db.prepare(
    'SELECT COALESCE(SUM(amount_cents), 0) AS cents FROM opening_balances WHERE month = ? AND (? IS NULL OR account_id = ?)',
  ).get(latest, accountId, accountId) as { cents: number };
  return stored.cents + lineSum(db, `${latest}-01`, first, accountId);
}

import type { Db } from '../db/database';
import { monthsBetween } from '../analytics/months';

export interface MonthBalance {
  month: string;
  start: Map<number, number>;
  change: Map<number, number>;
  end: Map<number, number>;
  /** Unterschied zwischen Excel-Summe und fortgerechnetem Anfang. */
  jumpCents: number;
  jumpAccountId: number | null;
  /** true: erster Anker, kein Hinweis. */
  baseline: boolean;
}

export interface PendingCorrection {
  transactionId: number;
  date: string;
  accountId: number;
  cents: number;
}

interface MonthAccountSum {
  month: string;
  account_id: number;
  cents: number;
}

export function sumOf(values: Map<number, number>): number {
  let sum = 0;
  for (const value of values.values()) sum += value;
  return sum;
}

/** Korrekturen, die noch nicht aus einem Excel-Import stammen, nach Datum sortiert. */
export function pendingCorrections(db: Db): PendingCorrection[] {
  const rows = db.prepare(`
    SELECT t.id AS transaction_id, t.date AS date, t.account_id AS account_id, SUM(l.amount_cents) AS cents
      FROM transactions t
      JOIN transaction_lines l ON l.transaction_id = t.id
      LEFT JOIN import_sources s ON s.transaction_id = t.id
     WHERE t.is_correction = 1 AND s.transaction_id IS NULL
     GROUP BY t.id
     ORDER BY t.date, t.id
  `).all() as { transaction_id: number; date: string; account_id: number; cents: number }[];
  return rows.map((r) => ({ transactionId: r.transaction_id, date: r.date, accountId: r.account_id, cents: r.cents }));
}

/** Konto der spätesten Excel-Summe bis einschließlich `month`, sonst kleinste Konto-Id der Aufteilung, sonst null. */
export function openingAccountId(db: Db, month: string): number | null {
  const total = db.prepare('SELECT account_id FROM opening_totals WHERE month <= ? ORDER BY month DESC LIMIT 1')
    .get(month) as { account_id: number } | undefined;
  if (total) return total.account_id;
  const split = db.prepare('SELECT MIN(account_id) AS account_id FROM opening_split')
    .get() as { account_id: number | null };
  return split.account_id ?? null;
}

/** Kontostände je Monat, lückenlos von `from` bis `to`, je Konto fortgerechnet. */
export function balanceMonths(db: Db, from: string, to: string): MonthBalance[] {
  const accountIds = (db.prepare('SELECT id FROM accounts ORDER BY id').all() as { id: number }[]).map((r) => r.id);

  const sums = db.prepare(`
    SELECT substr(t.date, 1, 7) AS month, t.account_id AS account_id, SUM(l.amount_cents) AS cents
      FROM transaction_lines l
      JOIN transactions t ON t.id = l.transaction_id
     GROUP BY month, t.account_id
  `).all() as MonthAccountSum[];
  const changes = new Map<string, Map<number, number>>();
  for (const s of sums) {
    const perAccount = changes.get(s.month) ?? new Map<number, number>();
    perAccount.set(s.account_id, s.cents);
    changes.set(s.month, perAccount);
  }

  const totals = new Map<string, { cents: number; accountId: number }>();
  for (const r of db.prepare('SELECT month, amount_cents, account_id FROM opening_totals').all() as
    { month: string; amount_cents: number; account_id: number }[]) {
    totals.set(r.month, { cents: r.amount_cents, accountId: r.account_id });
  }

  const splitRows = db.prepare('SELECT account_id, month, amount_cents FROM opening_split').all() as
    { account_id: number; month: string; amount_cents: number }[];
  const split = splitRows.length > 0
    ? { month: splitRows[0]!.month, amounts: new Map(splitRows.map((r) => [r.account_id, r.amount_cents])) }
    : null;

  const pending = pendingCorrections(db);

  const months = [...changes.keys(), ...totals.keys(), ...(split ? [split.month] : []), from];
  const first = months.reduce((min, m) => (m < min ? m : min));

  const result: MonthBalance[] = [];
  let end = new Map<number, number>(accountIds.map((id) => [id, 0]));
  let anchored = false;
  for (const month of monthsBetween(first, to)) {
    const start = new Map(end);
    const splitHere = split?.month === month;
    if (splitHere && split) {
      for (const id of start.keys()) start.set(id, split.amounts.get(id) ?? 0);
    }
    const total = totals.get(month);
    let jumpCents = 0;
    let jumpAccountId: number | null = null;
    let baseline = false;
    if (total) {
      const open = pending.filter((p) => p.date < `${month}-01`).reduce((s, p) => s + p.cents, 0);
      jumpCents = total.cents + open - sumOf(start);
      jumpAccountId = total.accountId;
      baseline = !anchored && !splitHere;
      start.set(total.accountId, (start.get(total.accountId) ?? 0) + jumpCents);
    }
    if (total || splitHere) anchored = true;

    const change = new Map<number, number>(accountIds.map((id) => [id, changes.get(month)?.get(id) ?? 0]));
    end = new Map(accountIds.map((id) => [id, (start.get(id) ?? 0) + (change.get(id) ?? 0)]));

    if (month >= from) {
      result.push({ month, start, change, end, jumpCents, jumpAccountId, baseline });
    }
  }
  return result;
}

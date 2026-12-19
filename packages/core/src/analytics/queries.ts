import type { Db } from '../db/database';
import { monthsBetween } from './months';
import type { BreakdownChild, BreakdownGroup, MonthTotals, Totals } from './types';

export interface MonthRange { from: string; to: string }
export interface ReportFilter { accountId?: number; categoryId?: number }  // categoryId trifft die Kategorie und ihre Unterkategorien

type Param = number | string;

/** Gemeinsame SQL-Basis: eine Zeile je Buchungszeile mit Art, Monat und Kategorie. */
const FROM = `FROM transaction_lines l
  JOIN transactions t ON t.id = l.transaction_id
  LEFT JOIN categories c ON c.id = l.category_id
  LEFT JOIN categories p ON p.id = c.parent_id`;

/** Effektive Art: ohne Kategorie nach Vorzeichen. */
const KIND = `CASE WHEN l.category_id IS NULL THEN CASE WHEN l.amount_cents >= 0 THEN 'income' ELSE 'expense' END ELSE c.kind END`;

const TOTALS_COLUMNS = `
  COALESCE(SUM(CASE WHEN ${KIND} = 'income' THEN l.amount_cents END), 0) AS incomeCents,
  COALESCE(-SUM(CASE WHEN ${KIND} = 'expense' THEN l.amount_cents END), 0) AS expenseCents,
  COALESCE(-SUM(CASE WHEN ${KIND} = 'saving' THEN l.amount_cents END), 0) AS investedCents`;

/** Folgemonat als `YYYY-MM`. */
function nextMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  return monthNumber === 12
    ? `${year + 1}-01`
    : `${year}-${String(monthNumber + 1).padStart(2, '0')}`;
}

/** Bedingungen für Datum und Filter; Werte als gebundene Parameter. */
function scope(dateCondition: string, dateParams: Param[], filter: ReportFilter): { where: string; params: Param[] } {
  const conditions = [dateCondition];
  const params = [...dateParams];
  if (filter.accountId !== undefined) {
    conditions.push('t.account_id = ?');
    params.push(filter.accountId);
  }
  if (filter.categoryId !== undefined) {
    conditions.push('(l.category_id = ? OR c.parent_id = ?)');
    params.push(filter.categoryId, filter.categoryId);
  }
  return { where: conditions.join(' AND '), params };
}

function rangeScope(range: MonthRange, filter: ReportFilter): { where: string; params: Param[] } {
  return scope('t.date >= ? AND t.date < ?', [`${range.from}-01`, `${nextMonth(range.to)}-01`], filter);
}

/** Summen je Monat über den Bereich, lückenlos und aufsteigend. */
export function monthlyTotals(db: Db, range: MonthRange, filter: ReportFilter = {}): MonthTotals[] {
  const { where, params } = rangeScope(range, filter);
  const rows = db.prepare(`
    SELECT substr(t.date, 1, 7) AS month, ${TOTALS_COLUMNS}
    ${FROM}
    WHERE ${where}
    GROUP BY month`).all(...params) as (Totals & { month: string })[];
  const byMonth = new Map(rows.map((row) => [row.month, row]));
  return monthsBetween(range.from, range.to).map((month) => {
    const row = byMonth.get(month);
    return {
      month,
      incomeCents: row?.incomeCents ?? 0,
      expenseCents: row?.expenseCents ?? 0,
      investedCents: row?.investedCents ?? 0,
    };
  });
}

/** Alle Monate `YYYY-MM` mit mindestens einer Buchung, aufsteigend. */
export function monthsWithData(db: Db): string[] {
  const rows = db.prepare('SELECT DISTINCT substr(date, 1, 7) AS month FROM transactions ORDER BY month').all() as { month: string }[];
  return rows.map((row) => row.month);
}

/** Summen aller Buchungen vor dem Ersten von `month`. */
export function totalsBefore(db: Db, month: string, filter: ReportFilter = {}): Totals {
  const { where, params } = scope('t.date < ?', [`${month}-01`], filter);
  return db.prepare(`SELECT ${TOTALS_COLUMNS} ${FROM} WHERE ${where}`).get(...params) as Totals;
}

interface BreakdownRow { gid: number | null; gname: string | null; cid: number | null; cname: string | null; cents: number }

/** Ausgaben je Hauptkategorie; Unterkategorien als Kinder, direkte Zeilen als eigenes Kind. */
export function expenseBreakdown(db: Db, range: MonthRange, filter: ReportFilter = {}): BreakdownGroup[] {
  const { where, params } = rangeScope(range, filter);
  const rows = db.prepare(`
    SELECT COALESCE(p.id, c.id) AS gid, COALESCE(p.name, c.name) AS gname,
      c.id AS cid, c.name AS cname, -SUM(l.amount_cents) AS cents
    ${FROM}
    WHERE ${KIND} = 'expense' AND ${where}
    GROUP BY gid, cid`).all(...params) as BreakdownRow[];

  const groups = new Map<number | null, BreakdownGroup>();
  for (const row of rows) {
    let group = groups.get(row.gid);
    if (!group) {
      group = { categoryId: row.gid, name: row.gname ?? '', cents: 0, children: [] };
      groups.set(row.gid, group);
    }
    group.cents += row.cents;
    if (row.cid !== null) group.children.push({ categoryId: row.cid, name: row.cname ?? '', cents: row.cents });
  }

  return [...groups.values()]
    .map((group) => {
      const onlyDirect = group.children.every((child) => child.categoryId === group.categoryId);
      const children: BreakdownChild[] = onlyDirect ? [] : [...group.children].sort(byCentsThenName);
      return { ...group, children };
    })
    .sort(byCentsThenName);
}

function byCentsThenName(a: { cents: number; name: string }, b: { cents: number; name: string }): number {
  return b.cents - a.cents || a.name.localeCompare(b.name);
}

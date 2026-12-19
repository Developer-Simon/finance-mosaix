import type { Db } from '../db/database';
import type { Transaction } from '../ledger/types';
import { exportColumns } from './columns';
import { exportFileName, monthSheetName } from './labels';
import { openingAccountOf, openingCents, storedOpening } from './opening';
import { cellsFor, numberRows, type LinkTarget } from './rows';
import type { ExportColumn, ExportMonth, ExportOptions, ExportRow, ExportSummary, ExportWarning, YearModel } from './types';

const MIN_ROWS = 60;
const SPARE_ROWS = 10;

/** Jahre mit Buchungen sowie das Jahr von today und das Folgejahr, aufsteigend ohne Doppelte. */
export function exportYears(db: Db, today: string): number[] {
  const rows = db.prepare('SELECT DISTINCT CAST(substr(date, 1, 4) AS INTEGER) AS y FROM transactions').all() as { y: number }[];
  const current = Number(today.slice(0, 4));
  return [...new Set([...rows.map((r) => r.y), current, current + 1])].sort((a, b) => a - b);
}

/**
 * Ziel-Map für Verknüpfungen: lineId → Zeile, Spalte, plain. Plain = einzige Teilzeile ihrer Spalte,
 * kein Rest, keine Gegenbuchung. Die Map wird vollständig aufgebaut, bevor Gegenbuchungen aufgelöst werden.
 */
function linkTargets(txs: Transaction[], rowIndex: Map<number, number>, columns: ExportColumn[]): Map<number, LinkTarget> {
  const targets = new Map<number, LinkTarget>();
  for (const tx of txs) {
    const perCategory = new Map<number | null, number>();
    for (const line of tx.lines) perCategory.set(line.categoryId, (perCategory.get(line.categoryId) ?? 0) + 1);
    for (const line of tx.lines) {
      const col = columns.findIndex((c) => c.categoryId === line.categoryId);
      const remainder = tx.totalCents !== null && line.position === 0;
      const plain = perCategory.get(line.categoryId) === 1 && !remainder && line.linkedLineId === null;
      targets.set(line.id, { rowIndex: rowIndex.get(tx.id)!, col, plain });
    }
  }
  return targets;
}

export function buildYearModel(db: Db, opts: ExportOptions): YearModel {
  const { year, withBookings, language } = opts;
  const yearLike = `${year}-%`;
  const warnings: ExportWarning[] = [];

  // Spalten
  const usedCategoryIds = new Set<number | null>();
  if (withBookings) {
    const used = db.prepare(
      'SELECT DISTINCT l.category_id AS id FROM transaction_lines l JOIN transactions t ON t.id = l.transaction_id WHERE t.date LIKE ?',
    ).all(yearLike) as { id: number | null }[];
    for (const u of used) usedCategoryIds.add(u.id);
  }
  const { columns, extra } = exportColumns(db, usedCategoryIds, language);
  if (extra > 0) warnings.push({ code: 'extra_column', month: null, count: extra });

  // Konten: im Jahr benutzte (Vorlage: nicht archivierte) und alle mit einem Stand zu Jahresbeginn
  const wanted = new Set((db.prepare(
    withBookings
      ? 'SELECT DISTINCT account_id AS id FROM transactions WHERE date LIKE ?'
      : 'SELECT id FROM accounts WHERE archived = 0',
  ).all(...(withBookings ? [yearLike] : [])) as { id: number }[]).map((r) => r.id));
  const accountRows = (db.prepare('SELECT id, name FROM accounts ORDER BY id').all() as { id: number; name: string }[])
    .map((r) => ({ ...r, start: openingCents(db, `${year}-01`, r.id) }))
    .filter((r) => wanted.has(r.id) || r.start !== 0);
  const accounts = accountRows.map((r) => r.name);
  const accountStarts = accountRows.map((r) => r.start);
  const accountIndex = new Map(accountRows.map((r, i) => [r.id, i]));
  const accountNames = new Map(
    (db.prepare('SELECT id, name FROM accounts').all() as { id: number; name: string }[]).map((r) => [r.id, r.name]),
  );

  // Änderungen je Monat, gesamt und je Konto
  const changeByMonth = new Map<string, number>();
  for (const r of db.prepare(
    `SELECT substr(t.date, 1, 7) AS m, COALESCE(SUM(l.amount_cents), 0) AS cents FROM transactions t
       JOIN transaction_lines l ON l.transaction_id = t.id WHERE t.date LIKE ? GROUP BY m`,
  ).all(yearLike) as { m: string; cents: number }[]) changeByMonth.set(r.m, r.cents);
  const accountChangeByMonth = new Map<string, number>();
  for (const r of db.prepare(
    `SELECT substr(t.date, 1, 7) AS m, t.account_id AS account, COALESCE(SUM(l.amount_cents), 0) AS cents FROM transactions t
       JOIN transaction_lines l ON l.transaction_id = t.id WHERE t.date LIKE ? GROUP BY m, t.account_id`,
  ).all(yearLike) as { m: string; account: number; cents: number }[]) {
    const idx = accountIndex.get(r.account);
    if (idx !== undefined) accountChangeByMonth.set(`${r.m}|${idx}`, r.cents);
  }

  // Hinweise je Monat: unkategorisierte Teilzeilen (nur mit Buchungen)
  const uncategorizedByMonth = new Map<string, number>();
  if (withBookings) {
    for (const r of db.prepare(
      `SELECT substr(t.date, 1, 7) AS m, COUNT(*) AS n FROM transactions t
         JOIN transaction_lines l ON l.transaction_id = t.id
        WHERE t.date LIKE ? AND l.category_id IS NULL GROUP BY m`,
    ).all(yearLike) as { m: string; n: number }[]) uncategorizedByMonth.set(r.m, r.n);
  }

  // Monatszeilen
  const monthRows = (month: string): { rows: ExportRow[]; merged: number; flattened: number } => {
    const numbered = numberRows(db, month);
    const rowIndex = new Map(numbered.map((n, i) => [n.tx.id, i]));
    const targets = linkTargets(numbered.map((n) => n.tx), rowIndex, columns);
    let merged = 0;
    let flattened = 0;
    const rows = numbered.map(({ tx, nr }) => {
      const cells = cellsFor(tx, columns, (lineId) => targets.get(lineId) ?? null);
      merged += cells.merged;
      flattened += cells.flattened;
      return { nr, text: tx.text, account: accountNames.get(tx.accountId) ?? '', cells: cells.cells };
    });
    return { rows, merged, flattened };
  };

  // Anfangswerte werden über das Jahr gekettet
  let start = openingCents(db, `${year}-01`);
  const months: ExportMonth[] = [];
  for (let mm = 1; mm <= 12; mm++) {
    const month = `${year}-${String(mm).padStart(2, '0')}`;
    const stored = storedOpening(db, month);
    const change = changeByMonth.get(month) ?? 0;
    const { rows, merged, flattened } = withBookings ? monthRows(month) : { rows: [], merged: 0, flattened: 0 };
    const uncategorized = uncategorizedByMonth.get(month) ?? 0;
    if (uncategorized > 0) warnings.push({ code: 'uncategorized', month, count: uncategorized });
    if (merged > 0) warnings.push({ code: 'lines_merged', month, count: merged });
    if (flattened > 0) warnings.push({ code: 'link_flattened', month, count: flattened });
    months.push({
      month,
      sheetName: monthSheetName(month, language),
      rows,
      rowCount: Math.max(rows.length + SPARE_ROWS, MIN_ROWS),
      startCents: start,
      storedStartCents: stored !== null && stored.cents !== start ? stored.cents : null,
      openingAccount: openingAccountOf(db, month),
      changeCents: change,
      accountChanges: accounts.map((_, i) => accountChangeByMonth.get(`${month}|${i}`) ?? 0),
    });
    start += change;
  }

  const hasOpening = db.prepare('SELECT 1 FROM opening_balances WHERE month <= ? LIMIT 1').get(`${year}-12`);
  if (!hasOpening) warnings.push({ code: 'no_opening_balance', month: null, count: 1 });

  return { year, language, columns, accounts, accountStarts, months, warnings };
}

export function exportSummary(db: Db, opts: ExportOptions): ExportSummary {
  const model = buildYearModel(db, opts);
  const sheets = model.months.map((m) => ({ name: m.sheetName, month: m.month, bookings: m.rows.length }));
  return {
    fileName: exportFileName(opts),
    year: opts.year,
    withBookings: opts.withBookings,
    sheets,
    bookings: sheets.reduce((sum, s) => sum + s.bookings, 0),
    warnings: model.warnings,
  };
}

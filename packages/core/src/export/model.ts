import { balanceMonths, openingAccountId, sumOf } from '../balances/chain';
import { expectedBankAccounts } from '../balances/report';
import type { Db } from '../db/database';
import { depositMonthRow } from '../deposits/monthRow';
import { listDeposits } from '../deposits/store';
import { portfolioTable } from '../portfolio/monthTable';
import { listSecurities } from '../portfolio/store';
import type { Transaction } from '../ledger/types';
import { exportColumns } from './columns';
import { exportFileName, monthSheetName } from './labels';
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

  // Fortrechnung des Jahres: je Monat Anfang, Änderung und Sprung, je Konto
  const balances = balanceMonths(db, `${year}-01`, `${year}-12`);
  const accountNames = new Map(
    (db.prepare('SELECT id, name FROM accounts').all() as { id: number; name: string }[]).map((r) => [r.id, r.name]),
  );
  // Sprung eines Kontos im Monat i: Anfang minus Ende des Vormonats; im Januar steckt er schon im Jahresanfang
  const jumpOf = (i: number, id: number): number =>
    i === 0 ? 0 : (balances[i]!.start.get(id) ?? 0) - (balances[i - 1]!.end.get(id) ?? 0);

  // Konten: im Jahr benutzte (Vorlage: nicht archivierte), dazu alle mit Anfang oder Sprung ≠ 0
  const wanted = new Set((db.prepare(
    withBookings
      ? 'SELECT DISTINCT account_id AS id FROM transactions WHERE date LIKE ?'
      : 'SELECT id FROM accounts WHERE archived = 0',
  ).all(...(withBookings ? [yearLike] : [])) as { id: number }[]).map((r) => r.id));
  const accountRows = [...accountNames.keys()]
    .filter((id) => wanted.has(id) || (balances[0]!.start.get(id) ?? 0) !== 0 || balances.some((_, i) => jumpOf(i, id) !== 0))
    .map((id) => ({ id, name: accountNames.get(id)! }));
  const accounts = accountRows.map((r) => r.name);
  const accountStarts = accountRows.map((r) => balances[0]!.start.get(r.id) ?? 0);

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

  // Excel-Summe eines Monats, falls gespeichert
  const storedTotal = db.prepare('SELECT amount_cents AS cents FROM opening_totals WHERE month = ?');
  // Festgelder einmal laden, je Monat die Zeile berechnen
  const deposits = withBookings ? listDeposits(db) : [];
  // Kontostände je Monat: nur die erwarteten Bankkonten des Monats, ohne Stand null
  // Depot: nur mit Buchungen, bis zum letzten Monat mit Buchung, Vorgang oder Kurs im Buch
  const securities = withBookings ? listSecurities(db) : [];
  const lastMonth = (db.prepare(`SELECT MAX(m) AS m FROM (
      SELECT substr(date, 1, 7) AS m FROM transactions
      UNION ALL SELECT substr(date, 1, 7) FROM trades
      UNION ALL SELECT month FROM security_prices)`).get() as { m: string | null }).m;
  const checkOf = db.prepare('SELECT amount_cents AS cents, expression FROM balance_checks WHERE bank_account_id = ? AND month = ?');
  const months: ExportMonth[] = [];
  for (let i = 0; i < 12; i++) {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`;
    const bal = balances[i]!;
    const startCents = sumOf(bal.start);
    const stored = storedTotal.get(month) as { cents: number } | undefined;
    const { rows, merged, flattened } = withBookings ? monthRows(month) : { rows: [], merged: 0, flattened: 0 };
    const uncategorized = uncategorizedByMonth.get(month) ?? 0;
    if (uncategorized > 0) warnings.push({ code: 'uncategorized', month, count: uncategorized });
    if (merged > 0) warnings.push({ code: 'lines_merged', month, count: merged });
    if (flattened > 0) warnings.push({ code: 'link_flattened', month, count: flattened });
    const openingId = openingAccountId(db, month);
    const accountJumps = accountRows.map((r) => jumpOf(i, r.id));
    months.push({
      month,
      sheetName: monthSheetName(month, language),
      rows,
      rowCount: Math.max(rows.length + SPARE_ROWS, MIN_ROWS),
      startCents,
      storedStartCents: stored !== undefined && stored.cents !== startCents ? stored.cents : null,
      openingAccount: openingId === null ? null : accountNames.get(openingId) ?? null,
      jumpCents: accountJumps.reduce((sum, v) => sum + v, 0),
      accountJumps,
      changeCents: sumOf(bal.change),
      accountChanges: accountRows.map((r) => bal.change.get(r.id) ?? 0),
      balances: expectedBankAccounts(db, month).map((bank) => {
        const check = checkOf.get(bank.id, month) as { cents: number | null; expression: string | null } | undefined;
        return { name: bank.name, value: check?.cents == null ? null : { cents: check.cents, expression: check.expression } };
      }),
      deposits: deposits.flatMap((d) => {
        const row = depositMonthRow(d, month);
        return row === null ? [] : [row];
      }),
      portfolio: lastMonth !== null && month <= lastMonth ? portfolioTable(securities, month) : null,
    });
  }

  const hasOpening = db.prepare(
    'SELECT 1 FROM (SELECT month FROM opening_totals UNION ALL SELECT month FROM opening_split) WHERE month <= ? LIMIT 1',
  ).get(`${year}-12`);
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

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { expect, test } from 'vitest';
import { createBankAccount, listBankAccounts } from '../src/balances/bankAccounts';
import { createCombinedAccount, updateCombinedAccount } from '../src/balances/accountPairs';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { exportYear } from '../src/export';
import { commitImport, parseWorkbook, previewImport, proposeAccounts, proposeColumns } from '../src/import';
import type { CommitRequest, SheetDiff } from '../src/import';
import { LedgerHistory } from '../src/ledger/history';
import { createAccount, listAccounts, updateAccount } from '../src/ledger/accounts';
import { createCategory } from '../src/ledger/categories';
import { seedDefaults } from '../src/ledger/defaults';
import { createTransaction, getTransaction, listTransactions } from '../src/ledger/transactions';
import { standAt } from '../src/deposits/calc';
import { listDeposits } from '../src/deposits/store';
import type { DepositTerms } from '../src/deposits/types';
import { previewPortfolio } from '../src/import/portfolioImport';
import type { PortfolioAction } from '../src/import/portfolioReconcile';
import { holdingAt, priceAt } from '../src/portfolio/calc';
import { listSecurities } from '../src/portfolio/store';
import { price, saves, security, trade } from './portfolio-helpers';
import type { PortfolioOp } from '../src/portfolio/types';

const freshBook = () => {
  const db: Db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-roundtrip-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  const history = new LedgerHistory(db);
  const calls = { count: 0 };
  const backups = { calls, fn: () => { calls.count++; return '/tmp/x'; } };
  return { db, history, backups };
};

const load = async (name: string) => {
  const data = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', name)));
  return { fileName: name, data, workbook: await parseWorkbook(data) };
};

const req = (src: { fileName: string; data: Uint8Array; workbook: CommitRequest['workbook'] }): CommitRequest => ({
  ...src,
  sheets: [{ name: src.workbook.sheets[0]!.name, month: '2026-06' }],
  columns: {},
  accounts: {},
  decisions: {},
});

const accountNamed = (db: Db, name: string) => listAccounts(db).find((a) => a.name === name);
const bankNamed = (db: Db, name: string) => listBankAccounts(db).find((b) => b.name === name);

const accountId = (db: Db, name: string): number => {
  const found = listAccounts(db).find((a) => a.name === name);
  return found ? found.id : createAccount(db, name).id;
};

const catId = (db: Db, name: string): number =>
  (db.prepare('SELECT id FROM categories WHERE name = ? AND parent_id IS NOT NULL').get(name) as { id: number }).id;

const sumCounts = (diffs: SheetDiff[]) => {
  const total = { new: 0, unchanged: 0, excel_changed: 0, app_changed: 0, conflict: 0, missing_in_excel: 0, ignored: 0 };
  for (const diff of diffs) for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += diff.counts[key];
  return total;
};

/** Vergleichbarer Abzug eines Monats: je Nr. Text, Konto, Summe und Teilzeilen mit Kategoriepfad, Cent, Ausdruck und Ziel der Gegenbuchung. */
const comparable = (db: Db, month: string) => {
  const accountNames = new Map(listAccounts(db).map((a) => [a.id, a.name]));
  const categoryPath = (id: number | null): string | null => {
    if (id === null) return null;
    const row = db.prepare(
      'SELECT c.name AS name, p.name AS parent FROM categories c LEFT JOIN categories p ON p.id = c.parent_id WHERE c.id = ?',
    ).get(id) as { name: string; parent: string | null };
    return row.parent === null ? row.name : `${row.parent}/${row.name}`;
  };
  const linkedNr = (lineId: number | null): string | null => {
    if (lineId === null) return null;
    const row = db.prepare(
      'SELECT l.transaction_id AS tx, s.excel_nr AS nr FROM transaction_lines l LEFT JOIN import_sources s ON s.transaction_id = l.transaction_id WHERE l.id = ?',
    ).get(lineId) as { tx: number; nr: number | null };
    return row.nr !== null ? String(row.nr) : `tx:${row.tx}`;
  };
  return listTransactions(db, { month })
    .map((t) => ({
      nr: t.excelNr,
      text: t.text,
      account: accountNames.get(t.accountId),
      totalCents: t.totalCents,
      lines: t.lines.map((l) => ({
        path: categoryPath(l.categoryId),
        cents: l.amountCents,
        expression: l.expression,
        link: linkedNr(l.linkedLineId),
      })),
    }))
    .sort((a, b) => (a.nr ?? 0) - (b.nr ?? 0));
};

test('SampleDE → export → re-import into the same book changes nothing', async () => {
  const { db, history, backups } = freshBook();
  commitImport(db, history, backups.fn, req(await load('SampleDE.xlsx')));
  const { data, fileName } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const workbook = await parseWorkbook(data);
  const june = workbook.sheets.find((s) => s.month === '2026-06')!;
  expect(june.rows).toHaveLength(62);
  expect(june.rows.flatMap((r) => r.cells).reduce((a, c) => a + c.cents, 0)).toBe(62098);
  const t20 = june.rows.find((r) => r.excelNr === 20)!;
  expect(t20.totalCents).toBe(-89347);
  expect(t20.cells.some((c) => c.kind === 'link')).toBe(true);
  const diff = previewImport(db, { workbook, sheets: workbook.sheets.map((s) => ({ name: s.name, month: s.month! })), columns: {}, accounts: {} });
  const counts = sumCounts(diff);
  expect(counts).toMatchObject({ new: 0, excel_changed: 0, app_changed: 0, conflict: 0, missing_in_excel: 0, unchanged: 62 });
  expect(fileName).toBe('Haushaltsbuch 2026.xlsx');
});

test('the export imports into a fresh book with the same bookings (without dates and notes)', async () => {
  const a = freshBook();
  commitImport(a.db, a.history, a.backups.fn, req(await load('SampleDE.xlsx')));
  const { data } = await exportYear(a.db, { year: 2026, withBookings: true, language: 'de' });
  const b = freshBook();
  const wb = await parseWorkbook(data);
  commitImport(b.db, b.history, b.backups.fn, {
    fileName: 'x.xlsx', data, workbook: wb,
    sheets: wb.sheets.map((s) => ({ name: s.name, month: s.month! })), columns: {}, accounts: {}, decisions: {},
  });
  expect(comparable(b.db, '2026-06')).toEqual(comparable(a.db, '2026-06'));
});

test('an app booking is adopted on re-import instead of duplicated', async () => {
  const { db, history, backups } = freshBook();
  commitImport(db, history, backups.fn, req(await load('SampleDE.xlsx')));
  const rewe = createTransaction(db, {
    date: '2026-06-12', accountId: accountId(db, 'Sample Bank'), text: 'REWE',
    lines: [{ categoryId: catId(db, 'Lebensmittel'), amountCents: -1234 }],
  });
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const workbook = await parseWorkbook(data);
  const sel = { workbook, sheets: [{ name: 'Juni 2026', month: '2026-06' }], columns: {}, accounts: {} };
  const row = previewImport(db, sel)[0]!.rows.find((r) => r.transactionId === rewe.id)!;
  expect(row).toMatchObject({ status: 'unchanged', adopted: true, defaultAction: 'take_excel' });
  commitImport(db, history, backups.fn, { ...sel, fileName: 'x.xlsx', data, decisions: {} });
  expect(listTransactions(db, { month: '2026-06' })).toHaveLength(63);
  expect(getTransaction(db, rewe.id)).toMatchObject({ date: '2026-06-12', excelNr: row.excelNr });
});

test('an empty template imports without bookings or issues', async () => {
  const { db } = freshBook();
  const { data } = await exportYear(db, { year: 2027, withBookings: false, language: 'de' });
  const wb = await parseWorkbook(data);
  expect(wb.sheets).toHaveLength(12);
  expect(wb.sheets.every((s) => s.rows.length === 0 && s.issues.length === 0)).toBe(true);
});

test('a childless top category maps back by name', async () => {
  const { db } = freshBook();
  const reisen = createCategory(db, { name: 'Reisen', parentId: null });
  createTransaction(db, {
    date: '2026-03-01', accountId: accountId(db, 'Bank'), text: 'Zug',
    lines: [{ categoryId: reisen.id, amountCents: -4500 }],
  });
  const wb = await parseWorkbook((await exportYear(db, { year: 2026, withBookings: true, language: 'de' })).data);
  expect(proposeColumns(db, wb.sheets).find((p) => p.sub === 'Reisen')).toMatchObject({ target: { categoryId: reisen.id }, source: 'name' });
});

const openingRows = (db: Db) => ({
  totals: db.prepare('SELECT month, amount_cents, account_id FROM opening_totals ORDER BY month').all(),
  split: db.prepare('SELECT account_id, month, amount_cents FROM opening_split ORDER BY account_id').all(),
});

const setOpening = (db: Db, account: string, month: string, cents: number) =>
  db.prepare('INSERT OR REPLACE INTO opening_totals (month, amount_cents, account_id) VALUES (?, ?, ?)')
    .run(month, cents, accountId(db, account));

const setSplit = (db: Db, account: string, month: string, cents: number) =>
  db.prepare('INSERT OR REPLACE INTO opening_split (account_id, month, amount_cents) VALUES (?, ?, ?)')
    .run(accountId(db, account), month, cents);

const allSheets = (wb: Awaited<ReturnType<typeof parseWorkbook>>, data: Uint8Array) => ({
  fileName: 'x.xlsx', data, workbook: wb,
  sheets: wb.sheets.filter((s) => s.month !== null).map((s) => ({ name: s.name, month: s.month! })),
  columns: {}, accounts: {}, decisions: {},
});

test('a book with its only opening balance in 2026-06 keeps it after a full re-import', async () => {
  const { db, history, backups } = freshBook();
  setOpening(db, 'Bank', '2026-06', 62098);
  const before = openingRows(db);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  commitImport(db, history, backups.fn, allSheets(await parseWorkbook(data), data));
  expect(openingRows(db)).toEqual(before);
});

test('two accounts with openings in 2026-01 and a deviating one in 2026-04 stay unchanged after a full re-import', async () => {
  const { db, history, backups } = freshBook();
  setOpening(db, 'Bank', '2026-01', 150000);
  setSplit(db, 'Bank', '2026-01', 100000);
  setSplit(db, 'Broker', '2026-01', 50000);
  setOpening(db, 'Bank', '2026-04', 123456);
  const before = openingRows(db);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  commitImport(db, history, backups.fn, allSheets(await parseWorkbook(data), data));
  expect(openingRows(db)).toEqual(before);
});

test('a fresh book takes only the earliest derived opening from an export', async () => {
  const source = freshBook();
  setOpening(source.db, 'Bank', '2026-01', 100000);
  const { data } = await exportYear(source.db, { year: 2026, withBookings: false, language: 'de' });
  const fresh = freshBook();
  commitImport(fresh.db, fresh.history, fresh.backups.fn, allSheets(await parseWorkbook(data), data));
  expect(openingRows(fresh.db).totals).toEqual([{ month: '2026-01', amount_cents: 100000, account_id: accountId(fresh.db, 'Bank') }]);
});

test('SampleDE with balances → export → re-import changes nothing', async () => {
  const { db, history, backups } = freshBook();
  commitImport(db, history, backups.fn, req(await load('SampleDE.xlsx')));
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const workbook = await parseWorkbook(data);
  const june = workbook.sheets.find((s) => s.month === '2026-06')!;
  expect(june.balances!.length).toBeGreaterThan(0);
  const diff = previewImport(db, { workbook, sheets: workbook.sheets.map((s) => ({ name: s.name, month: s.month! })), columns: {}, accounts: {} });
  const statuses = diff.flatMap((s) => s.balances.map((b) => b.status));
  expect(statuses.length).toBeGreaterThan(0);
  expect(statuses.every((s) => s === 'unchanged')).toBe(true);
  // Diff unter dem Label „Diff“ in der Kontospalte der Summenzeile
  const buffer: unknown = Buffer.from(data);
  const sheet = (await new ExcelJS.Workbook().xlsx.load(buffer as Parameters<ExcelJS.Xlsx['load']>[0])).getWorksheet('Juni 2026')!;
  let result: unknown = null;
  sheet.eachRow((row, rowNumber) => {
    row.eachCell((cell, colNumber) => {
      if (cell.value === 'Diff') result = (sheet.getCell(rowNumber + 1, colNumber).value as { result: number }).result;
    });
  });
  expect(result).toBe(18.32);
});

test('the template carries empty balances and imports without issues', async () => {
  const { db } = freshBook();
  createBankAccount(db, { name: 'Giro' });
  const { data } = await exportYear(db, { year: 2026, withBookings: false, language: 'de' });
  const wb = await parseWorkbook(data);
  expect(wb.sheets.every((s) => s.issues.length === 0)).toBe(true);
  expect(wb.sheets.every((s) => s.balances !== null && s.balances.length === 0)).toBe(true);
});

test('SampleDE after renaming an account proposes no new account', async () => {
  const { db, history, backups } = freshBook();
  commitImport(db, history, backups.fn, req(await load('SampleDE.xlsx')));
  const bank = listAccounts(db).find((a) => a.name === 'Sample Bank')!;
  updateAccount(db, bank.id, { name: 'Umbenannt' });
  const again = await load('SampleDE.xlsx');
  expect(proposeAccounts(db, again.workbook.sheets).filter((p) => p.source === 'new')).toEqual([]);
  const accountsBefore = listAccounts(db);
  commitImport(db, history, backups.fn, req(again));
  expect(listAccounts(db)).toEqual(accountsBefore);
});

test('a renamed pair survives export and the original file', async () => {
  const { db, history, backups } = freshBook();
  const depot = createCombinedAccount(db, { name: 'Depotkonto' });
  const source = await load('SampleDE.xlsx');
  // Account 04 wird ein Paar aus Buchungskonto und Bankkonto, Account 01–03 nehmen die Vorschläge.
  commitImport(db, history, backups.fn, {
    ...req(source),
    accounts: { 'Account 04': { accountId: depot.id } },
    bankAccounts: { 'Account 04': { create: { name: 'Depotkonto', account: depot.id } } },
  });
  expect(bankNamed(db, 'Depotkonto')?.accountId).toBe(depot.id);
  updateCombinedAccount(db, depot.id, { name: 'Umbenannt' });
  expect(accountNamed(db, 'Umbenannt')?.id).toBe(depot.id);
  expect(bankNamed(db, 'Umbenannt')?.accountId).toBe(depot.id);

  const accountsBefore = listAccounts(db);
  const banksBefore = listBankAccounts(db);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const wb = await parseWorkbook(data);
  const sel = { workbook: wb, sheets: wb.sheets.filter((s) => s.month !== null).map((s) => ({ name: s.name, month: s.month! })), columns: {}, accounts: {} };
  expect(sumCounts(previewImport(db, sel))).toMatchObject({ new: 0, excel_changed: 0, app_changed: 0, conflict: 0 });
  commitImport(db, history, backups.fn, { ...sel, fileName: 'x.xlsx', data, decisions: {} });
  expect(listAccounts(db)).toEqual(accountsBefore);
  expect(listBankAccounts(db)).toEqual(banksBefore);

  // Dieselbe Datei noch einmal: ebenfalls ohne Änderungen und ohne neue Konten.
  commitImport(db, history, backups.fn, req(source));
  expect(listAccounts(db)).toEqual(accountsBefore);
  expect(listBankAccounts(db)).toEqual(banksBefore);
});

// ---- Festgeld im Round-Trip ----

const months2026 = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const END_TERMS: DepositTerms = { principalCents: 1_500_000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' };
const COMPOUND_TERMS: DepositTerms = { principalCents: 800_000, rateMilli: 2600, start: '2025-03-01', months: 36, mode: 'compound' };

/** Summe der Festgeld-Stände eines Monats in Cent. */
const totalStand = (db: Db, month: string): number =>
  listDeposits(db).reduce((sum, d) => sum + standAt(d, month).cents, 0);

/**
 * Buch mit Bankkonto, Festgeld END (Rückzahlung am 2026-12-16 verknüpft), COMPOUND und einem Festgeld
 * nur mit Excel-Ständen, davon einer mit Ausdruck.
 */
const depositBook = () => {
  const built = freshBook();
  const { db, history } = built;
  const giro = createBankAccount(db, { name: 'Giro' });
  db.prepare('INSERT INTO balance_checks (bank_account_id, month, amount_cents, expression, source) VALUES (?, ?, ?, ?, ?)')
    .run(giro.id, '2026-03', 80000, null, 'manual');
  setOpening(db, 'Bank', '2026-01', 100000);
  createTransaction(db, {
    date: '2026-01-10', accountId: accountId(db, 'Bank'), text: 'Einkauf',
    lines: [{ categoryId: catId(db, 'Lebensmittel'), amountCents: -20000 }],
  });
  const repayment = createTransaction(db, {
    date: '2026-12-16', accountId: accountId(db, 'Bank'), text: 'Rückzahlung',
    lines: [{ categoryId: catId(db, 'Lebensmittel'), amountCents: 1_542_000 }],
  });
  history.apply([
    { type: 'saveDeposit', depositId: 1, name: 'Festgeld END', terms: END_TERMS, closedOn: null },
    { type: 'saveDeposit', depositId: 2, name: 'Festgeld COMPOUND', terms: COMPOUND_TERMS, closedOn: null },
    { type: 'saveDeposit', depositId: 3, name: 'Festgeld Excel', terms: null, closedOn: null },
    { type: 'linkDeposit', depositId: 1, transactionId: repayment.id, role: 'repayment' },
    { type: 'setDepositStand', depositId: 3, month: '2026-02', value: { cents: 500_000, expression: null }, source: 'excel', excel: { cents: 500_000, expression: null } },
    { type: 'setDepositStand', depositId: 3, month: '2026-05', value: { cents: 520_000, expression: '=5000+200' }, source: 'excel', excel: { cents: 520_000, expression: '=5000+200' } },
  ]);
  return built;
};

test.each(['de', 'en'] as const)('an exported year with deposits comes back unchanged (%s)', async (language) => {
  const { db, history, backups } = depositBook();
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language });
  const workbook = await parseWorkbook(data);
  expect(workbook.sheets.flatMap((s) => s.issues)).toEqual([]);
  const diffs = previewImport(db, allSheets(workbook, data));
  expect(diffs.flatMap((d) => d.deposits).filter((r) => r.status !== 'unchanged')).toEqual([]);
  const before = listDeposits(db);
  commitImport(db, history, backups.fn, allSheets(workbook, data));
  expect(listDeposits(db).map((d) => d.deposit)).toEqual(before.map((d) => d.deposit));
});

test('an exported year fills a new book with the same stands', async () => {
  const source = depositBook();
  const { data } = await exportYear(source.db, { year: 2026, withBookings: true, language: 'de' });
  const fresh = freshBook();
  commitImport(fresh.db, fresh.history, fresh.backups.fn, allSheets(await parseWorkbook(data), data));
  for (const month of months2026) expect(totalStand(fresh.db, month)).toBe(totalStand(source.db, month));
});

// ---- Depot im Round-Trip ----

/** Kurs aus dem Excel: der Import hat ihn geschrieben, die Excel-Spalte kennt ihn. */
const excelPrice = (securityId: number, month: string, euro: number): PortfolioOp => ({
  ...(price(securityId, month, euro) as Extract<PortfolioOp, { type: 'setPrice' }>),
  source: 'excel', excel: { micro: euro * 1_000_000, expression: null },
});

/** Buch mit zwei Wertpapieren: Anfangsbestand, Neukauf, Teilverkauf, vollständiger Verkauf und ein fortgeschriebener Kurs. */
const portfolioBook = () => {
  const built = freshBook();
  built.history.apply([
    security(1, 'Welt ETF', { isin: 'IE00B4L5Y983' }),
    security(2, 'Muster AG', { symbol: 'MUS' }),
    excelPrice(1, '2026-01', 90), excelPrice(1, '2026-02', 102),
    excelPrice(2, '2026-01', 50), excelPrice(2, '2026-02', 55),
    ...saves(built.db,
      trade('open', '2026-01-01', 10, 900_00),
      trade('buy', '2026-02-10', 5, 510_00),
      trade('sell', '2026-03-10', 4, 440_00),
      trade('buy', '2026-01-10', 4, 200_00, { securityId: 2 }),
      trade('sell', '2026-03-10', 4, 260_00, { securityId: 2 }),
    ),
  ]);
  return built;
};

const byName = (db: Db) => listSecurities(db).sort((a, b) => (a.security.name < b.security.name ? -1 : 1));

test.each(['de', 'en'] as const)('the portfolio survives export and import (%s)', async (language) => {
  const source = portfolioBook();
  const { data } = await exportYear(source.db, { year: 2026, withBookings: true, language });
  const workbook = await parseWorkbook(data);
  expect(workbook.sheets.flatMap((s) => s.issues)).toEqual([]);
  const review = previewPortfolio(source.db, allSheets(workbook, data));
  const rows = review.positions.flatMap((p) => [...p.quantities, ...p.prices]);
  expect(rows.filter((row) => row.defaultAction === null)).toEqual([]);
  expect(review.trades).toBe(0);
  expect(review.prices).toBe(0);
  // Der fortgeschriebene Kurs bleibt fortgeschrieben, auch nach dem Export.
  const welt = byName(source.db).find((d) => d.security.name === 'Welt ETF')!;
  expect(priceAt(welt.trades, welt.prices, '2026-03')).toMatchObject({ micro: 102_000_000, kind: 'carried' });
});

test('a price that only appears later survives export and import', async () => {
  const built = freshBook();
  built.history.apply([
    security(1, 'Welt ETF', { isin: 'IE00B4L5Y983' }),
    excelPrice(1, '2026-03', 90),
    ...saves(built.db, trade('open', '2026-01-01', 10, null)),
  ]);
  const { data } = await exportYear(built.db, { year: 2026, withBookings: true, language: 'de' });
  const workbook = await parseWorkbook(data);
  const review = previewPortfolio(built.db, allSheets(workbook, data));
  const rows = review.positions.flatMap((p) => [...p.quantities, ...p.prices]);
  expect(rows.filter((row) => row.defaultAction === null)).toEqual([]);
  expect(review.trades).toBe(0);
  expect(review.prices).toBe(0);
  // Der Januarkurs bleibt ein späterer Kurs.
  const welt = byName(built.db)[0]!;
  expect(priceAt(welt.trades, welt.prices, '2026-01')).toMatchObject({ micro: 90_000_000, month: '2026-03', kind: 'later' });
});

test('an exported year opens an empty book with the same holdings', async () => {
  const source = portfolioBook();
  const { data } = await exportYear(source.db, { year: 2026, withBookings: true, language: 'de' });
  const fresh = freshBook();
  const request = allSheets(await parseWorkbook(data), data);
  const review = previewPortfolio(fresh.db, request);
  const rows = review.positions.flatMap((p) => [...p.quantities, ...p.prices]);
  const portfolioDecisions = Object.fromEntries([
    ...rows.map((row) => [row.key, row.defaultAction ?? 'estimate']),
    ...review.positions.flatMap((p) => (p.openingMove === null ? [] : [[p.openingMove.key, 'reset']])),
  ]) as Record<string, PortfolioAction>;
  commitImport(fresh.db, fresh.history, fresh.backups.fn, { ...request, portfolioDecisions });
  const holdings = (db: Db) => byName(db).map((d) => ({
    name: d.security.name,
    quantities: months2026.map((month) => holdingAt(d.trades, d.prices, month).quantity),
  }));
  expect(holdings(fresh.db)).toEqual(holdings(source.db));
});

test('the ledger part of the export does not depend on the portfolio', async () => {
  const plain = depositBook();
  const withDepot = depositBook();
  withDepot.history.apply([
    security(1, 'Welt ETF'), excelPrice(1, '2026-01', 90),
    ...saves(withDepot.db, trade('open', '2026-01-01', 10, 900_00)),
  ]);
  const ledgerOf = async (db: Db) => (await parseWorkbook((await exportYear(db, { year: 2026, withBookings: true, language: 'de' })).data))
    .sheets.map((s) => ({ name: s.name, rows: s.rows, opening: s.opening, balances: s.balances, deposits: s.deposits, issues: s.issues }));
  expect(await ledgerOf(withDepot.db)).toEqual(await ledgerOf(plain.db));
});

test('manual prices that the export carries re-import without a price write', async () => {
  const built = freshBook();
  built.history.apply([
    security(1, 'Welt ETF'), price(1, '2026-01', 90), price(1, '2026-02', 102),
    ...saves(built.db, trade('open', '2026-01-01', 10, 900_00)),
  ]);
  const { data } = await exportYear(built.db, { year: 2026, withBookings: true, language: 'de' });
  const request = allSheets(await parseWorkbook(data), data);
  const review = previewPortfolio(built.db, request);
  expect(review.trades).toBe(0);
  expect(review.prices).toBe(0);
  const result = commitImport(built.db, built.history, built.backups.fn, request);
  expect(result.prices).toBe(0);
  expect(byName(built.db)[0]!.prices.find((x) => x.month === '2026-01')).toMatchObject({ source: 'manual', value: { micro: 90_000_000, expression: null } });
});

test.each(['de', 'en'] as const)('transfers to a foreign and to an own depot survive export and import unchanged (%s)', async (language) => {
  const source = freshBook();
  source.history.apply([
    { type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: null },
    { type: 'saveDepot', depotId: 2, name: 'Bank B', bankAccountId: null },
    security(1, 'Welt ETF', { isin: 'IE00B4L5Y983' }),
    security(2, 'Muster AG', { symbol: 'MUS' }),
    excelPrice(1, '2026-01', 90), excelPrice(1, '2026-02', 102), excelPrice(1, '2026-03', 104),
    excelPrice(2, '2026-01', 50), excelPrice(2, '2026-02', 55),
    ...saves(source.db,
      trade('open', '2026-01-01', 10, 900_00, { depotId: 1 }),
      trade('transfer', '2026-02-10', 3, null, { depotId: 1, toDepotId: 2 }),
      trade('transfer', '2026-03-10', 2, null, { depotId: 1, toDepotId: null }),
      trade('open', '2026-01-01', 4, 200_00, { securityId: 2, depotId: 1 }),
      trade('transfer', '2026-03-10', 4, null, { securityId: 2, depotId: 1, toDepotId: null }),
    ),
  ]);
  const { data } = await exportYear(source.db, { year: 2026, withBookings: true, language });
  const workbook = await parseWorkbook(data);
  expect(workbook.sheets.flatMap((s) => s.issues)).toEqual([]);
  const review = previewPortfolio(source.db, allSheets(workbook, data));
  const rows = review.positions.flatMap((p) => [...p.quantities, ...p.prices]);
  expect(rows.filter((row) => row.defaultAction === null)).toEqual([]);
  expect(review.trades).toBe(0);
  expect(review.prices).toBe(0);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { InvalidTransactionError, UnresolvedConflictsError } from '../src/errors';
import { listAccounts } from '../src/ledger/accounts';
import { listCategories } from '../src/ledger/categories';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import { getTransaction, listTransactions, updateTransaction } from '../src/ledger/transactions';
import type { Transaction } from '../src/ledger/types';
import { commitImport, parseWorkbook, previewImport } from '../src/import';
import type { CommitRequest } from '../src/import/commit';
import type { ParsedRow } from '../src/import/types';

const MONTH = '2026-06';

const freshBook = () => {
  const db: Db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-commit-')), 'b.db'), null);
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
  sheets: [{ name: src.workbook.sheets[0]!.name, month: MONTH }],
  columns: {},
  accounts: {},
  decisions: {},
});

const netCents = (t: Transaction): number => t.lines.reduce((sum, line) => sum + line.amountCents, 0);
const asInput = (t: Transaction) => ({
  date: t.date, dateIsEstimated: t.dateIsEstimated, accountId: t.accountId, text: t.text, note: t.note, totalCents: t.totalCents, lines: t.lines,
});

test('first import of SampleDE', async () => {
  const { db, history, backups } = freshBook();
  const res = commitImport(db, history, backups.fn, req(await load('SampleDE.xlsx')));
  expect(res).toMatchObject({ created: 62, updated: 0, deleted: 0, canUndo: true });
  expect(backups.calls.count).toBe(1);
  const txs = listTransactions(db, { month: MONTH });
  expect(txs).toHaveLength(62);
  expect(txs.flatMap((t) => t.lines)).toHaveLength(65);
  expect(txs.reduce((a, t) => a + netCents(t), 0)).toBe(62098);
  expect(txs.every((t) => t.date === '2026-06-01' && t.dateIsEstimated)).toBe(true);
  const t20 = txs.find((t) => t.excelNr === 20)!;
  const t27 = txs.find((t) => t.excelNr === 27)!;
  expect(t20.totalCents).toBe(-89347);
  expect(t20.lines[1]!.linkedLineId).toBe(t27.lines[0]!.id);
  expect(db.prepare('SELECT amount_cents FROM opening_totals').get()).toEqual({ amount_cents: 6795400 });
  expect(db.prepare('SELECT count(*) AS n FROM import_files').get()).toEqual({ n: 1 });
  expect(listAccounts(db).map((a) => a.name)).toEqual(['Haushalt', 'Sample Bank', 'Sample Broker']);
});

test('re-import after app edits keeps app data and updates the base', async () => {
  const { db, history, backups } = freshBook();
  const src = await load('SampleDE.xlsx');
  commitImport(db, history, backups.fn, req(src));
  const nr1 = getTransaction(db, (db.prepare('SELECT transaction_id AS id FROM import_sources WHERE excel_nr = 1').get() as { id: number }).id);
  const nr7 = getTransaction(db, (db.prepare('SELECT transaction_id AS id FROM import_sources WHERE excel_nr = 7').get() as { id: number }).id);
  updateTransaction(db, nr1.id, { ...asInput(nr1), text: 'REWE' });
  updateTransaction(db, nr7.id, { ...asInput(nr7), date: '2026-06-15', dateIsEstimated: false });

  const res = commitImport(db, history, backups.fn, req(src));
  expect(res.created).toBe(0);
  const after1 = getTransaction(db, nr1.id);
  const after7 = getTransaction(db, nr7.id);
  expect(after1.text).toBe('REWE');
  expect(after7.date).toBe('2026-06-15');

  const again = previewImport(db, req(src));
  const row1 = again[0]!.rows.find((r) => r.excelNr === 1)!;
  expect(row1.status).toBe('app_changed');
});

test('conflicts block the commit until decided', async () => {
  const { db, history, backups } = freshBook();
  const src = await load('SampleDE.xlsx');
  commitImport(db, history, backups.fn, req(src));
  const id4 = (db.prepare('SELECT transaction_id AS id FROM import_sources WHERE excel_nr = 4').get() as { id: number }).id;
  const tx4 = getTransaction(db, id4);
  updateTransaction(db, id4, { ...asInput(tx4), text: 'App-Text' });
  const changedSrc = {
    ...src,
    workbook: {
      ...src.workbook,
      sheets: src.workbook.sheets.map((sheet) => ({
        ...sheet,
        rows: sheet.rows.map((row) => (row.excelNr === 4 ? { ...row, text: 'Excel-Text' } : row)),
      })),
    },
  };

  const before = listTransactions(db, { month: MONTH });
  expect(() => commitImport(db, history, backups.fn, req(changedSrc))).toThrow(UnresolvedConflictsError);
  expect(backups.calls.count).toBe(1);
  expect(listTransactions(db, { month: MONTH })).toEqual(before);

  const res = commitImport(db, history, backups.fn, { ...req(changedSrc), decisions: { '2026-06#4': 'take_excel' } });
  expect(res.updated).toBeGreaterThan(0);
  const nr4 = getTransaction(db, id4);
  expect(nr4.text).toBe('Excel-Text');
  expect(nr4.date).toBe(tx4.date);
});

test('undo of an import restores the previous state exactly', async () => {
  const { db, history, backups } = freshBook();
  const src = await load('SampleDE.xlsx');
  commitImport(db, history, backups.fn, req(src));
  const id1 = (db.prepare('SELECT transaction_id AS id FROM import_sources WHERE excel_nr = 1').get() as { id: number }).id;
  const tx1 = getTransaction(db, id1);
  updateTransaction(db, id1, { ...asInput(tx1), text: 'REWE' });

  const beforeSecond = listTransactions(db, { month: MONTH });
  const beforeStatus = previewImport(db, req(src))[0]!.counts;
  const changedSrc = {
    ...src,
    workbook: {
      ...src.workbook,
      sheets: src.workbook.sheets.map((sheet) => ({
        ...sheet,
        rows: sheet.rows.map((row) => (row.excelNr === 1 ? { ...row, text: 'Excel-Neu' } : row)),
      })),
    },
  };
  commitImport(db, history, backups.fn, { ...req(changedSrc), decisions: { '2026-06#1': 'take_excel' } });
  expect(getTransaction(db, id1).text).toBe('Excel-Neu');

  history.undo();
  expect(listTransactions(db, { month: MONTH })).toEqual(beforeSecond);
  expect(previewImport(db, req(src))[0]!.counts).toEqual(beforeStatus);
});

test('EN sample with new categories creates them with guessed kinds and saves mappings', async () => {
  const { db, history, backups } = freshBook();
  const src = await load('SampleEN.xlsx');
  commitImport(db, history, backups.fn, req(src));
  const salary = listCategories(db).find((n) => n.name === 'Income');
  expect(salary?.kind).toBe('income');
  expect(salary?.children.find((c) => c.name === 'Salary')).toBeDefined();
  const transfer = listCategories(db).find((n) => n.name === 'Sonstiges');
  expect(transfer?.children.find((c) => c.name === 'Loan/Transfer')?.kind).toBe('transfer');
  expect(db.prepare('SELECT count(*) AS n FROM category_mappings').get()).toEqual({ n: 23 });
  expect(previewImport(db, req(src))[0]!.counts.unchanged).toBe(62);
});

test('keeps only the newest 3 copies of a file', async () => {
  const { db, history, backups } = freshBook();
  const src = await load('SampleDE.xlsx');
  for (let i = 0; i < 4; i++) commitImport(db, history, backups.fn, req(src));
  expect(db.prepare('SELECT count(*) AS n FROM import_files WHERE file_name = ?').get('SampleDE.xlsx')).toEqual({ n: 3 });
});

const withRows = (src: Awaited<ReturnType<typeof load>>, rows: ParsedRow[]) => ({
  ...src,
  workbook: { ...src.workbook, sheets: src.workbook.sheets.map((sheet, i) => (i === 0 ? { ...sheet, rows } : sheet)) },
});

const expectSourcesIntact = (db: Db, nrs: number[]): void => {
  const txs = listTransactions(db, { month: MONTH });
  const sources = db.prepare('SELECT count(*) AS n FROM import_sources WHERE month = ?').get(MONTH) as { n: number };
  expect(sources.n).toBe(nrs.length);
  expect(txs).toHaveLength(nrs.length);
  expect(txs.every((t) => t.excelNr !== null)).toBe(true);
  expect(new Set(txs.map((t) => t.excelNr)).size).toBe(nrs.length);
  expect(txs.map((t) => t.excelNr!).sort((a, b) => a - b)).toEqual([...nrs].sort((a, b) => a - b));
};

test('inserting a row mid-sheet shifts excel numbers and keeps every import source', async () => {
  const { db, history, backups } = freshBook();
  const src = await load('SampleDE.xlsx');
  commitImport(db, history, backups.fn, req(src));
  const rows = [...src.workbook.sheets[0]!.rows].sort((a, b) => a.excelNr - b.excelNr);
  const mid = rows[10]!;
  const shifted = rows.map((r) => (r.excelNr >= mid.excelNr ? { ...r, excelNr: r.excelNr + 1 } : r));
  const inserted = { ...mid, excelNr: mid.excelNr, text: 'Eingefügt' };
  const next = [...shifted.slice(0, 10), inserted, ...shifted.slice(10)];
  const nrs = next.map((r) => r.excelNr);

  const res = commitImport(db, history, backups.fn, { ...req(withRows(src, next)) });
  expect(res.skipped + res.updated + res.created).toBeGreaterThan(0);
  expectSourcesIntact(db, nrs);
});

test('swapping two excel numbers keeps every import source', async () => {
  const { db, history, backups } = freshBook();
  const src = await load('SampleDE.xlsx');
  commitImport(db, history, backups.fn, req(src));
  const rows = src.workbook.sheets[0]!.rows;
  const a = rows.find((r) => r.excelNr === 5)!;
  const b = rows.find((r) => r.excelNr === 6)!;
  const swapped = rows.map((r) => (r === a ? { ...r, excelNr: 6 } : r === b ? { ...r, excelNr: 5 } : r));

  commitImport(db, history, backups.fn, req(withRows(src, swapped)));
  expectSourcesIntact(db, rows.map((r) => r.excelNr));
});

test('moving a booking onto a number held by another booking fails and keeps that origin', () => {
  const { db, history } = freshBook();
  const account = listAccounts(db)[0]!.id;
  const src = (excelNr: number) => ({ fileName: 'a.xlsx', sheetName: 'Juni 2026', month: MONTH, excelNr, lastImported: '{}' });
  const input = (text: string) => ({ date: '2026-06-01', accountId: account, text, lines: [{ categoryId: null, amountCents: -1 }] });
  const [a, c] = history.apply([
    { type: 'create', source: src(5), input: input('A') },
    { type: 'create', source: src(6), input: input('C') },
  ]).created;
  expect(() => history.apply([{ type: 'update', id: a!, source: src(6), input: input('A') }])).toThrow(InvalidTransactionError);
  expect(db.prepare('SELECT transaction_id AS id, excel_nr AS nr FROM import_sources ORDER BY excel_nr').all())
    .toEqual([{ id: a, nr: 5 }, { id: c, nr: 6 }]);
});

test('two bookings swapping numbers in one batch keep both origins', () => {
  const { db, history } = freshBook();
  const account = listAccounts(db)[0]!.id;
  const src = (excelNr: number) => ({ fileName: 'a.xlsx', sheetName: 'Juni 2026', month: MONTH, excelNr, lastImported: '{}' });
  const input = (text: string) => ({ date: '2026-06-01', accountId: account, text, lines: [{ categoryId: null, amountCents: -1 }] });
  const [a, b] = history.apply([
    { type: 'create', source: src(5), input: input('A') },
    { type: 'create', source: src(6), input: input('B') },
  ]).created;
  history.apply([
    { type: 'update', id: a!, source: src(6), input: input('A') },
    { type: 'update', id: b!, source: src(5), input: input('B') },
  ]);
  expect(db.prepare('SELECT transaction_id AS id, excel_nr AS nr FROM import_sources ORDER BY excel_nr').all())
    .toEqual([{ id: b, nr: 5 }, { id: a, nr: 6 }]);
});

// Eine neue Zeile mit genau einer Teilzeile ohne Verweis; Nr. 27 ist Ziel eines Verweises aus Nr. 20.
const splittableRow = async () => {
  const { db, history, backups } = freshBook();
  const src = await load('SampleDE.xlsx');
  const row = previewImport(db, req(src)).flatMap((diff) => diff.rows).find((r) => r.status === 'new'
    && r.excel!.lines.length === 1 && r.excel!.totalCents === null && r.excel!.lines[0]!.link === null && r.excelNr !== 27)!;
  return { db, history, backups, src, row, cents: row.excel!.lines[0]!.cents };
};

test('a split excel row becomes several bookings', async () => {
  const { db, history, backups, src, row, cents } = await splittableRow();
  commitImport(db, history, backups.fn, {
    ...req(src), splits: { [row.key]: [{ cents: cents - 100, text: 'Teil A' }, { cents: 100, text: 'Teil B' }] },
  });
  const txs = listTransactions(db, { month: MONTH });
  expect(txs.find((t) => t.text === 'Teil A')?.excelNr).toBe(row.excelNr);
  expect(txs.find((t) => t.text === 'Teil B')).toBeDefined();
  expect(txs.find((t) => t.text === 'Teil B')?.excelNr).toBeNull();
});

test('a split row stays split on the next preview and a second commit creates nothing', async () => {
  const { db, history, backups, src, row, cents } = await splittableRow();
  commitImport(db, history, backups.fn, {
    ...req(src), splits: { [row.key]: [{ cents: cents - 100, text: 'Teil A' }, { cents: 100, text: 'Teil B' }] },
  });
  const again = previewImport(db, req(src)).flatMap((diff) => diff.rows).find((r) => r.excelNr === row.excelNr)!;
  expect(again).toMatchObject({ status: 'app_changed', defaultAction: 'keep_app', split: true });
  expect(commitImport(db, history, backups.fn, req(src)).created).toBe(0);
  expect(db.prepare('SELECT split FROM import_sources WHERE excel_nr = ?').get(row.excelNr)).toEqual({ split: 1 });
});

test('splits that do not add up to the row amount are refused and nothing is written', async () => {
  const { db, history, backups, src, row, cents } = await splittableRow();
  expect(() => commitImport(db, history, backups.fn, {
    ...req(src), splits: { [row.key]: [{ cents: cents - 100, text: 'Teil A' }, { cents: 99, text: 'Teil B' }] },
  })).toThrow(UnresolvedConflictsError);
  expect(listTransactions(db, { month: MONTH })).toEqual([]);
});

test('an excel change after a split makes the row a conflict', async () => {
  const { db, history, backups, src, row, cents } = await splittableRow();
  commitImport(db, history, backups.fn, {
    ...req(src), splits: { [row.key]: [{ cents: cents - 100, text: 'Teil A' }, { cents: 100, text: 'Teil B' }] },
  });
  const changed = {
    ...src,
    workbook: {
      ...src.workbook,
      sheets: src.workbook.sheets.map((sheet) => ({
        ...sheet,
        rows: sheet.rows.map((r) => (r.excelNr === row.excelNr
          ? { ...r, cells: r.cells.map((c) => ({ ...c, cents: c.cents + 1, expression: null })) }
          : r)),
      })),
    },
  };
  const after = previewImport(db, req(changed)).flatMap((diff) => diff.rows).find((r) => r.excelNr === row.excelNr)!;
  expect(after).toMatchObject({ status: 'conflict', defaultAction: null, split: true });
});

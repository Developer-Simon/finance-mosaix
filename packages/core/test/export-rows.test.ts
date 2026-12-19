import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { exportColumns, exportFileName, monthSheetName, numberRows } from '../src/export';
import { createCategory, listCategories } from '../src/ledger/categories';
import { seedDefaults } from '../src/ledger/defaults';
import { listAccounts } from '../src/ledger/accounts';
import { createTransaction, setImportSource } from '../src/ledger/transactions';
import type { ImportSourceInput, TransactionInput } from '../src/ledger/types';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-export-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const tx = (db: Db, date: string, text: string): TransactionInput => ({
  date, accountId: listAccounts(db)[0]!.id, text, lines: [{ categoryId: null, amountCents: -100 }],
});

const src = (month: string, excelNr: number): ImportSourceInput => ({
  fileName: 'x.xlsx', sheetName: monthSheetName(month, 'de'), month, excelNr, lastImported: '2026-06-30T00:00:00Z',
});

test('month sheet names and file names', () => {
  expect(monthSheetName('2026-06', 'de')).toBe('Juni 2026');
  expect(monthSheetName('2026-03', 'en')).toBe('March 2026');
  expect(exportFileName({ year: 2026, withBookings: true, language: 'de' })).toBe('Haushaltsbuch 2026.xlsx');
  expect(exportFileName({ year: 2027, withBookings: false, language: 'en' })).toBe('Household ledger 2027 (template).xlsx');
});

test('columns follow the category tree; childless tops, extra ids and uncategorized go last', () => {
  const db = freshDb();
  const top = createCategory(db, { name: 'Reisen', parentId: null });           // ohne Kinder
  const tops = listCategories(db);
  const withKids = tops.find((t) => t.children.length > 0)!;
  const { columns, extra } = exportColumns(db, new Set([withKids.id, null]), 'de');
  expect(columns[0]).toEqual({ categoryId: withKids.children[0]!.id, main: withKids.name, sub: withKids.children[0]!.name });
  expect(columns).toContainEqual({ categoryId: top.id, main: '', sub: 'Reisen' });
  expect(columns.at(-2)).toEqual({ categoryId: withKids.id, main: '', sub: withKids.name });
  expect(columns.at(-1)).toEqual({ categoryId: null, main: '', sub: 'Ohne Kategorie' });
  expect(extra).toBe(1);
});

test('imported bookings keep their number, app bookings continue after the highest', () => {
  const db = freshDb();
  const a = createTransaction(db, tx(db, '2026-06-01', 'A')); setImportSource(db, a.id, src('2026-06', 7));
  const b = createTransaction(db, tx(db, '2026-06-01', 'B')); setImportSource(db, b.id, src('2026-06', 3));
  createTransaction(db, tx(db, '2026-06-15', 'C'));
  createTransaction(db, tx(db, '2026-06-02', 'D'));
  expect(numberRows(db, '2026-06').map((r) => [r.tx.text, r.nr])).toEqual([['B', 3], ['A', 7], ['D', 8], ['C', 9]]);
});

test('a booking moved to another month gets a new number there', () => {
  const db = freshDb();
  const a = createTransaction(db, tx(db, '2026-07-10', 'A')); setImportSource(db, a.id, src('2026-06', 4));
  expect(numberRows(db, '2026-07').map((r) => r.nr)).toEqual([1]);
});

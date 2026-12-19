import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { exportPreview } from '../src/export';
import { createAccount, listAccounts } from '../src/ledger/accounts';
import { createCategory, listCategories } from '../src/ledger/categories';
import { seedDefaults } from '../src/ledger/defaults';
import { createTransaction } from '../src/ledger/transactions';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-preview-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const accountId = (db: Db, name: string): number => {
  const found = listAccounts(db).find((a) => a.name === name);
  return found ? found.id : createAccount(db, name).id;
};

const storeOpening = (db: Db, account: string, month: string, cents: number): void => {
  db.prepare('INSERT OR REPLACE INTO opening_balances (account_id, month, amount_cents) VALUES (?, ?, ?)')
    .run(accountId(db, account), month, cents);
};

// Buchung mit einer Teilzeile auf „Lebensmittel“ auf dem Konto „Bank“
const book = (db: Db, date: string, cents: number): void => {
  const lebensmittel = listCategories(db).flatMap((t) => t.children).find((c) => c.name === 'Lebensmittel')!;
  createTransaction(db, {
    date, accountId: accountId(db, 'Bank'), text: 'Test',
    lines: [{ categoryId: lebensmittel.id, amountCents: cents }],
  });
};

const sheetNamed = async (db: Db, withBookings: boolean, name: string) => {
  const preview = await exportPreview(db, { year: 2026, withBookings, language: 'de' });
  return preview.sheets.find((s) => s.name === name)!;
};

test('march sheet shows header, opening, five bookings, ellipsis and balance; the sum cell is a formula', async () => {
  const db = freshDb();
  storeOpening(db, 'Bank', '2026-03', 100000);
  for (let day = 1; day <= 8; day++) book(db, `2026-03-0${day}`, -1000);
  const sheet = await sheetNamed(db, true, 'März 2026');
  expect(sheet.month).toBe('2026-03');
  expect(sheet.bookings).toBe(8);
  expect(sheet.rows.map((r) => r.label)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '…', '65', '66']);
  expect(sheet.rows[2]!.cells[0]!.text).toBe('Nr.');
  expect(sheet.rows[3]!.cells[1]!.text).toBe('Anfangskapital');
  const balance = sheet.rows.find((r) => r.cells.some((c) => c.text === 'Bilanz:'));
  expect(balance?.label).toBe('65');
  const sums = sheet.rows[sheet.rows.length - 1]!;
  expect(sums.cells[2]).toMatchObject({ formula: true });
  expect(sums.cells[2]!.text.startsWith('=SUM(')).toBe(true);
});

test('an empty template has no bookings and still cuts to the balance row', async () => {
  const db = freshDb();
  storeOpening(db, 'Bank', '2026-01', 100000);
  const preview = await exportPreview(db, { year: 2026, withBookings: false, language: 'de' });
  expect(preview.sheets).toHaveLength(13);
  for (const sheet of preview.sheets.slice(1)) expect(sheet.bookings).toBe(0);
  const march = preview.sheets.find((s) => s.name === 'März 2026')!;
  const labels = march.rows.map((r) => r.label);
  expect(labels.slice(0, 4)).toEqual(['1', '2', '3', '4']);
  expect(labels.slice(-3)).toEqual(['…', '65', '66']);
  const balanceRows = march.rows.filter((r) => r.cells.some((c) => c.text.startsWith('Bilanz:')));
  expect(balanceRows.at(-1)?.label).toBe('65');
});

test('twelve category columns are cut to ten plus an ellipsis', async () => {
  const db = freshDb();
  for (let i = columnCountOf(db); i < 12; i++) createCategory(db, { name: `Extra ${i}`, parentId: null });
  const sheet = await sheetNamed(db, false, 'März 2026');
  expect(sheet.columns).toHaveLength(11);
  expect(sheet.columns[10]).toBe('…');
  expect(sheet.columns[0]).toBe('A');
});

test('the grouping header of a main category spans at least two columns', async () => {
  const db = freshDb();
  const sheet = await sheetNamed(db, false, 'März 2026');
  expect(sheet.rows[1]!.cells.some((c) => (c.span ?? 1) >= 2 && c.text !== '')).toBe(true);
});

const columnCountOf = (db: Db): number => {
  const tops = listCategories(db);
  return tops.reduce((sum, top) => sum + Math.max(1, top.children.length), 0);
};

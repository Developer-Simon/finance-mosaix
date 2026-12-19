import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { buildYearModel, exportYear } from '../src/export';
import { parseWorkbook } from '../src/import/workbook';
import { createAccount, listAccounts } from '../src/ledger/accounts';
import { listCategories } from '../src/ledger/categories';
import { seedDefaults } from '../src/ledger/defaults';
import { createTransaction } from '../src/ledger/transactions';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-write-')), 'b.db'), null);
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

// Buchung mit einer Teilzeile auf „Lebensmittel“; Konto „Bank“, sofern keine Konto-Id übergeben wird
const book = (db: Db, date: string, cents: number, account?: number): void => {
  const lebensmittel = listCategories(db).flatMap((t) => t.children).find((c) => c.name === 'Lebensmittel')!;
  createTransaction(db, {
    date, accountId: account ?? accountId(db, 'Bank'), text: 'Test',
    lines: [{ categoryId: lebensmittel.id, amountCents: cents }],
  });
};

const columnCount = (db: Db): number =>
  buildYearModel(db, { year: 2026, withBookings: true, language: 'de' }).columns.length;

const load = (data: Uint8Array) => {
  const buffer: unknown = Buffer.from(data);
  return new ExcelJS.Workbook().xlsx.load(buffer as Parameters<ExcelJS.Xlsx['load']>[0]);
};

const months2026 = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const monthsDe2026 = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
  .map((m) => `${m} 2026`);

test('month sheet layout, opening link and balance row', async () => {
  const db = freshDb(); storeOpening(db, 'Bank', '2026-01', 100000); book(db, '2026-01-10', -20000);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const wb = await load(data);
  expect(wb.worksheets.map((w) => w.name)).toEqual([...monthsDe2026, 'Monatsübersicht']);
  const ws = wb.getWorksheet('Januar 2026')!;
  const k = columnCount(db);
  expect(ws.getCell(3, 1).value).toBe('Nr.');
  expect(ws.getCell(3, 3 + k).value).toBe('Cash');
  expect(ws.getCell(3, 4 + k).value ?? null).toBeNull();
  expect(ws.getCell(4, 3 + k).value).toEqual({ formula: "'Monatsübersicht'!B4", result: 1000 });
  expect(ws.getCell(65, 3 + k).value).toBe('Bilanz:');
  expect((ws.getCell(66, 3).value as { formula: string }).formula).toBe('SUM(C5:C65)');
});

test('re-reading the export finds 12 ledger sheets and no formula errors', async () => {
  const db = freshDb(); storeOpening(db, 'Bank', '2026-01', 100000); book(db, '2026-01-10', -20000);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const parsed = await parseWorkbook(data);
  expect(parsed.sheets.map((s) => s.month)).toEqual(months2026);
  expect(parsed.skipped).toEqual([{ name: 'Monatsübersicht', reason: 'no_ledger' }]);
  expect(parsed.sheets.flatMap((s) => s.issues)).toEqual([]);
  expect(parsed.sheets[0]!.opening).toEqual({ account: 'Bank', cents: 100000, derived: true });
});

test('names with quotes and apostrophes keep formulas valid', async () => {
  const db = freshDb(); const acc = createAccount(db, 'Bank "Alt"'); book(db, '2026-02-03', -500, acc.id);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'en' });
  const ov = (await load(data)).getWorksheet('Monthly overview')!;
  const header = ov.getRow(3).values as unknown[];
  const col = header.indexOf('Δ Bank "Alt"');
  expect((ov.getCell(5, col).value as { formula: string }).formula).toContain('="Bank ""Alt"""');
  expect((ov.getCell(5, col).value as { result: number }).result).toBe(-5);
});

test('5000 bookings export in under 5 s', async () => {
  const db = freshDb(); for (let i = 0; i < 5000; i++) book(db, `2026-${String((i % 12) + 1).padStart(2, '0')}-01`, -100);
  const t0 = performance.now();
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  expect(performance.now() - t0).toBeLessThan(5000);
  expect((await parseWorkbook(data)).sheets.flatMap((s) => s.issues)).toEqual([]);
}}, 30_000);

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { colToLetter } from '../src/import/formula';
import JSZip from 'jszip';
import { expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { buildYearModel, exportYear } from '../src/export';
import { parseWorkbook } from '../src/import/workbook';
import { createAccount, listAccounts } from '../src/ledger/accounts';
import { listCategories } from '../src/ledger/categories';
import { seedDefaults } from '../src/ledger/defaults';
import { createTransaction } from '../src/ledger/transactions';
import { createBankAccount } from '../src/balances/bankAccounts';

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
  db.prepare('INSERT OR REPLACE INTO opening_totals (month, amount_cents, account_id) VALUES (?, ?, ?)')
    .run(month, cents, accountId(db, account));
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
  expect(wb.worksheets.map((w) => w.name)).toEqual(['Monatsübersicht', ...monthsDe2026]);
  const ws = wb.getWorksheet('Januar 2026')!;
  const k = columnCount(db);
  expect(ws.getCell(3, 1).value).toBe('Nr.');
  expect(ws.getCell(3, 3 + k).value).toBe('Cash');
  expect(ws.getCell(3, 4 + k).value ?? null).toBeNull();
  expect(ws.getCell(4, 3 + k).value).toEqual({ formula: "'Monatsübersicht'!B4", result: 1000 });
  expect(ws.getCell(65, 3 + k).value).toBe('Bilanz:');
  expect((ws.getCell(66, 3).value as { formula: string }).formula).toBe('SUM(C5:C65)');
});

test('the overview start of a month with a jump is the previous end plus the jump', async () => {
  const db = freshDb(); storeOpening(db, 'Bank', '2026-01', 100000); book(db, '2026-01-10', -20000);
  storeOpening(db, 'Bank', '2026-02', 82502);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const ov = (await load(data)).getWorksheet('Monatsübersicht')!;
  expect(ov.getCell(5, 2).value).toEqual({ formula: 'D4+25.02', result: 825.02 });
  expect((ov.getCell(5, 4).value as { result: number }).result).toBe(825.02);
  const bank = (ov.getRow(3).values as string[]).indexOf('Stand Bank');
  expect((ov.getCell(5, bank).value as { result: number }).result).toBe(825.02);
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
  const db = freshDb();
  // Ein Commit für alle Buchungen: einzeln dauert das Anlegen unter Windows Minuten.
  db.transaction(() => { for (let i = 0; i < 5000; i++) book(db, `2026-${String((i % 12) + 1).padStart(2, '0')}-01`, -100); })();
  const t0 = performance.now();
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  expect(performance.now() - t0).toBeLessThan(5000);
  expect((await parseWorkbook(data)).sheets.flatMap((s) => s.issues)).toEqual([]);
}, 30_000);

test('columns fit their content and every category cell carries the money format', async () => {
  const db = freshDb(); storeOpening(db, 'Bank', '2026-01', 123456789); book(db, '2026-01-10', -20000);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const wb = await load(data);
  const ws = wb.getWorksheet('Januar 2026')!;
  const k = columnCount(db);
  const cash = 3 + k;
  expect(ws.getColumn(cash).width).toBeGreaterThanOrEqual('1.234.567,89 €'.length + 2);
  for (let c = 3; c <= k + 2; c++) {
    expect(ws.getColumn(c).width).toBeGreaterThanOrEqual(Math.max(12, String(ws.getCell(3, c).value).length + 2));
    expect(ws.getCell(5, c).numFmt).toContain('€');
    expect(ws.getCell(64, c).numFmt).toContain('€');
  }
  for (let c = 1; c <= cash; c++) expect(ws.getCell(66, c).border?.top?.style).toBe('thin');
  const ov = wb.getWorksheet('Monatsübersicht')!;
  expect(ov.getColumn(1).width).toBeGreaterThanOrEqual('September 2026'.length + 2);
  expect(ov.getColumn(2).width).toBeGreaterThanOrEqual('1.234.567,89 €'.length + 2);
  for (let c = 1; c <= 4; c++) expect(ov.getCell(16, c).border?.top?.style).toBe('thin');
});

test('the overview carries native charts for end value and change', async () => {
  const db = freshDb(); storeOpening(db, 'Bank', '2026-01', 100000); book(db, '2026-01-10', -20000);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const zip = await JSZip.loadAsync(data);
  const end = await zip.file('xl/charts/chart1.xml')!.async('string');
  const change = await zip.file('xl/charts/chart2.xml')!.async('string');
  expect(end).toContain("<c:f>'Monatsübersicht'!$D$4:$D$15</c:f>");
  expect(change).toContain("<c:f>'Monatsübersicht'!$C$4:$C$15</c:f>");
  expect(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('<drawing r:id=');
  // Die Datei bleibt mit Diagrammen lesbar, auch für den Import.
  expect((await parseWorkbook(data)).sheets).toHaveLength(12);
});

test('the end chart spans the table and shows one balance line per account', async () => {
  const db = freshDb(); storeOpening(db, 'Bank', '2026-01', 100000); book(db, '2026-01-10', -20000);
  const depot = createAccount(db, 'Depot'); book(db, '2026-02-10', 5000, depot.id);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const ov = (await load(data)).getWorksheet('Monatsübersicht')!;
  const header = ov.getRow(3).values as string[];
  const bank = header.indexOf('Stand Bank');
  const other = header.indexOf('Stand Depot');
  const result = (row: number, col: number) => (ov.getCell(row, col).value as { result?: number }).result ?? 0;   // ExcelJS liest eine 0 nicht zurück
  expect([result(4, bank), result(5, bank), result(4, other), result(5, other)]).toEqual([800, 800, 0, 50]);
  // Die Kontostände ergeben zusammen den Endbetrag.
  for (let r = 4; r <= 15; r++) expect(result(r, bank) + result(r, other)).toBe(result(r, 4));

  const zip = await JSZip.loadAsync(data);
  const chart = await zip.file('xl/charts/chart1.xml')!.async('string');
  expect(chart.match(/<c:ser>/g)).toHaveLength(3);
  expect(chart).toContain('<c:v>Gesamt</c:v>');
  expect(chart).toContain('<c:legend>');
  const drawing = await zip.file('xl/drawings/drawing1.xml')!.async('string');
  expect(drawing).toContain(`<xdr:to><xdr:col>${header.length - 1}</xdr:col>`);
});

test('an account without bookings that year still shows its balance', async () => {
  const db = freshDb(); storeOpening(db, 'Bank', '2025-01', 100000); book(db, '2025-03-01', 7000, createAccount(db, 'Depot').id);
  book(db, '2026-01-10', -20000);
  const model = buildYearModel(db, { year: 2026, withBookings: true, language: 'de' });
  expect(model.accounts).toEqual(['Bank', 'Depot']);
  expect(model.accountStarts).toEqual([100000, 7000]);
});

// Bankkonto mit Stand im Monat; Ausdruck optional (gespeichert, deutsch)
const stand = (db: Db, name: string, month: string, cents: number | null, expression: string | null = null): void => {
  const bank = createBankAccount(db, { name });
  db.prepare('INSERT INTO balance_checks (bank_account_id, month, amount_cents, expression, source) VALUES (?, ?, ?, ?, ?)')
    .run(bank.id, month, cents, expression, 'manual');
};

test('the balance block sits below the balance row', async () => {
  const db = freshDb(); storeOpening(db, 'Bank', '2026-01', 100000); book(db, '2026-01-10', -20000);
  stand(db, 'Giro', '2026-01', 80000);
  stand(db, 'Tagesgeld', '2026-01', null);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const ws = (await load(data)).getWorksheet('Januar 2026')!;
  const k = columnCount(db);
  const cash = 3 + k;
  const check = (4 + 60 + 1 + 1) + 3;   // Bilanz, Summen, drei Leerzeilen
  const L = colToLetter(cash);
  expect(ws.getCell(check, cash - 2).value).toBe('Kontostandkontrolle:');
  expect(ws.getCell(check + 1, cash - 2).value).toBe('Giro');
  expect(ws.getCell(check + 1, cash).value).toBe(800);
  expect(ws.getCell(check + 2, cash - 2).value).toBe('Tagesgeld');
  expect(ws.getCell(check + 3, cash - 2).value ?? null).toBeNull();
  expect(ws.getCell(check + 4, cash - 1).value).toBe('Summe:');
  expect(ws.getCell(check + 4, cash).value).toEqual({ formula: `SUM(${L}${check + 1}:${L}${check + 2})`, result: 800 });
  expect(ws.getCell(check + 4, 4 + k).value).toBe('Diff');
});

test('Diff stays empty while a balance is missing', async () => {
  const db = freshDb(); storeOpening(db, 'Bank', '2026-01', 100000); book(db, '2026-01-10', -20000);
  stand(db, 'Giro', '2026-01', 80000);
  stand(db, 'Tagesgeld', '2026-01', null);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const ws = (await load(data)).getWorksheet('Januar 2026')!;
  const k = columnCount(db);
  const cash = 3 + k;
  const check = (4 + 60 + 1 + 1) + 3;
  const L = colToLetter(cash);
  const diff = ws.getCell(check + 5, 4 + k).value as { formula: string; result: string };
  expect(diff.formula).toBe(`IF(COUNT(${L}${check + 1}:${L}${check + 2})<2,"",${L}64-${L}${check + 4})`);
  expect(diff.result ?? '').toBe('');   // ExcelJS liest ein leeres Ergebnis als fehlend
});

test('without bank accounts there is no block', async () => {
  const db = freshDb(); storeOpening(db, 'Bank', '2026-01', 100000); book(db, '2026-01-10', -20000);
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const ws = (await load(data)).getWorksheet('Januar 2026')!;
  const cash = 3 + columnCount(db);
  const check = (4 + 60 + 1 + 1) + 3;
  expect(ws.getCell(check, cash - 2).value ?? null).toBeNull();
  expect(ws.getCell(check + 4, cash - 1).value ?? null).toBeNull();
});

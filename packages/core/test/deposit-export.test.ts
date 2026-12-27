import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { colToLetter } from '../src/import/formula';
import { expect, test } from 'vitest';
import { createBankAccount } from '../src/balances/bankAccounts';
import { applyDepositOp, nextDepositId } from '../src/deposits/store';
import { splitDeposit } from '../src/deposits/split';
import { depositMonthRow } from '../src/deposits/monthRow';
import type { DepositData, DepositRole, DepositStand, DepositTerms, InterestMode } from '../src/deposits/types';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { buildYearModel, exportPreview, exportYear } from '../src/export';
import { reconcileDeposits, resolveDepositTargets } from '../src/import/depositReconcile';
import { parseWorkbook } from '../src/import/workbook';
import { createAccount, listAccounts } from '../src/ledger/accounts';
import { createCategory, listCategories } from '../src/ledger/categories';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import { createTransaction } from '../src/ledger/transactions';

const terms = (principalCents: number, rateMilli: number, start: string, months: number, mode: InterestMode): DepositTerms =>
  ({ principalCents, rateMilli, start, months, mode });
const data = (t: DepositTerms | null, extra: { closedOn?: string; stands?: DepositStand[]; links?: [DepositRole, string, number][] } = {}): DepositData => ({
  deposit: { id: 1, name: 'A', terms: t, closedOn: extra.closedOn ?? null, sortOrder: 1 },
  stands: extra.stands ?? [],
  links: (extra.links ?? []).map(([role, date, cents], i) => ({ depositId: 1, transactionId: i + 1, role, date, cents, shared: false })),
});
const excel = (month: string, cents: number): DepositStand => ({ month, value: { cents, expression: null }, source: 'excel', excel: { cents, expression: null } });

const END = terms(1_500_000, 2800, '2025-12-15', 12, 'end');
const PAYOUT = terms(500_000, 2400, '2026-02-01', 18, 'payout');

const amounts = (d: DepositData, m: string) => { const r = depositMonthRow(d, m); return r && [r.startCents, r.movesCents, r.interestCents, r.stand.cents]; };
test('month rows always add up', () => {
  expect(amounts(data(END), '2025-11')).toBeNull();
  expect(amounts(data(END), '2025-12')).toEqual([0, 1_500_000, 0, 1_500_000]);
  expect(amounts(data(END), '2026-12')).toEqual([1_500_000, 0, 42_000, 1_542_000]);
  const repaid = data(END, { links: [['repayment', '2026-12-16', 1_542_000]] });
  expect(amounts(repaid, '2026-12')).toEqual([1_500_000, -1_542_000, 42_000, 0]);
  expect(amounts(repaid, '2027-01')).toBeNull();
  // Rückzahlung erst im Folgemonat, nach Steuern
  expect(amounts(data(END, { links: [['repayment', '2027-01-05', 1_530_000]] }), '2027-01')).toEqual([1_542_000, -1_530_000, -12_000, 0]);
  expect(amounts(data(PAYOUT), '2027-02')).toEqual([500_000, 0, 0, 500_000]);
  expect(amounts(data(null, { stands: [excel('2026-01', 100), excel('2026-02', 130)] }), '2026-02')).toEqual([100, 30, 0, 130]);
});

// ---- Datenbank und Export ----

const freshDb = (seed = true): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-deposit-export-')), 'b.db'), null);
  migrate(db);
  if (seed) seedDefaults(db);
  else {   // ohne die Standard-Kategorien; Fremdschlüssel aus, es hängt nichts daran
    db.pragma('foreign_keys = OFF');
    db.prepare('DELETE FROM categories').run();
    db.pragma('foreign_keys = ON');
  }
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

// Buchung auf „Lebensmittel“ (Standard-Kategorien) oder auf die übergebene Kategorie
const book = (db: Db, date: string, cents: number, categoryId?: number): void => {
  const lebensmittel = listCategories(db).flatMap((t) => t.children).find((c) => c.name === 'Lebensmittel');
  createTransaction(db, {
    date, accountId: accountId(db, 'Bank'), text: 'Test',
    lines: [{ categoryId: categoryId ?? lebensmittel!.id, amountCents: cents }],
  });
};

// Bankkonto mit Stand im Monat
const stand = (db: Db, name: string, month: string, cents: number): void => {
  const bank = createBankAccount(db, { name });
  db.prepare('INSERT INTO balance_checks (bank_account_id, month, amount_cents, expression, source) VALUES (?, ?, ?, ?, ?)')
    .run(bank.id, month, cents, null, 'manual');
};

// Festgeld „A“, Zinsart Ende, nach Vorgabe im Brief (1.500.000 Cent ab Dezember 2025)
const addDeposit = (db: Db, name: string, t: DepositTerms | null): void => {
  applyDepositOp(db, { type: 'saveDeposit', depositId: nextDepositId(db), name, terms: t, closedOn: null });
};

// Anzahl Kategorie-Spalten wie im Export
const columnCount = (db: Db): number =>
  buildYearModel(db, { year: 2026, withBookings: true, language: 'de' }).columns.length;

const load = async (file: Uint8Array) => {
  const buffer: unknown = Buffer.from(file);
  return new ExcelJS.Workbook().xlsx.load(buffer as Parameters<ExcelJS.Xlsx['load']>[0]);
};

const rowOfText = (ws: ExcelJS.Worksheet, text: string): number => {
  for (let r = 1; r <= ws.rowCount; r++) {
    for (let c = 1; c <= ws.columnCount; c++) {
      if (ws.getCell(r, c).value === text) return r;
    }
  }
  return -1;
};

/** Alle Zellen bis einschließlich `limit` (Wert als Text), zum Vergleich zweier Mappen. */
const cellsUpTo = (ws: ExcelJS.Worksheet, limit: number): string[] => {
  const out: string[] = [];
  for (let r = 1; r <= limit; r++) {
    for (let c = 1; c <= 40; c++) {
      const cell = ws.getCell(r, c);
      out.push(`${r}:${c}:${JSON.stringify([cell.value, cell.numFmt ?? null, cell.fill ?? null])}`);
    }
  }
  return out;
};

const L = colToLetter;
const MARK = 75;   // Festgeld-Marke: Diff 73, zwei Zeilen darunter

test('the table sits below the balance check and ends in the cash column', async () => {
  const db = freshDb();
  storeOpening(db, 'Bank', '2026-01', 100000); book(db, '2026-01-10', -20000);
  stand(db, 'Giro', '2026-03', 80000);
  addDeposit(db, 'Festgeld A', END);
  const { data: file } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const ws = (await load(file)).getWorksheet('März 2026')!;
  const cash = 3 + columnCount(db);
  const mark = rowOfText(ws, 'Festgeld:');
  expect(mark).toBe(MARK);
  expect(ws.getRow(mark + 1).values).toEqual(expect.arrayContaining(['Name', 'Zins', 'fällig', 'Anfang', 'Zu/Ab', 'Zinsen', 'Stand']));
  expect(ws.getCell(mark + 2, cash - 6).value).toBe('Festgeld A');
  expect(ws.getCell(mark + 2, cash).value).toEqual({ formula: `${L(cash - 3)}77+${L(cash - 2)}77+${L(cash - 1)}77`, result: 15000 });
  expect(ws.getCell(mark + 4, cash - 1).value).toBe('Summe:');
  expect((ws.getCell(mark + 4, cash).value as { result: number }).result).toBe(15000);
});

test('the rest of the sheet is the same with and without deposits', async () => {
  const build = async (withDeposit: boolean) => {
    const db = freshDb();
    storeOpening(db, 'Bank', '2026-01', 100000); book(db, '2026-01-10', -20000);
    stand(db, 'Giro', '2026-03', 80000);
    if (withDeposit) addDeposit(db, 'Festgeld A', END);
    return (await load((await exportYear(db, { year: 2026, withBookings: true, language: 'de' })).data));
  };
  const withDeposit = await build(true);
  const without = await build(false);
  // Je Blatt bis oberhalb der Festgeld-Marke; ohne Kontostandkontrolle steht die Marke höher (Zeile 69)
  for (const ws of withDeposit.worksheets) {
    const other = without.getWorksheet(ws.name)!;
    const mark = rowOfText(ws, 'Festgeld:');
    const limit = mark > 0 ? mark - 1 : ws.rowCount;
    expect(cellsUpTo(ws, limit)).toEqual(cellsUpTo(other, limit));
  }
  expect(cellsUpTo(withDeposit.getWorksheet('Monatsübersicht')!, 1000))
    .toEqual(cellsUpTo(without.getWorksheet('Monatsübersicht')!, 1000));
});

// Mappe mit den übergebenen Hauptkategorien (ohne Standard-Kategorien), Bankstand und Festgeld A
const narrowCase = async (names: string[]) => {
  const db = freshDb(false);
  const ids = names.map((name) => createCategory(db, { name, parentId: null }).id);
  storeOpening(db, 'Bank', '2026-01', 100000); ids.forEach((id) => book(db, '2026-01-10', -100, id));
  stand(db, 'Giro', '2026-03', 80000);
  addDeposit(db, 'Festgeld A', END);
  const { data: file } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const ws = (await load(file)).getWorksheet('März 2026')!;
  return { file, ws, cash: 3 + names.length, mark: rowOfText(ws, 'Festgeld:') };
};

test('too few category columns fall back to name and balance', async () => {
  // Drei Kategoriespalten: schmal, also nur Name und Stand ohne Kopfzeile
  const { file, ws, cash, mark } = await narrowCase(['Essen', 'Wohnen', 'Hobby']);
  expect(mark).toBe(MARK);
  expect(ws.getRow(mark + 1).values).not.toContain('Zins');
  const row = mark + 1;
  expect(ws.getCell(row, cash - 2).value).toBe('Festgeld A');
  expect(ws.getCell(row, cash).value).toBe(15000);              // Zahl, keine Formel auf fremde Zellen
  expect(ws.getCell(mark + 3, cash - 1).value).toBe('Summe:');
  for (let c = 1; c < cash - 2; c++) expect(ws.getCell(row, c).fill?.type === 'pattern' && (ws.getCell(row, c).fill as { pattern?: string }).pattern === 'solid').toBe(false);
  const parsed = await parseWorkbook(file);
  expect(parsed.sheets[2]!.deposits).toMatchObject([{ name: 'Festgeld A', cents: 1_500_000 }]);
});

test.each([['Essen'], ['Essen', 'Wohnen']])('%s as the only categories: the export still reads the balance', async (...names) => {
  const { file, ws, cash, mark } = await narrowCase(names);
  expect(ws.getCell(mark + 1, cash).value).toBe(15000);
  const parsed = await parseWorkbook(file);
  expect(parsed.sheets[2]!.deposits).toMatchObject([{ name: 'Festgeld A', cents: 1_500_000 }]);
});

test('no table in the template and without deposits', async () => {
  const db = freshDb();
  storeOpening(db, 'Bank', '2026-01', 100000); book(db, '2026-01-10', -20000);
  addDeposit(db, 'Festgeld A', END);
  const { data: template } = await exportYear(db, { year: 2026, withBookings: false, language: 'de' });
  const plain = freshDb();
  storeOpening(plain, 'Bank', '2026-01', 100000); book(plain, '2026-01-10', -20000);
  const { data: withoutDeposits } = await exportYear(plain, { year: 2026, withBookings: true, language: 'de' });
  for (const file of [template, withoutDeposits]) expect(rowOfText((await load(file)).getWorksheet('März 2026')!, 'Festgeld:')).toBe(-1);
});

test('the preview shows dates and rates as text', async () => {
  // Vier Kategoriespalten, damit die Tabelle im Ausschnitt liegt
  const db = freshDb(false);
  const ids = ['Essen', 'Wohnen', 'Hobby', 'Reisen'].map((name) => createCategory(db, { name, parentId: null }).id);
  storeOpening(db, 'Bank', '2026-01', 100000); ids.forEach((id) => book(db, '2026-01-10', -100, id));
  stand(db, 'Giro', '2026-03', 80000);
  addDeposit(db, 'Festgeld A', END);
  const preview = await exportPreview(db, { year: 2026, withBookings: true, language: 'de' });
  const texts = preview.sheets.find((s) => s.name === 'März 2026')!.rows.flatMap((r) => r.cells.map((c) => c.text));
  expect(texts).toEqual(expect.arrayContaining(['2,80 %', '15.12.2026']));
});

test.each([[true], [false]])('a split deposit exports and reads back unchanged (rest kept: %s)', async (keepRest) => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  storeOpening(db, 'Bank', '2026-01', 100000); book(db, '2026-01-10', -20000);
  stand(db, 'Giro', '2026-03', 80000);
  addDeposit(db, 'Raisin', terms(3_000_000, 2750, '2025-12-15', 12, 'end'));
  const parts = [{ name: 'Bank A', terms: terms(1_000_000, 2750, '2025-12-15', 12, 'end') }, { name: 'Bank B', terms: terms(keepRest ? 1_500_000 : 2_000_000, 2750, '2025-12-15', 12, 'end') }];
  splitDeposit(db, h, 1, { month: '2026-03', parts, keepRest });
  const { data: file } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const parsed = await parseWorkbook(file);
  const sheet = { ...parsed.sheets[2]!, month: '2026-03' };
  expect(sheet.issues).toEqual([]);
  expect(sheet.deposits!.map((d) => d.name).sort()).toEqual(keepRest ? ['Bank A', 'Bank B', 'Raisin'] : ['Bank A', 'Bank B']);
  const rows = [...reconcileDeposits(db, [sheet], resolveDepositTargets(db, [sheet])).values()].flat();
  expect(rows.map((r) => [r.name, r.status]).sort()).toEqual(
    (keepRest ? ['Bank A', 'Bank B', 'Raisin'] : ['Bank A', 'Bank B']).map((name) => [name, 'unchanged']),
  );
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { expect, test } from 'vitest';
import { createBankAccount } from '../src/balances/bankAccounts';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { applyDepositOp, nextDepositId } from '../src/deposits/store';
import type { DepositTerms } from '../src/deposits/types';
import { buildYearModel, exportYear } from '../src/export';
import { createCategory } from '../src/ledger/categories';
import { seedDefaults } from '../src/ledger/defaults';
import { portfolioTable } from '../src/portfolio/monthTable';
import { applyPortfolioOp, nextPortfolioId, type MonthPrice, type PortfolioOp, type SecurityData, type TradeInput } from '../src/portfolio';
import { numbered, price, S, saves, security, trade } from './portfolio-helpers';

const sec = (id: number, more: Partial<SecurityData['security']> = {}): SecurityData['security'] =>
  ({ id, name: `Wert ${id}`, isin: null, symbol: null, excelCode: null, sortOrder: id, ...more });

const px = (month: string, euro: number): MonthPrice =>
  ({ month, value: { micro: euro * 1_000_000, expression: null }, date: null, source: 'manual', provider: null, excel: null });

const data = (security: SecurityData['security'], trades: ReturnType<typeof numbered>, prices: MonthPrice[] = []): SecurityData =>
  ({ security, trades, prices, marks: [] });

test('a new purchase with two buys in the month uses the average price as previous price', () => {
  const d = data(sec(1), numbered(trade('buy', '2026-03-05', 10, 500_00), trade('buy', '2026-03-20', 10, 700_00)), [px('2026-03', 55)]);
  expect(portfolioTable([d], '2026-03')).toEqual({
    purchaseCents: 0,
    rows: [{ name: 'Wert 1', code: null, quantity: 20 * S, previousMicro: 60_000_000, micro: 55_000_000, carried: false, sold: false }],
  });
});

test('the opening holding uses the price of its month and the opening value as purchase value', () => {
  const d = data(sec(1), numbered(trade('open', '2026-01-01', 10, null)), [px('2026-01', 50)]);
  // 10 Stück zu 50 € sind 500 € = 50 000 Cent.
  expect(portfolioTable([d], '2026-01')).toEqual({
    purchaseCents: 50_000,
    rows: [{ name: 'Wert 1', code: null, quantity: 10 * S, previousMicro: 50_000_000, micro: 50_000_000, carried: false, sold: false }],
  });
});

test('a full sale in two parts becomes a sold row with the sale price and the previous month value', () => {
  const d = data(
    sec(1),
    numbered(
      trade('buy', '2026-01-05', 10, 500_00),
      trade('sell', '2026-03-05', 4, 280_00),
      trade('sell', '2026-03-20', 6, 420_00),
    ),
    [px('2026-01', 50), px('2026-02', 60)],
  );
  // Vormonat: 10 Stück zu 60 € = 60 000 Cent. Verkauf: 700 € für 10 Stück = 70 €.
  expect(portfolioTable([d], '2026-03')).toEqual({
    purchaseCents: 60_000,
    rows: [{ name: 'Wert 1', code: null, quantity: 10 * S, previousMicro: 60_000_000, micro: 70_000_000, carried: false, sold: true }],
  });
});

test('a price from an earlier month is carried and marked as such', () => {
  const d = data(sec(1), numbered(trade('buy', '2026-01-05', 10, 500_00)), [px('2026-02', 60)]);
  const table = portfolioTable([d], '2026-03');
  expect(table?.rows).toEqual([{ name: 'Wert 1', code: null, quantity: 10 * S, previousMicro: 60_000_000, micro: 60_000_000, carried: true, sold: false }]);
  expect(table?.purchaseCents).toBe(60_000);
});

test('months before the first booking and after a full sale have no table', () => {
  const d = data(
    sec(1),
    numbered(trade('buy', '2026-01-05', 10, 500_00), trade('sell', '2026-02-05', 10, 600_00)),
    [px('2026-01', 50)],
  );
  expect(portfolioTable([d], '2025-12')).toBeNull();
  expect(portfolioTable([d], '2026-03')).toBeNull();
  expect(portfolioTable([d], '2026-02')?.rows.map((r) => r.sold)).toEqual([true]);
});

test('rows follow sortOrder, sold rows come last, the code falls back from excel code to ISIN to symbol', () => {
  const symbolOnly = data(sec(3, { symbol: 'AAA' }), numbered(trade('buy', '2026-01-05', 1, 10_00, { securityId: 3 })), [px('2026-01', 10)]);
  const soldOut = data(
    sec(1, { excelCode: 'WKN1', isin: 'DE0001' }),
    numbered(trade('buy', '2026-01-05', 1, 10_00, { securityId: 1 }), trade('sell', '2026-01-20', 1, 12_00, { securityId: 1 })),
  );
  const isinOnly = data(sec(2, { isin: 'DE0002' }), numbered(trade('buy', '2026-01-05', 1, 10_00, { securityId: 2 })), [px('2026-01', 10)]);
  const table = portfolioTable([symbolOnly, soldOut, isinOnly], '2026-01');
  expect(table?.rows.map((r) => [r.code, r.sold])).toEqual([
    ['DE0002', false],
    ['AAA', false],
    ['WKN1', true],
  ]);
});

test('a transfer out of the book is a sale row at its value, a transfer to an own depot changes nothing', () => {
  const sold = data(
    sec(1),
    numbered(trade('open', '2026-01-01', 10, null, { depotId: 1 }), trade('transfer', '2026-02-05', 10, null, { depotId: 1, toDepotId: null })),
    [px('2026-01', 30), px('2026-02', 30)],
  );
  expect(portfolioTable([sold], '2026-02')?.rows).toEqual([
    { name: 'Wert 1', code: null, quantity: 10 * S, previousMicro: 30_000_000, micro: 30_000_000, carried: false, sold: true },
  ]);
  const plain = data(sec(1), numbered(trade('open', '2026-01-01', 10, null, { depotId: 1 })), [px('2026-01', 30), px('2026-02', 30)]);
  const moved = data(
    sec(1),
    numbered(trade('open', '2026-01-01', 10, null, { depotId: 1 }), trade('transfer', '2026-02-05', 4, null, { depotId: 1, toDepotId: 2 })),
    [px('2026-01', 30), px('2026-02', 30)],
  );
  expect(portfolioTable([moved], '2026-02')).toEqual(portfolioTable([plain], '2026-02'));
});

// ---- Export: Depotblock in der Mappe ----

const freshDb = (seed = true): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-portfolio-export-')), 'b.db'), null);
  migrate(db);
  if (seed) seedDefaults(db);
  else {   // ohne Standard-Kategorien; Fremdschlüssel aus, es hängt nichts daran
    db.pragma('foreign_keys = OFF');
    db.prepare('DELETE FROM categories').run();
    db.pragma('foreign_keys = ON');
  }
  return db;
};

const add = (db: Db, ...ops: PortfolioOp[]): void => ops.forEach((op) => { if (op.type !== 'linkNewTrade') applyPortfolioOp(db, op); });
const buy = (db: Db, ...list: TradeInput[]): void => add(db, ...saves(db, ...list));

const load = async (db: Db, withBookings = true): Promise<ExcelJS.Workbook> => {
  const { data } = await exportYear(db, { year: 2026, withBookings, language: 'de' });
  const buffer: unknown = Buffer.from(data);
  return new ExcelJS.Workbook().xlsx.load(buffer as Parameters<ExcelJS.Xlsx['load']>[0]);
};

const rowOf = (ws: ExcelJS.Worksheet, text: string): number => {
  for (let r = 1; r <= ws.rowCount; r++) {
    for (let c = 1; c <= ws.columnCount; c++) {
      if (ws.getCell(r, c).value === text) return r;
    }
  }
  return -1;
};

const formulaOf = (cell: ExcelJS.Cell): string | undefined => (cell.value as { formula?: string } | null)?.formula;
const resultOf = (cell: ExcelJS.Cell): unknown => (cell.value as { result?: unknown } | null)?.result ?? cell.value;

const DEPOSIT: DepositTerms = { principalCents: 1_500_000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' };

test('the purchase value of February refers to the January sheet', async () => {
  const db = freshDb();
  add(db, security(1, 'Wert 1'));
  buy(db, trade('open', '2026-01-01', 10, null));
  add(db, price(1, '2026-01', 50), price(1, '2026-02', 60));
  const wb = await load(db);
  const feb = wb.getWorksheet('Februar 2026')!;
  const cell = feb.getCell(rowOf(feb, 'Kaufwert'), 10);
  expect(formulaOf(cell)).toMatch(/^'Januar 2026'!I\d+$/);
  // Der Depotwert des Januars: 10 Stück zu 50 € = 500 €
  expect(resultOf(cell)).toBe(500);
});

test('January takes the December value of the previous year as a plain number', async () => {
  const db = freshDb();
  add(db, security(1, 'Wert 1'));
  buy(db, trade('buy', '2025-06-05', 10, 500_00));
  add(db, price(1, '2025-12', 60), price(1, '2026-01', 65));
  const jan = (await load(db)).getWorksheet('Januar 2026')!;
  const cell = jan.getCell(rowOf(jan, 'Kaufwert'), 10);
  expect(formulaOf(cell)).toBeUndefined();
  expect(cell.value).toBe(600);
});

test('a carried price is marked yellow, a fresh price is not', async () => {
  const db = freshDb();
  add(db, security(1, 'Wert 1'));
  buy(db, trade('buy', '2026-01-05', 10, 500_00));
  add(db, price(1, '2026-01', 50), price(1, '2026-03', 55));
  const wb = await load(db);
  const jan = wb.getWorksheet('Januar 2026')!;
  const feb = wb.getWorksheet('Februar 2026')!;
  expect(jan.getCell(rowOf(jan, 'Wert 1'), 6).fill).not.toMatchObject({ fgColor: { argb: 'FFFFFF00' } });
  expect(feb.getCell(rowOf(feb, 'Wert 1'), 6).fill).toMatchObject({ fgColor: { argb: 'FFFFFF00' } });
});

test('a sale without holding leaves the value as the plain number 0 without formula', async () => {
  const db = freshDb();
  add(db, security(1, 'Wert 1'));
  buy(db, trade('buy', '2026-01-05', 10, 500_00), trade('sell', '2026-02-10', 10, 700_00));
  add(db, price(1, '2026-01', 50));
  const feb = (await load(db)).getWorksheet('Februar 2026')!;
  const cell = feb.getCell(rowOf(feb, 'Wert 1'), 9);
  expect(cell.value).toBe(0);
  expect(formulaOf(cell)).toBeUndefined();
});

test('no block in a template and none after the last month with data', async () => {
  const db = freshDb();
  add(db, security(1, 'Wert 1'));
  buy(db, trade('buy', '2026-01-05', 10, 500_00));
  add(db, price(1, '2026-02', 60));
  const wb = await load(db);
  expect(rowOf(wb.getWorksheet('Februar 2026')!, 'Depot / Wallet')).toBeGreaterThan(0);
  expect(rowOf(wb.getWorksheet('März 2026')!, 'Depot / Wallet')).toBe(-1);
  const template = await load(db, false);
  expect(template.worksheets.some((ws) => rowOf(ws, 'Depot / Wallet') > 0)).toBe(false);
});

// Kontrollzeile im Januar 2026: 60 Monatszeilen, Bilanz darunter, Kontrolle vier Zeilen tiefer (wie im Export)
const JAN_CHECK_ROW = 4 + 60 + 1 + 4;

test('with the standard categories and a full deposit the depot starts beside the balance check', async () => {
  const db = freshDb();
  add(db, security(1, 'Wert 1'));
  buy(db, trade('buy', '2026-01-05', 10, 500_00));
  add(db, price(1, '2026-01', 50));
  applyDepositOp(db, { type: 'saveDeposit', depositId: nextDepositId(db), name: 'A', terms: DEPOSIT, closedOn: null });
  const bank = createBankAccount(db, { name: 'Bank' });
  db.prepare('INSERT INTO balance_checks (bank_account_id, month, amount_cents, expression, source) VALUES (?, ?, ?, ?, ?)')
    .run(bank.id, '2026-01', 100_000, null, 'manual');
  const cash = 3 + buildYearModel(db, { year: 2026, withBookings: true, language: 'de' }).columns.length;
  expect(cash - 6).toBeGreaterThanOrEqual(12);
  const jan = (await load(db)).getWorksheet('Januar 2026')!;
  expect(rowOf(jan, 'Depot / Wallet')).toBe(JAN_CHECK_ROW);
  expect(jan.getCell(JAN_CHECK_ROW, cash - 2).value).toBe('Kontostandkontrolle:');
  expect(rowOf(jan, 'Festgeld:')).toBeGreaterThan(JAN_CHECK_ROW);
});

test('with three categories the depot goes below the balance and the deposit table', async () => {
  const db = freshDb(false);
  for (const name of ['Eins', 'Zwei', 'Drei']) createCategory(db, { name, parentId: null });
  add(db, security(1, 'Wert 1'));
  buy(db, trade('buy', '2026-01-05', 10, 500_00));
  add(db, price(1, '2026-01', 50));
  applyDepositOp(db, { type: 'saveDeposit', depositId: nextDepositId(db), name: 'A', terms: DEPOSIT, closedOn: null });
  const bank = createBankAccount(db, { name: 'Bank' });
  db.prepare('INSERT INTO balance_checks (bank_account_id, month, amount_cents, expression, source) VALUES (?, ?, ?, ?, ?)')
    .run(bank.id, '2026-01', 100_000, null, 'manual');
  const jan = (await load(db)).getWorksheet('Januar 2026')!;
  const depotRow = rowOf(jan, 'Depot / Wallet');
  expect(depotRow).toBeGreaterThan(rowOf(jan, 'Festgeld:'));
  expect(rowOf(jan, 'Kontostandkontrolle:')).toBe(JAN_CHECK_ROW);
});

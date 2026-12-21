import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { balanceMonths, openingAccountId, pendingCorrections } from '../src/balances/chain';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount } from '../src/ledger/accounts';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-chain-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

let excelNr = 0;

const total = (db: Db, month: string, cents: number, account: number) => {
  db.prepare('INSERT INTO opening_totals (month, amount_cents, account_id) VALUES (?, ?, ?)').run(month, cents, account);
};

const split = (db: Db, month: string, amounts: Record<number, number>) => {
  for (const [account, cents] of Object.entries(amounts)) {
    db.prepare('INSERT INTO opening_split (account_id, month, amount_cents) VALUES (?, ?, ?)').run(Number(account), month, cents);
  }
};

const book = (
  db: Db, date: string, account: number, cents: number,
  options: { correction?: boolean; imported?: boolean } = {},
) => {
  const id = Number(db.prepare(
    'INSERT INTO transactions (date, account_id, text, is_correction) VALUES (?, ?, ?, ?)',
  ).run(date, account, 'Test', options.correction ? 1 : 0).lastInsertRowid);
  db.prepare('INSERT INTO transaction_lines (transaction_id, position, amount_cents) VALUES (?, 0, ?)').run(id, cents);
  if (options.imported) {
    excelNr += 1;
    db.prepare(`INSERT INTO import_sources (transaction_id, file_name, sheet_name, month, excel_nr, last_imported, imported_at)
      VALUES (?, 'k.xlsx', 'Tabelle', ?, ?, '2026-01-01', '2026-01-01')`).run(id, date.slice(0, 7), excelNr);
  }
  return id;
};

const at = (rows: ReturnType<typeof balanceMonths>, month: string) => rows.find((r) => r.month === month)!;

test('adds the bookings of a month to its opening', () => {
  const db = freshDb();
  total(db, '2026-06', 6795400, 1);
  book(db, '2026-06-15', 1, 62098);
  const june = at(balanceMonths(db, '2026-06', '2026-06'), '2026-06');
  expect(june.end.get(1)).toBe(6857498);
  expect(june.baseline).toBe(true);
});

test('a missing June booking stays visible although July has its own Excel opening', () => {
  const db = freshDb();
  total(db, '2026-06', 100000, 1);
  total(db, '2026-07', 90000, 1);
  const rows = balanceMonths(db, '2026-06', '2026-07');
  expect(at(rows, '2026-06').end.get(1)).toBe(100000);
  const july = at(rows, '2026-07');
  expect(july.start.get(1)).toBe(90000);
  expect(july.jumpCents).toBe(-10000);
  expect(july.baseline).toBe(false);
});

test('a re-imported total does not touch the split', () => {
  const db = freshDb();
  const broker = createAccount(db, 'Broker').id;
  total(db, '2026-06', 100000, 1);
  split(db, '2026-06', { 1: 60000, [broker]: 40000 });
  const before = at(balanceMonths(db, '2026-06', '2026-06'), '2026-06');
  expect(before.start.get(1)).toBe(60000);
  expect(before.start.get(broker)).toBe(40000);
  expect(sumOfStart(before)).toBe(100000);

  db.prepare('UPDATE opening_totals SET amount_cents = 101000 WHERE month = ?').run('2026-06');
  const after = at(balanceMonths(db, '2026-06', '2026-06'), '2026-06');
  expect(after.start.get(1)).toBe(61000);
  expect(after.start.get(broker)).toBe(40000);
  expect(after.jumpCents).toBe(1000);
  expect(after.baseline).toBe(false);
});

test('the split is carried through later Excel openings', () => {
  const db = freshDb();
  const broker = createAccount(db, 'Broker').id;
  total(db, '2026-06', 100000, 1);
  split(db, '2026-06', { 1: 60000, [broker]: 40000 });
  book(db, '2026-06-20', broker, 5000);
  total(db, '2026-07', 107500, 1);
  const rows = balanceMonths(db, '2026-06', '2026-07');
  expect(sumOfStart(at(rows, '2026-06'))).toBe(100000);
  expect(sumOfEnd(at(rows, '2026-06'))).toBe(105000);
  const july = at(rows, '2026-07');
  expect(july.start.get(broker)).toBe(45000);
  expect(july.start.get(1)).toBe(62500);
  expect(july.jumpCents).toBe(2500);
  expect(july.jumpAccountId).toBe(1);
});

test('an open correction is carried over the Excel opening, an imported one is not', () => {
  const open = freshDb();
  total(open, '2026-06', 100000, 1);
  book(open, '2026-06-30', 1, -1832, { correction: true });
  total(open, '2026-07', 100000, 1);
  const openRows = balanceMonths(open, '2026-06', '2026-07');
  expect(at(openRows, '2026-07').start.get(1)).toBe(98168);
  expect(at(openRows, '2026-07').jumpCents).toBe(0);

  const imported = freshDb();
  total(imported, '2026-06', 100000, 1);
  book(imported, '2026-06-30', 1, -1832, { correction: true, imported: true });
  total(imported, '2026-07', 98168, 1);
  const importedRows = balanceMonths(imported, '2026-06', '2026-07');
  expect(at(importedRows, '2026-07').start.get(1)).toBe(98168);
  expect(at(importedRows, '2026-07').jumpCents).toBe(0);
});

test('months without bookings carry the balance across the year', () => {
  const db = freshDb();
  total(db, '2026-11', 5000, 1);
  const rows = balanceMonths(db, '2026-11', '2027-02');
  expect(rows.map((r) => r.month)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  const feb = at(rows, '2027-02');
  expect(feb.start.get(1)).toBe(5000);
  expect(feb.end.get(1)).toBe(5000);
});

test('without any opening the balance is the sum of the bookings', () => {
  const db = freshDb();
  book(db, '2026-03-02', 1, -1000);
  book(db, '2026-03-09', 1, 400);
  book(db, '2026-04-01', 1, -100);
  const rows = balanceMonths(db, '2026-03', '2026-04');
  expect(at(rows, '2026-03').end.get(1)).toBe(-600);
  expect(at(rows, '2026-04').end.get(1)).toBe(-700);
  expect(at(rows, '2026-03').baseline).toBe(false);
  expect(at(rows, '2026-03').jumpAccountId).toBeNull();
});

test('a changed old booking moves all later months', () => {
  const db = freshDb();
  total(db, '2026-01', 0, 1);
  const old = book(db, '2026-01-10', 1, 1000);
  const rows = () => balanceMonths(db, '2026-01', '2026-04');
  expect(at(rows(), '2026-04').end.get(1)).toBe(1000);
  db.prepare('UPDATE transaction_lines SET amount_cents = 2000 WHERE transaction_id = ?').run(old);
  expect(at(rows(), '2026-02').start.get(1)).toBe(2000);
  expect(at(rows(), '2026-04').end.get(1)).toBe(2000);
});

test('pending corrections list only unimported corrections by date', () => {
  const db = freshDb();
  const late = book(db, '2026-06-30', 1, -10, { correction: true });
  const early = book(db, '2026-05-02', 1, -20, { correction: true });
  book(db, '2026-05-03', 1, -30, { correction: true, imported: true });
  book(db, '2026-05-04', 1, -40);
  expect(pendingCorrections(db).map((c) => [c.transactionId, c.cents])).toEqual([[early, -20], [late, -10]]);
});

test('the opening account is the latest total up to the month, then the smallest split account', () => {
  const db = freshDb();
  expect(openingAccountId(db, '2026-06')).toBeNull();
  const broker = createAccount(db, 'Broker').id;
  split(db, '2026-01', { [broker]: 1, 1: 2 });
  expect(openingAccountId(db, '2026-06')).toBe(1);
  total(db, '2026-03', 100, broker);
  total(db, '2026-05', 100, 1);
  expect(openingAccountId(db, '2026-04')).toBe(broker);
  expect(openingAccountId(db, '2026-06')).toBe(1);
});

const sumOfStart = (row: { start: Map<number, number> }) => [...row.start.values()].reduce((s, v) => s + v, 0);
const sumOfEnd = (row: { end: Map<number, number> }) => [...row.end.values()].reduce((s, v) => s + v, 0);

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { buildYearModel, exportYears } from '../src/export';
import { createAccount, listAccounts } from '../src/ledger/accounts';
import { listCategories } from '../src/ledger/categories';
import { seedDefaults } from '../src/ledger/defaults';
import { createTransaction } from '../src/ledger/transactions';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-model-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const accountId = (db: Db, name: string): number => {
  const found = listAccounts(db).find((a) => a.name === name);
  return found ? found.id : createAccount(db, name).id;
};

// Excel-Summe der Anfangskapitalien eines Monats auf einem Konto (Konto wird bei Bedarf angelegt)
const storeOpening = (db: Db, account: string, month: string, cents: number): void => {
  db.prepare('INSERT OR REPLACE INTO opening_totals (month, amount_cents, account_id) VALUES (?, ?, ?)')
    .run(month, cents, accountId(db, account));
};

// Buchung mit einer Teilzeile auf „Lebensmittel“ (keine Warnungen), Konto „Bank“
const book = (db: Db, date: string, cents: number): void => {
  const lebensmittel = listCategories(db).flatMap((t) => t.children).find((c) => c.name === 'Lebensmittel')!;
  createTransaction(db, {
    date, accountId: accountId(db, 'Bank'), text: 'Test',
    lines: [{ categoryId: lebensmittel.id, amountCents: cents }],
  });
};

// Korrektur ohne Excel-Import: wird bei der Fortrechnung als offene Änderung vor dem Monat berücksichtigt
const createCorrection = (db: Db, date: string, cents: number): void => {
  const id = Number(db.prepare('INSERT INTO transactions (date, account_id, text, is_correction) VALUES (?, ?, ?, 1)')
    .run(date, accountId(db, 'Bank'), 'Korrektur').lastInsertRowid);
  db.prepare('INSERT INTO transaction_lines (transaction_id, position, amount_cents) VALUES (?, 0, ?)').run(id, cents);
};

test('start values chain through the year; an Excel total that differs becomes a jump', () => {
  const db = freshDb();
  storeOpening(db, 'Bank', '2026-01', 100000);
  book(db, '2026-01-10', -20000); book(db, '2026-03-05', 5000);
  storeOpening(db, 'Bank', '2026-04', 90000);             // Kette sagt 85000, Sprung 5000
  const m = buildYearModel(db, { year: 2026, withBookings: true, language: 'de' });
  expect(m.months.map((x) => x.startCents).slice(0, 5)).toEqual([100000, 80000, 80000, 90000, 90000]);
  expect(m.months.map((x) => x.jumpCents).slice(0, 5)).toEqual([0, 0, 0, 5000, 0]);
  expect(m.months[3]!.storedStartCents).toBeNull();
  expect(m.months[0]!.storedStartCents).toBeNull();
  expect(m.months[0]!.openingAccount).toBe('Bank');
  expect(m.warnings).toEqual([]);
});

test('next year template starts at the end of the last stored month plus later bookings', () => {
  const db = freshDb();
  storeOpening(db, 'Bank', '2026-06', 50000); book(db, '2026-11-02', -1000);
  const m = buildYearModel(db, { year: 2027, withBookings: false, language: 'de' });
  expect(m.months[0]!.startCents).toBe(49000);
  expect(m.months.every((x) => x.rows.length === 0 && x.rowCount === 60)).toBe(true);
  expect(m.columns.some((c) => c.categoryId === null)).toBe(false);
});

test('no opening balance at all is a warning, the chain starts from the bookings before', () => {
  const db = freshDb();
  book(db, '2025-12-31', 3000);
  const m = buildYearModel(db, { year: 2026, withBookings: true, language: 'de' });
  expect(m.months[0]!.startCents).toBe(3000);
  expect(m.warnings).toContainEqual({ code: 'no_opening_balance', month: null, count: 1 });
});

test('an open correction leaves the stored Excel opening visible', () => {
  const db = freshDb();
  storeOpening(db, 'Bank', '2026-01', 100000);
  createCorrection(db, '2026-01-31', -1832);
  storeOpening(db, 'Bank', '2026-02', 100000);
  const m = buildYearModel(db, { year: 2026, withBookings: true, language: 'de' });
  expect(m.months[1]!.startCents).toBe(98168);
  expect(m.months[1]!.storedStartCents).toBe(100000);
  expect(m.months[1]!.jumpCents).toBe(0);
});

test('the export reads only', () => {
  const db = freshDb(); book(db, '2026-01-10', -20000);
  const before = db.prepare('SELECT total_changes() AS n').get();
  buildYearModel(db, { year: 2026, withBookings: true, language: 'de' });
  expect(db.prepare('SELECT total_changes() AS n').get()).toEqual(before);
});

test('years', () => {
  const db = freshDb(); book(db, '2024-05-01', 1);
  expect(exportYears(db, '2026-12-19')).toEqual([2024, 2026, 2027]);
});

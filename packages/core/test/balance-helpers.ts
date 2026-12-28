import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';

export const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-report-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

export const total = (db: Db, month: string, cents: number, account: number) => {
  db.prepare('INSERT INTO opening_totals (month, amount_cents, account_id) VALUES (?, ?, ?)').run(month, cents, account);
};

export const book = (db: Db, date: string, account: number, cents: number) => {
  const id = Number(db.prepare(
    'INSERT INTO transactions (date, account_id, text, is_correction) VALUES (?, ?, ?, 0)',
  ).run(date, account, 'Test').lastInsertRowid);
  db.prepare('INSERT INTO transaction_lines (transaction_id, position, amount_cents) VALUES (?, 0, ?)').run(id, cents);
};

export const stand = (db: Db, bankAccountId: number, month: string, cents: number) => {
  db.prepare(
    `INSERT OR REPLACE INTO balance_checks (bank_account_id, month, amount_cents, expression, source, excel_cents, excel_expression)
     VALUES (?, ?, ?, NULL, 'manual', NULL, NULL)`,
  ).run(bankAccountId, month, cents);
};

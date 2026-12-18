import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { LATEST_SCHEMA_VERSION, getSchemaVersion, migrate, needsMigration } from '../src/db/migrations';
import { BookTooNewError } from '../src/errors';
import { INIT_SQL } from '../src/db/schema/001-init';

let db: Db;
beforeEach(() => {
  db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-mig-')), 'm.mosaix'), null);
});
const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[]).map((r) => r.name);

test('migrates a fresh database to the latest version', () => {
  expect(getSchemaVersion(db)).toBe(0);
  expect(needsMigration(db)).toBe(true);
  expect(migrate(db)).toEqual({ from: 0, to: LATEST_SCHEMA_VERSION });
  expect(LATEST_SCHEMA_VERSION).toBe(3);
  expect(tables()).toEqual(['accounts', 'categories', 'category_mappings', 'import_files', 'import_sources', 'import_tombstones',
    'meta', 'opening_balances', 'transaction_lines', 'transactions']);
  expect(migrate(db)).toEqual({ from: 3, to: 3 });
  expect(needsMigration(db)).toBe(false);
});

test('enforces kinds, dates and foreign keys', () => {
  migrate(db);
  expect(() => db.prepare("INSERT INTO categories (name, kind) VALUES ('X', 'foo')").run()).toThrow(/CHECK/);
  db.prepare("INSERT INTO categories (name, kind) VALUES ('Wohnen', 'expense')").run();
  expect(() => db.prepare("INSERT INTO categories (name, kind) VALUES ('wohnen', 'expense')").run()).toThrow(/UNIQUE/);
  db.prepare("INSERT INTO accounts (name) VALUES ('Giro')").run();
  expect(() => db.prepare("INSERT INTO transactions (date, account_id) VALUES ('2026-6-1', 1)").run()).toThrow(/CHECK/);
  db.prepare("INSERT INTO transactions (date, account_id, text) VALUES ('2026-06-01', 1, 'REWE')").run();
  db.prepare('INSERT INTO transaction_lines (transaction_id, category_id, amount_cents) VALUES (1, 1, -3283)').run();
  expect(() => db.prepare('DELETE FROM accounts WHERE id = 1').run()).toThrow(/FOREIGN KEY/);
  db.prepare('DELETE FROM transactions WHERE id = 1').run();
  expect(db.prepare('SELECT count(*) AS n FROM transaction_lines').get()).toEqual({ n: 0 });
});

test('refuses a database from a newer app version', () => {
  migrate(db);
  db.prepare("UPDATE meta SET value = '99' WHERE key = 'schema_version'").run();
  expect(() => migrate(db)).toThrow(BookTooNewError);
});

test('a version 1 book without accounts or categories gets the defaults on migration', () => {
  db.exec(INIT_SQL);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '1')").run();
  expect(migrate(db)).toEqual({ from: 1, to: LATEST_SCHEMA_VERSION });
  expect(db.prepare('SELECT count(*) AS n FROM accounts').get()).toEqual({ n: 1 });
  expect(db.prepare('SELECT count(*) AS n FROM categories').get()).toEqual({ n: 30 });
});

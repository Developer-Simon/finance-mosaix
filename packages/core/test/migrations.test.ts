import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { LATEST_SCHEMA_VERSION, getSchemaVersion, migrate, needsMigration } from '../src/db/migrations';
import { BookTooNewError } from '../src/errors';
import { INIT_SQL } from '../src/db/schema/001-init';
import { SPLIT_TOTAL_SQL } from '../src/db/schema/002-split-total';
import { IMPORT_SQL } from '../src/db/schema/003-import';
import { BALANCES_SQL } from '../src/db/schema/004-balances';
import { STATEMENTS_SQL } from '../src/db/schema/005-statements';
import { ACCOUNT_ALIASES_SQL } from '../src/db/schema/006-account-aliases';
import { SUGGESTION_RULES_SQL } from '../src/db/schema/007-suggestion-rules';
import { COMBINED_SOURCES_SQL } from '../src/db/schema/008-combined-sources';
import { MIGRATIONS } from '../src/db/migrations';
import { depositReport } from '../src/deposits/report';
import { getDeposit } from '../src/deposits/store';

let db: Db;
beforeEach(() => {
  db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-mig-')), 'm.mosaix'), null);
});
const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[]).map((r) => r.name);

test('migrates a fresh database to the latest version', () => {
  expect(getSchemaVersion(db)).toBe(0);
  expect(needsMigration(db)).toBe(true);
  expect(migrate(db)).toEqual({ from: 0, to: LATEST_SCHEMA_VERSION });
  expect(LATEST_SCHEMA_VERSION).toBe(19);
  expect(tables()).toEqual(['account_aliases', 'accounts', 'balance_checks', 'bank_account_aliases', 'bank_accounts', 'bank_rate_changes', 'categories', 'category_mappings',
    'deposit_aliases', 'deposit_links', 'deposit_stands', 'deposit_sum_stands', 'deposits', 'depot_numbers', 'depot_quantity_marks', 'depots', 'import_files', 'import_sources', 'import_tombstones', 'interest_marks', 'meta', 'opening_split', 'opening_totals', 'securities', 'security_aliases', 'security_excel_marks', 'security_prices','skipped_documents', 'statement_sources', 'statements', 'suggestion_rules', 'trade_sources', 'trades', 'transaction_lines', 'transactions']);
  expect(migrate(db)).toEqual({ from: LATEST_SCHEMA_VERSION, to: LATEST_SCHEMA_VERSION });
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

function versionThreeBook(): void {
  db.exec(INIT_SQL + SPLIT_TOTAL_SQL + IMPORT_SQL);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '3')").run();
  db.prepare("INSERT INTO accounts (id, name) VALUES (1, 'Haushalt'), (2, 'Giro')").run();
}

test('one opening per month becomes a total without a split', () => {
  versionThreeBook();
  db.prepare("INSERT INTO opening_balances (account_id, month, amount_cents) VALUES (1, '2026-06', 6795400)").run();
  expect(migrate(db)).toEqual({ from: 3, to: LATEST_SCHEMA_VERSION });
  expect(db.prepare('SELECT month, amount_cents, account_id FROM opening_totals').all())
    .toEqual([{ month: '2026-06', amount_cents: 6795400, account_id: 1 }]);
  expect(db.prepare('SELECT * FROM opening_split').all()).toEqual([]);
});

test('several accounts in the earliest month become the split', () => {
  versionThreeBook();
  db.prepare(`INSERT INTO opening_balances (account_id, month, amount_cents) VALUES
    (1, '2026-01', 100000), (2, '2026-01', 50000), (1, '2026-04', 123456)`).run();
  expect(migrate(db)).toEqual({ from: 3, to: LATEST_SCHEMA_VERSION });
  expect(db.prepare('SELECT month, amount_cents, account_id FROM opening_totals ORDER BY month').all()).toEqual([
    { month: '2026-01', amount_cents: 150000, account_id: 1 },
    { month: '2026-04', amount_cents: 123456, account_id: 1 },
  ]);
  expect(db.prepare('SELECT account_id, month, amount_cents FROM opening_split ORDER BY account_id').all()).toEqual([
    { account_id: 1, month: '2026-01', amount_cents: 100000 },
    { account_id: 2, month: '2026-01', amount_cents: 50000 },
  ]);
});

test('migration 6 adds account aliases and keeps accounts', () => {
  db.exec(INIT_SQL + SPLIT_TOTAL_SQL + IMPORT_SQL + BALANCES_SQL + STATEMENTS_SQL);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '5')").run();
  db.prepare("INSERT INTO accounts (id, name) VALUES (1, 'Haushalt'), (2, 'Giro')").run();
  db.prepare("INSERT INTO bank_accounts (id, name, kind, account_id) VALUES (1, 'Girokonto', 'giro', 2)").run();
  expect(migrate(db)).toEqual({ from: 5, to: LATEST_SCHEMA_VERSION });
  expect(db.prepare('SELECT id, name, archived FROM accounts ORDER BY id').all()).toEqual([
    { id: 1, name: 'Haushalt', archived: 0 },
    { id: 2, name: 'Giro', archived: 0 },
  ]);
  expect(db.prepare('SELECT id, name, account_id FROM bank_accounts').all()).toEqual([{ id: 1, name: 'Girokonto', account_id: 2 }]);
  expect(db.prepare('SELECT * FROM account_aliases').all()).toEqual([]);
});

test('migration 5 keeps balance checks', () => {
  db.exec(INIT_SQL + SPLIT_TOTAL_SQL + IMPORT_SQL + BALANCES_SQL);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '4')").run();
  db.prepare("INSERT INTO bank_accounts (id, name, kind) VALUES (1, 'Giro', 'giro'), (2, 'Sparkonto', 'savings')").run();
  db.prepare(`INSERT INTO balance_checks (bank_account_id, month, amount_cents, expression, source, excel_cents, excel_expression) VALUES
    (1, '2026-05', 123456, '1234,56+0', 'manual', NULL, NULL),
    (2, '2026-05', NULL, NULL, 'excel', 50000, '500,00')`).run();
  expect(migrate(db)).toEqual({ from: 4, to: LATEST_SCHEMA_VERSION });
  expect(db.prepare('SELECT bank_account_id, month, amount_cents, expression, source, excel_cents, excel_expression, statement_cents, statement_decided_cents FROM balance_checks ORDER BY bank_account_id').all()).toEqual([
    { bank_account_id: 1, month: '2026-05', amount_cents: 123456, expression: '1234,56+0', source: 'manual', excel_cents: null, excel_expression: null, statement_cents: null, statement_decided_cents: null },
    { bank_account_id: 2, month: '2026-05', amount_cents: null, expression: null, source: 'excel', excel_cents: 50000, excel_expression: '500,00', statement_cents: null, statement_decided_cents: null },
  ]);
  db.prepare("INSERT INTO balance_checks (bank_account_id, month, source, statement_cents) VALUES (1, '2026-06', 'statement', 99900)").run();
  expect(() => db.prepare("INSERT INTO balance_checks (bank_account_id, month, source) VALUES (2, '2026-06', 'foo')").run()).toThrow(/CHECK/);
});

test('version 8 keeps statement lines and allows several per booking', () => {
  db.exec(INIT_SQL + SPLIT_TOTAL_SQL + IMPORT_SQL + BALANCES_SQL + STATEMENTS_SQL + ACCOUNT_ALIASES_SQL + SUGGESTION_RULES_SQL);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '7')").run();
  db.prepare("INSERT INTO accounts (id, name) VALUES (1, 'Giro')").run();
  db.prepare("INSERT INTO bank_accounts (id, name, kind, account_id) VALUES (1, 'Girokonto', 'giro', 1)").run();
  db.prepare("INSERT INTO transactions (id, date, account_id, text) VALUES (1, '2026-06-01', 1, 'Miete')").run();
  db.prepare('INSERT INTO transaction_lines (id, transaction_id, category_id, amount_cents) VALUES (1, 1, NULL, -100)').run();
  db.prepare("INSERT INTO statements (id, bank_account_id, period_from, period_to, opening_cents, closing_cents, imported_at) VALUES (1, 1, '2026-06-01', '2026-06-30', 0, 0, '2026-06-30')").run();
  db.prepare(`INSERT INTO statement_sources (id, statement_id, bank_account_id, position, booking_date, value_date, amount_cents,
    operation, purpose, raw_text, fingerprint, occurrence, transaction_id) VALUES (1, 1, 1, 1, '2026-06-05', '2026-06-05', -100,
    'Lastschrift', 'Miete', 'Miete', 'f1', 1, 1)`).run();
  expect(migrate(db)).toEqual({ from: 7, to: LATEST_SCHEMA_VERSION });
  expect(db.prepare('SELECT transaction_id, line_id FROM statement_sources').all()).toEqual([{ transaction_id: 1, line_id: null }]);
  // Zweiter Umsatz zur selben Buchung, Teilzeile 1 (line_id 1).
  db.prepare(`INSERT INTO statement_sources (id, statement_id, bank_account_id, position, booking_date, value_date, amount_cents,
    operation, purpose, raw_text, fingerprint, occurrence, transaction_id, line_id) VALUES (2, 1, 1, 2, '2026-06-06', '2026-06-06', -50,
    'Lastschrift', 'Steuer', 'Steuer', 'f2', 1, 1, 1)`).run();
  expect(db.prepare('SELECT COUNT(*) AS n FROM statement_sources WHERE transaction_id = 1').get()).toEqual({ n: 2 });
});

test('the suggestion migration keeps bookings and adds an empty table', () => {
  db.exec(INIT_SQL + SPLIT_TOTAL_SQL + IMPORT_SQL + BALANCES_SQL + STATEMENTS_SQL + ACCOUNT_ALIASES_SQL);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '6')").run();
  db.prepare("INSERT INTO accounts (id, name) VALUES (1, 'Giro')").run();
  db.prepare("INSERT INTO transactions (id, date, account_id, text) VALUES (1, '2026-06-01', 1, 'REWE')").run();
  expect(migrate(db)).toEqual({ from: 6, to: LATEST_SCHEMA_VERSION });
  expect(db.prepare('SELECT id, text FROM transactions').all()).toEqual([{ id: 1, text: 'REWE' }]);
  expect(db.prepare('SELECT count(*) AS n FROM suggestion_rules').get()).toEqual({ n: 0 });
});

test('the deposit migration adds empty tables and keeps bank accounts', () => {
  db.exec(INIT_SQL + SPLIT_TOTAL_SQL + IMPORT_SQL + BALANCES_SQL + STATEMENTS_SQL + ACCOUNT_ALIASES_SQL + SUGGESTION_RULES_SQL + COMBINED_SOURCES_SQL);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '8')").run();
  db.prepare("INSERT INTO bank_accounts (id, name, kind) VALUES (1, 'Tagesgeld', 'savings')").run();
  expect(migrate(db)).toEqual({ from: 8, to: LATEST_SCHEMA_VERSION });
  expect(db.prepare('SELECT name, rate_milli FROM bank_accounts').all()).toEqual([{ name: 'Tagesgeld', rate_milli: null }]);
  for (const table of ['deposits', 'deposit_stands', 'deposit_links', 'deposit_aliases']) {
    expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
  }
  // Vertragsdaten nur vollständig oder gar nicht
  expect(() => db.prepare("INSERT INTO deposits (id, name, principal_cents) VALUES (1, 'A', 100)").run()).toThrow(/CHECK/);
});

test('the split migration keeps shares, aliases and sum stands of a version 11 book', () => {
  db.exec(MIGRATIONS.filter((m) => m.version <= 11).map((m) => m.sql).join('\n'));
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '11')").run();
  db.prepare("INSERT INTO accounts (id, name) VALUES (1, 'Giro')").run();
  db.prepare("INSERT INTO transactions (id, date, account_id, text) VALUES (1, '2026-01-10', 1, 'Raisin')").run();
  db.prepare('INSERT INTO transaction_lines (transaction_id, category_id, amount_cents) VALUES (1, NULL, -100000)').run();
  db.prepare(`INSERT INTO deposits (id, name, principal_cents, rate_milli, start_date, term_months, interest_mode, closed_on, sort_order)
    VALUES (1, 'Raisin', 100000, 2750, '2026-01-01', 12, 'end', NULL, 1)`).run();
  db.prepare("INSERT INTO deposit_stands (deposit_id, month, amount_cents, source) VALUES (1, '2026-01', 100000, 'manual')").run();
  db.prepare("INSERT INTO deposit_aliases (source_name, deposit_id) VALUES ('Raisin alt', 1)").run();
  db.prepare("INSERT INTO deposit_links (transaction_id, deposit_id, role) VALUES (1, 1, 'open')").run();

  expect(migrate(db)).toEqual({ from: 11, to: LATEST_SCHEMA_VERSION });
  expect(db.prepare('SELECT source_name, deposit_id FROM deposit_aliases').all()).toEqual([{ source_name: 'Raisin alt', deposit_id: 1 }]);
  expect(db.prepare('SELECT transaction_id, deposit_id, role, amount_cents FROM deposit_links').all())
    .toEqual([{ transaction_id: 1, deposit_id: 1, role: 'open', amount_cents: null }]);
  const report = depositReport(db, '2026-01', '2026-01-31');
  expect(report.deposits.map((d) => [d.deposit.name, d.stand.cents])).toEqual([['Raisin', 100000]]);
});

test('the contract reference migration keeps deposits and leaves the reference empty', () => {
  db.exec(MIGRATIONS.filter((m) => m.version <= 12).map((m) => m.sql).join('\n'));
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '12')").run();
  db.prepare(`INSERT INTO deposits (id, name, principal_cents, rate_milli, start_date, term_months, interest_mode, closed_on, sort_order)
    VALUES (1, 'Raisin', 100000, 2750, '2026-01-01', 12, 'end', NULL, 1)`).run();
  const before = JSON.stringify(getDeposit(db, 1));

  expect(migrate(db)).toEqual({ from: 12, to: LATEST_SCHEMA_VERSION });
  expect(db.prepare('SELECT contract_ref FROM deposits WHERE id = 1').get()).toEqual({ contract_ref: null });
  expect(JSON.stringify(getDeposit(db, 1))).toBe(before);
});

test('the portfolio migration adds empty tables and guards trades', () => {
  for (const migration of MIGRATIONS.filter((m) => m.version <= 14)) db.exec(migration.sql);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '14')").run();
  expect(migrate(db)).toEqual({ from: 14, to: LATEST_SCHEMA_VERSION });
  for (const table of ['securities', 'depots', 'trades', 'security_prices', 'security_aliases']) {
    expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
  }
  db.prepare("INSERT INTO securities (id, name) VALUES (1, 'A')").run();
  // Ein Kauf braucht Betrag und Stückzahl.
  expect(() => db.prepare("INSERT INTO trades (security_id, kind, date, quantity, source) VALUES (1, 'buy', '2026-01-01', 5, 'manual')").run()).toThrow(/CHECK/);
  expect(() => db.prepare("INSERT INTO trades (security_id, kind, date, amount_cents, source) VALUES (1, 'buy', '2026-01-01', 5, 'manual')").run()).toThrow(/CHECK/);
});

test('rebuilding trades keeps bookings, depots and excel marks', () => {
  db.exec(MIGRATIONS.filter((m) => m.version <= 16).map((m) => m.sql).join('\n'));
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '16')").run();
  db.prepare("INSERT INTO accounts (id, name) VALUES (1, 'Giro')").run();
  db.prepare("INSERT INTO transactions (id, date, account_id, text) VALUES (1, '2026-03-02', 1, 'Kauf')").run();
  db.prepare("INSERT INTO securities (id, name) VALUES (1, 'A')").run();
  db.prepare("INSERT INTO depots (id, name) VALUES (1, 'Depot')").run();
  db.prepare(`INSERT INTO trades (id, security_id, depot_id, kind, date, quantity, amount_cents, fee_cents, source, transaction_id)
    VALUES (1, 1, 1, 'buy', '2026-03-02', 500000000, -10000, 0, 'excel', 1)`).run();
  db.prepare("INSERT INTO security_excel_marks (security_id, month, kind, quantity, trade_id) VALUES (1, '2026-03', 'bridge', 500000000, 1)").run();
  const columns = 'id, security_id, depot_id, kind, date, quantity, amount_cents, fee_cents, price_micro, split_new, split_old, source, estimated, transaction_id';
  const trade = `SELECT ${columns} FROM trades`;
  const before = db.prepare(trade).all();

  expect(migrate(db)).toEqual({ from: 16, to: LATEST_SCHEMA_VERSION });
  expect(db.prepare(trade).all()).toEqual(before);
  expect(db.prepare('SELECT to_depot_id FROM trades WHERE id = 1').get()).toEqual({ to_depot_id: null });
  expect(db.prepare("SELECT trade_id FROM security_excel_marks WHERE kind = 'bridge'").get()).toEqual({ trade_id: 1 });
  expect(db.pragma('foreign_key_check')).toEqual([]);
  expect(() => db.prepare("INSERT INTO trades (security_id, kind, date, quantity, source) VALUES (1, 'transfer', '2026-04-01', 5, 'manual')").run()).toThrow(/CHECK/);
});

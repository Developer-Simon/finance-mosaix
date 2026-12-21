import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount } from '../src/ledger/accounts';
import { createBankAccount, updateBankAccount } from '../src/balances';
import { orderBankAccounts } from '../src/balances/accountPairs';
import { balanceReport, balanceSummary, expectedBankAccounts } from '../src/balances/report';
import { applySplit } from '../src/balances/actions';
import { LedgerHistory } from '../src/ledger/history';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-report-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

// Konto 1 ist das Standardkonto „Bank“ im Buch.
const BANK = 1;

const total = (db: Db, month: string, cents: number, account: number) => {
  db.prepare('INSERT INTO opening_totals (month, amount_cents, account_id) VALUES (?, ?, ?)').run(month, cents, account);
};

const book = (db: Db, date: string, account: number, cents: number) => {
  const id = Number(db.prepare(
    'INSERT INTO transactions (date, account_id, text, is_correction) VALUES (?, ?, ?, 0)',
  ).run(date, account, 'Test').lastInsertRowid);
  db.prepare('INSERT INTO transaction_lines (transaction_id, position, amount_cents) VALUES (?, 0, ?)').run(id, cents);
};

const stand = (db: Db, bankAccountId: number, month: string, cents: number) => {
  db.prepare(
    `INSERT OR REPLACE INTO balance_checks (bank_account_id, month, amount_cents, expression, source, excel_cents, excel_expression)
     VALUES (?, ?, ?, NULL, 'manual', NULL, NULL)`,
  ).run(bankAccountId, month, cents);
};

/** Juni-Beispiel: drei Bankkonten am Bank-Konto, ein Broker-Konto mit eigenem Buchungskonto. */
const juneExample = () => {
  const db = freshDb();
  const broker = createAccount(db, 'Broker').id;
  const giro1 = createBankAccount(db, { name: 'Giro 1', accountId: BANK }).id;
  const giro2 = createBankAccount(db, { name: 'Giro 2', accountId: BANK }).id;
  const giro3 = createBankAccount(db, { name: 'Giro 3', accountId: BANK }).id;
  const brokerCash = createBankAccount(db, { name: 'Broker-Konto', kind: 'broker_cash', accountId: broker }).id;
  total(db, '2026-06', 6795400, BANK);
  book(db, '2026-06-15', BANK, 62098);
  stand(db, giro1, '2026-06', 335023);
  stand(db, giro2, '2026-06', 1688985);
  stand(db, giro3, '2026-06', 257291);
  stand(db, brokerCash, '2026-06', 4574367);
  return { db, broker, giro1, giro2, giro3, brokerCash };
};

test('total difference before the split', () => {
  const { db } = juneExample();
  const report = balanceReport(db, '2026-06');
  expect(report.total).toEqual({ recorded: 4, expected: 4, bankCents: 6855666, bookedCents: 6857498, diffCents: -1832 });
  expect(report.perAccount).toBe(false);
  expect(report.groups.every((g) => g.diffCents === null)).toBe(true);
  expect(report.canSplit).toBe(true);
});

test('without an Excel opening the total starts at zero difference', () => {
  const db = freshDb();
  const giro = createBankAccount(db, { name: 'Giro', accountId: BANK }).id;
  book(db, '2026-06-02', BANK, 5000);
  stand(db, giro, '2026-06', 5000);
  const report = balanceReport(db, '2026-06');
  expect(report.total).toMatchObject({ recorded: 1, expected: 1, bankCents: 5000, bookedCents: 5000, diffCents: 0 });
  expect(report.perAccount).toBe(true);
  expect(report.groups[0]).toMatchObject({ bookedCents: 5000, diffCents: 0 });
  expect(report.jump).toBeNull();
});

test('an incomplete account shows no difference', () => {
  const { db, brokerCash } = juneExample();
  db.prepare('DELETE FROM balance_checks WHERE bank_account_id = ? AND month = ?').run(brokerCash, '2026-06');
  const report = balanceReport(db, '2026-06');
  expect(report.total).toMatchObject({ recorded: 3, expected: 4, diffCents: null });
  expect(report.canSplit).toBe(false);
});

test('a new bank account does not make old months incomplete', () => {
  const { db } = juneExample();
  const neu = createBankAccount(db, { name: 'Neu', accountId: BANK }).id;
  stand(db, neu, '2026-07', 100);
  const june = balanceReport(db, '2026-06');
  expect(june.total).toMatchObject({ recorded: 4, expected: 4 });
  expect(expectedBankAccounts(db, '2026-06').map((b) => b.id)).not.toContain(neu);
  expect(expectedBankAccounts(db, '2026-07').map((b) => b.id)).toContain(neu);
});

test('an archived account is expected up to its last balance', () => {
  const db = freshDb();
  const alt = createBankAccount(db, { name: 'Altkonto', accountId: BANK }).id;
  stand(db, alt, '2026-04', 100);
  stand(db, alt, '2026-06', 200);
  updateBankAccount(db, alt, { archived: true });
  const ids = (month: string) => expectedBankAccounts(db, month).map((b) => b.id);
  expect(ids('2026-03')).not.toContain(alt);
  expect(ids('2026-05')).toContain(alt);
  expect(ids('2026-07')).not.toContain(alt);
  expect(balanceReport(db, '2026-05').total).toMatchObject({ recorded: 0, expected: 1, diffCents: null });
});

test('unassigned bank accounts count in the total and block the split', () => {
  const { db, giro3 } = juneExample();
  db.prepare('UPDATE bank_accounts SET account_id = NULL WHERE id = ?').run(giro3);
  const report = balanceReport(db, '2026-06');
  expect(report.total.bankCents).toBe(6855666);
  expect(report.unassigned.map((r) => r.bankAccountId)).toEqual([giro3]);
  expect(report.canSplit).toBe(false);
});

test('balanceSummary is null without any balance in the month', () => {
  const db = freshDb();
  createBankAccount(db, { name: 'Giro', accountId: BANK });
  expect(balanceSummary(db, '2026-06')).toBeNull();
  const { db: filled } = juneExample();
  expect(balanceSummary(filled, '2026-06')).toEqual({ recorded: 4, expected: 4, diffCents: -1832 });
});

test('an open correction shows in its group without an Excel import', () => {
  const db = freshDb();
  const giro = createBankAccount(db, { name: 'Giro', accountId: BANK }).id;
  book(db, '2026-06-02', BANK, 5000);
  stand(db, giro, '2026-06', 5000);
  const id = Number(db.prepare(
    "INSERT INTO transactions (date, account_id, text, is_correction) VALUES ('2026-06-30', ?, 'Ausgleich', 1)",
  ).run(BANK).lastInsertRowid);
  db.prepare('INSERT INTO transaction_lines (transaction_id, position, amount_cents) VALUES (?, 0, -300)').run(id);
  const report = balanceReport(db, '2026-06');
  expect(report.pending).toEqual([]);
  expect(report.groups[0]!.correction).toMatchObject({ transactionId: id, cents: -300, text: 'Ausgleich' });
});

test('needsSplit after a new savings account, gone after splitting again', () => {
  const db = freshDb();
  const history = new LedgerHistory(db);
  const second = createAccount(db, 'Zweit').id;
  const giro = createBankAccount(db, { name: 'Giro', accountId: BANK }).id;
  const tagesgeld = createBankAccount(db, { name: 'Tagesgeld', accountId: second }).id;
  stand(db, giro, '2026-01', 5000);
  stand(db, tagesgeld, '2026-01', 3000);
  stand(db, giro, '2026-06', 5000);
  stand(db, tagesgeld, '2026-06', 3000);
  applySplit(db, history, '2026-01');
  expect(balanceReport(db, '2026-06')).toMatchObject({ splitMonth: '2026-01', canSplit: true, needsSplit: false });

  // Ein neues Sparkonto mit Bankkonto hat noch keine Zeile in der Aufteilung.
  const savings = createAccount(db, 'Sparkonto').id;
  const sparbuch = createBankAccount(db, { name: 'Sparbuch', accountId: savings }).id;
  stand(db, sparbuch, '2026-06', 8000);
  expect(balanceReport(db, '2026-06')).toMatchObject({ canSplit: true, needsSplit: true });

  applySplit(db, history, '2026-06');
  expect(balanceReport(db, '2026-06')).toMatchObject({ needsSplit: false });
});

test('groups follow the order of their bank accounts, accounts without one come last by name', () => {
  const db = freshDb();
  const zeta = createAccount(db, 'Zeta').id;
  const alpha = createAccount(db, 'Alpha').id;
  const ohne = createAccount(db, 'Ohne Bank').id;
  book(db, '2026-06-15', ohne, 500);
  book(db, '2026-06-15', zeta, 500);
  book(db, '2026-06-15', alpha, 500);
  const first = createBankAccount(db, { name: 'Erster', accountId: zeta });
  const second = createBankAccount(db, { name: 'Zweiter', accountId: alpha });
  orderBankAccounts(db, [second.id, first.id]);
  const report = balanceReport(db, '2026-06');
  const names = report.groups.map((g) => g.name);
  expect(names.indexOf('Alpha')).toBeLessThan(names.indexOf('Zeta'));
  expect(names.indexOf('Zeta')).toBeLessThan(names.indexOf('Ohne Bank'));
  expect(report.groups.find((g) => g.accountId === ohne)).toBeDefined();
});

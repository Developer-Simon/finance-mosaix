import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount } from '../src/ledger/accounts';
import { LedgerHistory } from '../src/ledger/history';
import { createBankAccount, updateBankAccount } from '../src/balances';
import { savingsAccounts } from '../src/deposits/savings';
import { depositReport } from '../src/deposits/report';
import { dueCount } from '../src/deposits/detail';
import type { DepositTerms } from '../src/deposits/types';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-savings-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const TERMS_END: DepositTerms = { principalCents: 1_500_000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' };
const TERMS_COMPOUND: DepositTerms = { principalCents: 800_000, rateMilli: 2600, start: '2025-03-01', months: 36, mode: 'compound' };

let db: Db;
let h: LedgerHistory;
let giroAccount: number;
let savingsAccount: number;
let giroBank: number;
let savingsBank: number;
let salaryCategory: number;
let transferCategory: number;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
  giroAccount = createAccount(db, 'Giro').id;
  savingsAccount = createAccount(db, 'Tagesgeld').id;
  salaryCategory = (db.prepare("SELECT id FROM categories WHERE name = 'Gehalt'").get() as { id: number }).id;
  transferCategory = (db.prepare("SELECT id FROM categories WHERE name = 'Bargeld'").get() as { id: number }).id;
  giroBank = createBankAccount(db, { name: 'giro', accountId: giroAccount }).id;
  savingsBank = createBankAccount(db, { name: 'savings', kind: 'savings', accountId: savingsAccount }).id;
  h.apply([{ type: 'setSplit', month: '2026-01', amounts: [{ accountId: giroAccount, cents: 0 }, { accountId: savingsAccount, cents: 500_000 }] }]);
});

/** Bucht eine Zeile auf ein Buchungskonto und gibt die Buchungs-Id zurück. */
const bookOn = (accountId: number, date: string, cents: number, categoryId: number): number =>
  h.apply([{ type: 'create', input: { date, accountId, text: 'Test', lines: [{ categoryId, amountCents: cents }] } }]).created[0]!;

/** Hängt das Tagesgeld-Bankkonto an dasselbe Buchungskonto wie das Giro-Bankkonto. */
const share = () => updateBankAccount(db, savingsBank, { accountId: giroAccount });

/** Speichert ein Festgeld; id 1 ist Festgeld „END“, id 2 „COMPOUND“. */
const saveDeposit = (id: number, name: string, terms: DepositTerms) =>
  h.apply([{ type: 'saveDeposit', depositId: id, name, terms, closedOn: null }]);

test('savings interest are income lines of the own account', () => {
  bookOn(savingsAccount, '2026-03-31', 2820, salaryCategory);
  bookOn(savingsAccount, '2026-03-31', -744, salaryCategory);     // Steuer in derselben Kategorie
  bookOn(savingsAccount, '2026-03-10', 100_000, transferCategory); // Übertrag zählt nicht
  bookOn(giroAccount, '2026-03-28', 283_009, salaryCategory);      // anderes Konto
  const [account] = savingsAccounts(db, ['2026-03']);
  expect(account!.interest).toEqual(new Map([['2026-03', 2076]]));
  expect(account!.stands.get('2026-03')).toBe(602_076);            // laut Buchungen
  db.prepare('UPDATE bank_accounts SET rate_milli = 2750 WHERE id = ?').run(savingsBank);
  expect(savingsAccounts(db, ['2026-03'])[0]!.rateMilli).toBe(2750);
});

test('a recorded balance wins over the bookings', () => {
  h.apply([{ type: 'setBalance', bankAccountId: savingsBank, month: '2026-03', value: { cents: 600_000, expression: null }, source: 'manual' }]);
  expect(savingsAccounts(db, ['2026-03'])[0]!.stands.get('2026-03')).toBe(600_000);
});

test('salary on a shared ledger account is not interest', () => {
  share();
  bookOn(giroAccount, '2026-03-28', 283_009, salaryCategory);
  const [account] = savingsAccounts(db, ['2026-03']);
  expect(account!.interest).toBeNull();
  expect(account!.stands.get('2026-03')).toBeNull();
});

test('a shared account uses the lines of its own statements', () => {
  share();
  const interestTx = bookOn(savingsAccount, '2026-03-31', 2820, salaryCategory);
  bookOn(savingsAccount, '2026-03-31', -744, salaryCategory);
  const line = (db.prepare('SELECT id FROM transaction_lines WHERE transaction_id = ?').get(interestTx) as { id: number }).id;
  const statement = Number(db.prepare(
    `INSERT INTO statements (bank_account_id, period_from, period_to, opening_cents, closing_cents, file_id, imported_at)
     VALUES (?, '2026-03-01', '2026-03-31', 0, 0, NULL, '2026-04-01T00:00:00Z')`,
  ).run(savingsBank).lastInsertRowid);
  db.prepare(
    `INSERT INTO statement_sources (statement_id, bank_account_id, position, booking_date, value_date, amount_cents,
       counterparty, counterparty_iban, operation, purpose, raw_text, fingerprint, occurrence, transaction_id, skipped, line_id)
     VALUES (?, ?, 0, '2026-03-31', '2026-03-31', 2820, NULL, NULL, 'Zins', 'Zins', 'Zins', 'fp-1', 1, ?, 0, ?)`,
  ).run(statement, savingsBank, interestTx, line);
  expect(savingsAccounts(db, ['2026-03'])[0]!.interest).toEqual(new Map([['2026-03', 2820]]));
});

test('the report adds both sides', () => {
  saveDeposit(1, 'Festgeld END', TERMS_END);
  saveDeposit(2, 'Festgeld COMPOUND', TERMS_COMPOUND);
  // Tagesgeld 500.000 ohne Buchungen; Festgeld END (fällig 2026-12-15) und COMPOUND aus Task 2
  const r = depositReport(db, '2026-12', '2026-12-23');
  expect(r).toMatchObject({
    availableCents: 500_000, availableComplete: true, boundCents: 2_362_800, dueCents: 1_542_000,
    receivedCents: 20_800, expectedCents: 63_341,
  });
  expect(r.stands).toHaveLength(12);
  expect(r.interest).toHaveLength(24);
  expect(r.interest.find((m) => m.month === '2026-12'))
    .toEqual({ month: '2026-12', savingsCents: 0, depositCents: 0, expectedCents: 42_000 });
});

test('a missing savings balance is reported, not counted as zero', () => {
  updateBankAccount(db, savingsBank, { accountId: null });
  expect(depositReport(db, '2026-12', '2026-12-23')).toMatchObject({ availableCents: 0, availableComplete: false });
});

test('an archived savings account leaves the later months', () => {
  h.apply([{ type: 'setBalance', bankAccountId: savingsBank, month: '2026-03', value: { cents: 600_000, expression: null }, source: 'manual' }]);
  updateBankAccount(db, savingsBank, { accountId: null, archived: true });
  expect(depositReport(db, '2026-06', '2026-12-23')).toMatchObject({ availableComplete: true, savings: [] });
});

test('the report names today and suggests the repayment of a due deposit', () => {
  saveDeposit(1, 'Festgeld END', TERMS_END);
  expect(depositReport(db, '2026-12', '2026-12-23')).toMatchObject({ today: '2026-12-23' });
  expect(depositReport(db, '2026-12', '2026-12-23').deposits[0]).toMatchObject({ suggestedCents: null });
  h.apply([{ type: 'create', input: { date: '2026-12-16', accountId: giroAccount, text: 'Rückzahlung', lines: [{ categoryId: null, amountCents: 1_542_000 }] } }]);
  expect(depositReport(db, '2026-12', '2026-12-23').deposits[0]).toMatchObject({ suggestedCents: 1_542_000 });
  expect(dueCount(db, '2026-12-23')).toBe(1);
});

test('the report names every deposit, also a closed one that is not shown', () => {
  saveDeposit(1, 'Festgeld END', TERMS_END);
  h.apply([{ type: 'saveDeposit', depositId: 2, name: 'Altes Festgeld', terms: TERMS_COMPOUND, closedOn: '2025-06-30' }]);
  const report = depositReport(db, '2026-12', '2026-12-23');
  expect(report.deposits.map((row) => row.deposit.name)).toEqual(['Festgeld END']);
  expect([...report.names].sort()).toEqual(['Altes Festgeld', 'Festgeld END']);
});

test('a deposit closed in the shown year stays listed, also when no month end has a stand', () => {
  h.apply([{ type: 'saveDeposit', depositId: 2, name: 'Altes Festgeld', terms: TERMS_COMPOUND, closedOn: '2026-01-05' }]);
  expect(depositReport(db, '2026-12', '2026-12-23').deposits.map((row) => row.deposit.name)).toEqual(['Altes Festgeld']);
  expect(depositReport(db, '2027-01', '2027-01-23').deposits).toEqual([]);
});

test('each row names the first month known from a stand or a booking', () => {
  h.apply([{ type: 'saveDeposit', depositId: 1, name: 'Aus Excel', terms: null, closedOn: null }]);
  expect(depositReport(db, '2026-12', '2026-12-23').deposits[0]!.since).toBeNull();
  h.apply([{ type: 'setDepositStand', depositId: 1, month: '2026-03', value: { cents: 100, expression: null }, source: 'manual' }]);
  expect(depositReport(db, '2026-12', '2026-12-23').deposits[0]!.since).toBe('2026-03-01');
});

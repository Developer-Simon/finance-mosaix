import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { createBankAccount, findBankAccountByExcelName, listBankAccounts } from '../src/balances/bankAccounts';
import { setBalance } from '../src/balances/actions';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { bookVirtualOpening, createDeposit, enterDepositStand } from '../src/deposits/actions';
import { depositToSavings, savingsToDeposit } from '../src/deposits/convert';
import { findDepositByExcelName, getDeposit, listDeposits, saveDepositAlias } from '../src/deposits/store';
import { createAccount } from '../src/ledger/accounts';
import { listCategories } from '../src/ledger/categories';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';

let db: ReturnType<typeof openDatabase>;
let h: LedgerHistory;

beforeEach(() => {
  db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-convert-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  h = new LedgerHistory(db);
});

const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
const leaf = (main: string, sub: string) =>
  listCategories(db).find((c) => c.name === main)!.children.find((c) => c.name === sub)!.id;
const deposit = () => createDeposit(db, h, {
  name: 'Sparbrief', terms: { principalCents: 500_000, rateMilli: 2000, start: '2026-03-01', months: 12, mode: 'end' },
});
/** Ein Festgeld ohne Vertragsdaten, wie es aus Excel entsteht, mit zwei Ständen. */
const plain = () => {
  h.apply([{ type: 'saveDeposit', depositId: 1, name: 'Notgroschen', terms: null, closedOn: null }]);
  enterDepositStand(db, h, 1, '2026-01', '1000');
  enterDepositStand(db, h, 1, '2026-02', '1100');
  saveDepositAlias(db, 'Alt Name', 1);
  return 1;
};

test('a virtual opening books income and investment, links the investment and is one undo step', () => {
  const id = deposit();
  const account = createAccount(db, 'Giro');
  bookVirtualOpening(db, h, id, {
    date: '2026-03-01', amount: '5000', accountId: account.id, text: 'Anlage Sparbrief',
    incomeCategoryId: leaf('Einnahmen', 'Gehalt'), investCategoryId: leaf('Investment', 'Long-Pos'),
  });
  const lines = db.prepare(
    `SELECT l.category_id AS category, l.amount_cents AS cents FROM transaction_lines l ORDER BY l.amount_cents DESC`,
  ).all() as { category: number; cents: number }[];
  expect(lines).toEqual([
    { category: leaf('Einnahmen', 'Gehalt'), cents: 500_000 },
    { category: leaf('Investment', 'Long-Pos'), cents: -500_000 },
  ]);
  expect(getDeposit(db, id).links.map((l) => [l.role, l.cents])).toEqual([['open', -500_000]]);
  h.undo();
  expect(count('transactions')).toBe(0);
  expect(getDeposit(db, id).links).toEqual([]);
  h.redo();
  expect(getDeposit(db, id).links.map((l) => l.cents)).toEqual([-500_000]);
});

test('a virtual opening needs a positive amount and no existing opening', () => {
  const id = deposit();
  const account = createAccount(db, 'Giro');
  const input = {
    date: '2026-03-01', amount: '0', accountId: account.id, text: 'x',
    incomeCategoryId: leaf('Einnahmen', 'Gehalt'), investCategoryId: leaf('Investment', 'Long-Pos'),
  };
  expect(() => bookVirtualOpening(db, h, id, input)).toThrow();
  bookVirtualOpening(db, h, id, { ...input, amount: '10' });
  expect(() => bookVirtualOpening(db, h, id, { ...input, amount: '10' })).toThrow();
  expect(count('transactions')).toBe(2);
});

test('a deposit without terms becomes a savings account with its stands and names, and back again by undo', () => {
  const id = plain();
  const bankAccountId = depositToSavings(db, h, id, '2026-02');
  expect(listDeposits(db)).toEqual([]);
  expect(listBankAccounts(db).map((b) => [b.id, b.name, b.kind])).toEqual([[bankAccountId, 'Notgroschen', 'savings']]);
  expect(findBankAccountByExcelName(db, 'alt name')?.id).toBe(bankAccountId);
  expect(db.prepare('SELECT month, amount_cents FROM balance_checks ORDER BY month').all()).toEqual([
    { month: '2026-01', amount_cents: 100_000 }, { month: '2026-02', amount_cents: 110_000 },
  ]);
  h.undo();
  expect(listBankAccounts(db)).toEqual([]);
  expect(count('balance_checks')).toBe(0);
  expect(getDeposit(db, id).stands.map((s) => s.value?.cents)).toEqual([100_000, 110_000]);
  expect(findDepositByExcelName(db, 'Alt Name')?.id).toBe(id);
  h.redo();
  expect(listBankAccounts(db).map((b) => b.id)).toEqual([bankAccountId]);
  expect(listDeposits(db)).toEqual([]);
});

test('a deposit with terms or a taken account name is not converted', () => {
  expect(() => depositToSavings(db, h, deposit(), '2026-05')).toThrow();
  h.apply([{ type: 'saveDeposit', depositId: 9, name: 'Doppelt', terms: null, closedOn: null }]);
  createBankAccount(db, { name: 'Doppelt' });
  expect(() => depositToSavings(db, h, 9, '2026-05')).toThrow();
  expect(listDeposits(db)).toHaveLength(2);
});

test('a savings account becomes a deposit without terms, and back again by undo', () => {
  const bank = createBankAccount(db, { name: 'Tagesgeld', kind: 'savings', rateMilli: 2500 });
  setBalance(db, h, bank.id, '2026-01', '200');
  const depositId = savingsToDeposit(db, h, bank.id);
  expect(listBankAccounts(db)).toEqual([]);
  const data = getDeposit(db, depositId);
  expect([data.deposit.name, data.deposit.terms]).toEqual(['Tagesgeld', null]);
  expect(data.stands.map((s) => [s.month, s.value?.cents])).toEqual([['2026-01', 20_000]]);
  h.undo();
  expect(listDeposits(db)).toEqual([]);
  expect(listBankAccounts(db).map((b) => [b.name, b.rateMilli])).toEqual([['Tagesgeld', 2500]]);
  expect(count('balance_checks')).toBe(1);
});

test('only savings accounts without statements and negative stands are converted', () => {
  const giro = createBankAccount(db, { name: 'Giro' });
  expect(() => savingsToDeposit(db, h, giro.id)).toThrow();
  const overdrawn = createBankAccount(db, { name: 'Minus', kind: 'savings' });
  setBalance(db, h, overdrawn.id, '2026-01', '-5');
  expect(() => savingsToDeposit(db, h, overdrawn.id)).toThrow();
  expect(listBankAccounts(db)).toHaveLength(2);
});

test('the stand carried forward to the shown month moves along', () => {
  const id = plain();
  depositToSavings(db, h, id, '2026-05');
  expect(db.prepare('SELECT month, amount_cents FROM balance_checks ORDER BY month').all()).toEqual([
    { month: '2026-01', amount_cents: 100_000 }, { month: '2026-02', amount_cents: 110_000 },
    { month: '2026-05', amount_cents: 110_000 },
  ]);
});

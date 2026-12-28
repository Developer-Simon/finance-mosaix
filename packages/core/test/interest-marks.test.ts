import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount } from '../src/ledger/accounts';
import { LedgerHistory } from '../src/ledger/history';
import {
  createBankAccount, getBankAccount, listBankAccounts, mergeBankAccounts, updateBankAccount,
} from '../src/balances';
import { savingsAccounts } from '../src/deposits/savings';
import { savingsDetail } from '../src/deposits/detail';
import { interestCandidates, interestChoice, setInterestMark } from '../src/deposits/interest';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-marks-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

let db: Db;
let h: LedgerHistory;
let tr: number;
let trBank: number;
let income: number;
let invest: number;
let food: number;

const category = (name: string): number => (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number }).id;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
  tr = createAccount(db, 'TR').id;
  income = category('Gehalt');
  invest = category('Sell/+Profit');
  food = category('Lebensmittel');
  trBank = createBankAccount(db, { name: 'Trade Republic', kind: 'broker_cash', accountId: tr, rateMilli: 2000 }).id;
});

const book = (date: string, cents: number, categoryId: number, text: string): number =>
  h.apply([{ type: 'create', input: { date, accountId: tr, text, lines: [{ categoryId, amountCents: cents }] } }]).created[0]!;

const interest = () => savingsAccounts(db, ['2026-03'])[0]!.interest;

test('interest in a saving category counts by its text, purchases do not', () => {
  book('2026-03-01', 410, invest, 'Interest');
  book('2026-03-02', -50_000, invest, 'Interest Rate ETF');
  book('2026-03-03', 9_000, invest, 'Verkauf');
  book('2026-03-04', 100, food, 'Zinsen');
  expect(interest()).toEqual(new Map([['2026-03', 410]]));
});

test('a mark adds a booking and excludes a recognized one, undoable', () => {
  const plain = book('2026-03-01', 300, income, 'Gutschrift');
  const wrong = book('2026-03-02', 120, income, 'Zinsen');
  setInterestMark(h, plain, trBank);
  setInterestMark(h, wrong, 'none');
  expect(interest()).toEqual(new Map([['2026-03', 300]]));
  h.undo();
  expect(interest()).toEqual(new Map([['2026-03', 420]]));
  h.redo();
  setInterestMark(h, wrong, null);
  expect(interest()).toEqual(new Map([['2026-03', 420]]));
});

test('a mark survives deleting the booking and undoing that', () => {
  const tx = book('2026-03-01', 300, income, 'Gutschrift');
  setInterestMark(h, tx, trBank);
  h.apply([{ type: 'delete', id: tx }]);
  expect(interest()).toEqual(new Map());
  h.undo();
  expect(interest()).toEqual(new Map([['2026-03', 300]]));
});

test('a mark for another account takes the booking from the automatic one', () => {
  const other = createBankAccount(db, { name: 'Extra', kind: 'savings' }).id;
  const tx = book('2026-03-01', 410, income, 'Zinsen');
  setInterestMark(h, tx, other);
  const accounts = savingsAccounts(db, ['2026-03']);
  expect(accounts.find((a) => a.bankAccountId === trBank)!.interest).toEqual(new Map());
  expect(accounts.find((a) => a.bankAccountId === other)!.interest).toEqual(new Map([['2026-03', 410]]));
});

test('a mark needs an income or saving line and an interest-bearing account', () => {
  const groceries = book('2026-03-01', -100, food, 'Markt');
  const tx = book('2026-03-02', 300, income, 'Gutschrift');
  const giro = createBankAccount(db, { name: 'Giro' }).id;
  expect(() => setInterestMark(h, groceries, trBank)).toThrow();
  expect(() => setInterestMark(h, tx, giro)).toThrow();
  expect(interestChoice(db, groceries).allowed).toBe(false);
  expect(interestChoice(db, tx)).toEqual({ allowed: true, mark: null, accounts: [{ id: trBank, name: 'Trade Republic' }] });
});

test('savings detail lists counted and excluded bookings, candidates offer the rest', () => {
  const counted = book('2026-03-01', 410, invest, 'Interest');
  const excluded = book('2026-03-02', 120, income, 'Zinsen');
  const open = book('2026-03-03', 300, income, 'Gutschrift');
  setInterestMark(h, excluded, 'none');
  const detail = savingsDetail(db, trBank, '2026-03');
  expect(detail.interest).toEqual([{ month: '2026-03', cents: 410, bookings: [{ transactionId: counted, date: '2026-03-01', text: 'Interest', cents: 410 }] }]);
  expect(detail.excluded).toEqual([{ transactionId: excluded, date: '2026-03-02', text: 'Zinsen', cents: 120 }]);
  expect(interestCandidates(db, trBank, '').map((c) => c.transactionId)).toEqual([open, excluded]);
  expect(interestCandidates(db, trBank, 'gut').map((c) => c.transactionId)).toEqual([open]);
  expect(interestCandidates(db, trBank, '3,00').map((c) => c.transactionId)).toEqual([open]);
});

test('dated rate changes decide the rate of a month and keep the account visible', () => {
  updateBankAccount(db, trBank, { rateChanges: [{ from: '2026-04-01', rateMilli: 1500 }, { from: '2026-02-15', rateMilli: 2500 }] });
  const rate = (month: string) => savingsAccounts(db, [month])[0]!.rateMilli;
  expect([rate('2026-01'), rate('2026-02'), rate('2026-03'), rate('2026-04')]).toEqual([2000, 2500, 2500, 1500]);
  expect(getBankAccount(db, trBank).rateChanges.map((c) => c.from)).toEqual(['2026-02-15', '2026-04-01']);
  updateBankAccount(db, trBank, { rateMilli: null });
  expect(savingsAccounts(db, ['2026-01'])[0]!.rateMilli).toBeNull();
  expect(savingsDetail(db, trBank, '2026-03').rateChanges).toHaveLength(2);
  updateBankAccount(db, trBank, { rateChanges: [] });
  expect(savingsAccounts(db, ['2026-03'])).toEqual([]);
});

test('invalid rate changes are rejected', () => {
  for (const rateChanges of [
    [{ from: '2026-02-30', rateMilli: 1 }],
    [{ from: '2026-02-01', rateMilli: -1 }],
    [{ from: '2026-02-01', rateMilli: 1 }, { from: '2026-02-01', rateMilli: 2 }],
  ]) expect(() => updateBankAccount(db, trBank, { rateChanges })).toThrow();
});

test('merging bank accounts takes marks and rate changes along', () => {
  const tx = book('2026-03-01', 300, income, 'Gutschrift');
  setInterestMark(h, tx, trBank);
  updateBankAccount(db, trBank, { rateChanges: [{ from: '2026-02-01', rateMilli: 2500 }] });
  const target = createBankAccount(db, { name: 'Ziel', kind: 'broker_cash' }).id;
  mergeBankAccounts(db, trBank, target);
  expect(listBankAccounts(db).find((b) => b.id === target)!.rateChanges).toEqual([{ from: '2026-02-01', rateMilli: 2500 }]);
  expect(interestChoice(db, tx).mark).toBe(target);
});

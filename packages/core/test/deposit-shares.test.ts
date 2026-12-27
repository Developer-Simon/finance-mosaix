import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount } from '../src/ledger/accounts';
import { LedgerHistory } from '../src/ledger/history';
import { getDeposit, depositsByExcelName, findDepositByExcelName, sumStandsOf } from '../src/deposits/store';
import { depositToSavings } from '../src/deposits/convert';
import { findBankAccountByExcelName } from '../src/balances/bankAccounts';
import { BookingLinkedError, InvalidDepositError } from '../src/errors';
import type { DepositTerms } from '../src/deposits/types';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-deposit-shares-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

let db: Db;
let h: LedgerHistory;
let account: number;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
  account = createAccount(db, 'Giro').id;
});

/** Legt eine Buchung ohne Kategorie an und gibt ihre Id zurück. */
const book = (date: string, cents: number, text: string): number =>
  h.apply([{ type: 'create', input: { date, accountId: account, text, lines: [{ categoryId: null, amountCents: cents }] } }]).created[0]!;

const T = (principalCents: number, start = '2025-06-01', months = 24): DepositTerms =>
  ({ principalCents, rateMilli: 2750, start, months, mode: 'end' });
const save = (depositId: number, name: string, terms: DepositTerms | null = null) =>
  h.apply([{ type: 'saveDeposit', depositId, name, terms, closedOn: null }]);
const ids = (name: string) => depositsByExcelName(db, name).map((d) => d.id);

test('an Excel name can point to several deposits', () => {
  save(1, 'A'); save(2, 'B');
  h.apply([{ type: 'setDepositAliases', name: 'Raisin', depositIds: [1, 2] }]);
  expect(ids('raisin')).toEqual([1, 2]);
  expect(findDepositByExcelName(db, 'Raisin')).toBeNull();
  h.undo();
  expect(ids('Raisin')).toEqual([]);
});

test('renaming a part keeps the shared Excel name for every part', () => {
  save(1, 'A'); save(2, 'B'); save(3, 'Raisin');
  h.apply([{ type: 'setDepositAliases', name: 'Raisin', depositIds: [1, 2, 3] }]);
  save(3, 'Rest');
  expect(ids('Raisin')).toEqual([1, 2, 3]);
  save(1, 'Raisin');   // ein Teil bekommt den gemeinsamen Namen
  expect(ids('Raisin')).toEqual([1, 2, 3]);
});

test('a single alias still moves to the deposit that takes its name', () => {
  save(1, 'A'); save(2, 'B');
  h.apply([{ type: 'setDepositAlias', depositId: 1, name: 'X' }]);
  save(2, 'X');
  expect(ids('X')).toEqual([2]);
});

test('a booking can be shared, but never beyond its amount', () => {
  save(1, 'A', T(1_000_000)); save(2, 'B', T(1_500_000));
  const tx = book('2025-06-01', -2_500_000, 'Raisin');
  const link = (depositId: number, cents?: number) => h.apply([{ type: 'linkDeposit', depositId, transactionId: tx, role: 'open', cents }]);
  link(1, -1_000_000);
  expect(() => link(2)).toThrow(BookingLinkedError);
  expect(() => link(2, 1_500_000)).toThrow(InvalidDepositError);
  expect(() => link(2, -1_500_001)).toThrow(InvalidDepositError);
  link(2, -1_500_000);
  expect(getDeposit(db, 1).links).toMatchObject([{ cents: -1_000_000, shared: true }]);
  expect(getDeposit(db, 2).links).toMatchObject([{ cents: -1_500_000, shared: true }]);
  h.apply([{ type: 'unlinkDeposit', transactionId: tx, depositId: 1 }]);
  expect(getDeposit(db, 2).links).toHaveLength(1);
  h.undo(); h.undo();
  expect(getDeposit(db, 1).links).toHaveLength(1);
  expect(getDeposit(db, 2).links).toEqual([]);
});

test('a whole booking keeps following its amount', () => {
  save(1, 'A', T(1_000_000));
  const tx = book('2025-06-01', -1_000_000, 'A');
  h.apply([{ type: 'linkDeposit', depositId: 1, transactionId: tx, role: 'open', cents: -1_000_000 }]);
  expect(getDeposit(db, 1).links).toMatchObject([{ cents: -1_000_000, shared: false }]);
});

test('sum stands are part of the undo step', () => {
  h.apply([{ type: 'setDepositSumStand', name: 'Raisin', month: '2026-01', excel: { cents: 5, expression: null } }]);
  expect(sumStandsOf(db, 'raisin').get('2026-01')).toEqual({ cents: 5, expression: null });
  h.undo();
  expect(sumStandsOf(db, 'Raisin').size).toBe(0);
});

test('a shared Excel name does not move to a savings account', () => {
  save(1, 'A'); save(2, 'B');
  h.apply([{ type: 'setDepositAliases', name: 'Raisin', depositIds: [1, 2] }]);
  depositToSavings(db, h, 1, '2026-01');
  expect(ids('Raisin')).toEqual([2]);
  expect(findBankAccountByExcelName(db, 'Raisin')).toBeNull();
});

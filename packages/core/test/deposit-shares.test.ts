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
import { BookingLinkedError, InvalidDepositError, NotFoundError } from '../src/errors';
import type { DepositTerms } from '../src/deposits/types';
import { linkBooking } from '../src/deposits/actions';
import { shareBooking, openCentsOf } from '../src/deposits/shares';
import { suggestLinks } from '../src/deposits/suggest';
import { depositDetail, searchLinkCandidates } from '../src/deposits/detail';
import { creditsOf } from '../src/deposits/calc';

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

test('sharing a booking is one undo step and replaces earlier links', () => {
  save(1, 'A', T(1_000_000)); save(2, 'B', T(1_500_000));
  const tx = book('2025-06-01', -2_500_000, 'Raisin');
  linkBooking(db, h, 1, tx, 'open');
  shareBooking(db, h, tx, [{ depositId: 1, role: 'open', cents: -1_000_000 }, { depositId: 2, role: 'open', cents: -1_000_000 }]);
  expect(openCentsOf(db, tx)).toBe(-500_000);
  h.undo();
  expect(getDeposit(db, 1).links).toMatchObject([{ cents: -2_500_000, shared: false }]);
});

test('a partly shared booking stays findable and links with its remainder', () => {
  save(1, 'A', T(1_000_000)); save(2, 'B', T(1_500_000));
  const tx = book('2025-06-01', -2_500_000, 'Raisin');
  shareBooking(db, h, tx, [{ depositId: 1, role: 'open', cents: -1_000_000 }]);
  expect(searchLinkCandidates(db, 'raisin')).toMatchObject([{ transactionId: tx, cents: -2_500_000, openCents: -1_500_000, shares: [{ depositId: 1, name: 'A' }] }]);
  expect(suggestLinks(db, 2)[0]).toMatchObject({ role: 'open', candidates: [{ transactionId: tx }] });
  linkBooking(db, h, 2, tx, 'open');
  expect(getDeposit(db, 2).links).toMatchObject([{ cents: -1_500_000 }]);
  expect(searchLinkCandidates(db, 'raisin')).toEqual([]);
});

test('one booking for all parts of an Excel name is suggested with shares', () => {
  save(1, 'A', T(1_000_000)); save(2, 'B', T(1_500_000));
  h.apply([{ type: 'setDepositAliases', name: 'Raisin', depositIds: [1, 2] }]);
  const tx = book('2025-06-02', -2_500_000, 'Raisin');
  expect(suggestLinks(db, 1)).toMatchObject([{ role: 'open', candidates: [{ transactionId: tx }], shares: [
    { depositId: 1, role: 'open', cents: -1_000_000 }, { depositId: 2, role: 'open', cents: -1_500_000 },
  ] }]);
});

test('shares that no longer fit the booking are flagged', () => {
  save(1, 'A', T(1_000_000)); save(2, 'B', T(1_500_000));
  const tx = book('2025-06-01', -2_500_000, 'Raisin');
  shareBooking(db, h, tx, [{ depositId: 1, role: 'open', cents: -1_000_000 }, { depositId: 2, role: 'open', cents: -1_500_000 }]);
  expect(depositDetail(db, 1, '2025-07', '2025-07-31').bookings[0]).toMatchObject({ cents: -1_000_000, totalCents: -2_500_000, check: false });
  h.apply([{ type: 'update', id: tx, input: { date: '2025-06-01', accountId: account, text: 'Raisin', lines: [{ categoryId: null, amountCents: -2_000_000 }] } }]);
  expect(depositDetail(db, 1, '2025-07', '2025-07-31').bookings[0]).toMatchObject({ cents: -1_000_000, check: true });
});

test('linking a shared booking keeps the own share of the deposit', () => {
  save(1, 'A', T(1_000_000)); save(2, 'B', T(1_500_000));
  const tx = book('2025-06-01', -2_500_000, 'Raisin');
  shareBooking(db, h, tx, [{ depositId: 1, role: 'open', cents: -1_000_000 }]);
  linkBooking(db, h, 1, tx, 'open');
  expect(getDeposit(db, 1).links).toMatchObject([{ cents: -2_500_000, shared: false }]);
});

test('a repayment shared by two deposits is suggested with both shares', () => {
  const terms1 = T(1_000_000, '2025-06-01', 12);
  const terms2 = T(1_500_000, '2025-06-01', 12);
  save(1, 'A', terms1); save(2, 'B', terms2);
  h.apply([{ type: 'setDepositAliases', name: 'Raisin', depositIds: [1, 2] }]);
  const interest = creditsOf(terms1).at(-1)!.cents + creditsOf(terms2).at(-1)!.cents;
  const tx = book('2026-06-01', 2_500_000 + interest, 'Raisin');
  const repayment = suggestLinks(db, 1).find((s) => s.role === 'repayment');
  expect(repayment).toMatchObject({ candidates: [{ transactionId: tx }] });
  expect(repayment!.shares!.map((s) => s.depositId)).toEqual([1, 2]);
  expect(repayment!.shares!.reduce((acc, s) => acc + s.cents, 0)).toBe(2_500_000 + interest);
});

test('a deposit can share a booking only once', () => {
  save(1, 'A');
  const tx = book('2025-12-15', -100, 'X');
  expect(() => shareBooking(db, h, tx, [{ depositId: 1, role: 'open', cents: -50 }, { depositId: 1, role: 'interest', cents: -50 }]))
    .toThrow(InvalidDepositError);
});

test('sharing an unknown booking throws, also with an empty list', () => {
  save(1, 'A');
  expect(() => shareBooking(db, h, 999, [])).toThrow(NotFoundError);
  expect(() => shareBooking(db, h, 999, [{ depositId: 1, role: 'open', cents: -50 }])).toThrow(NotFoundError);
});

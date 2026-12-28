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
import { depositDetail, savingsDetail, searchLinkCandidates } from '../src/deposits/detail';
import { linkBooking } from '../src/deposits/actions';
import { shareBooking } from '../src/deposits/shares';
import type { DepositTerms } from '../src/deposits/types';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-detail-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const TERMS: DepositTerms = { principalCents: 1_500_000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' };

let db: Db;
let h: LedgerHistory;
let giroAccount: number;
let savingsAccount: number;
let giroBank: number;
let savingsBank: number;
let salaryCategory: number;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
  giroAccount = createAccount(db, 'Giro').id;
  savingsAccount = createAccount(db, 'Tagesgeld').id;
  salaryCategory = (db.prepare("SELECT id FROM categories WHERE name = 'Gehalt'").get() as { id: number }).id;
  giroBank = createBankAccount(db, { name: 'giro', accountId: giroAccount }).id;
  savingsBank = createBankAccount(db, { name: 'savings', kind: 'savings', accountId: savingsAccount }).id;
  h.apply([{ type: 'setSplit', month: '2026-01', amounts: [{ accountId: giroAccount, cents: 0 }, { accountId: savingsAccount, cents: 500_000 }] }]);
});

/** Speichert ein Festgeld in einem Schritt. */
const save = (id: number, name: string, terms: DepositTerms | null, closedOn: string | null = null) =>
  h.apply([{ type: 'saveDeposit', depositId: id, name, terms, closedOn }]);

/** Bucht eine Zeile auf das Giro-Buchungskonto ohne Kategorie und gibt die Buchungs-Id zurück. */
const book = (date: string, cents: number, text: string): number =>
  h.apply([{ type: 'create', input: { date, accountId: giroAccount, text, lines: [{ categoryId: null, amountCents: cents }] } }]).created[0]!;

/** Bucht eine Zeile auf ein Buchungskonto mit Kategorie. */
const bookOn = (accountId: number, date: string, cents: number, categoryId: number): number =>
  h.apply([{ type: 'create', input: { date, accountId, text: 'Test', lines: [{ categoryId, amountCents: cents }] } }]).created[0]!;

test('months end at the start of the contract and carry their source', () => {
  save(1, 'A', TERMS);
  h.apply([{ type: 'setDepositStand', depositId: 1, month: '2026-01', value: { cents: 1_501_000, expression: null }, source: 'excel' }]);
  const d = depositDetail(db, 1, '2026-02', '2026-12-23');
  expect(d.months.map((m) => [m.month, m.stand.cents, m.stand.kind, m.editable])).toEqual([
    ['2026-02', 1_501_000, 'computed', true], ['2026-01', 1_501_000, 'excel', true], ['2025-12', 1_500_000, 'computed', true]]);
  expect(d).toMatchObject({ maturity: '2026-12-15', due: true, totalInterestCents: 42_000, closeDate: null });
});

test('stands from the closing month on cannot be edited', () => {
  save(1, 'A', TERMS, '2026-06-10');
  expect(depositDetail(db, 1, '2026-07', '2026-12-23').months.slice(0, 3).map((m) => [m.month, m.editable]))
    .toEqual([['2026-07', false], ['2026-06', false], ['2026-05', true]]);
});

test('a deposit without terms lists six months', () => {
  save(1, 'A', null);
  expect(depositDetail(db, 1, '2026-06', '2026-12-23')).toMatchObject({ maturity: null, totalInterestCents: null, due: false });
  expect(depositDetail(db, 1, '2026-06', '2026-12-23').months).toHaveLength(6);
});

test('linked bookings carry text and account, suggestions come along', () => {
  save(1, 'A', TERMS);
  const open = book('2025-12-15', -1_500_000, 'Anlage');
  const back = book('2026-12-16', 1_542_000, 'Rückzahlung');
  linkBooking(db, h, 1, open, 'open');
  const d = depositDetail(db, 1, '2026-12', '2026-12-23');
  expect(d.bookings).toMatchObject([{ transactionId: open, role: 'open', text: 'Anlage', cents: -1_500_000 }]);
  expect(d.suggestions).toMatchObject([{ role: 'repayment', candidates: [{ transactionId: back }] }]);
});

test('search finds text, note and amount, but no linked bookings or corrections', () => {
  save(1, 'A', TERMS);
  const a = book('2026-01-02', -1_500_000, 'Anlage Nord');
  const b = book('2026-02-02', 1_542_000, 'Gutschrift');
  expect(searchLinkCandidates(db, 'nord').map((c) => c.transactionId)).toEqual([a]);
  expect(searchLinkCandidates(db, '15.420,00').map((c) => c.transactionId)).toEqual([b]);
  expect(searchLinkCandidates(db, '15000').map((c) => c.transactionId)).toEqual([a]);    // ohne Vorzeichen
  expect(searchLinkCandidates(db, ' ').map((c) => c.transactionId)).toEqual([b, a]);
  linkBooking(db, h, 1, a, 'open');
  expect(searchLinkCandidates(db, '')).toHaveLength(1);
});

test('savings detail names the reason when interest cannot be assigned', () => {
  bookOn(savingsAccount, '2026-03-31', 2820, salaryCategory);
  expect(savingsDetail(db, savingsBank, '2026-06')).toMatchObject({ kind: 'savings', interestGap: null, receivedCents: 2820, interest: [{ month: '2026-03', cents: 2820 }] });
  updateBankAccount(db, savingsBank, { accountId: giroAccount });
  expect(savingsDetail(db, savingsBank, '2026-06')).toMatchObject({ interestGap: 'shared', receivedCents: null, interest: [] });
  updateBankAccount(db, savingsBank, { accountId: null });
  expect(savingsDetail(db, savingsBank, '2026-06').interestGap).toBe('no_account');
});

test('an open rest with the wrong sign is not offered as a candidate', () => {
  save(1, 'A', TERMS);
  const tx = book('2025-12-29', -3_000_000, 'Anlage');
  shareBooking(db, h, tx, [{ depositId: 1, role: 'open', cents: -2_500_000 }]);
  h.apply([{ type: 'update', id: tx, input: { date: '2025-12-29', accountId: giroAccount, text: 'Anlage', lines: [{ categoryId: null, amountCents: -1_000_000 }] } }]);
  expect(searchLinkCandidates(db, '15000')).toEqual([]);
});

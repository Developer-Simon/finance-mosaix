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
  createDeposit, enterDepositStand, linkBooking, removeDeposit, unlinkBooking, updateDeposit,
} from '../src/deposits/actions';
import { getDeposit, listDeposits } from '../src/deposits/store';
import { shareBooking } from '../src/deposits/shares';
import { standAt } from '../src/deposits/calc';
import { BookingLinkedError, InvalidAmountError, InvalidDepositError, NotFoundError } from '../src/errors';
import type { DepositTerms } from '../src/deposits/types';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-deposit-actions-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const TERMS: DepositTerms = { principalCents: 1_500_000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' };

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

test('every action is one undo step', () => {
  const id = createDeposit(db, h, { name: 'A', terms: TERMS });
  enterDepositStand(db, h, id, '2026-01', '15.010,00');
  updateDeposit(db, h, id, { name: 'B', terms: TERMS, closedOn: '2026-06-30' });
  removeDeposit(db, h, id);
  expect(listDeposits(db)).toEqual([]);
  h.undo(); expect(getDeposit(db, id).deposit).toMatchObject({ name: 'B', closedOn: '2026-06-30' });
  h.undo(); expect(getDeposit(db, id).deposit).toMatchObject({ name: 'A', closedOn: null });
  h.undo(); expect(standAt(getDeposit(db, id), '2026-01').kind).toBe('computed');
  h.undo(); expect(listDeposits(db)).toEqual([]);
});

test('an empty stand restores the computed one and keeps the Excel value', () => {
  const id = createDeposit(db, h, { name: 'A', terms: TERMS });
  h.apply([{ type: 'setDepositStand', depositId: id, month: '2026-01', value: { cents: 1, expression: null }, source: 'excel', excel: { cents: 1, expression: null } }]);
  enterDepositStand(db, h, id, '2026-01', ' ');
  expect(standAt(getDeposit(db, id), '2026-01')).toMatchObject({ cents: 1_500_000, kind: 'computed' });
  expect(getDeposit(db, id).stands[0]!.excel).toMatchObject({ cents: 1 });
});

test('a missing deposit is never created by a change', () => {
  expect(() => updateDeposit(db, h, 7, { name: 'A', terms: TERMS, closedOn: null })).toThrow(NotFoundError);
  expect(() => removeDeposit(db, h, 7)).toThrow(NotFoundError);
  expect(listDeposits(db)).toEqual([]);
});

test('invalid input is rejected without an undo step', () => {
  const id = createDeposit(db, h, { name: 'A', terms: TERMS });
  h.clear();
  expect(() => enterDepositStand(db, h, id, '2026-01', 'abc')).toThrow(InvalidAmountError);
  expect(() => enterDepositStand(db, h, id, '2026-01', '-5')).toThrow(InvalidAmountError);
  expect(() => updateDeposit(db, h, id, { name: 'A', terms: TERMS, closedOn: '2025-12-14' })).toThrow(InvalidDepositError);
  expect(h.canUndo).toBe(false);
});

test('only the owning deposit can release a booking', () => {
  const a = createDeposit(db, h, { name: 'A', terms: TERMS });
  const b = createDeposit(db, h, { name: 'B', terms: TERMS });
  const tx = book('2025-12-15', -1_500_000, 'Anlage');
  linkBooking(db, h, a, tx, 'open');
  expect(() => linkBooking(db, h, b, tx, 'open')).toThrow(BookingLinkedError);
  expect(() => unlinkBooking(db, h, b, tx)).toThrow(NotFoundError);
  unlinkBooking(db, h, a, tx);
  expect(getDeposit(db, a).links).toEqual([]);
});

test('a typed stand that differs from the Excel value drops its kind', () => {
  const id = createDeposit(db, h, { name: 'A', terms: TERMS });
  h.apply([{ type: 'setDepositStand', depositId: id, month: '2026-01', value: { cents: 1_000, expression: null }, source: 'excel', excel: { cents: 1_000, expression: null }, kind: 'interest' }]);
  enterDepositStand(db, h, id, '2026-01', '10,01');
  const stand = getDeposit(db, id).stands.find((s) => s.month === '2026-01');
  expect(stand?.kind ?? null).toBeNull();
  expect(stand?.excel).toMatchObject({ cents: 1_000 });
});

test('the same value or an empty input keeps the kind', () => {
  const id = createDeposit(db, h, { name: 'A', terms: TERMS });
  h.apply([{ type: 'setDepositStand', depositId: id, month: '2026-01', value: { cents: 1_000, expression: null }, source: 'excel', excel: { cents: 1_000, expression: null }, kind: 'interest' }]);
  enterDepositStand(db, h, id, '2026-01', '10');
  expect(getDeposit(db, id).stands.find((s) => s.month === '2026-01')?.kind).toBe('interest');
  enterDepositStand(db, h, id, '2026-01', ' ');
  expect(getDeposit(db, id).stands.find((s) => s.month === '2026-01')?.kind).toBe('interest');
});

test('unlinking one deposit keeps the share of the other', () => {
  const a = createDeposit(db, h, { name: 'A', terms: TERMS });
  const b = createDeposit(db, h, { name: 'B', terms: TERMS });
  const tx = book('2025-12-15', -3_000_000, 'Anlage');
  shareBooking(db, h, tx, [{ depositId: a, role: 'open', cents: -1_500_000 }, { depositId: b, role: 'open', cents: -1_500_000 }]);
  unlinkBooking(db, h, a, tx);
  expect(getDeposit(db, a).links).toEqual([]);
  expect(getDeposit(db, b).links).toMatchObject([{ transactionId: tx, cents: -1_500_000 }]);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import { balanceReport } from '../src/balances/report';
import { getDeposit, listDeposits, findDepositByExcelName, depositsByExcelName } from '../src/deposits/store';
import { savingsToDeposit } from '../src/deposits/convert';
import { createBankAccount } from '../src/balances/bankAccounts';
import type { DepositTerms } from '../src/deposits/types';
import { BookingLinkedError, DuplicateNameError, InvalidDepositError } from '../src/errors';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-deposit-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const TERMS: DepositTerms = { principalCents: 1_500_000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' };

let db: ReturnType<typeof freshDb>;
let h: LedgerHistory;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
});

/** Legt eine Buchung auf Konto 1 an und gibt ihre Id zurück. */
const book = (history: LedgerHistory, date: string, cents: number): number =>
  history.apply([{ type: 'create', input: { date, accountId: 1, text: 'Festgeld', lines: [{ categoryId: null, amountCents: cents }] } }]).created[0]!;

/** Speichert ein Festgeld mit TERMS. */
const save = (history: LedgerHistory, id: number, name: string) =>
  history.apply([{ type: 'saveDeposit', depositId: id, name, terms: TERMS, closedOn: null }]);

test('create, change and delete a deposit with undo and redo', () => {
  save(h, 1, 'Festgeld A');
  h.apply([{ type: 'setDepositStand', depositId: 1, month: '2026-03', value: { cents: 1_501_000, expression: '=15000+10' }, source: 'manual' }]);
  h.apply([{ type: 'deleteDeposit', depositId: 1 }]);
  expect(listDeposits(db)).toEqual([]);
  h.undo();
  expect(getDeposit(db, 1)).toMatchObject({
    deposit: { name: 'Festgeld A', terms: TERMS, closedOn: null },
    stands: [{ month: '2026-03', value: { cents: 1_501_000, expression: '=15000+10' }, source: 'manual', excel: null }],
  });
  h.undo(); h.undo();
  expect(listDeposits(db)).toEqual([]);
  h.redo();
  expect(getDeposit(db, 1).stands).toEqual([]);
});

test('undoing an unrelated change keeps the link', () => {
  save(h, 1, 'Festgeld A');
  const tx = book(h, '2025-12-15', -1_500_000);
  h.apply([{ type: 'linkDeposit', depositId: 1, transactionId: tx, role: 'open' }]);
  h.apply([{ type: 'update', id: tx, input: { date: '2025-12-15', accountId: 1, text: 'Neu', lines: [{ categoryId: null, amountCents: -1_500_000 }] } }]);
  h.undo();
  expect(getDeposit(db, 1).links).toEqual([{ depositId: 1, transactionId: tx, role: 'open', date: '2025-12-15', cents: -1_500_000, shared: false }]);
});

test('deleting a linked booking drops the link, undo brings both back', () => {
  save(h, 1, 'Festgeld A');
  const tx = book(h, '2026-12-16', 1_542_000);
  h.apply([{ type: 'linkDeposit', depositId: 1, transactionId: tx, role: 'repayment' }]);
  h.apply([{ type: 'delete', id: tx }]);
  expect(getDeposit(db, 1).links).toEqual([]);
  h.undo();
  expect(getDeposit(db, 1).links).toHaveLength(1);
  h.redo();
  expect(getDeposit(db, 1).links).toEqual([]);
});

test('a booking belongs to one deposit', () => {
  save(h, 1, 'A'); save(h, 2, 'B');
  const tx = book(h, '2026-12-16', 1_542_000);
  h.apply([{ type: 'linkDeposit', depositId: 1, transactionId: tx, role: 'repayment' }]);
  expect(() => h.apply([{ type: 'linkDeposit', depositId: 2, transactionId: tx, role: 'repayment' }])).toThrow(BookingLinkedError);
  h.apply([{ type: 'unlinkDeposit', transactionId: tx }]);
  expect(getDeposit(db, 1).links).toEqual([]);
  h.undo();
  expect(getDeposit(db, 1).links).toHaveLength(1);
});

test('a renamed deposit keeps its old Excel name', () => {
  save(h, 1, 'Festgeld A'); save(h, 1, 'Nordbank');
  expect(findDepositByExcelName(db, ' festgeld a ')?.id).toBe(1);
  save(h, 2, 'Festgeld A');   // ein neues Festgeld übernimmt den Namen
  expect(findDepositByExcelName(db, 'Festgeld A')?.id).toBe(2);
  h.undo();
  expect(findDepositByExcelName(db, 'Festgeld A')?.id).toBe(1);
});

test('the Excel value survives a manual stand and is cleared with null', () => {
  save(h, 1, 'A');
  const v = { cents: 100, expression: null };
  h.apply([{ type: 'setDepositStand', depositId: 1, month: '2026-03', value: v, source: 'excel', excel: v }]);
  h.apply([{ type: 'setDepositStand', depositId: 1, month: '2026-03', value: null, source: 'manual' }]);
  expect(getDeposit(db, 1).stands).toEqual([{ month: '2026-03', value: null, source: 'manual', excel: v }]);
  h.apply([{ type: 'setDepositStand', depositId: 1, month: '2026-03', value: null, source: 'manual', excel: null }]);
  expect(getDeposit(db, 1).stands).toEqual([]);
});

test('invalid input is refused', () => {
  const bad = (patch: Partial<DepositTerms>) => () =>
    h.apply([{ type: 'saveDeposit', depositId: 1, name: 'A', terms: { ...TERMS, ...patch }, closedOn: null }]);
  for (const patch of [{ principalCents: 0 }, { principalCents: 1.5 }, { rateMilli: -1 }, { rateMilli: 100_001 }, { months: 0 }, { months: 361 }, { start: '2026-02-30' }]) {
    expect(bad(patch)).toThrow(InvalidDepositError);
  }
  save(h, 1, 'A');
  expect(() => save(h, 2, 'a')).toThrow(DuplicateNameError);
});

test('deposits do not change balances', () => {
  const before = JSON.stringify(balanceReport(db, '2026-03'));
  save(h, 1, 'A');
  expect(JSON.stringify(balanceReport(db, '2026-03'))).toBe(before);
});

test('undoing a rename gives the Excel name back to the deposit that had it', () => {
  save(h, 1, 'Bank A');
  save(h, 2, 'Raisin');
  h.apply([{ type: 'setDepositAlias', depositId: 1, name: 'Raisin' }]);
  save(h, 2, 'Bank B');
  expect(depositsByExcelName(db, 'Raisin').map((d) => d.id)).toEqual([2]);
  h.undo();
  expect(depositsByExcelName(db, 'Raisin').map((d) => d.id)).toEqual([1]);
});

test('undoing a savings account turned into a deposit gives the alias back', () => {
  save(h, 1, 'Bank A');
  h.apply([{ type: 'setDepositAlias', depositId: 1, name: 'Raisin' }]);
  const bank = createBankAccount(db, { name: 'Raisin', kind: 'savings' }).id;
  savingsToDeposit(db, h, bank);
  expect(depositsByExcelName(db, 'Raisin').map((d) => d.id)).toEqual([2]);
  h.undo();
  expect(depositsByExcelName(db, 'Raisin').map((d) => d.id)).toEqual([1]);
});

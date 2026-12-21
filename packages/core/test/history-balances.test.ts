import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { createBankAccount } from '../src/balances/bankAccounts';
import { createAccount } from '../src/ledger/accounts';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import { getTransaction, listTransactions } from '../src/ledger/transactions';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-histbal-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const balanceRow = (db: ReturnType<typeof freshDb>, bankAccountId: number, month: string) =>
  db.prepare('SELECT amount_cents, expression, source, excel_cents, excel_expression FROM balance_checks WHERE bank_account_id = ? AND month = ?')
    .get(bankAccountId, month) as Record<string, unknown> | undefined;

const splitRows = (db: ReturnType<typeof freshDb>) =>
  db.prepare('SELECT account_id, month, amount_cents FROM opening_split ORDER BY account_id').all();

test('undo and redo restore a balance, including the cleared state', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  const giro = createBankAccount(db, { name: 'Giro' }).id;
  h.apply([{ type: 'setBalance', bankAccountId: giro, month: '2026-06', value: { cents: 12345, expression: '1+1' }, source: 'manual' }]);
  expect(balanceRow(db, giro, '2026-06')).toMatchObject({ amount_cents: 12345, expression: '1+1', source: 'manual' });
  h.undo();
  expect(balanceRow(db, giro, '2026-06')).toBeUndefined();
  h.redo();
  expect(balanceRow(db, giro, '2026-06')).toMatchObject({ amount_cents: 12345 });
  h.apply([{ type: 'setBalance', bankAccountId: giro, month: '2026-06', value: null, source: 'manual' }]);
  expect(balanceRow(db, giro, '2026-06')).toBeUndefined();
  h.undo();
  expect(balanceRow(db, giro, '2026-06')).toMatchObject({ amount_cents: 12345 });
  h.redo();
  expect(balanceRow(db, giro, '2026-06')).toBeUndefined();
});

test('undo restores the previous split as a whole', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  const second = createAccount(db, 'Zweit').id;
  h.apply([{ type: 'setSplit', month: '2026-01', amounts: [{ accountId: 1, cents: 100 }, { accountId: second, cents: 200 }] }]);
  const before = splitRows(db);
  expect(before).toEqual([
    { account_id: 1, month: '2026-01', amount_cents: 100 },
    { account_id: second, month: '2026-01', amount_cents: 200 },
  ]);
  h.apply([{ type: 'setSplit', month: '2026-01', amounts: [{ accountId: 1, cents: 300 }] }]);
  expect(splitRows(db)).toEqual([{ account_id: 1, month: '2026-01', amount_cents: 300 }]);
  h.undo();
  expect(splitRows(db)).toEqual(before);
});

test('bookings, balances and totals in one batch are one undo step', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  const giro = createBankAccount(db, { name: 'Giro' }).id;
  h.apply([
    { type: 'create', input: { date: '2026-06-01', accountId: 1, text: 'A', lines: [{ categoryId: null, amountCents: -100 }] } },
    { type: 'setBalance', bankAccountId: giro, month: '2026-06', value: { cents: 999, expression: null }, source: 'manual' },
    { type: 'setOpeningTotal', month: '2026-06', cents: 5000, accountId: 1 },
  ]);
  expect(listTransactions(db, { month: '2026-06' })).toHaveLength(1);
  expect(balanceRow(db, giro, '2026-06')).toMatchObject({ amount_cents: 999 });
  expect(db.prepare('SELECT amount_cents FROM opening_totals WHERE month = ?').get('2026-06')).toEqual({ amount_cents: 5000 });
  h.undo();
  expect(h.canUndo).toBe(false);
  expect(listTransactions(db, { month: '2026-06' })).toEqual([]);
  expect(balanceRow(db, giro, '2026-06')).toBeUndefined();
  expect(db.prepare('SELECT count(*) AS n FROM opening_totals').get()).toEqual({ n: 0 });
  h.redo();
  expect(listTransactions(db, { month: '2026-06' })).toHaveLength(1);
  expect(balanceRow(db, giro, '2026-06')).toMatchObject({ amount_cents: 999 });
  expect(db.prepare('SELECT amount_cents FROM opening_totals WHERE month = ?').get('2026-06')).toEqual({ amount_cents: 5000 });
});

test('a correction keeps its flag when the booking is edited, undone and redone', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  const flag = (id: number) => (db.prepare('SELECT is_correction FROM transactions WHERE id = ?').get(id) as { is_correction: number }).is_correction;
  const [id] = h.apply([{ type: 'create', input: { date: '2026-06-01', accountId: 1, text: 'Korrektur', isCorrection: true,
    lines: [{ categoryId: null, amountCents: -100 }] } }]).created;
  expect(flag(id!)).toBe(1);
  h.apply([{ type: 'update', id: id!, input: { date: '2026-06-01', accountId: 1, text: 'Korrektur 2',
    lines: [{ id: getTransaction(db, id!).lines[0]!.id, categoryId: null, amountCents: -200 }] } }]);
  expect(flag(id!)).toBe(1);
  h.undo();
  expect(flag(id!)).toBe(1);
  h.redo();
  expect(flag(id!)).toBe(1);
  expect(getTransaction(db, id!).text).toBe('Korrektur 2');
});

test('a cleared value keeps the Excel state', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  const giro = createBankAccount(db, { name: 'Giro' }).id;
  h.apply([{ type: 'setBalance', bankAccountId: giro, month: '2026-06', value: { cents: 5000, expression: null }, source: 'manual',
    excel: { cents: 4900, expression: '49*100' } }]);
  h.apply([{ type: 'setBalance', bankAccountId: giro, month: '2026-06', value: null, source: 'manual' }]);
  expect(balanceRow(db, giro, '2026-06')).toEqual({
    amount_cents: null, expression: null, source: 'manual', excel_cents: 4900, excel_expression: '49*100',
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { InvalidAmountError, InvalidCategoryError, InvalidLinkError, InvalidTransactionError } from '../src/errors';
import { seedDefaults } from '../src/ledger/defaults';
import { listCategories } from '../src/ledger/categories';
import {
  createTransaction, deleteTransaction, dependentTransactionIds, getTransaction, listTransactions, updateTransaction,
} from '../src/ledger/transactions';
import type { TransactionInput } from '../src/ledger/types';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-tx-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const cat = (db: ReturnType<typeof freshDb>, name: string) =>
  (db.prepare('SELECT id FROM categories WHERE name = ? AND parent_id IS NOT NULL').get(name) as { id: number }).id;

const acc = 1;

test('creates a simple booking and lists it by month', () => {
  const db = freshDb();
  const tx = createTransaction(db, { date: '2026-06-03', accountId: 1, text: 'REWE', lines: [{ categoryId: cat(db, 'Lebensmittel'), amountCents: -3283 }] });
  expect(tx).toMatchObject({ date: '2026-06-03', dateIsEstimated: false, text: 'REWE', totalCents: null, excelNr: null });
  expect(tx.lines).toEqual([{ id: expect.any(Number), position: 0, categoryId: cat(db, 'Lebensmittel'), amountCents: -3283, expression: null, linkedLineId: null }]);
  createTransaction(db, { date: '2026-07-01', accountId: 1, text: 'Juli', lines: [{ categoryId: null, amountCents: -1 }] });
  expect(listTransactions(db, { month: '2026-06' }).map((t) => t.text)).toEqual(['REWE']);
  expect(listTransactions(db, { q: 'rew' }).map((t) => t.text)).toEqual(['REWE']);
});

test('evaluates expressions and validates input', () => {
  const db = freshDb();
  const tx = createTransaction(db, { date: '2026-06-03', accountId: 1, text: 'Tanken', lines: [{ categoryId: null, expression: '=-145-500' }] });
  expect(tx.lines[0]).toMatchObject({ amountCents: -64500, expression: '=-145-500' });
  const bad = (input: Partial<TransactionInput>) => () => createTransaction(db, { date: '2026-06-03', accountId: 1, text: '', lines: [{ categoryId: null, amountCents: 1 }], ...input });
  expect(bad({ date: '2026-02-30' })).toThrow(InvalidTransactionError);
  expect(bad({ accountId: 99 })).toThrow(InvalidTransactionError);
  expect(bad({ lines: [] })).toThrow(InvalidTransactionError);
  expect(bad({ lines: [{ categoryId: null, expression: '=1/0' }] })).toThrow(InvalidAmountError);
  expect(bad({ lines: [{ categoryId: null }] })).toThrow(InvalidAmountError);
  const parent = listCategories(db).find((c) => c.name === 'Mobilität')!.id;
  expect(bad({ lines: [{ categoryId: parent, amountCents: 1 }] })).toThrow(InvalidCategoryError);
});

test('computes the remainder of a split booking', () => {
  const db = freshDb();
  const tx = createTransaction(db, {
    date: '2026-06-10', accountId: 1, text: 'Möbelhaus', totalCents: -89347,
    lines: [{ categoryId: cat(db, 'Einrichtung') }, { categoryId: cat(db, 'Darlehn'), amountCents: -85099 }],
  });
  expect(tx.lines.map((l) => l.amountCents)).toEqual([-4248, -85099]);
  expect(() => createTransaction(db, { date: '2026-06-10', accountId: 1, text: 'x', totalCents: 100, lines: [{ categoryId: null }] })).toThrow(InvalidTransactionError);
});

test('linked lines follow their target and survive its deletion', () => {
  const db = freshDb();
  const repay = createTransaction(db, { date: '2026-07-01', accountId: 1, text: 'Rückzahlung', lines: [{ categoryId: cat(db, 'Darlehn'), amountCents: 85099 }] });
  const target = repay.lines[0]!.id;
  const loan = createTransaction(db, {
    date: '2026-06-10', accountId: 1, text: 'Möbelhaus', totalCents: -89347,
    lines: [{ categoryId: cat(db, 'Einrichtung') }, { categoryId: cat(db, 'Darlehn'), linkedLineId: target }],
  });
  expect(loan.lines.map((l) => l.amountCents)).toEqual([-4248, -85099]);
  updateTransaction(db, repay.id, { date: '2026-07-01', accountId: 1, text: 'Rückzahlung', lines: [{ id: target, categoryId: cat(db, 'Darlehn'), amountCents: 80000 }] });
  expect(getTransaction(db, loan.id).lines.map((l) => l.amountCents)).toEqual([-9347, -80000]);
  expect(dependentTransactionIds(db, [repay.id])).toEqual([loan.id]);
  expect(() => createTransaction(db, { date: '2026-06-11', accountId: 1, text: 'Kette', lines: [{ categoryId: null, linkedLineId: loan.lines[1]!.id }] })).toThrow(InvalidLinkError);
  deleteTransaction(db, repay.id);
  expect(getTransaction(db, loan.id).lines[1]).toMatchObject({ amountCents: -80000, linkedLineId: null });
});

test('update keeps line ids, adds and removes lines', () => {
  const db = freshDb();
  const tx = createTransaction(db, { date: '2026-06-03', accountId: 1, text: 'A', lines: [{ categoryId: null, amountCents: -100 }, { categoryId: null, amountCents: -200 }] });
  const [l0, l1] = tx.lines;
  const up = updateTransaction(db, tx.id, { date: '2026-06-04', accountId: 1, text: 'B', lines: [{ id: l1!.id, categoryId: null, amountCents: -250 }, { categoryId: null, amountCents: -5 }] });
  expect(up.lines.map((l) => [l.id === l1!.id, l.position, l.amountCents])).toEqual([[true, 0, -250], [false, 1, -5]]);
  expect(db.prepare('SELECT count(*) AS n FROM transaction_lines WHERE id = ?').get(l0!.id)).toEqual({ n: 0 });
});

test('rejects links onto a split remainder', () => {
  const db = freshDb();
  const split = createTransaction(db, {
    date: '2026-06-10', accountId: 1, text: 'Möbelhaus', totalCents: -89347,
    lines: [{ categoryId: cat(db, 'Einrichtung') }, { categoryId: cat(db, 'Darlehn'), amountCents: -85099 }],
  });
  const rest = split.lines[0]!.id;
  expect(() => createTransaction(db, { date: '2026-06-11', accountId: 1, text: 'Kette', lines: [{ categoryId: null, linkedLineId: rest }] })).toThrow(InvalidLinkError);
});

test('rejects linking a line that already has dependents', () => {
  const db = freshDb();
  const repay = createTransaction(db, { date: '2026-07-01', accountId: 1, text: 'Rückzahlung', lines: [{ categoryId: cat(db, 'Darlehn'), amountCents: 85099 }] });
  const target = repay.lines[0]!.id;
  createTransaction(db, {
    date: '2026-06-10', accountId: 1, text: 'Möbelhaus', totalCents: -89347,
    lines: [{ categoryId: cat(db, 'Einrichtung') }, { categoryId: cat(db, 'Darlehn'), linkedLineId: target }],
  });
  const other = createTransaction(db, { date: '2026-07-02', accountId: 1, text: 'Andere', lines: [{ categoryId: null, amountCents: -5 }] });
  expect(() => updateTransaction(db, repay.id, {
    date: '2026-07-01', accountId: 1, text: 'Rückzahlung',
    lines: [{ id: target, categoryId: cat(db, 'Darlehn'), linkedLineId: other.lines[0]!.id }],
  })).toThrow(InvalidLinkError);
});

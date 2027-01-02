import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { InvalidTransactionError, NothingToUndoError } from '../src/errors';
import { LedgerHistory } from '../src/ledger/history';
import { seedDefaults } from '../src/ledger/defaults';
import { getTransaction, listTransactions } from '../src/ledger/transactions';
import { deleteCategory } from '../src/ledger/categories';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-hist-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

test('one batch is one undo step', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  const line = { categoryId: null, amountCents: -100 };
  const r = h.apply([
    { type: 'create', input: { date: '2026-06-01', accountId: 1, text: 'A', lines: [line] } },
    { type: 'create', input: { date: '2026-06-02', accountId: 1, text: 'B', lines: [line] } },
  ]);
  expect(r.created).toHaveLength(2);
  expect(h.canUndo).toBe(true);
  h.undo();
  expect(listTransactions(db, { month: '2026-06' })).toEqual([]);
  expect(h.canRedo).toBe(true);
  h.redo();
  expect(listTransactions(db, { month: '2026-06' }).map((t) => [t.id, t.text])).toEqual([[r.created[0], 'A'], [r.created[1], 'B']]);
  expect(() => { h.undo(); h.undo(); }).toThrow(NothingToUndoError);
});

test('a failing op rolls back the whole batch', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  expect(() => h.apply([
    { type: 'create', input: { date: '2026-06-01', accountId: 1, text: 'A', lines: [{ categoryId: null, amountCents: 1 }] } },
    { type: 'create', input: { date: 'kaputt', accountId: 1, text: 'B', lines: [{ categoryId: null, amountCents: 1 }] } },
  ])).toThrow(InvalidTransactionError);
  expect(listTransactions(db, { month: '2026-06' })).toEqual([]);
  expect(h.canUndo).toBe(false);
});

test('undoing a delete restores ids, links and the import source', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  const [repayId] = h.apply([{ type: 'create', input: { date: '2026-07-01', accountId: 1, text: 'Rückzahlung', lines: [{ categoryId: null, amountCents: 85099 }] } }]).created;
  const target = getTransaction(db, repayId!).lines[0]!.id;
  const [loanId] = h.apply([{ type: 'create', input: { date: '2026-06-10', accountId: 1, text: 'Darlehen', lines: [{ categoryId: null, linkedLineId: target }] } }]).created;
  db.prepare("INSERT INTO import_sources VALUES (?, 'x.xlsx', 'Juli 2026', '2026-07', 5, '{}', '2026-12-18', 0)").run(repayId);
  h.apply([{ type: 'delete', id: repayId! }]);
  expect(getTransaction(db, loanId!).lines[0]!.linkedLineId).toBeNull();
  h.undo();
  const restored = getTransaction(db, repayId!);
  expect(restored).toMatchObject({ id: repayId, excelNr: 5 });
  expect(restored.lines[0]!.id).toBe(target);
  expect(getTransaction(db, loanId!).lines[0]).toMatchObject({ linkedLineId: target, amountCents: -85099 });
});

test('keeps at most limit steps', () => {
  const db = freshDb();
  const h = new LedgerHistory(db, 2);
  for (const text of ['A', 'B', 'C']) h.apply([{ type: 'create', input: { date: '2026-06-01', accountId: 1, text, lines: [{ categoryId: null, amountCents: 1 }] } }]);
  h.undo(); h.undo();
  expect(h.canUndo).toBe(false);
  expect(listTransactions(db, { month: '2026-06' }).map((t) => t.text)).toEqual(['A']);
});

test('undo and redo keep links from transitive dependents', () => {
  for (const mode of ['update', 'delete'] as const) {
    const db = freshDb();
    const h = new LedgerHistory(db);
    const [tId] = h.apply([{ type: 'create', input: { date: '2026-06-01', accountId: 1, text: 'T', lines: [{ categoryId: null, amountCents: -100 }] } }]).created;
    const t1 = getTransaction(db, tId!).lines[0]!.id;
    const [xId] = h.apply([{ type: 'create', input: { date: '2026-06-02', accountId: 1, text: 'X', lines: [
      { categoryId: null, linkedLineId: t1 },
      { categoryId: null, amountCents: -50 },
    ] } }]).created;
    const x2 = getTransaction(db, xId!).lines[1]!.id;
    const [yId] = h.apply([{ type: 'create', input: { date: '2026-06-03', accountId: 1, text: 'Y', lines: [{ categoryId: null, linkedLineId: x2 }] } }]).created;
    const op = mode === 'update'
      ? { type: 'update' as const, id: tId!, input: { date: '2026-06-01', accountId: 1, text: 'T', lines: [{ id: t1, categoryId: null, amountCents: -200 }] } }
      : { type: 'delete' as const, id: tId! };
    h.apply([op]);
    const y = () => getTransaction(db, yId!).lines[0];
    expect(y()).toMatchObject({ linkedLineId: x2, amountCents: 50 });
    h.undo();
    expect(getTransaction(db, tId!).lines[0]).toMatchObject({ id: t1, amountCents: -100 });
    expect(getTransaction(db, xId!).lines[0]).toMatchObject({ linkedLineId: t1, amountCents: 100 });
    expect(y()).toMatchObject({ linkedLineId: x2, amountCents: 50 });
    h.redo();
    expect(y()).toMatchObject({ linkedLineId: x2, amountCents: 50 });
    h.undo();
    expect(getTransaction(db, xId!).lines[1]).toMatchObject({ id: x2, amountCents: -50 });
    expect(y()).toMatchObject({ linkedLineId: x2, amountCents: 50 });
  }
});

test('apply with no operations is a no-op and keeps the redo stack', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  h.apply([{ type: 'create', input: { date: '2026-06-01', accountId: 1, text: 'A', lines: [{ categoryId: null, amountCents: 1 }] } }]);
  h.undo();
  expect(h.canRedo).toBe(true);
  expect(h.apply([])).toEqual({ created: [], updated: [], deleted: [] });
  expect(h.canUndo).toBe(false);
  expect(h.canRedo).toBe(true);
});

test('a step whose restore fails is discarded and the error is rethrown', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  const cat = db.prepare('SELECT id FROM categories WHERE name = ?').get('Lebensmittel') as { id: number };
  const [id] = h.apply([{ type: 'create', input: { date: '2026-06-01', accountId: 1, text: 'A', lines: [{ categoryId: cat.id, amountCents: -100 }] } }]).created;
  h.apply([{ type: 'update', id: id!, input: { date: '2026-06-01', accountId: 1, text: 'A', lines: [{ categoryId: null, amountCents: -100 }] } }]);
  deleteCategory(db, cat.id);
  expect(() => h.undo()).toThrow();
  expect(() => h.undo()).not.toThrow();
  expect(h.canUndo).toBe(false);
});

import { expect, test } from 'vitest';
import { blankBookingOp, editsToOps, pasteToEdits, type EditColumn } from '../../src/renderer/src/ledger/pasteBatch';
import { GEHALT, KFZ_BETRIEB, LEBENSMITTEL, lk, mkTx } from './fixtures';

test('a pasted block becomes one batch, new rows become creates, bad cells are skipped', () => {
  const txs = [mkTx({ id: 1, lines: [{ id: 10, categoryId: null, amountCents: -100 }] })];
  const { ops, skipped } = editsToOps([
    { row: 0, col: 'text', raw: 'REWE' }, { row: 0, col: 'amount', raw: '-32,83' },
    { row: 1, col: 'text', raw: 'Bäcker' }, { row: 1, col: 'amount', raw: 'abc' },
    { row: 2, col: 'text', raw: 'Tankstelle' }, { row: 2, col: 'category', raw: 'KFZ Betrieb' }, { row: 2, col: 'amount', raw: '=-60-8,10' },
  ], txs, lk, { accountId: 1 });
  expect(skipped).toBe(1);
  expect(ops).toHaveLength(3);
  expect(ops[0]).toMatchObject({ type: 'update', id: 1, input: { text: 'REWE', lines: [{ id: 10, amountCents: -3283 }] } });
  expect(ops[1]).toMatchObject({ type: 'create', input: { text: 'Bäcker', lines: [{ amountCents: 0 }] } });
  expect(ops[2]).toMatchObject({ type: 'create', input: { text: 'Tankstelle', lines: [{ categoryId: KFZ_BETRIEB, expression: '=-60-8,10' }] } });
});

test('a 3x3 block from row 0 reaches rows beyond the existing ones', () => {
  const block = [['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']];
  const edits = pasteToEdits([0, 0], block);
  expect(edits).toHaveLength(9);
  expect([...new Set(edits.map((e) => e.row))]).toEqual([0, 1, 2]);
  expect(edits[0]).toEqual({ row: 0, col: 'date', raw: 'a' });
  expect(edits[8]).toEqual({ row: 2, col: 'text', raw: 'i' });
});

test('columns beyond the last list column are cut off', () => {
  const edits = pasteToEdits([3, 0], [['x', 'y', 'z']]);
  expect(edits).toEqual([
    { row: 0, col: 'category', raw: 'x' },
    { row: 0, col: 'amount', raw: 'y' },
  ]);
});

test('rows without any non-empty value are ignored', () => {
  const edits = pasteToEdits([2, 5], [['', ' ', ''], ['Miete', '', '']]);
  expect(edits).toEqual([
    { row: 6, col: 'text', raw: 'Miete' },
    { row: 6, col: 'category', raw: '' },
    { row: 6, col: 'amount', raw: '' },
  ]);
});

test('matrix targets batch per row and clearing the only line deletes the booking', () => {
  const txs = [
    mkTx({ id: 1, lines: [{ id: 10, categoryId: LEBENSMITTEL, amountCents: -100 }] }),
    mkTx({ id: 2, lines: [{ id: 20, categoryId: GEHALT, amountCents: 900 }] }),
  ];
  const columns: EditColumn[] = ['text', { categoryId: LEBENSMITTEL }, { categoryId: GEHALT }];
  const edits = pasteToEdits([0, 0], [['REWE', '', ''], ['', '', '-5']], columns);
  const { ops, skipped } = editsToOps(edits, txs, lk, { accountId: 1 });
  expect(skipped).toBe(0);
  expect(ops).toEqual([
    { type: 'delete', id: 1 },
    { type: 'update', id: 2, input: expect.objectContaining({ lines: [expect.objectContaining({ id: 20, categoryId: GEHALT, amountCents: -500 })] }) },
  ]);
});

test('pasted rows past the last booking become creates, the former summary row included', () => {
  const txs = [mkTx({ id: 1, text: 'A' }), mkTx({ id: 2, text: 'B' })];
  const { ops, skipped } = editsToOps(
    pasteToEdits([2, 1], [['X'], ['Y'], ['Z']]),
    txs, lk, { accountId: 1 },
  );
  expect(skipped).toBe(0);
  expect(ops.map((op) => op.type)).toEqual(['update', 'create', 'create']);
});

test('a blank appended booking inherits date and account of the row above', () => {
  expect(blankBookingOp('2026-06', 1, { date: '2026-06-20', accountId: 2 })).toMatchObject({
    type: 'create', input: { date: '2026-06-20', accountId: 2 },
  });
  expect(blankBookingOp('2026-06', 1, { date: '2026-05-31', accountId: 2 })).toMatchObject({
    input: { date: '2026-06-01', accountId: 2 },
  });
  expect(blankBookingOp('2026-06', 1)).toMatchObject({ input: { accountId: 1 } });
});

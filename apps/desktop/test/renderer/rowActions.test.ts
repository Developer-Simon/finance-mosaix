import { expect, test } from 'vitest';
import { deleteOps, duplicateOps, menuTargets, moveToMonthOp } from '../../src/renderer/src/ledger/rowActions';
import { LEBENSMITTEL, mkTx } from './fixtures';

test('moveToMonthOp clamps the day to the last day of the target month', () => {
  const tx = mkTx({ id: 5, date: '2026-03-31' });
  expect(moveToMonthOp(tx, '2026-02')).toEqual({
    type: 'update',
    id: 5,
    input: expect.objectContaining({ date: '2026-02-28' }),
  });
  expect(moveToMonthOp(mkTx({ date: '2026-03-31' }), '2024-02')).toMatchObject({
    input: { date: '2024-02-29' },
  });
});

test('moveToMonthOp keeps dateIsEstimated', () => {
  const tx = mkTx({ date: '2026-03-10', dateIsEstimated: true });
  expect(moveToMonthOp(tx, '2026-05')).toMatchObject({ input: { date: '2026-05-10', dateIsEstimated: true } });
});

test('duplicateOps of a split line drops linkedLineId and keeps the amount', () => {
  const tx = mkTx({
    id: 9,
    date: '2026-06-04',
    excelNr: 42,
    lines: [{ id: 7, categoryId: LEBENSMITTEL, amountCents: -1250, linkedLineId: 7 }],
  });
  const ops = duplicateOps([tx]);
  expect(ops).toHaveLength(1);
  expect(ops[0]).toMatchObject({ type: 'create', input: { date: '2026-06-04', lines: [{ linkedLineId: null, amountCents: -1250 }] } });
  expect(ops[0]).not.toHaveProperty('source');
  expect(ops[0]!.type === 'create' && ops[0]!.input).not.toHaveProperty('excelNr');
});

test('deleteOps yields one delete per transaction', () => {
  expect(deleteOps([mkTx({ id: 1 }), mkTx({ id: 2 })])).toEqual([
    { type: 'delete', id: 1 },
    { type: 'delete', id: 2 },
  ]);
});

test('menuTargets uses the selection only when the clicked row is part of it', () => {
  const txs = [mkTx({ id: 10 }), mkTx({ id: 11 }), mkTx({ id: 12 }), mkTx({ id: 13 })];
  expect(menuTargets(3, [1, 2], txs)).toEqual([txs[3]]);
  expect(menuTargets(2, [1, 2], txs)).toEqual([txs[1], txs[2]]);
});

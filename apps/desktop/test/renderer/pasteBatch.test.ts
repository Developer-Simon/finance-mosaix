import { expect, test } from 'vitest';
import { editsToOps } from '../../src/renderer/src/ledger/pasteBatch';
import { KFZ_BETRIEB, lk, mkTx } from './fixtures';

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

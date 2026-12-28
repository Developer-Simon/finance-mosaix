import { describe, expect, test } from 'vitest';
import type { Account, BankAccount } from '@mosaix/core';
import { groupAccounts } from '../../src/renderer/src/accounts/groupAccounts';

const acc = (id: number, archived = false): Account => ({ id, name: `Konto ${id}`, archived });
const bank = (id: number, accountId: number | null, extra: Partial<BankAccount> = {}): BankAccount => ({
  id,
  name: `Bank ${id}`,
  iban: null,
  institution: null,
  kind: 'giro',
  accountId,
  rateMilli: null,
  rateChanges: [],
  sortOrder: id,
  archived: false,
  ...extra,
});

describe('groupAccounts', () => {
  test('one bank account is a pair, two are a group, none is plain', () => {
    const { items } = groupAccounts([acc(1), acc(2), acc(3)], [bank(10, 1), bank(11, 2), bank(12, 2)]);
    expect(items.map((item) => [item.account.id, item.kind])).toEqual([
      [1, 'pair'],
      [2, 'group'],
      [3, 'plain'],
    ]);
    expect(items[1]).toMatchObject({ kind: 'group', banks: [{ id: 11 }, { id: 12 }] });
  });

  test('an archived bank account counts', () => {
    const { items } = groupAccounts([acc(1)], [bank(10, 1, { archived: true })]);
    expect(items[0]).toMatchObject({ kind: 'pair', banks: [{ id: 10, archived: true }] });
  });

  test('a pair is archived only when both are', () => {
    const onlyAccount = groupAccounts([acc(1, true)], [bank(10, 1)]).items[0];
    const both = groupAccounts([acc(1, true)], [bank(10, 1, { archived: true })]).items[0];
    expect(onlyAccount).toMatchObject({ kind: 'pair', archived: false });
    expect(both).toMatchObject({ kind: 'pair', archived: true });
  });

  test('order follows the bank accounts, plain accounts come last', () => {
    const accounts = [acc(3), acc(1), acc(2)];
    const banks = [bank(10, 1, { sortOrder: 5 }), bank(11, 2, { sortOrder: 1 }), bank(12, null, { sortOrder: 0 })];
    const { items, unassigned } = groupAccounts(accounts, banks);
    expect(items.map((item) => item.account.id)).toEqual([2, 1, 3]);
    expect(unassigned.map((b) => b.id)).toEqual([12]);
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import { depositsByContractRef, getDeposit, listDeposits } from '../src/deposits/store';
import type { DepositTerms } from '../src/deposits/types';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-contract-ref-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

let db: Db;
let h: LedgerHistory;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
});

const T = (principalCents: number, start = '2025-06-01', months = 24): DepositTerms =>
  ({ principalCents, rateMilli: 2750, start, months, mode: 'end' });

const REF = 'FDA_111_222_333_444';
const withRef = (depositId: number, name: string, contractRef?: string | null) =>
  h.apply([{ type: 'saveDeposit', depositId, name, terms: T(1_000_000), closedOn: null, contractRef }]);
const owner = () => depositsByContractRef(db).get(REF);

test('the contract reference survives editing and follows undo', () => {
  withRef(1, 'A', REF);
  withRef(1, 'B');
  expect(owner()).toEqual({ id: 1, name: 'B' });
  h.apply([{ type: 'deleteDeposit', depositId: 1 }]);
  expect(owner()).toBeUndefined();
  h.undo();
  expect(owner()).toEqual({ id: 1, name: 'B' });
  h.undo(); h.undo();
  expect(owner()).toBeUndefined();
});

test('two deposits cannot share a contract reference', () => {
  withRef(1, 'A', REF);
  expect(() => withRef(2, 'B', REF)).toThrow();
  expect(listDeposits(db)).toHaveLength(1);
});

test('the reference is not part of the deposit data', () => {
  withRef(1, 'A', REF);
  expect(JSON.stringify(getDeposit(db, 1))).not.toContain(REF);
});

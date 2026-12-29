import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { listBankAccounts } from '../src/balances/bankAccounts';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { commitImport } from '../src/import';
import type { CommitRequest } from '../src/import/commit';
import type { ParsedSheet } from '../src/import/types';
import { listAccounts } from '../src/ledger/accounts';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';

const freshBook = () => {
  const db: Db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-atomic-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return { db, history: new LedgerHistory(db), backup: () => '/tmp/x' };
};

const sheet = (name: string, month: string, over: Partial<ParsedSheet> = {}): ParsedSheet => ({
  name, month, hidden: false, columns: [], rows: [], opening: null, issues: [], balances: null, deposits: null, portfolio: null, ...over,
});

const request = (sheets: ParsedSheet[], over: Partial<CommitRequest> = {}): CommitRequest => ({
  fileName: 'a.xlsx', data: new Uint8Array(), workbook: { sheets, skipped: [], sha256: 'x' },
  sheets: sheets.map((s) => ({ name: s.name, month: s.month! })), columns: {}, accounts: {}, decisions: {}, ...over,
});

const balance = (name: string) => ({ name, sheetRow: 1, cents: 100, expression: null });

test('two spellings of one balance name create one bank account', () => {
  const { db, history, backup } = freshBook();
  commitImport(db, history, backup, request([
    sheet('Mai', '2026-05', { balances: [balance('Trade Republic')] }),
    sheet('Juni', '2026-06', { balances: [balance('Trade republic')] }),
  ]));
  expect(listBankAccounts(db).map((a) => a.name)).toEqual(['Trade Republic']);
});

test('new ledger accounts that differ only in case are created once', () => {
  const { db, history, backup } = freshBook();
  commitImport(db, history, backup, request(
    [sheet('Mai', '2026-05', { balances: [balance('TR Cash')] })],
    { bankAccounts: { 'TR Cash': { create: { name: 'TR Cash', account: 'new:broker' } } }, accounts: { '': { create: { name: 'Broker' } } },
      workbook: { sheets: [sheet('Mai', '2026-05', { balances: [balance('TR Cash')], opening: { account: null, cents: 5 } })], skipped: [], sha256: 'x' } },
  ));
  expect(listAccounts(db).filter((a) => a.name.toLowerCase() === 'broker')).toHaveLength(1);
});

test('a failing write leaves no accounts behind, so the import can be repeated', () => {
  const { db, history, backup } = freshBook();
  const req = request([sheet('Mai', '2026-05', { balances: [balance('Trade Republic')] })]);
  const apply = vi.spyOn(history, 'apply').mockImplementationOnce(() => { throw new Error('write failed'); });

  expect(() => commitImport(db, history, backup, req)).toThrow('write failed');
  expect(listBankAccounts(db)).toEqual([]);
  expect(db.prepare('SELECT count(*) AS n FROM import_files').get()).toEqual({ n: 0 });

  apply.mockRestore();
  commitImport(db, history, backup, req);
  expect(listBankAccounts(db)).toHaveLength(1);
});

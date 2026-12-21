import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { BankAccountsDifferError } from '../src/errors';
import { seedDefaults } from '../src/ledger/defaults';
import {
  bankMergePreview, createBankAccount, findBankAccountByExcelName, listBankAccounts, mergeBankAccounts, saveBankAlias,
} from '../src/balances';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-merge-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const setBalance = (db: ReturnType<typeof freshDb>, accountId: number, month: string, cents: number) => {
  db.prepare(
    "INSERT INTO balance_checks (bank_account_id, month, amount_cents, source) VALUES (?, ?, ?, 'manual')",
  ).run(accountId, month, cents);
};

test('merge moves aliases, statements and missing balances', () => {
  const db = freshDb();
  const target = createBankAccount(db, { name: 'Giro' });
  const source = createBankAccount(db, { name: 'Sparkonto', iban: 'DE89 3704 0044 0532 0130 00' });
  saveBankAlias(db, 'Kontokorrent', source.id);
  setBalance(db, source.id, '2026-05', 100000);
  setBalance(db, source.id, '2026-06', 200000);
  setBalance(db, target.id, '2026-06', 300000);
  db.prepare(
    `INSERT INTO statements (bank_account_id, period_from, period_to, opening_cents, closing_cents, imported_at)
     VALUES (?, '2026-05-01', '2026-05-31', 0, 100000, '2026-06-01T00:00:00Z')`,
  ).run(source.id);

  const merged = mergeBankAccounts(db, source.id, target.id);

  expect(merged).toMatchObject({ id: target.id, name: 'Giro', iban: 'DE89370400440532013000' });
  expect(listBankAccounts(db).map((a) => a.id)).toEqual([target.id]);
  expect(findBankAccountByExcelName(db, 'Kontokorrent')?.id).toBe(target.id);
  expect(findBankAccountByExcelName(db, 'Sparkonto')?.id).toBe(target.id);
  expect(db.prepare('SELECT bank_account_id AS id FROM statements').all()).toEqual([{ id: target.id }]);
  expect(db.prepare('SELECT month, amount_cents AS cents FROM balance_checks WHERE bank_account_id = ? ORDER BY month')
    .all(target.id)).toEqual([{ month: '2026-05', cents: 100000 }, { month: '2026-06', cents: 300000 }]);
});

test('the preview lists only months with different balances, the target wins', () => {
  const db = freshDb();
  const target = createBankAccount(db, { name: 'Giro' });
  const source = createBankAccount(db, { name: 'Sparkonto' });
  setBalance(db, source.id, '2026-05', 100000);
  setBalance(db, source.id, '2026-06', 200000);
  setBalance(db, target.id, '2026-05', 100000);
  setBalance(db, target.id, '2026-06', 250000);

  expect(bankMergePreview(db, source.id, target.id)).toEqual({
    differing: [{ month: '2026-06', sourceCents: 200000, targetCents: 250000 }],
  });
  expect(listBankAccounts(db)).toHaveLength(2);

  mergeBankAccounts(db, source.id, target.id);
  expect(db.prepare('SELECT amount_cents AS cents FROM balance_checks WHERE bank_account_id = ? AND month = ?')
    .get(target.id, '2026-06')).toEqual({ cents: 250000 });
});

test('two IBANs are rejected', () => {
  const db = freshDb();
  const target = createBankAccount(db, { name: 'Giro', iban: 'DE89 3704 0044 0532 0130 00' });
  const source = createBankAccount(db, { name: 'Sparkonto', iban: 'DE62 3704 0044 0532 0130 01' });

  expect(() => bankMergePreview(db, source.id, target.id)).toThrow(BankAccountsDifferError);
  expect(() => mergeBankAccounts(db, source.id, target.id)).toThrow(BankAccountsDifferError);
  expect(() => mergeBankAccounts(db, target.id, target.id)).toThrow(BankAccountsDifferError);
  expect(listBankAccounts(db)).toHaveLength(2);
});

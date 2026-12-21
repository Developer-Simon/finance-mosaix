import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { BankAccountInUseError, DuplicateNameError, InvalidIbanError } from '../src/errors';
import { seedDefaults } from '../src/ledger/defaults';
import {
  createBankAccount, deleteBankAccount, findBankAccountByExcelName, listBankAccounts, saveBankAlias, updateBankAccount,
} from '../src/balances';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-bank-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

test('stores an IBAN without spaces and rejects a wrong check digit', () => {
  const db = freshDb();
  const giro = createBankAccount(db, { name: 'Giro', iban: 'DE89 3704 0044 0532 0130 00' });
  expect(giro).toMatchObject({ iban: 'DE89370400440532013000', kind: 'giro', archived: false });
  expect(() => createBankAccount(db, { name: 'Spar', iban: 'DE89 3704 0044 0532 0130 01' })).toThrow(InvalidIbanError);
  expect(createBankAccount(db, { name: 'Ohne IBAN', iban: '  ' }).iban).toBeNull();
});

test('renaming keeps the old name as an Excel alias', () => {
  const db = freshDb();
  const account = createBankAccount(db, { name: 'Account 01' });
  expect(updateBankAccount(db, account.id, { name: 'Giro' }).name).toBe('Giro');
  expect(findBankAccountByExcelName(db, 'account 01')?.name).toBe('Giro');
});

test('a new account takes over an alias with its name', () => {
  const db = freshDb();
  const old = createBankAccount(db, { name: 'Account 01' });
  updateBankAccount(db, old.id, { name: 'Giro' });
  const fund = createBankAccount(db, { name: 'Account 01' });
  expect(findBankAccountByExcelName(db, 'Account 01')?.id).toBe(fund.id);
});

test('an alias can point to an account explicitly', () => {
  const db = freshDb();
  const giro = createBankAccount(db, { name: 'Giro' });
  saveBankAlias(db, 'Kontokorrent', giro.id);
  expect(findBankAccountByExcelName(db, 'kontokorrent')?.id).toBe(giro.id);
  expect(findBankAccountByExcelName(db, 'Unbekannt')).toBeNull();
});

test('names and IBANs are unique', () => {
  const db = freshDb();
  createBankAccount(db, { name: 'Giro', iban: 'DE89370400440532013000' });
  expect(() => createBankAccount(db, { name: 'giro' })).toThrow(DuplicateNameError);
  expect(() => createBankAccount(db, { name: 'Spar', iban: 'DE89370400440532013000' })).toThrow(DuplicateNameError);
});

test('lists accounts by sort order and appends new ones', () => {
  const db = freshDb();
  const giro = createBankAccount(db, { name: 'Giro' });
  const spar = createBankAccount(db, { name: 'Spar', kind: 'savings' });
  updateBankAccount(db, giro.id, { sortOrder: 5 });
  expect(listBankAccounts(db).map((a) => [a.name, a.sortOrder])).toEqual([['Spar', 2], ['Giro', 5]]);
  expect(spar.sortOrder).toBe(2);
});

test('an account with a balance cannot be deleted', () => {
  const db = freshDb();
  const giro = createBankAccount(db, { name: 'Giro' });
  db.prepare(
    "INSERT INTO balance_checks (bank_account_id, month, amount_cents, source) VALUES (?, '2026-06', 100000, 'manual')",
  ).run(giro.id);
  expect(() => deleteBankAccount(db, giro.id)).toThrow(BankAccountInUseError);
  db.prepare('DELETE FROM balance_checks').run();
  deleteBankAccount(db, giro.id);
  expect(listBankAccounts(db)).toEqual([]);
});

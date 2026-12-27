import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { BankAccountInUseError, DuplicateNameError, InvalidCategoryError, InvalidDepositError, InvalidIbanError } from '../src/errors';
import { createCategory } from '../src/ledger/categories';
import { rememberedCategoryId, setTransferCategory, TRANSFER_CATEGORY } from '../src/ledger/metaCategory';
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

test('an account with statements cannot be deleted', () => {
  const db = freshDb();
  const giro = createBankAccount(db, { name: 'Giro' });
  db.prepare(
    `INSERT INTO statements (bank_account_id, period_from, period_to, opening_cents, closing_cents, imported_at)
     VALUES (?, '2026-05-01', '2026-05-31', 0, 0, '2026-06-01T00:00:00Z')`,
  ).run(giro.id);
  expect(() => deleteBankAccount(db, giro.id)).toThrow(BankAccountInUseError);
  db.prepare('DELETE FROM statements').run();
  deleteBankAccount(db, giro.id);
  expect(listBankAccounts(db)).toEqual([]);
});

test('the transfer category must be of kind transfer', () => {
  const db = freshDb();
  const expense = createCategory(db, { name: 'Test Ausgaben', parentId: null, kind: 'expense' });
  const transfer = createCategory(db, { name: 'Test Umbuchung', parentId: null, kind: 'transfer' });
  expect(() => setTransferCategory(db, expense.id)).toThrow(InvalidCategoryError);
  setTransferCategory(db, transfer.id);
  expect(rememberedCategoryId(db, TRANSFER_CATEGORY.key)).toBe(transfer.id);
});

test('the interest rate of a bank account is optional and survives a rename', () => {
  const db = freshDb();
  const tagesgeld = createBankAccount(db, { name: 'Tagesgeld' });
  expect(tagesgeld.rateMilli).toBeNull();
  const rated = updateBankAccount(db, tagesgeld.id, { rateMilli: 1800 });
  expect(rated.rateMilli).toBe(1800);
  expect(updateBankAccount(db, tagesgeld.id, { name: 'Tagesgeld neu' }).rateMilli).toBe(1800);
  expect(updateBankAccount(db, tagesgeld.id, { rateMilli: null }).rateMilli).toBeNull();
});

test('the interest rate must be between 0 and 100000 as an integer', () => {
  const db = freshDb();
  const tagesgeld = createBankAccount(db, { name: 'Tagesgeld' });
  for (const rateMilli of [-1, 100_001, 1.5]) {
    expect(() => updateBankAccount(db, tagesgeld.id, { rateMilli })).toThrow(InvalidDepositError);
  }
});

test('findBankAccountByExcelName returns the interest rate also via an alias', () => {
  const db = freshDb();
  const tagesgeld = createBankAccount(db, { name: 'Tagesgeld' });
  updateBankAccount(db, tagesgeld.id, { rateMilli: 1800 });
  updateBankAccount(db, tagesgeld.id, { name: 'Tagesgeld neu' });
  expect(findBankAccountByExcelName(db, 'Tagesgeld')).toMatchObject({ id: tagesgeld.id, rateMilli: 1800 });
});

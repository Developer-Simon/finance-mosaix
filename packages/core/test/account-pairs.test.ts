import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount, findAccountByAlias, listAccounts } from '../src/ledger/accounts';
import {
  createBankAccount, findBankAccountByExcelName, getBankAccount, listBankAccounts, updateBankAccount,
} from '../src/balances/bankAccounts';
import {
  createCombinedAccount, deleteCombinedAccount, orderBankAccounts, updateCombinedAccount,
} from '../src/balances/accountPairs';
import {
  AccountInUseError, DuplicateNameError, InvalidIbanError, InvalidTransactionError, NotFoundError,
} from '../src/errors';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-pairs-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const accountNamed = (db: Db, name: string) => listAccounts(db).find((a) => a.name === name);
const bankNamed = (db: Db, name: string) => listBankAccounts(db).find((b) => b.name === name);

const book = (db: Db, accountId: number) => {
  const id = Number(db.prepare(
    'INSERT INTO transactions (date, account_id, text, is_correction) VALUES (?, ?, ?, 0)',
  ).run('2026-06-15', accountId, 'Test').lastInsertRowid);
  db.prepare('INSERT INTO transaction_lines (transaction_id, position, amount_cents) VALUES (?, 0, ?)').run(id, 100);
};

const stand = (db: Db, bankAccountId: number) => {
  db.prepare(
    `INSERT INTO balance_checks (bank_account_id, month, amount_cents, expression, source, excel_cents, excel_expression)
     VALUES (?, '2026-06', 100, NULL, 'manual', NULL, NULL)`,
  ).run(bankAccountId);
};

test('renaming a pair renames both and keeps both old names', () => {
  const db = freshDb();
  const bank = createBankAccount(db, { name: 'Account 01' });
  const account = createCombinedAccount(db, { name: 'Konto A', bankAccountId: bank.id });
  updateCombinedAccount(db, account.id, { name: 'Giro' });
  expect(accountNamed(db, 'Giro')?.id).toBe(account.id);
  expect(getBankAccount(db, bank.id).name).toBe('Giro');
  expect(findAccountByAlias(db, 'Konto A')?.id).toBe(account.id);
  expect(findBankAccountByExcelName(db, 'Account 01')?.id).toBe(bank.id);
});

test('a name taken on either side changes nothing', () => {
  const db = freshDb();
  const bank = createBankAccount(db, { name: 'Bank Alt' });
  const account = createCombinedAccount(db, { name: 'Konto A', bankAccountId: bank.id });
  createAccount(db, 'X');
  expect(() => updateCombinedAccount(db, account.id, { name: 'X' })).toThrow(DuplicateNameError);
  expect(accountNamed(db, 'Konto A')).toBeDefined();
  expect(getBankAccount(db, bank.id).name).toBe('Bank Alt');

  createBankAccount(db, { name: 'Y' });
  expect(() => updateCombinedAccount(db, account.id, { name: 'Y' })).toThrow(DuplicateNameError);
  expect(accountNamed(db, 'Konto A')).toBeDefined();
  expect(getBankAccount(db, bank.id).name).toBe('Bank Alt');
});

test('changing only the case of a pair works', () => {
  const db = freshDb();
  const bank = createBankAccount(db, { name: 'giro' });
  const account = createCombinedAccount(db, { name: 'Giro', bankAccountId: bank.id });
  updateCombinedAccount(db, account.id, { name: 'GIRO' });
  expect(accountNamed(db, 'GIRO')?.id).toBe(account.id);
  expect(getBankAccount(db, bank.id).name).toBe('GIRO');
});

test('renaming an account with two bank accounts leaves them alone', () => {
  const db = freshDb();
  const account = createAccount(db, 'Sparen gesamt');
  createBankAccount(db, { name: 'Giro 1', accountId: account.id });
  createBankAccount(db, { name: 'Giro 2', accountId: account.id });
  updateCombinedAccount(db, account.id, { name: 'Alle' });
  expect(accountNamed(db, 'Alle')).toBeDefined();
  expect(bankNamed(db, 'Giro 1')).toBeDefined();
  expect(bankNamed(db, 'Giro 2')).toBeDefined();
});

test('an archived bank account counts: one active and one archived are no pair', () => {
  const db = freshDb();
  const account = createAccount(db, 'Konto B');
  createBankAccount(db, { name: 'B1', accountId: account.id });
  const second = createBankAccount(db, { name: 'B2', accountId: account.id });
  updateBankAccount(db, second.id, { archived: true });
  updateCombinedAccount(db, account.id, { name: 'Konto C' });
  expect(bankNamed(db, 'B1')).toBeDefined();
  expect(bankNamed(db, 'B2')?.archived).toBe(true);
  expect(accountNamed(db, 'Konto C')).toBeDefined();
});

test('archiving and restoring a pair changes both', () => {
  const db = freshDb();
  const bank = createBankAccount(db, { name: 'Pair Bank' });
  const account = createCombinedAccount(db, { name: 'Pair Konto', bankAccountId: bank.id });
  updateCombinedAccount(db, account.id, { archived: true });
  expect(listAccounts(db).find((a) => a.id === account.id)?.archived).toBe(true);
  expect(getBankAccount(db, bank.id).archived).toBe(true);
  updateCombinedAccount(db, account.id, { archived: false });
  expect(listAccounts(db).find((a) => a.id === account.id)?.archived).toBe(false);
  expect(getBankAccount(db, bank.id).archived).toBe(false);
});

test('archiving a group archives all, restoring only the account', () => {
  const db = freshDb();
  const account = createAccount(db, 'Gruppe');
  const b1 = createBankAccount(db, { name: 'G1', accountId: account.id });
  const b2 = createBankAccount(db, { name: 'G2', accountId: account.id });
  updateCombinedAccount(db, account.id, { archived: true });
  expect(getBankAccount(db, b1.id).archived).toBe(true);
  expect(getBankAccount(db, b2.id).archived).toBe(true);
  updateCombinedAccount(db, account.id, { archived: false });
  expect(listAccounts(db).find((a) => a.id === account.id)?.archived).toBe(false);
  expect(getBankAccount(db, b1.id).archived).toBe(true);
  expect(getBankAccount(db, b2.id).archived).toBe(true);
});

test('a half archived pair is aligned by archiving', () => {
  const db = freshDb();
  const bank = createBankAccount(db, { name: 'Halb Bank' });
  const account = createCombinedAccount(db, { name: 'Halb Konto', bankAccountId: bank.id });
  updateBankAccount(db, bank.id, { archived: true });
  updateCombinedAccount(db, account.id, { archived: true });
  expect(listAccounts(db).find((a) => a.id === account.id)?.archived).toBe(true);
  expect(getBankAccount(db, bank.id).archived).toBe(true);
});

test('deleting an unused pair removes both', () => {
  const db = freshDb();
  const bank = createBankAccount(db, { name: 'Weg Bank' });
  const account = createCombinedAccount(db, { name: 'Weg Konto', bankAccountId: bank.id });
  deleteCombinedAccount(db, account.id);
  expect(accountNamed(db, 'Weg Konto')).toBeUndefined();
  expect(bankNamed(db, 'Weg Bank')).toBeUndefined();
});

test('a pair with a balance, a statement, bookings or an opening stays complete', () => {
  const cases: [string, (db: Db, bankId: number, accountId: number) => void][] = [
    ['balance', (db, bankId) => stand(db, bankId)],
    ['statement', (db, bankId) => {
      db.prepare(
        'INSERT INTO statements (bank_account_id, period_from, period_to, opening_cents, closing_cents, imported_at) VALUES (?, ?, ?, 0, 0, ?)',
      ).run(bankId, '2026-06-01', '2026-06-30', '2026-06-30T00:00:00Z');
    }],
    ['bookings', (db, _bankId, accountId) => book(db, accountId)],
    ['opening', (db, _bankId, accountId) => {
      db.prepare('INSERT INTO opening_totals (month, amount_cents, account_id) VALUES (?, 0, ?)').run('2026-01', accountId);
    }],
  ];
  for (const [, setup] of cases) {
    const db = freshDb();
    const bank = createBankAccount(db, { name: 'Voll Bank' });
    const account = createCombinedAccount(db, { name: 'Voll Konto', bankAccountId: bank.id });
    setup(db, bank.id, account.id);
    expect(() => deleteCombinedAccount(db, account.id)).toThrow();
    expect(getBankAccount(db, bank.id).name).toBe('Voll Bank');
    expect(accountNamed(db, 'Voll Konto')).toBeDefined();
  }
});

test('a group cannot be deleted', () => {
  const db = freshDb();
  const account = createAccount(db, 'Gruppe löschen');
  createBankAccount(db, { name: 'GL1', accountId: account.id });
  createBankAccount(db, { name: 'GL2', accountId: account.id });
  expect(() => deleteCombinedAccount(db, account.id)).toThrow(AccountInUseError);
  expect(accountNamed(db, 'Gruppe löschen')).toBeDefined();
});

test('creates an account with a bank account in one step', () => {
  const db = freshDb();
  createCombinedAccount(db, { name: 'Neu Giro', bank: { iban: 'DE89 3704 0044 0532 0130 00' } });
  expect(accountNamed(db, 'Neu Giro')).toBeDefined();
  const bank = bankNamed(db, 'Neu Giro');
  expect(bank?.iban).toBe('DE89370400440532013000');
  expect(bank?.accountId).toBe(accountNamed(db, 'Neu Giro')?.id);
});

test('an invalid IBAN or a taken bank name creates nothing', () => {
  const db = freshDb();
  expect(() => createCombinedAccount(db, { name: 'Falsch', bank: { iban: 'DE00 0000' } })).toThrow(InvalidIbanError);
  expect(accountNamed(db, 'Falsch')).toBeUndefined();

  createBankAccount(db, { name: 'Vergeben' });
  expect(() => createCombinedAccount(db, { name: 'Vergeben', bank: {} })).toThrow(DuplicateNameError);
  expect(accountNamed(db, 'Vergeben')).toBeUndefined();
});

test('creates an account for an unassigned bank account', () => {
  const db = freshDb();
  const bank = createBankAccount(db, { name: 'Sparen' });
  const account = createCombinedAccount(db, { name: 'Sparkonto', bankAccountId: bank.id });
  expect(getBankAccount(db, bank.id).accountId).toBe(account.id);
  expect(getBankAccount(db, bank.id).name).toBe('Sparen');
  expect(() => createCombinedAccount(db, { name: 'Doppelt', bankAccountId: bank.id })).toThrow(InvalidTransactionError);
  expect(accountNamed(db, 'Doppelt')).toBeUndefined();
});

test('bank and bankAccountId together are rejected', () => {
  const db = freshDb();
  const bank = createBankAccount(db, { name: 'Beides' });
  expect(() => createCombinedAccount(db, { name: 'Beides Konto', bank: {}, bankAccountId: bank.id }))
    .toThrow(InvalidTransactionError);
  expect(accountNamed(db, 'Beides Konto')).toBeUndefined();
});

test('order takes every bank account once', () => {
  const db = freshDb();
  const a = createBankAccount(db, { name: 'O-A' });
  const b = createBankAccount(db, { name: 'O-B' });
  const c = createBankAccount(db, { name: 'O-C' });
  const ordered = orderBankAccounts(db, [c.id, a.id, b.id]);
  expect(ordered.map((x) => x.id)).toEqual([c.id, a.id, b.id]);
  expect(ordered.map((x) => x.sortOrder)).toEqual([1, 2, 3]);

  expect(() => orderBankAccounts(db, [a.id, b.id])).toThrow(NotFoundError);
  expect(() => orderBankAccounts(db, [a.id, a.id, b.id])).toThrow(NotFoundError);
  expect(() => orderBankAccounts(db, [a.id, b.id, c.id, 9999])).toThrow(NotFoundError);
  expect(listBankAccounts(db).map((x) => x.id)).toEqual([c.id, a.id, b.id]);
});

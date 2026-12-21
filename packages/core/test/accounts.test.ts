import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { AccountInUseError, DuplicateNameError, InvalidNameError, InvalidTransactionError, NotFoundError } from '../src/errors';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount, deleteAccount, findAccountByAlias, listAccounts, mergeAccount, updateAccount } from '../src/ledger/accounts';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-acc-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

test('creates, renames and archives accounts', () => {
  const db = freshDb();
  const giro = createAccount(db, ' Giro ');
  expect(giro).toMatchObject({ name: 'Giro', archived: false });
  expect(() => createAccount(db, 'giro')).toThrow(DuplicateNameError);
  expect(updateAccount(db, giro.id, { name: 'Girokonto', archived: true })).toMatchObject({ name: 'Girokonto', archived: true });
  expect(listAccounts(db).map((a) => a.name)).toEqual(['Girokonto', 'Haushalt']);
  expect(() => updateAccount(db, 999, { name: 'X' })).toThrow(NotFoundError);
});

test('rejects empty and overlong account names', () => {
  const db = freshDb();
  expect(() => createAccount(db, '   ')).toThrow(InvalidNameError);
  expect(() => createAccount(db, 'x'.repeat(61))).toThrow(InvalidNameError);
});

test('deletes an unused account and refuses one with bookings', () => {
  const db = freshDb();
  const giro = createAccount(db, 'Giro');
  deleteAccount(db, giro.id);
  expect(listAccounts(db).map((a) => a.name)).toEqual(['Haushalt']);
  expect(() => deleteAccount(db, giro.id)).toThrow(NotFoundError);
  db.prepare("INSERT INTO transactions (date, account_id, text) VALUES ('2026-06-01', 1, 'x')").run();
  expect(() => deleteAccount(db, 1)).toThrow(AccountInUseError);
});

test('merge moves split, totals and bank accounts and keeps the sum', () => {
  const db = freshDb();
  const giro = createAccount(db, 'Giro');
  db.prepare("INSERT INTO transactions (date, account_id, text) VALUES ('2026-06-01', ?, 'x')").run(giro.id);
  db.prepare("INSERT INTO opening_split (account_id, month, amount_cents) VALUES (1, '2026-01', 1000)").run();
  db.prepare("INSERT INTO opening_split (account_id, month, amount_cents) VALUES (?, '2026-01', 500)").run(giro.id);
  db.prepare("INSERT INTO opening_totals (month, amount_cents, account_id) VALUES ('2026-02', 300, ?)").run(giro.id);
  db.prepare("INSERT INTO bank_accounts (name, account_id) VALUES ('Girokonto Bank', ?)").run(giro.id);
  mergeAccount(db, giro.id, 1);
  expect(listAccounts(db).map((a) => a.name)).toEqual(['Haushalt']);
  expect((db.prepare('SELECT count(*) AS n FROM transactions WHERE account_id = 1').get() as { n: number }).n).toBe(1);
  expect(db.prepare('SELECT account_id, month, amount_cents FROM opening_split').all())
    .toEqual([{ account_id: 1, month: '2026-01', amount_cents: 1500 }]);
  expect(db.prepare('SELECT month, amount_cents, account_id FROM opening_totals').all())
    .toEqual([{ month: '2026-02', amount_cents: 300, account_id: 1 }]);
  expect(db.prepare('SELECT account_id FROM bank_accounts').all()).toEqual([{ account_id: 1 }]);
});

test('an account with an opening or a bank account cannot be deleted', () => {
  const db = freshDb();
  const opening = createAccount(db, 'Anfang');
  db.prepare("INSERT INTO opening_totals (month, amount_cents, account_id) VALUES ('2026-01', 100, ?)").run(opening.id);
  expect(() => deleteAccount(db, opening.id)).toThrow(AccountInUseError);
  const split = createAccount(db, 'Aufteilung');
  db.prepare("INSERT INTO opening_split (account_id, month, amount_cents) VALUES (?, '2026-01', 100)").run(split.id);
  expect(() => deleteAccount(db, split.id)).toThrow(AccountInUseError);
  const bank = createAccount(db, 'Bank');
  db.prepare("INSERT INTO bank_accounts (name, account_id) VALUES ('Bank Giro', ?)").run(bank.id);
  expect(() => deleteAccount(db, bank.id)).toThrow(AccountInUseError);
});

test('an archived source merged into an active target leaves the target active', () => {
  const db = freshDb();
  const giro = createAccount(db, 'Giro');
  updateAccount(db, giro.id, { archived: true });
  mergeAccount(db, giro.id, 1);
  expect(listAccounts(db)).toEqual([{ id: 1, name: 'Haushalt', archived: false }]);
});

test('refuses to merge an account into itself or with unknown accounts', () => {
  const db = freshDb();
  const giro = createAccount(db, 'Giro');
  expect(() => mergeAccount(db, giro.id, giro.id)).toThrow(InvalidTransactionError);
  expect(() => mergeAccount(db, giro.id, 999)).toThrow(NotFoundError);
  expect(() => mergeAccount(db, 999, giro.id)).toThrow(NotFoundError);
});

test('renaming keeps the old name as an alias', () => {
  const db = freshDb();
  const bank = createAccount(db, 'Bank');
  updateAccount(db, bank.id, { name: 'Girokonto' });
  expect(findAccountByAlias(db, 'bank')?.id).toBe(bank.id);
});

test('renaming back and forth leaves no alias on a used name', () => {
  const db = freshDb();
  const a = createAccount(db, 'A');
  updateAccount(db, a.id, { name: 'B' });
  updateAccount(db, a.id, { name: 'A' });
  expect(findAccountByAlias(db, 'B')?.id).toBe(a.id);
  expect(findAccountByAlias(db, 'A')).toBeNull();
});

test('changing only the case adds no alias', () => {
  const db = freshDb();
  const bank = createAccount(db, 'Bank');
  updateAccount(db, bank.id, { name: 'bank' });
  expect(db.prepare('SELECT count(*) AS n FROM account_aliases').get()).toEqual({ n: 0 });
});

test('a new account with an old name takes the name over', () => {
  const db = freshDb();
  const bank = createAccount(db, 'Bank');
  updateAccount(db, bank.id, { name: 'Girokonto' });
  createAccount(db, 'Bank');
  expect(findAccountByAlias(db, 'Bank')).toBeNull();
});

test('merge moves aliases and the source name to the target', () => {
  const db = freshDb();
  const source = createAccount(db, 'Alt');
  updateAccount(db, source.id, { name: 'Giro' });
  const target = createAccount(db, 'Ziel');
  mergeAccount(db, source.id, target.id);
  expect(findAccountByAlias(db, 'Alt')?.id).toBe(target.id);
  expect(findAccountByAlias(db, 'Giro')?.id).toBe(target.id);
});

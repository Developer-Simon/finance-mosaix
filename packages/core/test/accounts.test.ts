import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { AccountInUseError, DuplicateNameError, InvalidNameError, InvalidTransactionError, NotFoundError } from '../src/errors';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount, deleteAccount, listAccounts, mergeAccount, updateAccount } from '../src/ledger/accounts';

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

test('merges an account into another account', () => {
  const db = freshDb();
  const giro = createAccount(db, 'Giro');
  db.prepare("INSERT INTO transactions (date, account_id, text) VALUES ('2026-06-01', ?, 'x')").run(giro.id);
  db.prepare("INSERT INTO opening_balances (account_id, month, amount_cents) VALUES (1, '2026-01', 1000)").run();
  db.prepare("INSERT INTO opening_balances (account_id, month, amount_cents) VALUES (?, '2026-01', 500)").run(giro.id);
  db.prepare("INSERT INTO opening_balances (account_id, month, amount_cents) VALUES (?, '2026-02', 300)").run(giro.id);
  mergeAccount(db, giro.id, 1);
  expect(listAccounts(db).map((a) => a.name)).toEqual(['Haushalt']);
  expect((db.prepare('SELECT count(*) AS n FROM transactions WHERE account_id = 1').get() as { n: number }).n).toBe(1);
  expect(db.prepare('SELECT month, amount_cents FROM opening_balances WHERE account_id = 1 ORDER BY month').all())
    .toEqual([{ month: '2026-01', amount_cents: 1500 }, { month: '2026-02', amount_cents: 300 }]);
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

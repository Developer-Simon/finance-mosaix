import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { AccountInUseError, DuplicateNameError, InvalidNameError, NotFoundError } from '../src/errors';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount, deleteAccount, listAccounts, updateAccount } from '../src/ledger/accounts';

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

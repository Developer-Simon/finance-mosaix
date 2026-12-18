import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  assertValidPassword, isEncryptedFile, openDatabase, setDatabasePassword,
} from '../src/db/database';
import { InvalidPasswordError, PasswordRequiredError, WrongPasswordError } from '../src/errors';

let dir: string;
const header = (f: string) => fs.readFileSync(f).subarray(0, 15).toString('latin1');
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-db-')); });

describe('openDatabase', () => {
  test('creates a plaintext database with foreign keys on', () => {
    const f = path.join(dir, 'a.mosaix');
    const db = openDatabase(f, null);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(db.pragma('journal_mode', { simple: true })).toBe('delete');
    db.exec('CREATE TABLE t (x)');
    db.close();
    expect(header(f)).toBe('SQLite format 3');
    expect(isEncryptedFile(f)).toBe(false);
  });

  test('creates an encrypted database that needs the password', () => {
    const f = path.join(dir, 'b.mosaix');
    const db = openDatabase(f, 'geheim123');
    db.exec('CREATE TABLE t (x); INSERT INTO t VALUES (42)');
    db.close();
    expect(isEncryptedFile(f)).toBe(true);
    expect(() => openDatabase(f, null)).toThrow(PasswordRequiredError);
    expect(() => openDatabase(f, 'falsch123')).toThrow(WrongPasswordError);
    const again = openDatabase(f, 'geheim123');
    expect(again.prepare('SELECT x FROM t').get()).toEqual({ x: 42 });
    again.close();
  });

  test('accepts quotes and umlauts in the password', () => {
    const f = path.join(dir, 'c.mosaix');
    const pw = "pa'ss wörd";
    openDatabase(f, pw).close();
    expect(() => openDatabase(f, pw).close()).not.toThrow();
  });
});

describe('setDatabasePassword', () => {
  test('encrypts, changes and removes the password', () => {
    const f = path.join(dir, 'd.mosaix');
    let db = openDatabase(f, null);
    db.exec('CREATE TABLE t (x); INSERT INTO t VALUES (1)');
    setDatabasePassword(db, 'erstes-pw');
    db.close();
    expect(isEncryptedFile(f)).toBe(true);
    db = openDatabase(f, 'erstes-pw');
    setDatabasePassword(db, 'zweites-pw');
    db.close();
    expect(() => openDatabase(f, 'erstes-pw')).toThrow(WrongPasswordError);
    db = openDatabase(f, 'zweites-pw');
    setDatabasePassword(db, null);
    db.close();
    expect(header(f)).toBe('SQLite format 3');
    expect(openDatabase(f, null).prepare('SELECT x FROM t').get()).toEqual({ x: 1 });
  });

  test('rejects passwords shorter than 8 characters', () => {
    const db = openDatabase(path.join(dir, 'e.mosaix'), null);
    expect(() => setDatabasePassword(db, 'kurz')).toThrow(InvalidPasswordError);
    expect(() => assertValidPassword('1234567')).toThrow(InvalidPasswordError);
    expect(() => assertValidPassword('12345678')).not.toThrow();
  });
});

test('isEncryptedFile is false for missing and empty files', () => {
  expect(isEncryptedFile(path.join(dir, 'missing.mosaix'))).toBe(false);
  fs.writeFileSync(path.join(dir, 'empty.mosaix'), '');
  expect(isEncryptedFile(path.join(dir, 'empty.mosaix'))).toBe(false);
});

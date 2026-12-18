import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { BookRegistry } from '../src/books/registry';
import {
  BookNotFoundError, BookNotOpenError, CorruptIndexError, DuplicateBookError, InvalidBookNameError,
  InvalidPasswordError, PasswordRequiredError, WrongPasswordError,
} from '../src/errors';

let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-reg-')); });

test('creates plain and encrypted books and lists them', () => {
  const reg = new BookRegistry(dataDir);
  expect(reg.list()).toEqual([]);
  expect(reg.create({ name: '  Privat  ', password: null })).toEqual({ id: 'privat', name: 'Privat', encrypted: false, open: true });
  expect(reg.create({ name: 'Gemeinsam', password: 'geheim123' })).toEqual({ id: 'gemeinsam', name: 'Gemeinsam', encrypted: true, open: true });
  expect(reg.list().map((b) => b.id)).toEqual(['privat', 'gemeinsam']);
  expect(fs.existsSync(path.join(dataDir, 'books', 'privat.mosaix'))).toBe(true);
  expect(reg.get('privat').db.prepare("SELECT value FROM meta WHERE key = 'book_name'").get()).toEqual({ value: 'Privat' });
});

test('validates names and passwords', () => {
  const reg = new BookRegistry(dataDir);
  reg.create({ name: 'Privat', password: null });
  expect(() => reg.create({ name: 'PRIVAT', password: null })).toThrow(DuplicateBookError);
  expect(() => reg.create({ name: '   ', password: null })).toThrow(InvalidBookNameError);
  expect(() => reg.create({ name: 'x'.repeat(81), password: null })).toThrow(InvalidBookNameError);
  expect(() => reg.create({ name: 'Kurz', password: 'kurz' })).toThrow(InvalidPasswordError);
  expect(reg.create({ name: 'Privat!', password: null }).id).toBe('privat-2');
  const evil = reg.create({ name: '../../etc', password: null });
  expect(evil.id).toBe('etc');
  expect(fs.existsSync(path.join(dataDir, 'books', 'etc.mosaix'))).toBe(true);
});

test('opens books in a new registry instance', () => {
  const first = new BookRegistry(dataDir);
  first.create({ name: 'Privat', password: null });
  first.create({ name: 'Tresor', password: 'geheim123' });
  first.closeAll();
  const reg = new BookRegistry(dataDir);
  expect(reg.list().map((b) => b.open)).toEqual([false, false]);
  expect(() => reg.get('privat')).toThrow(BookNotOpenError);
  expect(reg.open('privat', null).open).toBe(true);
  expect(() => reg.open('tresor', null)).toThrow(PasswordRequiredError);
  expect(() => reg.open('tresor', 'falsch123')).toThrow(WrongPasswordError);
  expect(reg.open('tresor', 'geheim123')).toEqual({ id: 'tresor', name: 'Tresor', encrypted: true, open: true });
  expect(() => reg.open('gibtsnicht', null)).toThrow(BookNotFoundError);
});

test('changes the password with a backup first', () => {
  const reg = new BookRegistry(dataDir);
  reg.create({ name: 'Tresor', password: 'geheim123' });
  reg.setPassword('tresor', null);
  expect(reg.list()[0]?.encrypted).toBe(false);
  expect(fs.readdirSync(path.join(dataDir, 'backups', 'tresor'))).toHaveLength(1);
  reg.close('tresor');
  expect(() => reg.setPassword('tresor', 'neues-pw1')).toThrow(BookNotOpenError);
});

test('writes the index atomically and refuses a corrupt one', () => {
  const reg = new BookRegistry(dataDir);
  reg.create({ name: 'Privat', password: null });
  reg.closeAll();
  const index = path.join(dataDir, 'books', 'books.json');
  expect(fs.existsSync(`${index}.tmp`)).toBe(false);
  fs.writeFileSync(`${index}.tmp`, '{kaputt');
  expect(new BookRegistry(dataDir).list().map((b) => b.id)).toEqual(['privat']);
  fs.writeFileSync(index, '{kaputt');
  expect(() => new BookRegistry(dataDir)).toThrow(CorruptIndexError);
  expect(fs.readFileSync(index, 'utf8')).toBe('{kaputt');
});

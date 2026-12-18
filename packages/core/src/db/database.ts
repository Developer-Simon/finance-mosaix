import fs from 'node:fs';
import Database from 'better-sqlite3-multiple-ciphers';
import { InvalidPasswordError, PasswordRequiredError, WrongPasswordError } from '../errors';

export type Db = Database.Database;

export const MIN_PASSWORD_LENGTH = 8;

const SQLITE_HEADER = 'SQLite format 3\0';

function quote(pw: string): string {
  return `'${pw.replaceAll("'", "''")}'`;
}

function applyCipher(db: Db, password: string): void {
  db.pragma("cipher='sqlcipher'");
  db.pragma('legacy=4');
  db.pragma(`key=${quote(password)}`);
}

export function assertValidPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new InvalidPasswordError();
  }
}

export function openDatabase(file: string, password: string | null): Db {
  const db = new Database(file);
  try {
    if (password !== null) applyCipher(db, password);
    db.prepare('SELECT count(*) FROM sqlite_master').get();
  } catch (err) {
    db.close();
    if ((err as { code?: string }).code === 'SQLITE_NOTADB') {
      throw password === null ? new PasswordRequiredError() : new WrongPasswordError();
    }
    throw err;
  }
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = DELETE');
  return db;
}

export function isEncryptedFile(file: string): boolean {
  if (!fs.existsSync(file)) return false;
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(16);
    const read = fs.readSync(fd, buf, 0, 16, 0);
    if (read < 16) return false;
    return buf.toString('latin1') !== SQLITE_HEADER;
  } finally {
    fs.closeSync(fd);
  }
}

export function setDatabasePassword(db: Db, password: string | null): void {
  if (password === null) {
    db.pragma("rekey=''");
    return;
  }
  assertValidPassword(password);
  db.pragma("cipher='sqlcipher'");
  db.pragma('legacy=4');
  db.pragma(`rekey=${quote(password)}`);
}

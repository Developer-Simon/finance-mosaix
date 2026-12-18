import type { Db } from '../db/database';
import { AccountInUseError, DuplicateNameError, InvalidNameError, NotFoundError } from '../errors';
import type { Account } from './types';

interface AccountRow { id: number; name: string; archived: number }

const toAccount = (row: AccountRow): Account => ({ id: row.id, name: row.name, archived: row.archived === 1 });

function normalizeName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 60) throw new InvalidNameError('Der Name muss 1 bis 60 Zeichen lang sein.');
  return trimmed;
}

export function listAccounts(db: Db): Account[] {
  const rows = db.prepare('SELECT id, name, archived FROM accounts ORDER BY name COLLATE NOCASE').all() as AccountRow[];
  return rows.map(toAccount);
}

export function createAccount(db: Db, name: string): Account {
  const clean = normalizeName(name);
  const exists = db.prepare('SELECT 1 FROM accounts WHERE name = ? COLLATE NOCASE').get(clean);
  if (exists) throw new DuplicateNameError('An account with this name already exists.');
  const id = Number(db.prepare('INSERT INTO accounts (name) VALUES (?)').run(clean).lastInsertRowid);
  return { id, name: clean, archived: false };
}

export function updateAccount(db: Db, id: number, patch: { name?: string; archived?: boolean }): Account {
  const row = db.prepare('SELECT id, name, archived FROM accounts WHERE id = ?').get(id) as AccountRow | undefined;
  if (!row) throw new NotFoundError('The account was not found.');
  const name = patch.name === undefined ? row.name : normalizeName(patch.name);
  if (name.toLowerCase() !== row.name.toLowerCase()) {
    const clash = db.prepare('SELECT 1 FROM accounts WHERE name = ? COLLATE NOCASE AND id <> ?').get(name, id);
    if (clash) throw new DuplicateNameError('An account with this name already exists.');
  }
  const archived = patch.archived === undefined ? row.archived : patch.archived ? 1 : 0;
  db.prepare('UPDATE accounts SET name = ?, archived = ? WHERE id = ?').run(name, archived, id);
  return toAccount({ id, name, archived });
}

/** Löscht ein Konto, das keine Buchungen mehr hat. Benutzte Konten bleiben (archivieren statt löschen). */
export function deleteAccount(db: Db, id: number): void {
  const row = db.prepare('SELECT id FROM accounts WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('The account was not found.');
  const used = db.prepare('SELECT 1 FROM transactions WHERE account_id = ? LIMIT 1').get(id);
  if (used) throw new AccountInUseError('The account still has bookings.');
  db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
}

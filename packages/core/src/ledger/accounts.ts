import type { Db } from '../db/database';
import { DuplicateNameError, InvalidBookNameError, NotFoundError } from '../errors';
import type { Account } from './types';

interface AccountRow { id: number; name: string; archived: number }

const toAccount = (row: AccountRow): Account => ({ id: row.id, name: row.name, archived: row.archived === 1 });

function normalizeName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 60) throw new InvalidBookNameError('The account name must be 1 to 60 characters long.');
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

import type { Db } from '../db/database';
import {
  AccountInUseError, DuplicateNameError, InvalidNameError, InvalidTransactionError, NotFoundError,
} from '../errors';
import type { Account } from './types';

interface AccountRow { id: number; name: string; archived: number }

const toAccount = (row: AccountRow): Account => ({ id: row.id, name: row.name, archived: row.archived === 1 });

export function normalizeName(name: string): string {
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
  const hasOpening = db.prepare(
    `SELECT 1 FROM opening_totals WHERE account_id = ?
     UNION ALL SELECT 1 FROM opening_split WHERE account_id = ?
     UNION ALL SELECT 1 FROM bank_accounts WHERE account_id = ? LIMIT 1`,
  ).get(id, id, id);
  if (hasOpening) throw new AccountInUseError('The account still has an opening balance or a bank account.');
  db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
}

/** Führt ein Konto in ein anderes zusammen: Buchungen, Anfangssalden und Bankkonten wandern, das Quellkonto entfällt. */
export function mergeAccount(db: Db, sourceId: number, targetId: number): void {
  const exists = db.prepare('SELECT 1 FROM accounts WHERE id = ?');
  if (!exists.get(sourceId) || !exists.get(targetId)) throw new NotFoundError('The account was not found.');
  if (sourceId === targetId) throw new InvalidTransactionError('These accounts cannot be merged.');
  db.transaction(() => {
    db.prepare('UPDATE transactions SET account_id = ? WHERE account_id = ?').run(targetId, sourceId);
    db.prepare('UPDATE opening_totals SET account_id = ? WHERE account_id = ?').run(targetId, sourceId);
    db.prepare('UPDATE bank_accounts SET account_id = ? WHERE account_id = ?').run(targetId, sourceId);
    // opening_split enthält nur Zeilen eines Monats; gleiche Konten werden addiert.
    const split = db.prepare('SELECT month, amount_cents FROM opening_split WHERE account_id = ?')
      .get(sourceId) as { month: string; amount_cents: number } | undefined;
    if (split) {
      db.prepare('DELETE FROM opening_split WHERE account_id = ?').run(sourceId);
      db.prepare(
        `INSERT INTO opening_split (account_id, month, amount_cents) VALUES (?, ?, ?)
         ON CONFLICT (account_id) DO UPDATE SET amount_cents = amount_cents + excluded.amount_cents`,
      ).run(targetId, split.month, split.amount_cents);
    }
    db.prepare('DELETE FROM accounts WHERE id = ?').run(sourceId);
  })();
}

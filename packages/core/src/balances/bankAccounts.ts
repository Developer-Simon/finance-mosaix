import type { Db } from '../db/database';
import {
  BankAccountInUseError, DuplicateNameError, InvalidDepositError, InvalidIbanError, NotFoundError,
} from '../errors';
import { normalizeName } from '../ledger/accounts';

export type BankAccountKind = 'giro' | 'savings' | 'broker_cash';

export interface BankAccount {
  id: number;
  name: string;
  iban: string | null;
  institution: string | null;
  kind: BankAccountKind;
  accountId: number | null;
  sortOrder: number;
  archived: boolean;
  /** Zinssatz in Tausendstel Prozent (2750 = 2,75 %), null ohne Zinssatz. Gilt vor der ersten Zinsänderung. */
  rateMilli: number | null;
  /** Datierte Zinsänderungen, aufsteigend nach Datum. */
  rateChanges: RateChange[];
}

export interface RateChange { from: string; rateMilli: number }

/** Verzinst ist ein Tagesgeldkonto oder jedes Bankkonto mit Zinssatz oder Zinsänderung, etwa ein Verrechnungskonto. */
export function isInterestBearing(bank: Pick<BankAccount, 'kind' | 'rateMilli' | 'rateChanges'>): boolean {
  return bank.kind === 'savings' || bank.rateMilli !== null || bank.rateChanges.length > 0;
}

/** Der am Datum gültige Zinssatz: die letzte Änderung bis dahin, sonst der Satz von Beginn an. */
export function rateAt(bank: Pick<BankAccount, 'rateMilli' | 'rateChanges'>, date: string): number | null {
  return bank.rateChanges.filter((c) => c.from <= date).at(-1)?.rateMilli ?? bank.rateMilli;
}

export interface BankAccountInput {
  name: string;
  iban?: string | null;
  institution?: string | null;
  kind?: BankAccountKind;
  accountId?: number | null;
  rateMilli?: number | null;
}

interface BankAccountRow {
  id: number;
  name: string;
  iban: string | null;
  institution: string | null;
  kind: BankAccountKind;
  account_id: number | null;
  sort_order: number;
  archived: number;
  rate_milli: number | null;
}

const COLUMNS = 'id, name, iban, institution, kind, account_id, sort_order, archived, rate_milli';

const toBankAccount = (db: Db, row: BankAccountRow): BankAccount => ({
  id: row.id,
  name: row.name,
  iban: row.iban,
  institution: row.institution,
  kind: row.kind,
  accountId: row.account_id,
  sortOrder: row.sort_order,
  archived: row.archived === 1,
  rateMilli: row.rate_milli,
  rateChanges: db.prepare('SELECT from_date AS "from", rate_milli AS rateMilli FROM bank_rate_changes WHERE bank_account_id = ? ORDER BY from_date')
    .all(row.id) as RateChange[],
});

/** Zinssatz 0 bis 100 % in Tausendstel Prozent, ganzzahlig; null ist „ohne Zinssatz“. */
function checkRate(rateMilli: number | null): number | null {
  if (rateMilli === null) return null;
  if (!Number.isInteger(rateMilli) || rateMilli < 0 || rateMilli > 100_000) {
    throw new InvalidDepositError('The interest rate is invalid.');
  }
  return rateMilli;
}

/** Jedes Datum höchstens einmal, echte Kalendertage, Sätze wie beim Zinssatz. */
export function saveRateChanges(db: Db, id: number, changes: readonly RateChange[]): void {
  const dates = new Set<string>();
  for (const { from, rateMilli } of changes) {
    const time = Date.parse(`${from}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== from || dates.has(from)) {
      throw new InvalidDepositError('The date of the interest rate change is invalid.');
    }
    dates.add(from);
    checkRate(rateMilli);
  }
  db.prepare('DELETE FROM bank_rate_changes WHERE bank_account_id = ?').run(id);
  const insert = db.prepare('INSERT INTO bank_rate_changes (bank_account_id, from_date, rate_milli) VALUES (?, ?, ?)');
  for (const { from, rateMilli } of changes) insert.run(id, from, rateMilli);
}

/** Entfernt Leerzeichen, macht Großbuchstaben und prüft die IBAN mit Mod-97. Leer ergibt null. */
export function normalizeIban(iban: string | null | undefined): string | null {
  if (iban === undefined || iban === null) return null;
  const clean = iban.replace(/\s+/g, '').toUpperCase();
  if (clean === '') return null;
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(clean)) throw new InvalidIbanError();
  const rearranged = clean.slice(4) + clean.slice(0, 4);
  const numeric = [...rearranged]
    .map((ch) => (/[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch))
    .join('');
  if (BigInt(numeric) % 97n !== 1n) throw new InvalidIbanError();
  return clean;
}

function assertNameFree(db: Db, name: string, exceptId: number | null): void {
  const clash = db.prepare(
    'SELECT 1 FROM bank_accounts WHERE name = ? COLLATE NOCASE AND id IS NOT ?',
  ).get(name, exceptId);
  if (clash) throw new DuplicateNameError('A bank account with this name already exists.', 'bank_account');
}

function assertIbanFree(db: Db, iban: string | null, exceptId: number | null): void {
  if (iban === null) return;
  const clash = db.prepare('SELECT 1 FROM bank_accounts WHERE iban = ? AND id IS NOT ?').get(iban, exceptId);
  if (clash) throw new DuplicateNameError('A bank account with this IBAN already exists.');
}

function assertLedgerAccountExists(db: Db, accountId: number | null): void {
  if (accountId === null) return;
  if (!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(accountId)) {
    throw new NotFoundError('The account was not found.');
  }
}

function clearAlias(db: Db, name: string): void {
  db.prepare('DELETE FROM bank_account_aliases WHERE source_name = ? COLLATE NOCASE').run(name);
}

export function listBankAccounts(db: Db): BankAccount[] {
  const rows = db.prepare(`SELECT ${COLUMNS} FROM bank_accounts ORDER BY sort_order, id`).all() as BankAccountRow[];
  return rows.map((row) => toBankAccount(db, row));
}

export function createBankAccount(db: Db, input: BankAccountInput): BankAccount {
  const name = normalizeName(input.name);
  const iban = normalizeIban(input.iban);
  const institution = input.institution?.trim() || null;
  const accountId = input.accountId ?? null;
  const rateMilli = checkRate(input.rateMilli ?? null);
  assertNameFree(db, name, null);
  assertIbanFree(db, iban, null);
  assertLedgerAccountExists(db, accountId);
  const { next } = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM bank_accounts').get() as { next: number };
  const id = Number(db.prepare(
    `INSERT INTO bank_accounts (name, iban, institution, kind, account_id, sort_order, rate_milli)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(name, iban, institution, input.kind ?? 'giro', accountId, next, rateMilli).lastInsertRowid);
  // Ein neues Konto übernimmt den Excel-Namen, den vorher ein Alias trug.
  clearAlias(db, name);
  return getBankAccount(db, id);
}

/** Liest ein Bankkonto über seine Id; wirft NotFoundError, wenn es fehlt. */
export function getBankAccount(db: Db, id: number): BankAccount {
  const row = db.prepare(`SELECT ${COLUMNS} FROM bank_accounts WHERE id = ?`).get(id) as BankAccountRow | undefined;
  if (!row) throw new NotFoundError('The bank account was not found.');
  return toBankAccount(db, row);
}

export function updateBankAccount(
  db: Db,
  id: number,
  patch: Partial<BankAccountInput> & { sortOrder?: number; archived?: boolean; rateChanges?: RateChange[] },
): BankAccount {
  const row = db.prepare(`SELECT ${COLUMNS} FROM bank_accounts WHERE id = ?`).get(id) as BankAccountRow | undefined;
  if (!row) throw new NotFoundError('The bank account was not found.');
  const name = patch.name === undefined ? row.name : normalizeName(patch.name);
  const iban = patch.iban === undefined ? row.iban : normalizeIban(patch.iban);
  const institution = patch.institution === undefined ? row.institution : (patch.institution?.trim() || null);
  const kind = patch.kind ?? row.kind;
  const accountId = patch.accountId === undefined ? row.account_id : patch.accountId;
  const sortOrder = patch.sortOrder ?? row.sort_order;
  const archived = patch.archived === undefined ? row.archived : patch.archived ? 1 : 0;
  const rateMilli = patch.rateMilli === undefined ? row.rate_milli : checkRate(patch.rateMilli);
  assertNameFree(db, name, id);
  assertIbanFree(db, iban, id);
  assertLedgerAccountExists(db, accountId);
  if (name !== row.name) {
    // Der alte Name bleibt als Excel-Alias erhalten, damit alte Importe zugeordnet werden.
    db.prepare('INSERT OR REPLACE INTO bank_account_aliases (source_name, bank_account_id) VALUES (?, ?)').run(row.name, id);
  }
  if (patch.rateChanges !== undefined) saveRateChanges(db, id, patch.rateChanges);
  clearAlias(db, name);
  db.prepare(
    `UPDATE bank_accounts SET name = ?, iban = ?, institution = ?, kind = ?, account_id = ?, sort_order = ?, archived = ?, rate_milli = ?
     WHERE id = ?`,
  ).run(name, iban, institution, kind, accountId, sortOrder, archived, rateMilli, id);
  return getBankAccount(db, id);
}

/** Löscht ein Bankkonto ohne Kontostände und ohne Kontoauszüge. Konten mit Daten bleiben erhalten. */
export function deleteBankAccount(db: Db, id: number): void {
  const row = db.prepare('SELECT id FROM bank_accounts WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('The bank account was not found.');
  const hasBalance = db.prepare('SELECT 1 FROM balance_checks WHERE bank_account_id = ? LIMIT 1').get(id);
  const hasStatement = db.prepare('SELECT 1 FROM statements WHERE bank_account_id = ? LIMIT 1').get(id);
  if (hasBalance || hasStatement) throw new BankAccountInUseError();
  db.prepare('DELETE FROM bank_accounts WHERE id = ?').run(id);
}

/** Findet ein Bankkonto über einen Excel-Alias, sonst über seinen Namen. */
export function findBankAccountByExcelName(db: Db, name: string): BankAccount | null {
  const clean = name.trim();
  const viaAlias = db.prepare(
    `SELECT b.id, b.name, b.iban, b.institution, b.kind, b.account_id, b.sort_order, b.archived, b.rate_milli
       FROM bank_account_aliases a JOIN bank_accounts b ON b.id = a.bank_account_id
      WHERE a.source_name = ? COLLATE NOCASE`,
  ).get(clean) as BankAccountRow | undefined;
  if (viaAlias) return toBankAccount(db, viaAlias);
  const byName = db.prepare(`SELECT ${COLUMNS} FROM bank_accounts WHERE name = ? COLLATE NOCASE`)
    .get(clean) as BankAccountRow | undefined;
  return byName ? toBankAccount(db, byName) : null;
}

export function saveBankAlias(db: Db, name: string, bankAccountId: number): void {
  db.prepare('INSERT OR REPLACE INTO bank_account_aliases (source_name, bank_account_id) VALUES (?, ?)')
    .run(name.trim(), bankAccountId);
}

import { createBankAccount, getBankAccount, saveBankAlias } from '../balances/bankAccounts';
import { insertRow } from '../balances/store';
import type { Db } from '../db/database';
import { BankAccountInUseError, InvalidDepositError } from '../errors';
import type { LedgerHistory } from '../ledger/history';
import { standAt } from './calc';
import { applyDepositOp, getDeposit, nextDepositId, saveDepositAlias } from './store';

/** Festgeld ohne Laufzeit und Tagesgeld sind dasselbe Geld in zwei Tabellen; beide Richtungen sind ein Undo-Schritt. */

type Row = Record<string, unknown>;

export type ConvertOp =
  | { type: 'depositToSavings'; depositId: number; month: string }
  | { type: 'savingsToDeposit'; depositId: number; bankAccountId: number };

/** Bankkonten, die ein Schritt anlegt oder entfernt, samt Excel-Namen und Ständen; null = gab es nicht. */
export type BankSnapshot = Map<number, { account: Row; aliases: Row[]; balances: Row[]; rates: Row[]; marks: Row[] } | null>;

export function snapshotBanks(db: Db, ids: readonly number[]): BankSnapshot {
  const result: BankSnapshot = new Map();
  for (const id of new Set(ids)) {
    const account = db.prepare('SELECT * FROM bank_accounts WHERE id = ?').get(id) as Row | undefined;
    result.set(id, account === undefined ? null : {
      account,
      aliases: db.prepare('SELECT * FROM bank_account_aliases WHERE bank_account_id = ?').all(id) as Row[],
      balances: db.prepare('SELECT * FROM balance_checks WHERE bank_account_id = ?').all(id) as Row[],
      rates: db.prepare('SELECT * FROM bank_rate_changes WHERE bank_account_id = ?').all(id) as Row[],
      marks: db.prepare('SELECT * FROM interest_marks WHERE bank_account_id = ?').all(id) as Row[],
    });
  }
  return result;
}

function removeBank(db: Db, id: number): void {
  db.prepare('DELETE FROM balance_checks WHERE bank_account_id = ?').run(id);
  db.prepare('DELETE FROM bank_account_aliases WHERE bank_account_id = ?').run(id);
  db.prepare('DELETE FROM bank_accounts WHERE id = ?').run(id);
}

export function restoreBanks(db: Db, snap: BankSnapshot): void {
  for (const id of snap.keys()) removeBank(db, id);
  for (const entry of snap.values()) {
    if (!entry) continue;
    insertRow(db, 'bank_accounts', entry.account);
    for (const row of entry.aliases) insertRow(db, 'bank_account_aliases', row);
    for (const row of entry.balances) insertRow(db, 'balance_checks', row);
    for (const row of entry.rates) insertRow(db, 'bank_rate_changes', row);
    for (const row of entry.marks) insertRow(db, 'interest_marks', row);
  }
}

function toSavings(db: Db, depositId: number, month: string): number {
  const data = getDeposit(db, depositId);
  const { deposit, stands } = data;
  if (deposit.terms !== null || deposit.closedOn !== null) {
    throw new InvalidDepositError('Only a running deposit without a term can become a savings account.');
  }
  const bank = createBankAccount(db, { name: deposit.name, kind: 'savings' });
  // Ein Excel-Name, der mehreren Festgeldern gehört, bleibt bei ihnen: nur Aliase auf genau ein Festgeld wandern.
  const aliases = db.prepare(
    `SELECT source_name FROM deposit_aliases WHERE deposit_id = ?
       AND source_name NOT IN (SELECT source_name FROM deposit_aliases GROUP BY source_name HAVING COUNT(*) > 1)`,
  ).all(depositId) as { source_name: string }[];
  for (const alias of aliases) saveBankAlias(db, alias.source_name, bank.id);
  for (const stand of stands) {
    db.prepare(
      `INSERT INTO balance_checks (bank_account_id, month, amount_cents, expression, source, excel_cents, excel_expression)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(bank.id, stand.month, stand.value?.cents ?? null, stand.value?.expression ?? null, stand.source,
      stand.excel?.cents ?? null, stand.excel?.expression ?? null);
  }
  // Ein Festgeld schreibt seinen letzten Stand fort, ein Tagesgeld nicht: sonst fehlte das Geld im gezeigten Monat.
  const carried = standAt(data, month);
  if (carried.cents > 0) {
    db.prepare(
      `INSERT INTO balance_checks (bank_account_id, month, amount_cents, source) VALUES (?, ?, ?, 'manual')
       ON CONFLICT (bank_account_id, month) DO UPDATE SET amount_cents = COALESCE(amount_cents, excluded.amount_cents)`,
    ).run(bank.id, month, carried.cents);
  }
  applyDepositOp(db, { type: 'deleteDeposit', depositId });
  return bank.id;
}

function toDeposit(db: Db, bankAccountId: number, depositId: number): void {
  const bank = getBankAccount(db, bankAccountId);
  if (bank.kind !== 'savings') throw new InvalidDepositError('Only a savings account can become a deposit.');
  if (db.prepare('SELECT 1 FROM statements WHERE bank_account_id = ? LIMIT 1').get(bankAccountId)
    || db.prepare('SELECT 1 FROM statement_sources WHERE bank_account_id = ? LIMIT 1').get(bankAccountId)) {
    throw new BankAccountInUseError();
  }
  const checks = db.prepare(
    `SELECT month, amount_cents, expression, source, excel_cents, excel_expression
       FROM balance_checks WHERE bank_account_id = ?`,
  ).all(bankAccountId) as {
    month: string; amount_cents: number | null; expression: string | null; source: string;
    excel_cents: number | null; excel_expression: string | null;
  }[];
  const aliases = db.prepare('SELECT source_name FROM bank_account_aliases WHERE bank_account_id = ?')
    .all(bankAccountId) as { source_name: string }[];
  applyDepositOp(db, { type: 'saveDeposit', depositId, name: bank.name, terms: null, closedOn: null });
  for (const alias of aliases) saveDepositAlias(db, alias.source_name, depositId);
  for (const check of checks) {
    if (check.amount_cents === null && check.excel_cents === null) continue;
    applyDepositOp(db, {
      type: 'setDepositStand', depositId, month: check.month,
      value: check.amount_cents === null ? null : { cents: check.amount_cents, expression: check.expression },
      source: check.source === 'excel' ? 'excel' : 'manual',
      excel: check.excel_cents === null ? null : { cents: check.excel_cents, expression: check.excel_expression },
    });
  }
  removeBank(db, bankAccountId);
}

/** Wendet eine Umwandlung an; gibt die Id eines neu angelegten Bankkontos zurück, sonst null. */
export function applyConvertOp(db: Db, op: ConvertOp): number | null {
  if (op.type === 'depositToSavings') return toSavings(db, op.depositId, op.month);
  toDeposit(db, op.bankAccountId, op.depositId);
  return null;
}

/** Gibt die Id des neuen Bankkontos zurück. */
export function depositToSavings(db: Db, history: LedgerHistory, depositId: number, month: string): number {
  getDeposit(db, depositId);
  const before = (db.prepare('SELECT id FROM bank_accounts').all() as { id: number }[]).map((r) => r.id);
  history.apply([{ type: 'depositToSavings', depositId, month }]);
  return (db.prepare('SELECT id FROM bank_accounts').all() as { id: number }[]).find((r) => !before.includes(r.id))!.id;
}

/** Gibt die Id des neuen Festgelds zurück. */
export function savingsToDeposit(db: Db, history: LedgerHistory, bankAccountId: number): number {
  const depositId = nextDepositId(db);
  history.apply([{ type: 'savingsToDeposit', depositId, bankAccountId }]);
  return depositId;
}

import type { Db } from '../db/database';
import { InvalidAmountError, NotFoundError } from '../errors';
import { MAX_ABS_CENTS } from '../money';
import { saveRateChanges } from './bankAccounts';
import type { BalanceValue, LedgerOp, StateOp } from '../ledger/types';

type Row = Record<string, unknown>;

/**
 * Welche Stände, Eröffnungen und Zinsänderungen ein Batch berührt. split ist nur gesetzt, wenn er setSplit enthält.
 * rates: Bankkonten, deren Zinsänderungen der Batch ersetzt.
 */
export interface StateScope {
  balances: { bankAccountId: number; month: string }[];
  months: string[];
  split: boolean;
  rates: number[];
}

/** Rohzeilen des Umfangs zu einem Zeitpunkt. split ist leer, wenn der Umfang keine Aufteilung umfasst. */
export interface StateSnapshot { balances: Row[]; totals: Row[]; split: Row[]; rates: Row[] }

export const isStateOp = (op: LedgerOp): op is StateOp =>
  op.type === 'setBalance' || op.type === 'setSplit' || op.type === 'setOpeningTotal' || op.type === 'setRateChanges';

export function stateScope(ops: readonly LedgerOp[]): StateScope {
  const balances = new Map<string, { bankAccountId: number; month: string }>();
  const months = new Set<string>();
  const rates = new Set<number>();
  let split = false;
  for (const op of ops) {
    if (!isStateOp(op)) continue;
    if (op.type === 'setBalance') balances.set(`${op.bankAccountId}|${op.month}`, { bankAccountId: op.bankAccountId, month: op.month });
    else if (op.type === 'setOpeningTotal') months.add(op.month);
    else if (op.type === 'setRateChanges') rates.add(op.bankAccountId);
    else split = true;
  }
  return { balances: [...balances.values()], months: [...months], split, rates: [...rates] };
}

export function snapshotState(db: Db, scope: StateScope): StateSnapshot {
  const balances = scope.balances.flatMap(({ bankAccountId, month }) =>
    db.prepare('SELECT * FROM balance_checks WHERE bank_account_id = ? AND month = ?').all(bankAccountId, month) as Row[]);
  const totals = scope.months.flatMap((month) =>
    db.prepare('SELECT * FROM opening_totals WHERE month = ?').all(month) as Row[]);
  const split = scope.split ? (db.prepare('SELECT * FROM opening_split').all() as Row[]) : [];
  const rates = scope.rates.flatMap((bankAccountId) =>
    db.prepare('SELECT * FROM bank_rate_changes WHERE bank_account_id = ?').all(bankAccountId) as Row[]);
  return { balances, totals, split, rates };
}

export function insertRow(db: Db, table: string, row: Row): void {
  const columns = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...columns.map((c) => row[c] as number | string | null));
}

/** Löscht den Umfang und fügt den Snapshot ein. Aufrufer hält die Transaktion. */
export function restoreState(db: Db, scope: StateScope, snap: StateSnapshot): void {
  for (const { bankAccountId, month } of scope.balances) {
    db.prepare('DELETE FROM balance_checks WHERE bank_account_id = ? AND month = ?').run(bankAccountId, month);
  }
  for (const month of scope.months) db.prepare('DELETE FROM opening_totals WHERE month = ?').run(month);
  if (scope.split) db.prepare('DELETE FROM opening_split').run();
  for (const bankAccountId of scope.rates) db.prepare('DELETE FROM bank_rate_changes WHERE bank_account_id = ?').run(bankAccountId);
  for (const row of snap.balances) insertRow(db, 'balance_checks', row);
  for (const row of snap.totals) insertRow(db, 'opening_totals', row);
  for (const row of snap.split) insertRow(db, 'opening_split', row);
  // Ein inzwischen gelöschtes Bankkonto nimmt seine Zinsänderungen mit; sie werden übersprungen.
  for (const row of snap.rates) {
    if (db.prepare('SELECT 1 FROM bank_accounts WHERE id = ?').get(row.bank_account_id)) insertRow(db, 'bank_rate_changes', row);
  }
}

function assertCents(cents: number): void {
  if (!Number.isInteger(cents) || Math.abs(cents) > MAX_ABS_CENTS) throw new InvalidAmountError('Bitte einen gültigen Betrag eingeben.');
}

function assertValue(value: BalanceValue | null | undefined): void {
  if (value) assertCents(value.cents);
}

function writeBalance(db: Db, op: Extract<StateOp, { type: 'setBalance' }>): void {
  assertValue(op.value);
  assertValue(op.excel);
  if (op.statement) assertCents(op.statement.cents);
  const current = db.prepare(
    `SELECT amount_cents, expression, excel_cents, excel_expression, statement_cents, statement_decided_cents
       FROM balance_checks WHERE bank_account_id = ? AND month = ?`,
  ).get(op.bankAccountId, op.month) as {
    amount_cents: number | null; expression: string | null; excel_cents: number | null; excel_expression: string | null;
    statement_cents: number | null; statement_decided_cents: number | null;
  } | undefined;
  // excel undefined lässt den Excel-Zustand stehen, null löscht ihn.
  const keptExcel = current && current.excel_cents !== null ? { cents: current.excel_cents, expression: current.excel_expression } : null;
  const excel = op.excel === undefined ? keptExcel : op.excel;
  // Auszugswert: mit statement wird er gesetzt; sonst bleibt er, und ein geänderter Betrag gilt ihn als entschieden.
  const amountCents = op.value?.cents ?? null;
  const statementCents = op.statement ? op.statement.cents : (current?.statement_cents ?? null);
  let decidedCents = current?.statement_decided_cents ?? null;
  if (op.statement?.decided) decidedCents = op.statement.cents;
  else if (!op.statement && amountCents !== (current?.amount_cents ?? null) && statementCents !== null) decidedCents = statementCents;

  if (amountCents === null && excel === null && statementCents === null) {
    db.prepare('DELETE FROM balance_checks WHERE bank_account_id = ? AND month = ?').run(op.bankAccountId, op.month);
    return;
  }
  db.prepare(
    `INSERT OR REPLACE INTO balance_checks (bank_account_id, month, amount_cents, expression, source, excel_cents, excel_expression,
       statement_cents, statement_decided_cents)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(op.bankAccountId, op.month, amountCents, op.value?.expression ?? null, op.source,
    excel?.cents ?? null, excel?.expression ?? null, statementCents, decidedCents);
}

/** Schreibt eine Stand-, Aufteilungs-, Eröffnungs- oder Zinsänderungs-Operation. Liest op.id nicht. */
export function applyStateOp(db: Db, op: StateOp): void {
  if (op.type === 'setBalance') {
    writeBalance(db, op);
    return;
  }
  if (op.type === 'setRateChanges') {
    if (!db.prepare('SELECT 1 FROM bank_accounts WHERE id = ?').get(op.bankAccountId)) throw new NotFoundError('The bank account was not found.');
    saveRateChanges(db, op.bankAccountId, op.changes);
    return;
  }
  if (op.type === 'setSplit') {
    db.prepare('DELETE FROM opening_split').run();
    for (const amount of op.amounts) {
      assertCents(amount.cents);
      db.prepare('INSERT INTO opening_split (account_id, month, amount_cents) VALUES (?, ?, ?)')
        .run(amount.accountId, op.month, amount.cents);
    }
    return;
  }
  assertCents(op.cents);
  db.prepare('INSERT OR REPLACE INTO opening_totals (month, amount_cents, account_id) VALUES (?, ?, ?)')
    .run(op.month, op.cents, op.accountId);
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import { createBankAccount } from '../src/balances/bankAccounts';
import { decideStatementBalance, statementBalanceOp } from '../src/balances/actions';
import { balanceReport } from '../src/balances/report';
import { NotFoundError } from '../src/errors';

const MONTH = '2026-06';
// Konto 1 ist das Standardkonto „Bank“ im Buch.
const BANK = 1;

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-stmtbal-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const balanceRow = (db: Db, bankAccountId: number, month = MONTH) =>
  db.prepare(
    `SELECT amount_cents, expression, source, excel_cents, statement_cents, statement_decided_cents
       FROM balance_checks WHERE bank_account_id = ? AND month = ?`,
  ).get(bankAccountId, month) as Record<string, unknown> | undefined;

/** Wendet die Operation aus statementBalanceOp an, falls es eine gibt. */
const importStatement = (db: Db, history: LedgerHistory, bankAccountId: number, cents: number) => {
  const result = statementBalanceOp(db, bankAccountId, MONTH, cents);
  if (result.op) history.apply([result.op]);
  return result;
};

/** Stand per Hand, ohne Auszugswert. */
const manual = (history: LedgerHistory, bankAccountId: number, cents: number, expression: string | null = null) =>
  history.apply([{ type: 'setBalance', bankAccountId, month: MONTH, value: { cents, expression }, source: 'manual' }]);

test('an empty month takes the statement balance', () => {
  const db = freshDb();
  const history = new LedgerHistory(db);
  const giro = createBankAccount(db, { name: 'Giro', accountId: BANK }).id;

  const result = importStatement(db, history, giro, 12345);

  expect(result.conflict).toBe(false);
  expect(balanceRow(db, giro)).toMatchObject({
    amount_cents: 12345, expression: null, source: 'statement', statement_cents: 12345, statement_decided_cents: 12345,
  });
});

test('an equal balance keeps its source and expression', () => {
  const db = freshDb();
  const history = new LedgerHistory(db);
  const giro = createBankAccount(db, { name: 'Giro', accountId: BANK }).id;
  manual(history, giro, 12345, '1+1');

  const result = importStatement(db, history, giro, 12345);

  expect(result.conflict).toBe(false);
  expect(balanceRow(db, giro)).toMatchObject({
    amount_cents: 12345, expression: '1+1', source: 'manual', statement_cents: 12345, statement_decided_cents: 12345,
  });
});

test('a different balance stays valid and shows the statement value', () => {
  const db = freshDb();
  const history = new LedgerHistory(db);
  const giro = createBankAccount(db, { name: 'Giro', accountId: BANK }).id;
  manual(history, giro, 12345);

  const result = importStatement(db, history, giro, 12000);

  expect(result.conflict).toBe(true);
  expect(balanceRow(db, giro)).toMatchObject({
    amount_cents: 12345, source: 'manual', statement_cents: 12000, statement_decided_cents: null,
  });
  expect(balanceReport(db, MONTH).groups[0]!.rows[0]).toMatchObject({ cents: 12345, statementCents: 12000 });
});

test('taking and keeping both settle the difference, also for a repeated import', () => {
  const db = freshDb();
  const history = new LedgerHistory(db);
  const giro = createBankAccount(db, { name: 'Giro', accountId: BANK }).id;
  const other = createBankAccount(db, { name: 'Tagesgeld', accountId: BANK }).id;

  manual(history, giro, 12345);
  importStatement(db, history, giro, 12000);
  decideStatementBalance(db, history, giro, MONTH, true);
  expect(balanceRow(db, giro)).toMatchObject({ amount_cents: 12000, source: 'statement', statement_decided_cents: 12000 });
  expect(statementBalanceOp(db, giro, MONTH, 12000).op).toBeNull();
  expect(balanceReport(db, MONTH).groups[0]!.rows.find((r) => r.bankAccountId === giro)!.statementCents).toBeNull();

  manual(history, other, 500);
  importStatement(db, history, other, 700);
  decideStatementBalance(db, history, other, MONTH, false);
  expect(balanceRow(db, other)).toMatchObject({ amount_cents: 500, source: 'manual', statement_decided_cents: 700 });
  expect(statementBalanceOp(db, other, MONTH, 700).op).toBeNull();
  expect(balanceReport(db, MONTH).groups[0]!.rows.find((r) => r.bankAccountId === other)!.statementCents).toBeNull();

  // Ohne offene Abweichung gibt es nichts mehr zu entscheiden.
  expect(() => decideStatementBalance(db, history, other, MONTH, true)).toThrow(NotFoundError);
});

test('a manual change settles the difference, a repeated Excel import does not', () => {
  const db = freshDb();
  const history = new LedgerHistory(db);
  const giro = createBankAccount(db, { name: 'Giro', accountId: BANK }).id;
  manual(history, giro, 12345);
  importStatement(db, history, giro, 12000);

  // Excel mit dem gleichen Betrag wie in der App: die Abweichung bleibt offen.
  history.apply([{
    type: 'setBalance', bankAccountId: giro, month: MONTH, value: { cents: 12345, expression: null }, source: 'excel',
    excel: { cents: 12345, expression: null },
  }]);
  expect(balanceReport(db, MONTH).groups[0]!.rows[0]!.statementCents).toBe(12000);

  // Eine manuelle Änderung des Betrags übernimmt die Abweichung als entschieden.
  manual(history, giro, 11000);
  expect(balanceRow(db, giro)).toMatchObject({ amount_cents: 11000, statement_cents: 12000, statement_decided_cents: 12000 });
  expect(balanceReport(db, MONTH).groups[0]!.rows[0]!.statementCents).toBeNull();
});

test('a cleared balance is not refilled by the same statement', () => {
  const db = freshDb();
  const history = new LedgerHistory(db);
  const giro = createBankAccount(db, { name: 'Giro', accountId: BANK }).id;
  importStatement(db, history, giro, 12000);

  history.apply([{ type: 'setBalance', bankAccountId: giro, month: MONTH, value: null, source: 'manual' }]);

  // Die Zeile bleibt mit dem Auszugswert, der Betrag ist leer.
  expect(balanceRow(db, giro)).toMatchObject({ amount_cents: null, statement_cents: 12000, statement_decided_cents: 12000 });
  expect(statementBalanceOp(db, giro, MONTH, 12000).op).toBeNull();
});

test('undo restores an open difference', () => {
  const db = freshDb();
  const history = new LedgerHistory(db);
  const giro = createBankAccount(db, { name: 'Giro', accountId: BANK }).id;
  manual(history, giro, 12345);
  importStatement(db, history, giro, 12000);
  decideStatementBalance(db, history, giro, MONTH, true);
  expect(balanceReport(db, MONTH).groups[0]!.rows[0]!.statementCents).toBeNull();

  history.undo();

  expect(balanceRow(db, giro)).toMatchObject({ amount_cents: 12345, statement_cents: 12000, statement_decided_cents: null });
  expect(balanceReport(db, MONTH).groups[0]!.rows[0]!.statementCents).toBe(12000);
});

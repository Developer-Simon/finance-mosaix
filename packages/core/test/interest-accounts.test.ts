import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount } from '../src/ledger/accounts';
import { LedgerHistory } from '../src/ledger/history';
import { createBankAccount, updateBankAccount } from '../src/balances';
import { balanceReport } from '../src/balances/report';
import { savingsAccounts } from '../src/deposits/savings';
import { depositReport } from '../src/deposits/report';
import { linkBooking } from '../src/deposits/actions';
import type { DepositTerms } from '../src/deposits/types';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-interest-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

let db: Db;
let h: LedgerHistory;
let tr: number;
let trBank: number;
let gehalt: number;
let statementId: number | null;
let fingerprintCounter: number;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
  tr = createAccount(db, 'TR').id;
  gehalt = (db.prepare("SELECT id FROM categories WHERE name = 'Gehalt'").get() as { id: number }).id;
  trBank = createBankAccount(db, { name: 'Trade Republic', kind: 'broker_cash', accountId: tr, rateMilli: 2000 }).id;
  h.apply([{ type: 'setSplit', month: '2026-01', amounts: [{ accountId: tr, cents: 0 }] }]);
  statementId = null;
  fingerprintCounter = 0;
});

/** Bucht eine Einnahme auf das Buchungskonto TR und gibt die Buchungs-Id zurück. */
const bookOn = (accountId: number, date: string, cents: number, categoryId: number, text = 'Test'): number =>
  h.apply([{ type: 'create', input: { date, accountId, text, lines: [{ categoryId, amountCents: cents }] } }]).created[0]!;

/** Legt einmal je Test einen Kontoauszug für das Tagesgeld-Bankkonto an. */
const statement = (): number => {
  if (statementId === null) {
    statementId = Number(db.prepare(
      `INSERT INTO statements (bank_account_id, period_from, period_to, opening_cents, closing_cents, file_id, imported_at)
       VALUES (?, '2026-03-01', '2026-03-31', 0, 0, NULL, '2026-04-01T00:00:00Z')`,
    ).run(trBank).lastInsertRowid);
  }
  return statementId;
};

/** Hängt eine Auszugszeile an eine Buchung; lineId null zeigt auf die ganze Buchung. */
const source = (txId: number, line: { operation: string; counterparty: string | null; purpose: string; cents: number; lineId?: number | null }): void => {
  fingerprintCounter += 1;
  db.prepare(
    `INSERT INTO statement_sources (statement_id, bank_account_id, position, booking_date, value_date, amount_cents,
       counterparty, counterparty_iban, operation, purpose, raw_text, fingerprint, occurrence, transaction_id, skipped, line_id)
     VALUES (?, ?, ?, '2026-03-31', '2026-03-31', ?, ?, NULL, ?, ?, ?, ?, 1, ?, 0, ?)`,
  ).run(
    statement(), trBank, fingerprintCounter, line.cents, line.counterparty, line.operation, line.purpose,
    line.operation, `fp-${fingerprintCounter}`, txId, line.lineId ?? null,
  );
};

const interest = () => savingsAccounts(db, ['2026-03'])[0]!.interest;

test('salary and refunds on a clearing account are not interest', () => {
  const salary = bookOn(tr, '2026-03-07', 210_000, gehalt, 'Beispiel GmbH');
  const refund = bookOn(tr, '2026-03-14', 9_000, gehalt, 'Erstattung');
  const credit = bookOn(tr, '2026-03-10', 410, gehalt, 'Gutschrift');
  source(salary, { operation: 'Überweisung', counterparty: 'Beispiel GmbH Gehalt', purpose: '', cents: 210_000 });
  source(refund, { operation: 'Überweisung', counterparty: 'Pinterest Europe', purpose: '', cents: 9_000 });
  source(credit, { operation: 'Zinsen', counterparty: 'Gutschrift', purpose: '', cents: 410 });
  expect(interest()).toEqual(new Map([['2026-03', 410]]));   // Auszugstext zählt, nicht der Buchungstext
  expect(savingsAccounts(db, ['2026-03'])[0]!.stands.get('2026-03')).toBe(219_410);
});

test('the statement text wins over the booking text', () => {
  const tx = bookOn(tr, '2026-03-14', 9_000, gehalt, 'Zinsen');
  source(tx, { operation: 'Überweisung', counterparty: 'Erstattung', purpose: '', cents: 9_000 });
  expect(interest()).toEqual(new Map());
});

test('without a statement the booking text decides', () => {
  bookOn(tr, '2026-03-10', 410, gehalt, 'ZINSEN März');
  bookOn(tr, '2026-03-11', 120, gehalt, 'Interest payment');
  bookOn(tr, '2026-03-12', 5_000, gehalt, 'Pinterest');
  expect(interest()).toEqual(new Map([['2026-03', 530]]));
});

test('on a shared ledger account only the own statement lines count', () => {
  createBankAccount(db, { name: 'Giro', accountId: tr });
  bookOn(tr, '2026-03-10', 410, gehalt, 'Zinsen');
  expect(interest()).toBeNull();
  const tx = bookOn(tr, '2026-03-28', 120, gehalt, 'Gutschrift');
  source(tx, { operation: 'Zinsen', counterparty: null, purpose: '', cents: 120 });
  expect(interest()).toEqual(new Map([['2026-03', 120]]));
});

test('two sources of one combined booking count its line once', () => {
  const tx = bookOn(tr, '2026-03-10', 530, gehalt, 'Zinsen');
  source(tx, { operation: 'Zinsen', counterparty: null, purpose: '', cents: 410 });
  source(tx, { operation: 'Zinsen', counterparty: null, purpose: '', cents: 120 });
  expect(interest()).toEqual(new Map([['2026-03', 530]]));
});

test('a source tied to one line does not mark the other lines', () => {
  // Buchung mit zwei Einnahmezeilen 410 und 210.000, Quelle „Zinsen“ zeigt auf die erste, „Gehalt“ auf die zweite.
  const tx = h.apply([{
    type: 'create',
    input: {
      date: '2026-03-10', accountId: tr, text: 'Sammelbuchung',
      lines: [{ categoryId: gehalt, amountCents: 410 }, { categoryId: gehalt, amountCents: 210_000 }],
    },
  }]).created[0]!;
  const [first, second] = (db.prepare('SELECT id FROM transaction_lines WHERE transaction_id = ? ORDER BY id').all(tx) as { id: number }[]);
  source(tx, { operation: 'Zinsen', counterparty: null, purpose: '', cents: 410, lineId: first!.id });
  source(tx, { operation: 'Gehalt', counterparty: null, purpose: '', cents: 210_000, lineId: second!.id });
  expect(interest()).toEqual(new Map([['2026-03', 410]]));
});

test('a line without its own source does not count by booking text on a shared account', () => {
  // Zwei Bankkonten am Buchungskonto tr; nur die erste Zeile (410) hat eine Quelle „Zinsen“, die zweite (210.000) keine.
  createBankAccount(db, { name: 'Giro', accountId: tr });
  const tx = h.apply([{
    type: 'create',
    input: {
      date: '2026-03-10', accountId: tr, text: 'Zinsen',
      lines: [{ categoryId: gehalt, amountCents: 410 }, { categoryId: gehalt, amountCents: 210_000 }],
    },
  }]).created[0]!;
  const [first] = (db.prepare('SELECT id FROM transaction_lines WHERE transaction_id = ? ORDER BY id').all(tx) as { id: number }[]);
  source(tx, { operation: 'Zinsen', counterparty: null, purpose: '', cents: 410, lineId: first!.id });
  expect(interest()).toEqual(new Map([['2026-03', 410]]));
});

test('interest paid out by a linked deposit is not counted again', () => {
  const terms: DepositTerms = { principalCents: 1_500_000, rateMilli: 2800, start: '2025-03-10', months: 24, mode: 'payout' };
  h.apply([{ type: 'saveDeposit', depositId: 1, name: 'Festgeld', terms, closedOn: null }]);
  const tx = bookOn(tr, '2026-03-10', 42_000, gehalt, 'Zinsen Festgeld');
  linkBooking(db, h, 1, tx, 'interest');
  expect(interest()).toEqual(new Map());
  expect(depositReport(db, '2026-03', '2026-03-31').receivedCents).toBe(42_000);
});

test('the rate decides whether the account appears, balances stay the same', () => {
  bookOn(tr, '2026-03-10', 410, gehalt, 'Zinsen');
  const before = balanceReport(db, '2026-03');
  updateBankAccount(db, trBank, { rateMilli: null });
  expect(savingsAccounts(db, ['2026-03'])).toEqual([]);
  updateBankAccount(db, trBank, { rateMilli: 0 });
  expect(savingsAccounts(db, ['2026-03']).map((a) => a.name)).toEqual(['Trade Republic']);
  expect(balanceReport(db, '2026-03')).toEqual(before);
  updateBankAccount(db, trBank, { archived: true });
  expect(savingsAccounts(db, ['2026-03'])).toEqual([]);
});

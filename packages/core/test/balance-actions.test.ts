import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount } from '../src/ledger/accounts';
import { updateCategory } from '../src/ledger/categories';
import { LedgerHistory } from '../src/ledger/history';
import { createBankAccount } from '../src/balances/bankAccounts';
import { applyCorrection, applySplit, proposeSplit, setBalance } from '../src/balances/actions';
import { balanceReport } from '../src/balances/report';
import { BalancesIncompleteError, InvalidAmountError, NothingToCorrectError } from '../src/errors';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-actions-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

// Konto 1 ist das Standardkonto „Haushalt“ im Buch.
const BANK = 1;

const total = (db: Db, month: string, cents: number, account: number) => {
  db.prepare('INSERT INTO opening_totals (month, amount_cents, account_id) VALUES (?, ?, ?)').run(month, cents, account);
};

const book = (db: Db, date: string, account: number, cents: number) => {
  const id = Number(db.prepare(
    'INSERT INTO transactions (date, account_id, text, is_correction) VALUES (?, ?, ?, 0)',
  ).run(date, account, 'Test').lastInsertRowid);
  db.prepare('INSERT INTO transaction_lines (transaction_id, position, amount_cents) VALUES (?, 0, ?)').run(id, cents);
};

const stand = (db: Db, bankAccountId: number, month: string, cents: number) => {
  db.prepare(
    `INSERT OR REPLACE INTO balance_checks (bank_account_id, month, amount_cents, expression, source, excel_cents, excel_expression)
     VALUES (?, ?, ?, NULL, 'manual', NULL, NULL)`,
  ).run(bankAccountId, month, cents);
};

/** Juni-Beispiel: drei Bankkonten am Bank-Konto, ein Broker-Konto mit eigenem Buchungskonto. */
const juneExample = () => {
  const db = freshDb();
  const broker = createAccount(db, 'Broker').id;
  const giro1 = createBankAccount(db, { name: 'Giro 1', accountId: BANK }).id;
  const giro2 = createBankAccount(db, { name: 'Giro 2', accountId: BANK }).id;
  const giro3 = createBankAccount(db, { name: 'Giro 3', accountId: BANK }).id;
  const brokerCash = createBankAccount(db, { name: 'Broker-Konto', kind: 'broker_cash', accountId: broker }).id;
  total(db, '2026-06', 6795400, BANK);
  book(db, '2026-06-15', BANK, 62098);
  stand(db, giro1, '2026-06', 335023);
  stand(db, giro2, '2026-06', 1688985);
  stand(db, giro3, '2026-06', 257291);
  stand(db, brokerCash, '2026-06', 4574367);
  return { db, broker, giro1, giro2, giro3, brokerCash, h: new LedgerHistory(db) };
};

const groupOf = (db: Db, month: string, accountId: number) =>
  balanceReport(db, month).groups.find((g) => g.accountId === accountId)!;

const correctionCount = (db: Db) =>
  (db.prepare('SELECT count(*) AS n FROM transactions WHERE is_correction = 1').get() as { n: number }).n;

test('split keeps the Excel total and leaves the rest on the Excel account', () => {
  const { db, broker, h } = juneExample();
  const spy = vi.spyOn(h, 'apply');
  const proposal = proposeSplit(db, '2026-06');
  expect(proposal.remainderAccountId).toBe(BANK);
  expect(Object.fromEntries(proposal.amounts.map((a) => [a.accountId, a.cents]))).toEqual({ [broker]: 4574367, [BANK]: 2221033 });

  applySplit(db, h, '2026-06');
  expect(spy).toHaveBeenCalledTimes(1);
  const report = balanceReport(db, '2026-06');
  expect(report.perAccount).toBe(true);
  expect(report.total.bookedCents).toBe(6857498);
  expect(groupOf(db, '2026-06', BANK).diffCents).toBe(-1832);
  expect(groupOf(db, '2026-06', broker).diffCents).toBe(0);
});

test('an incomplete month cannot be split', () => {
  const { db, brokerCash } = juneExample();
  db.prepare('DELETE FROM balance_checks WHERE bank_account_id = ? AND month = ?').run(brokerCash, '2026-06');
  expect(() => proposeSplit(db, '2026-06')).toThrow(BalancesIncompleteError);
});

test('the correction closes the gap and survives the July Excel opening', () => {
  const { db, h } = juneExample();
  applySplit(db, h, '2026-06');
  const spy = vi.spyOn(h, 'apply');
  applyCorrection(db, h, { month: '2026-06', accountId: BANK, text: 'Ausgleich', categoryId: null });
  expect(spy).toHaveBeenCalledTimes(1);
  expect(groupOf(db, '2026-06', BANK).diffCents).toBe(0);
  expect(db.prepare('SELECT date, is_correction FROM transactions WHERE is_correction = 1').all())
    .toEqual([{ date: '2026-06-30', is_correction: 1 }]);
  expect(() => applyCorrection(db, h, { month: '2026-06', accountId: BANK, text: 'Ausgleich', categoryId: null }))
    .toThrow(NothingToCorrectError);

  h.apply([{ type: 'setOpeningTotal', month: '2026-07', cents: 6857498, accountId: BANK }]);
  const july = balanceReport(db, '2026-07');
  expect(july.jump).toBeNull();
  expect(july.total.bookedCents).toBe(6855666);
});

test('a second gap adjusts the open correction', () => {
  const { db, h } = juneExample();
  applySplit(db, h, '2026-06');
  applyCorrection(db, h, { month: '2026-06', accountId: BANK, text: 'Ausgleich', categoryId: null });
  h.apply([{ type: 'create', input: { date: '2026-06-20', accountId: BANK, text: 'Nachtrag', lines: [{ categoryId: null, amountCents: -1832 }] } }]);
  expect(groupOf(db, '2026-06', BANK).diffCents).toBe(1832);

  applyCorrection(db, h, { month: '2026-06', accountId: BANK, text: 'Ausgleich', categoryId: null });
  expect(correctionCount(db)).toBe(0);
  expect(groupOf(db, '2026-06', BANK).diffCents).toBe(0);
});

test('the default category is neutral and created once', () => {
  const { db, broker, h } = juneExample();
  applySplit(db, h, '2026-06');
  applyCorrection(db, h, { month: '2026-06', accountId: BANK, text: 'Ausgleich', categoryId: null });
  h.apply([{ type: 'create', input: { date: '2026-06-03', accountId: broker, text: 'Nachtrag', lines: [{ categoryId: null, amountCents: 50 }] } }]);
  applyCorrection(db, h, { month: '2026-06', accountId: broker, text: 'Ausgleich', categoryId: null });
  expect(correctionCount(db)).toBe(2);

  const sonstiges = db.prepare("SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Sonstiges'").get() as { id: number };
  const korrektur = db.prepare("SELECT id, kind, parent_id FROM categories WHERE name = 'Korrektur'").all() as
    { id: number; kind: string; parent_id: number }[];
  expect(korrektur).toHaveLength(1);
  expect(korrektur[0]).toMatchObject({ kind: 'transfer', parent_id: sonstiges.id });
  const used = db.prepare(
    `SELECT DISTINCT l.category_id AS id FROM transaction_lines l JOIN transactions t ON t.id = l.transaction_id WHERE t.is_correction = 1`,
  ).all() as { id: number }[];
  expect(used).toEqual([{ id: korrektur[0]!.id }]);

  // Umbenennen ändert nichts: die gemerkte Id bleibt, es entsteht keine neue Kategorie.
  const before = (db.prepare('SELECT count(*) AS n FROM categories').get() as { n: number }).n;
  updateCategory(db, korrektur[0]!.id, { name: 'Ausgleich' });
  h.apply([{ type: 'create', input: { date: '2026-06-04', accountId: broker, text: 'Nachtrag', lines: [{ categoryId: null, amountCents: 20 }] } }]);
  applyCorrection(db, h, { month: '2026-06', accountId: broker, text: 'Ausgleich', categoryId: null });
  expect((db.prepare('SELECT count(*) AS n FROM categories').get() as { n: number }).n).toBe(before);
  expect(db.prepare("SELECT value FROM meta WHERE key = 'correction_category_id'").get()).toEqual({ value: String(korrektur[0]!.id) });
});

test('setBalance accepts expressions, clears on empty input and rejects garbage', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  const giro = createBankAccount(db, { name: 'Giro' }).id;
  const row = () => db.prepare('SELECT amount_cents, expression FROM balance_checks WHERE bank_account_id = ? AND month = ?')
    .get(giro, '2026-06') as { amount_cents: number; expression: string | null } | undefined;

  setBalance(db, h, giro, '2026-06', '=2208,09-13+145');
  expect(row()).toEqual({ amount_cents: 234009, expression: '=2208,09-13+145' });

  setBalance(db, h, giro, '2026-06', '');
  expect(row()).toBeUndefined();

  setBalance(db, h, giro, '2026-06', '100');
  expect(() => setBalance(db, h, giro, '2026-06', '12,34,5')).toThrow(InvalidAmountError);
  expect(row()).toEqual({ amount_cents: 10000, expression: null });
});

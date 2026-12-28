import { describe, expect, test } from 'vitest';
import { combineCheck, combineTransactions } from '../src/ledger/combineActions.ts';
import { duplicateCandidates, duplicateCheck, mergeDuplicate } from '../src/ledger/duplicateActions.ts';
import { createAccount } from '../src/ledger/accounts.ts';
import { createBankAccount } from '../src/balances/bankAccounts.ts';
import { getDeposit } from '../src/deposits/store.ts';
import { seedDefaults } from '../src/ledger/defaults.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { createTransaction, getTransaction } from '../src/ledger/transactions.ts';
import { CannotMergeError, NotFoundError } from '../src/errors.ts';
import { commitImport } from '../src/import/commit.ts';
import { freshDb } from './statement-helpers.ts';
import { backup, commitFile, count, idOf, lebensmittel, line, previewOf, requestOf, sheetOf, type Db } from './ledger-helpers.ts';

const TABLES = ['transactions', 'transaction_lines', 'import_sources', 'statement_sources', 'deposit_links', 'interest_marks'];
const dump = (db: Db) => TABLES.map((name) => db.prepare(`SELECT * FROM ${name} ORDER BY 1, 2`).all());
const categoryOf = (db: Db, name: string): number =>
  (db.prepare('SELECT id FROM categories WHERE name = ? AND parent_id IS NOT NULL').get(name) as { id: number }).id;

function setup() {
  const db = freshDb();
  seedDefaults(db);
  const h = new LedgerHistory(db);
  const accountId = createAccount(db, 'Bargeld').id;
  const manual = (text: string, cents: number, date = '2025-03-31', over: object = {}) =>
    createTransaction(db, { date, accountId, text, lines: [{ categoryId: null, amountCents: cents }], ...over }).id;
  return { db, h, accountId, manual };
}

/** Führt mit der Vorauswahl zusammen und prüft Undo und Redo zeilengleich. */
function merge(db: Db, h: LedgerHistory, ids: [number, number]): number {
  const before = dump(db);
  const result = mergeDuplicate(db, h, ids, duplicateCheck(db, ids).preset);
  const after = dump(db);
  h.undo();
  expect(dump(db)).toEqual(before);
  h.redo();
  expect(dump(db)).toEqual(after);
  return result.updated[0]!;
}

const umsatz = (over: object = {}) => line({
  bookingDate: '2025-04-02', valueDate: '2025-04-02', cents: -4990, counterparty: 'REWE', rawText: 'REWE SAGT DANKE', ...over,
});

describe('mergeDuplicate', () => {
  test('an Excel row and a statement line become one booking that both imports know', () => {
    const { db, h, accountId } = setup();
    const giro = createAccount(db, 'Giro').id;
    const req = requestOf(db, sheetOf([{ nr: 14, text: 'Wocheneinkauf', cents: -5000 }]), accountId);
    commitImport(db, h, backup, req);
    commitFile(db, h, 'giro.pdf', [umsatz()], {}, giro);
    const [excel, statement] = [idOf(db, 'Wocheneinkauf'), idOf(db, 'REWE')];
    expect(getTransaction(db, statement).accountId).toBe(giro);
    expect(giro).not.toBe(accountId);

    const check = duplicateCheck(db, [excel, statement]);
    expect(check).toMatchObject({ block: null, grouped: false, fixed: null, preset: { date: 1, account: 1, amount: 1, text: 0, category: 0 } });
    expect(check.sides.map((s) => [s.transaction.id, s.statement])).toEqual([[excel, false], [statement, true]]);

    const id = merge(db, h, [excel, statement]);
    expect(getTransaction(db, id)).toMatchObject({
      date: '2025-04-02', accountId: giro, text: 'Wocheneinkauf', excelNr: 14, totalCents: null,
      lines: [{ categoryId: lebensmittel(db), amountCents: -4990 }],
    });
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(1);
    expect(count(db, 'SELECT SUM(amount_cents) AS n FROM transaction_lines')).toBe(-4990);
    expect(previewOf(db, req).counts).toMatchObject({ app_changed: 1, new: 0 });
    expect(commitFile(db, h, 'giro.pdf', [umsatz()]).created).toBe(0);
  });

  test('an Excel number moves to a remaining booking without one', () => {
    const { db, h, accountId, manual } = setup();
    commitImport(db, h, backup, requestOf(db, sheetOf([{ nr: 3, text: 'Strom', cents: -5000 }]), accountId));
    const own = manual('Strom Hand', -5000);
    h.apply([{ type: 'saveDeposit', depositId: 1, name: 'A', terms: null, closedOn: null }]);
    h.apply([{ type: 'linkDeposit', depositId: 1, transactionId: own, role: 'open' }]);
    const id = merge(db, h, [idOf(db, 'Strom'), own]);
    expect(id).toBe(own);
    expect(getTransaction(db, own).excelNr).toBe(3);
  });

  test('two statement lines both point to the booking and cannot be separated', () => {
    const { db, h } = setup();
    commitFile(db, h, 'a.pdf', [umsatz(), umsatz({ counterparty: 'REWE Markt', rawText: 'REWE MARKT', bookingDate: '2025-04-03' })]);
    const id = merge(db, h, [idOf(db, 'REWE'), idOf(db, 'REWE Markt')]);
    expect(count(db, `SELECT COUNT(*) AS n FROM statement_sources WHERE transaction_id = ${id}`)).toBe(2);
    expect(combineCheck(db, [id]).separate).toBe('blocked');
    expect(getTransaction(db, id).lines).toMatchObject([{ amountCents: -4990 }]);
  });

  test('a combined statement keeps each line on its partial amount', () => {
    const { db, h, manual } = setup();
    commitFile(db, h, 'a.pdf', [
      umsatz({ counterparty: 'Eins', rawText: 'EINS', cents: -3000 }), umsatz({ counterparty: 'Zwei', rawText: 'ZWEI', cents: -2000 }),
    ], { Eins: lebensmittel(db), Zwei: categoryOf(db, 'Hobby') });
    const hand = manual('Zusammen', -5000);
    const combined = combineTransactions(db, h, [idOf(db, 'Eins'), idOf(db, 'Zwei')]).updated[0]!;
    expect(hand).not.toBe(combined);
    expect(duplicateCheck(db, [hand, combined])).toMatchObject({ grouped: true, preset: { amount: 1, category: 1, text: 0 } });
    const id = merge(db, h, [hand, combined]);
    const rows = db.prepare(`SELECT s.amount_cents AS source, l.amount_cents AS line FROM statement_sources s
      JOIN transaction_lines l ON l.id = s.line_id WHERE s.transaction_id = ? ORDER BY s.amount_cents`).all(id);
    expect(rows).toEqual([{ source: -3000, line: -3000 }, { source: -2000, line: -2000 }]);
  });

  test('of two Excel rows one number stays and the other row is ignored', () => {
    const { db, h, accountId } = setup();
    const req = requestOf(db, sheetOf([{ nr: 1, text: 'Brot', cents: -500 }, { nr: 2, text: 'Brot doppelt', cents: -500 }]), accountId);
    commitImport(db, h, backup, req);
    const id = merge(db, h, [idOf(db, 'Brot'), idOf(db, 'Brot doppelt')]);
    expect(getTransaction(db, id).excelNr).toBe(1);
    expect(previewOf(db, req).counts).toMatchObject({ ignored: 1, new: 0 });
  });

  test('a deposit link counts once', () => {
    for (const both of [false, true]) {
      const { db, h, manual } = setup();
      const [a, b] = [manual('A', -5000), manual('B', -5000)];
      h.apply([{ type: 'saveDeposit', depositId: 1, name: 'A', terms: null, closedOn: null }]);
      h.apply([{ type: 'linkDeposit', depositId: 1, transactionId: b, role: 'open' }]);
      if (both) h.apply([{ type: 'linkDeposit', depositId: 1, transactionId: a, role: 'open' }]);
      const id = merge(db, h, [a, b]);
      expect(getDeposit(db, 1).links).toMatchObject([{ transactionId: id, cents: -5000 }]);
    }
  });

  test('a deposit share fixes the amount', () => {
    const { db, h, manual } = setup();
    const [a, b] = [manual('A', -5000), manual('B', -4990)];
    h.apply([{ type: 'saveDeposit', depositId: 1, name: 'A', terms: null, closedOn: null }]);
    h.apply([{ type: 'linkDeposit', depositId: 1, transactionId: a, role: 'open', cents: -2000 }]);
    const { preset, fixed } = duplicateCheck(db, [b, a]);
    expect(fixed).toEqual({ side: 1, reason: 'deposit' });
    expect(() => mergeDuplicate(db, h, [b, a], { ...preset, amount: 0, category: 0 })).toThrow(CannotMergeError);
    merge(db, h, [b, a]);
    expect(getDeposit(db, 1).links).toMatchObject([{ transactionId: a, cents: -2000 }]);
  });

  test('an interest mark moves along, or is dropped when the booking cannot be interest', () => {
    for (const [category, expected] of [['Einnahmen', 1], ['Lebensmittel', 0]] as const) {
      const { db, h, accountId, manual } = setup();
      const bank = createBankAccount(db, { name: 'Tagesgeld', kind: 'savings', accountId }).id;
      const keep = manual('A', 500, '2025-03-31', { lines: [{ categoryId: categoryOf(db, category), amountCents: 500 }] });
      const drop = manual('B', 500, '2025-03-31', { lines: [{ categoryId: categoryOf(db, 'Einnahmen'), amountCents: 500 }] });
      h.apply([{ type: 'markInterest', id: drop, mark: bank }]);
      expect(merge(db, h, [keep, drop])).toBe(keep);
      expect(count(db, `SELECT COUNT(*) AS n FROM interest_marks WHERE transaction_id = ${keep}`)).toBe(expected);
    }
  });

  test('a counter-booking keeps its link and amount', () => {
    const { db, h, manual } = setup();
    const target = manual('Ziel', -5000);
    const other = createAccount(db, 'Giro').id;
    const counter = createTransaction(db, {
      date: '2025-03-31', accountId: other, text: 'Gegen', lines: [{ categoryId: null, amountCents: 0, linkedLineId: getTransaction(db, target).lines[0]!.id }],
    }).id;
    const before = getTransaction(db, counter).lines;
    const double = manual('Doppelt', -4990);
    expect(duplicateCheck(db, [double, target]).fixed).toEqual({ side: 1, reason: 'linked' });
    expect(merge(db, h, [double, target])).toBe(target);
    expect(getTransaction(db, counter).lines).toEqual(before);
  });

  test('blocked, missing and repeated bookings change nothing', () => {
    const { db, h, manual } = setup();
    const a = manual('A', -5000);
    const korrektur = manual('Korrektur', -5000, '2025-03-31', { isCorrection: true });
    const choice = duplicateCheck(db, [a, korrektur]).preset;
    const before = dump(db);
    expect(duplicateCheck(db, [a, korrektur]).block).toBe('correction');
    expect(() => mergeDuplicate(db, h, [a, korrektur], choice)).toThrow(CannotMergeError);
    expect(() => mergeDuplicate(db, h, [a, a], choice)).toThrow(CannotMergeError);
    expect(() => mergeDuplicate(db, h, [a, 9999], choice)).toThrow(NotFoundError);
    expect(dump(db)).toEqual(before);
    expect(h.canUndo).toBe(false);
  });

  test('both sides of a transfer are blocked', () => {
    const { db, h } = setup();
    commitFile(db, h, 'a.pdf', [umsatz({ cents: -5000 }), umsatz({ counterparty: 'Eingang', rawText: 'EINGANG', cents: 5000 })]);
    const [a, b] = [idOf(db, 'REWE'), idOf(db, 'Eingang')];
    const sources = db.prepare('SELECT id FROM statement_sources ORDER BY id').all() as { id: number }[];
    db.prepare('UPDATE statement_sources SET transfer_source_id = ? WHERE id = ?').run(sources[1]!.id, sources[0]!.id);
    expect(duplicateCheck(db, [a, b]).block).toBe('transfer_pair');
    expect(duplicateCheck(db, [b, a]).block).toBe('transfer_pair');
  });

  test('notes are joined once and never too long', () => {
    for (const [one, two, expected] of [
      ['gleich', 'gleich', 'gleich'], ['a', 'b', 'a\nb'], ['x'.repeat(1500), 'y'.repeat(1500), 'x'.repeat(1500)],
    ] as const) {
      const { db, h, manual } = setup();
      const id = merge(db, h, [manual('A', -1, '2025-03-31', { note: one }), manual('B', -1, '2025-03-31', { note: two })]);
      expect(getTransaction(db, id).note).toBe(expected);
    }
  });
});

describe('duplicateCandidates', () => {
  test('lists the same amount within 45 days, nearest first, at most eight', () => {
    const { db, manual } = setup();
    const id = manual('Basis', -5000, '2025-03-01');
    const other = createAccount(db, 'Giro').id;
    const far = manual('Tag 45', -5000, '2025-04-15');
    manual('Tag 46', -5000, '2025-04-16');
    manual('Anderer Betrag', -4990, '2025-03-01');
    const near = manual('Tag 1', -5000, '2025-02-28', { accountId: other });
    expect(duplicateCandidates(db, id).map((t) => t.id)).toEqual([near, far]);
    for (let day = 10; day < 20; day += 1) manual(`Tag ${day}`, -5000, `2025-03-${day}`);
    expect(duplicateCandidates(db, id)).toHaveLength(8);
    expect(() => duplicateCandidates(db, 9999)).toThrow(NotFoundError);
  });
});

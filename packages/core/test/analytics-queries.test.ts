import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { expenseBreakdown, monthlyTotals, monthsWithData, totalsBefore } from '../src/analytics/queries';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount } from '../src/ledger/accounts';
import { createCategory } from '../src/ledger/categories';
import { createTransaction } from '../src/ledger/transactions';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-an-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

type Db = ReturnType<typeof freshDb>;

const cat = (db: Db, name: string) =>
  (db.prepare('SELECT id FROM categories WHERE name = ? AND parent_id IS NOT NULL').get(name) as { id: number }).id;

const top = (db: Db, name: string) =>
  (db.prepare('SELECT id FROM categories WHERE name = ? AND parent_id IS NULL').get(name) as { id: number }).id;

const acc = 1;

// Buchungen direkt auf einer Hauptkategorie sind über createTransaction nicht erlaubt.
const rawBooking = (db: Db, date: string, categoryId: number, amountCents: number) => {
  const tx = Number(db.prepare('INSERT INTO transactions (date, account_id, text) VALUES (?, ?, ?)').run(date, acc, 'roh').lastInsertRowid);
  db.prepare('INSERT INTO transaction_lines (transaction_id, position, category_id, amount_cents) VALUES (?, 0, ?, ?)').run(tx, categoryId, amountCents);
};

describe('monthlyTotals', () => {
  test('sums by kind per month and zero-fills empty months', () => {
    const db = freshDb();
    createTransaction(db, { date: '2026-06-01', accountId: acc, text: 'Gehalt', lines: [{ categoryId: cat(db, 'Gehalt'), amountCents: 385000 }] });
    createTransaction(db, { date: '2026-06-05', accountId: acc, text: 'REWE', lines: [{ categoryId: cat(db, 'Lebensmittel'), amountCents: -3283 }, { categoryId: cat(db, 'Lebensmittel'), amountCents: -217735 }] });
    createTransaction(db, { date: '2026-06-06', accountId: acc, text: 'ETF', lines: [{ categoryId: cat(db, 'Costs'), amountCents: -22000 }] });
    createTransaction(db, { date: '2026-06-07', accountId: acc, text: 'Bargeld', lines: [{ categoryId: cat(db, 'Bargeld'), amountCents: -5000 }] });

    const result = monthlyTotals(db, { from: '2026-06', to: '2026-08' });
    expect(result).toEqual([
      { month: '2026-06', incomeCents: 385000, expenseCents: 221018, investedCents: 22000 },
      { month: '2026-07', incomeCents: 0, expenseCents: 0, investedCents: 0 },
      { month: '2026-08', incomeCents: 0, expenseCents: 0, investedCents: 0 },
    ]);
  });

  test('refunds reduce expenses; net sales make investedCents negative', () => {
    const db = freshDb();
    createTransaction(db, { date: '2026-06-02', accountId: acc, text: 'Laden', lines: [{ categoryId: cat(db, 'Lebensmittel'), amountCents: -1000 }] });
    createTransaction(db, { date: '2026-06-03', accountId: acc, text: 'Retour', lines: [{ categoryId: cat(db, 'Lebensmittel'), amountCents: 400 }] });
    createTransaction(db, { date: '2026-06-04', accountId: acc, text: 'Kauf', lines: [{ categoryId: cat(db, 'Costs'), amountCents: -5000 }] });
    createTransaction(db, { date: '2026-06-05', accountId: acc, text: 'Verkauf', lines: [{ categoryId: cat(db, 'Sell/+Profit'), amountCents: 12000 }] });

    const [june] = monthlyTotals(db, { from: '2026-06', to: '2026-06' });
    expect(june!.expenseCents).toBe(600);
    expect(june!.investedCents).toBe(-7000);
  });

  test('a split booking counts only its expense lines', () => {
    const db = freshDb();
    createTransaction(db, {
      date: '2026-06-10', accountId: acc, text: 'Möbelhaus', totalCents: -89347,
      lines: [{ categoryId: cat(db, 'Einrichtung') }, { categoryId: cat(db, 'Darlehn'), amountCents: -85099 }],
    });
    const [june] = monthlyTotals(db, { from: '2026-06', to: '2026-06' });
    expect(june!.expenseCents).toBe(4248);
  });

  test('a counter-booking counts with its stored amount', () => {
    const db = freshDb();
    const original = createTransaction(db, { date: '2026-06-02', accountId: acc, text: 'Laden', lines: [{ categoryId: cat(db, 'Lebensmittel'), amountCents: -5000 }] });
    const counter = createTransaction(db, {
      date: '2026-06-03', accountId: acc, text: 'Gegenbuchung',
      lines: [{ categoryId: cat(db, 'Lebensmittel'), linkedLineId: original.lines[0]!.id }],
    });
    const stored = counter.lines[0]!.amountCents;
    expect(stored).not.toBe(0);
    const [june] = monthlyTotals(db, { from: '2026-06', to: '2026-06' });
    expect(june!.expenseCents).toBe(5000 - stored);
  });

  test('lines without a category count by sign', () => {
    const db = freshDb();
    createTransaction(db, { date: '2026-06-02', accountId: acc, text: 'Unbekannt', lines: [{ categoryId: null, amountCents: -1000 }] });
    createTransaction(db, { date: '2026-06-03', accountId: acc, text: 'Unbekannt+', lines: [{ categoryId: null, amountCents: 500 }] });
    const [june] = monthlyTotals(db, { from: '2026-06', to: '2026-06' });
    expect(june).toMatchObject({ expenseCents: 1000, incomeCents: 500 });
    expect(expenseBreakdown(db, { from: '2026-06', to: '2026-06' })).toContainEqual({ categoryId: null, name: '', cents: 1000, children: [] });
  });

  test('month edges', () => {
    const db = freshDb();
    const booking = (date: string) => createTransaction(db, { date, accountId: acc, text: date, lines: [{ categoryId: cat(db, 'Lebensmittel'), amountCents: -100 }] });
    booking('2026-06-30');
    booking('2026-07-01');
    booking('2028-02-29');
    booking('2025-12-31');
    booking('2026-01-01');

    const result = monthlyTotals(db, { from: '2025-12', to: '2026-07' });
    expect(result.map((m) => [m.month, m.expenseCents])).toEqual([
      ['2025-12', 100], ['2026-01', 100], ['2026-02', 0], ['2026-03', 0], ['2026-04', 0],
      ['2026-05', 0], ['2026-06', 100], ['2026-07', 100],
    ]);
    expect(monthlyTotals(db, { from: '2028-02', to: '2028-02' })[0]!.expenseCents).toBe(100);
  });

  test('filters by account and by category (main category includes its children)', () => {
    const db = freshDb();
    const second = createAccount(db, 'Konto B').id;
    createTransaction(db, { date: '2026-06-02', accountId: acc, text: 'A', lines: [{ categoryId: cat(db, 'Lebensmittel'), amountCents: -1000 }] });
    createTransaction(db, { date: '2026-06-03', accountId: second, text: 'B', lines: [{ categoryId: cat(db, 'Einrichtung'), amountCents: -2000 }] });
    createTransaction(db, { date: '2026-06-04', accountId: second, text: 'C', lines: [{ categoryId: cat(db, 'KFZ Laden'), amountCents: -4000 }] });

    const range = { from: '2026-06', to: '2026-06' };
    expect(monthlyTotals(db, range, { accountId: second })[0]!.expenseCents).toBe(6000);
    expect(monthlyTotals(db, range, { categoryId: top(db, 'Wohnen & Leben') })[0]!.expenseCents).toBe(3000);
    expect(monthlyTotals(db, range, { categoryId: cat(db, 'Lebensmittel') })[0]!.expenseCents).toBe(1000);
    expect(monthlyTotals(db, range, { categoryId: top(db, 'Mobilität') })[0]!.expenseCents).toBe(4000);
  });
});

describe('totalsBefore', () => {
  test('sums everything earlier', () => {
    const db = freshDb();
    createTransaction(db, { date: '2026-05-10', accountId: acc, text: 'Mai', lines: [{ categoryId: cat(db, 'Gehalt'), amountCents: 100000 }, { categoryId: cat(db, 'Lebensmittel'), amountCents: -30000 }] });
    createTransaction(db, { date: '2026-06-10', accountId: acc, text: 'Juni', lines: [{ categoryId: cat(db, 'Gehalt'), amountCents: 200000 }] });
    expect(totalsBefore(db, '2026-06')).toEqual({ incomeCents: 100000, expenseCents: 30000, investedCents: 0 });
  });
});

describe('expenseBreakdown', () => {
  test('groups by main category, sorted descending', () => {
    const db = freshDb();
    const range = { from: '2026-06', to: '2026-06' };
    createTransaction(db, { date: '2026-06-02', accountId: acc, text: 'A', lines: [{ categoryId: cat(db, 'Lebensmittel'), amountCents: -30000 }, { categoryId: cat(db, 'Einrichtung'), amountCents: -12000 }] });
    createTransaction(db, { date: '2026-06-03', accountId: acc, text: 'B', lines: [{ categoryId: cat(db, 'KFZ Laden'), amountCents: -8000 }] });
    const groups = expenseBreakdown(db, range);
    expect(groups.map((g) => [g.name, g.cents])).toEqual([['Wohnen & Leben', 42000], ['Mobilität', 8000]]);
    expect(groups[0]!.children.map((c) => c.name)).toEqual(['Lebensmittel', 'Einrichtung']);
    expect(groups[1]!.children.map((c) => c.name)).toEqual(['KFZ Laden']);
  });

  test('a main category without children has no children', () => {
    const db = freshDb();
    const sport = createCategory(db, { name: 'Sport', parentId: null, kind: 'expense' }).id;
    rawBooking(db, '2026-06-02', sport, -4500);
    const groups = expenseBreakdown(db, { from: '2026-06', to: '2026-06' });
    expect(groups).toContainEqual({ categoryId: sport, name: 'Sport', cents: 4500, children: [] });
  });

  test('direct lines on a main category appear as their own child and sum up', () => {
    const db = freshDb();
    createTransaction(db, { date: '2026-06-02', accountId: acc, text: 'A', lines: [{ categoryId: cat(db, 'Lebensmittel'), amountCents: -2500 }] });
    rawBooking(db, '2026-06-03', top(db, 'Wohnen & Leben'), -1500);
    const [group] = expenseBreakdown(db, { from: '2026-06', to: '2026-06' });
    expect(group).toMatchObject({ name: 'Wohnen & Leben', cents: 4000 });
    expect(group!.children).toEqual([
      { categoryId: cat(db, 'Lebensmittel'), name: 'Lebensmittel', cents: 2500 },
      { categoryId: top(db, 'Wohnen & Leben'), name: 'Wohnen & Leben', cents: 1500 },
    ]);
    expect(group!.children.reduce((sum, c) => sum + c.cents, 0)).toBe(group!.cents);
  });
});

test('answers 180 months of 50,000 lines in under a second', () => {
  const db = freshDb();
  const insertLines = db.transaction(() => {
    db.prepare(`INSERT INTO transactions (date, account_id, text)
      WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 49999)
      SELECT strftime('%Y-%m-%d', '2012-01-01', '+' || (i % 5475) || ' days'), 1, 'x' || i FROM n`).run();
  });
  insertLines();
  db.prepare(`INSERT INTO transaction_lines (transaction_id, position, category_id, amount_cents)
    SELECT id, 0, (SELECT id FROM categories WHERE name = 'Lebensmittel' AND parent_id IS NOT NULL), -((id * 37) % 9000) - 1
    FROM transactions`).run();
  const range = { from: '2012-01', to: '2026-12' };

  let start = performance.now();
  const months = monthlyTotals(db, range);
  expect(performance.now() - start).toBeLessThan(1000);
  expect(months).toHaveLength(180);

  start = performance.now();
  const groups = expenseBreakdown(db, range);
  expect(performance.now() - start).toBeLessThan(1000);
  expect(groups.length).toBeGreaterThan(0);
});

test('monthsWithData lists every month with a booking once', () => {
  const db = freshDb();
  expect(monthsWithData(db)).toEqual([]);
  for (const date of ['2026-06-03', '2025-02-01', '2026-06-30']) {
    createTransaction(db, { date, accountId: 1, text: 'x', lines: [{ categoryId: null, amountCents: -1 }] });
  }
  expect(monthsWithData(db)).toEqual(['2025-02', '2026-06']);
});

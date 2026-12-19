import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { flowReport, overviewReport, trendReport } from '../src/analytics/reports';
import { InvalidPeriodError } from '../src/errors';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createTransaction } from '../src/ledger/transactions';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-rep-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

type Db = ReturnType<typeof freshDb>;

const cat = (db: Db, name: string) =>
  (db.prepare('SELECT id FROM categories WHERE name = ? AND parent_id IS NOT NULL').get(name) as { id: number }).id;

const acc = 1;

const book = (db: Db, date: string, text: string, categoryName: string, amountCents: number) =>
  createTransaction(db, { date, accountId: acc, text, lines: [{ categoryId: cat(db, categoryName), amountCents }] });

const errorOf = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe('overviewReport', () => {
  test('overview compares with the previous month and spans 12 months', () => {
    const db = freshDb();
    book(db, '2026-05-01', 'Gehalt', 'Gehalt', 300000);
    book(db, '2026-06-01', 'Gehalt', 'Gehalt', 385000);
    book(db, '2026-06-05', 'REWE', 'Lebensmittel', -50000);

    const report = overviewReport(db, '2026-06');
    expect(report.current).toEqual({ incomeCents: 385000, expenseCents: 50000, investedCents: 0 });
    expect(report.previous).toEqual({ incomeCents: 300000, expenseCents: 0, investedCents: 0 });
    expect(report.months).toHaveLength(12);
    expect(report.months[11]!.month).toBe('2026-06');
    expect(report.breakdown.reduce((sum, group) => sum + group.cents, 0)).toBe(50000);
  });

  test('overview of an empty book is all zeros', () => {
    const db = freshDb();
    const report = overviewReport(db, '2026-06');
    expect(report.current).toEqual({ incomeCents: 0, expenseCents: 0, investedCents: 0 });
    expect(report.previous).toEqual({ incomeCents: 0, expenseCents: 0, investedCents: 0 });
    expect(report.breakdown).toEqual([]);
    expect(report.months).toHaveLength(12);
  });

  test('overview across a year boundary', () => {
    const db = freshDb();
    book(db, '2025-12-15', 'Gehalt', 'Gehalt', 1000);
    expect(overviewReport(db, '2026-01').previous.incomeCents).toBe(1000);
  });

  test('rejects an invalid month', () => {
    const db = freshDb();
    expect(errorOf(() => overviewReport(db, '2026-13'))).toMatchObject({ code: 'invalid_period' });
    expect(errorOf(() => overviewReport(db, '26-1'))).toBeInstanceOf(InvalidPeriodError);
  });
});

describe('trendReport', () => {
  test('trend accumulates savings from the first booking', () => {
    const db = freshDb();
    book(db, '2026-06-01', 'Gehalt', 'Gehalt', 10000);
    book(db, '2026-07-01', 'REWE', 'Lebensmittel', -2000);

    const { points } = trendReport(db, { from: '2026-07', to: '2026-08' });
    expect(points.map((p) => p.cumulativeSavedCents)).toEqual([8000, 8000]);
  });

  test('trend rate is null without income and with a category filter', () => {
    const db = freshDb();
    book(db, '2026-06-01', 'Gehalt', 'Gehalt', 385000);
    book(db, '2026-06-03', 'REWE', 'Lebensmittel', -221018);
    book(db, '2026-07-03', 'REWE', 'Lebensmittel', -1000);

    const june = trendReport(db, { from: '2026-06', to: '2026-06' }).points[0]!;
    expect(june.savingsRate).toBe(163982 / 385000);
    expect(june.savedCents).toBe(163982);

    expect(trendReport(db, { from: '2026-07', to: '2026-07' }).points[0]!.savingsRate).toBeNull();
    expect(trendReport(db, { from: '2026-06', to: '2026-06' }, { categoryId: cat(db, 'Gehalt') }).points[0]!.savingsRate).toBeNull();
  });

  test('rejects invalid periods', () => {
    const db = freshDb();
    for (const range of [
      { from: '2026-07', to: '2026-06' },
      { from: '2026-13', to: '2026-13' },
      { from: '26-1', to: '2026-01' },
      { from: '2000-01', to: '2050-01' },
    ]) {
      expect(errorOf(() => trendReport(db, range))).toMatchObject({ code: 'invalid_period' });
    }
  });

  test('accepts exactly 600 months', () => {
    const db = freshDb();
    expect(trendReport(db, { from: '2000-01', to: '2049-12' }).points).toHaveLength(600);
  });
});

describe('flowReport', () => {
  test('flow balances for a deficit month', () => {
    const db = freshDb();
    book(db, '2026-06-01', 'Gehalt', 'Gehalt', 1000);
    book(db, '2026-06-02', 'REWE', 'Lebensmittel', -3000);

    const flow = flowReport(db, { from: '2026-06', to: '2026-06' });
    const groupSum = flow.groups.reduce((sum, group) => sum + group.cents, 0);
    expect(flow.incomeCents + flow.reservesCents).toBe(groupSum + flow.investedCents + flow.keptCents);
    expect(flow.reservesCents).toBe(2000);
  });

  test('flow for a quarter sums three months', () => {
    const db = freshDb();
    for (const month of ['04', '05', '06']) {
      book(db, `2026-${month}-01`, 'Gehalt', 'Gehalt', 100000);
      book(db, `2026-${month}-02`, 'REWE', 'Lebensmittel', -10000);
    }

    const flow = flowReport(db, { from: '2026-04', to: '2026-06' });
    expect(flow.incomeCents).toBe(300000);
    expect(flow.groups.reduce((sum, group) => sum + group.cents, 0)).toBe(30000);
    expect(flow.keptCents).toBe(270000);
  });

  test('rejects invalid periods', () => {
    const db = freshDb();
    expect(errorOf(() => flowReport(db, { from: '2026-07', to: '2026-06' }))).toMatchObject({ code: 'invalid_period' });
  });
});

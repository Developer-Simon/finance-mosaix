import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { trendReport } from '../src/analytics/reports';
import { wealthReport, type WealthChange } from '../src/analytics/wealth';
import { createBankAccount, updateBankAccount } from '../src/balances';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { depositReport } from '../src/deposits/report';
import type { DepositOp, DepositTerms } from '../src/deposits/types';
import { InvalidPeriodError } from '../src/errors';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import type { PortfolioOp } from '../src/portfolio';
import { price, saves, security, trade } from './portfolio-helpers';

const TODAY = '2026-06-30';
let db: Db;
let h: LedgerHistory;
let account: number;
let giro: number;

beforeEach(() => {
  db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-wealth-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  h = new LedgerHistory(db);
  account = 1; // aus seedDefaults
  giro = createBankAccount(db, { name: 'Giro', accountId: account }).id;
});

const kindId = (kind: string): number =>
  (db.prepare('SELECT id FROM categories WHERE kind = ? AND parent_id IS NOT NULL ORDER BY id LIMIT 1').get(kind) as { id: number }).id;
/** Bucht eine Zeile der genannten Art; null = ohne Kategorie. */
const book = (date: string, cents: number, kind: string | null, accountId = account): number =>
  h.apply([{ type: 'create', input: { date, accountId, text: 'Test', lines: [{ categoryId: kind === null ? null : kindId(kind), amountCents: cents }] } }]).created[0]!;
const stand = (bankAccountId: number, month: string, cents: number) =>
  h.apply([{ type: 'setBalance', bankAccountId, month, value: { cents, expression: null }, source: 'manual' }]);
const deposit = (id: number, terms: DepositTerms | null, closedOn: string | null = null) =>
  h.apply([{ type: 'saveDeposit', depositId: id, name: `Festgeld ${id}`, terms, closedOn }]);
const link = (depositId: number, transactionId: number, role: 'open' | 'interest' | 'repayment') =>
  h.apply([{ type: 'linkDeposit', depositId, transactionId, role } satisfies DepositOp]);
const report = (from: string, to: string, today = TODAY) => wealthReport(db, { from, to }, today);
const change = (from: string, to: string, today = TODAY): WealthChange => report(from, to, today).change!;

/** Jede Zerlegung muss aufgehen; geprüft nach jedem Test über alle Zeiträume bis Juni 2026. */
afterEach(() => {
  for (const from of ['2025-01', '2026-01', '2026-02', '2026-04']) {
    const c = report(from, '2026-12').change;
    if (!c) continue;
    expect(c.savedCents + c.interestCents + c.investedCents + c.transferCents + c.newCents + c.unexplainedCents + c.priceCents).toBe(c.totalCents);
  }
});

const TERMS: DepositTerms = { principalCents: 1_000_000, rateMilli: 3000, start: '2026-02-10', months: 12, mode: 'end' };
const ZERO = { savedCents: 0, interestCents: 0, investedCents: 0, transferCents: 0, priceCents: 0, newCents: 0, newNames: [], unexplainedCents: 0, totalCents: 0 };

test('income and expenses explain the change', () => {
  stand(giro, '2026-01', 100_000);
  book('2026-02-01', 300_000, 'income');
  book('2026-02-05', -120_000, 'expense');
  stand(giro, '2026-02', 280_000);
  expect(change('2026-02', '2026-02')).toEqual({ ...ZERO, from: '2026-01', to: '2026-02', savedCents: 180_000, totalCents: 180_000 });
  expect(report('2026-02', '2026-02').points[0]).toMatchObject({ month: '2026-02', cashCents: 280_000, savingsCents: 0, depositCents: 0, cashCarried: false, deltaCents: 180_000, averageExpenseCents: 120_000 });
  expect(change('2026-02', '2026-02').savedCents).toBe(trendReport(db, { from: '2026-02', to: '2026-02' }).points[0]!.savedCents);
});

test('a depot purchase has its own row, cash withdrawals count as transfers, the rest is unexplained', () => {
  stand(giro, '2026-01', 100_000);
  book('2026-02-03', -30_000, 'saving');
  book('2026-02-04', -10_000, 'transfer');
  stand(giro, '2026-02', 59_900);
  expect(change('2026-02', '2026-02')).toMatchObject({ savedCents: 0, investedCents: -30_000, transferCents: -10_000, unexplainedCents: -100, totalCents: -40_100 });
});

test.each([['saving', false], ['saving', true], ['transfer', true]] as const)('opening a deposit booked as %s, linked %s, moves money only', (kind, linked) => {
  stand(giro, '2026-01', 1_500_000);
  const tx = book('2026-02-10', -1_000_000, kind);
  deposit(1, TERMS);
  if (linked) link(1, tx, 'open');
  stand(giro, '2026-02', 500_000);
  expect(change('2026-02', '2026-02')).toEqual({ ...ZERO, from: '2026-01', to: '2026-02' });
});

test('a deposit without any booking is newly recorded', () => {
  stand(giro, '2026-01', 100_000);
  deposit(1, TERMS);
  stand(giro, '2026-02', 100_000);
  expect(change('2026-02', '2026-02')).toMatchObject({ newCents: 1_000_000, newNames: ['Festgeld 1'], investedCents: 0, unexplainedCents: 0 });
});

test('compound interest raises the stand and counts as interest', () => {
  deposit(1, { principalCents: 800_000, rateMilli: 2600, start: '2025-03-01', months: 36, mode: 'compound' });
  stand(giro, '2026-02', 100_000);
  stand(giro, '2026-03', 100_000);
  expect(change('2026-03', '2026-03')).toMatchObject({ interestCents: 20_800, investedCents: 0, totalCents: 20_800 });
  expect(report('2026-03', '2026-03').points[0]!.depositCents).toBe(depositReport(db, '2026-03', TODAY).boundCents);
});

test('payout interest booked as income is counted once, as saved', () => {
  deposit(1, { principalCents: 500_000, rateMilli: 2400, start: '2025-02-01', months: 24, mode: 'payout' });
  stand(giro, '2026-01', 100_000);
  const tx = book('2026-02-02', 12_000, 'income');
  link(1, tx, 'interest');
  stand(giro, '2026-02', 112_000);
  expect(change('2026-02', '2026-02')).toMatchObject({ savedCents: 12_000, interestCents: 0, investedCents: 0 });
});

test('payout interest booked as saving counts as interest', () => {
  deposit(1, { principalCents: 500_000, rateMilli: 2400, start: '2025-02-01', months: 24, mode: 'payout' });
  stand(giro, '2026-01', 100_000);
  link(1, book('2026-02-02', 12_000, 'saving'), 'interest');
  stand(giro, '2026-02', 112_000);
  expect(change('2026-02', '2026-02')).toMatchObject({ savedCents: 0, interestCents: 12_000, investedCents: 0 });
});

const ENDING: DepositTerms = { principalCents: 1_000_000, rateMilli: 3000, start: '2025-05-10', months: 12, mode: 'end' };

test('a repayment in one booking splits into interest and moved money', () => {
  deposit(1, ENDING);
  stand(giro, '2026-04', 0);
  link(1, book('2026-05-11', 1_022_000, 'saving'), 'repayment');
  stand(giro, '2026-05', 1_022_000);
  expect(change('2026-05', '2026-05')).toMatchObject({ savedCents: 0, interestCents: 22_000, investedCents: 0, totalCents: 22_000 });
});

test('a repayment with a separate interest booking counts the interest as saved', () => {
  deposit(1, ENDING);
  stand(giro, '2026-04', 0);
  link(1, book('2026-05-11', 1_000_000, 'saving'), 'repayment');
  link(1, book('2026-05-11', 22_000, 'income'), 'repayment');
  stand(giro, '2026-05', 1_022_000);
  expect(change('2026-05', '2026-05')).toMatchObject({ savedCents: 22_000, interestCents: 0, investedCents: 0, totalCents: 22_000 });
});

test('a due deposit keeps its interest and is marked', () => {
  deposit(1, ENDING);
  stand(giro, '2026-04', 0);
  stand(giro, '2026-05', 0);
  const r = report('2026-05', '2026-05');
  expect(r.change).toMatchObject({ interestCents: 30_000, investedCents: 0, totalCents: 30_000 });
  expect(r.points[0]!.items.find((i) => i.layer === 'deposit')).toMatchObject({ cents: 1_030_000, dueSince: '2026-05-10' });
});

test('a deposit known from Excel only shows interest once the stand is classified', () => {
  deposit(1, null);
  const set = (month: string, cents: number, kind: 'interest' | null) =>
    h.apply([{ type: 'setDepositStand', depositId: 1, month, value: { cents, expression: null }, source: 'excel', kind }]);
  set('2026-01', 500_000, null);
  set('2026-02', 512_000, null);
  stand(giro, '2026-01', 0);
  stand(giro, '2026-02', 0);
  expect(change('2026-02', '2026-02')).toMatchObject({ interestCents: 0, investedCents: 12_000 });
  set('2026-02', 512_000, 'interest');
  expect(change('2026-02', '2026-02')).toMatchObject({ interestCents: 12_000, investedCents: 0 });
});

test('a missing balance uses the bookings of its own ledger account and leaves the month incomplete', () => {
  h.apply([{ type: 'setSplit', month: '2026-01', amounts: [{ accountId: account, cents: 100_000 }] }]);
  stand(giro, '2026-01', 100_000);
  book('2026-02-01', 50_000, 'income');
  const r = report('2026-01', '2026-02');
  expect(r.points[1]).toMatchObject({ cashCents: 150_000, cashCarried: true, deltaCents: null });
  expect(r.points[1]!.items[0]).toMatchObject({ carried: 'booked' });
  expect(r.change).toBeNull();
});

test('a missing balance of a shared ledger account keeps the last recorded one', () => {
  const second = createBankAccount(db, { name: 'Tagesgeld', kind: 'savings', accountId: account }).id;
  stand(giro, '2026-01', 100_000);
  stand(second, '2026-01', 400_000);
  stand(second, '2026-02', 410_000);
  stand(giro, '2026-03', 90_000);
  stand(second, '2026-03', 410_000);
  const r = report('2026-01', '2026-03');
  expect(r.points[1]).toMatchObject({ cashCents: 100_000, savingsCents: 410_000, cashCarried: true, savingsCarried: false });
  expect(r.points[1]!.items[0]).toMatchObject({ name: 'Giro', carried: '2026-01' });
  expect(r.change).toMatchObject({ from: '2026-01', to: '2026-03' });
});

test('a new account counts as newly recorded, unless a booking filled it', () => {
  const second = createBankAccount(db, { name: 'Tagesgeld', kind: 'savings', accountId: account }).id;
  stand(giro, '2026-01', 100_000);
  stand(giro, '2026-02', 60_000);
  stand(second, '2026-02', 40_000);   // vom Girokonto umgebucht
  expect(change('2026-02', '2026-02')).toMatchObject({ newCents: 0, unexplainedCents: 0, totalCents: 0 });
  stand(giro, '2026-02', 100_000);    // Geld war vorher nirgends erfasst
  expect(change('2026-02', '2026-02')).toMatchObject({ newCents: 40_000, newNames: ['Tagesgeld'], unexplainedCents: 0 });
});

test('an archived account counts up to its last balance and does not make later months incomplete', () => {
  const old = createBankAccount(db, { name: 'Alt', accountId: account }).id;
  stand(giro, '2026-01', 100_000);
  stand(old, '2026-01', 5_000);
  stand(giro, '2026-02', 105_000);
  updateBankAccount(db, old, { archived: true });
  const r = report('2026-01', '2026-02');
  expect(r.points[1]).toMatchObject({ cashCents: 105_000, cashCarried: false });
  expect(r.change).toMatchObject({ unexplainedCents: 0, totalCents: 0 });
});

test('the period starts with the first balance and never reaches into the future', () => {
  stand(giro, '2026-03', -5_000);
  expect(report('2026-01', '2026-12').points.map((p) => p.month)).toEqual(['2026-03', '2026-04', '2026-05', '2026-06']);
  expect(report('2026-01', '2026-12').points[0]!.cashCents).toBe(-5_000);
  expect(report('2026-07', '2026-12')).toMatchObject({ points: [], change: null });
});

test('without balances the report starts with the first deposit, an empty book has no points', () => {
  expect(report('2026-01', '2026-12')).toMatchObject({ points: [], change: null, hasDeposits: false, hasPortfolio: false });
  deposit(1, TERMS);
  expect(report('2026-01', '2026-12').points[0]).toMatchObject({ month: '2026-02', cashCents: 0, depositCents: 1_000_000 });
});

test('the report only reads and rejects an invalid period', () => {
  stand(giro, '2026-01', 100_000);
  const changes = db.prepare('SELECT total_changes() AS n');
  const before = changes.get();
  report('2026-01', '2026-06');
  expect(changes.get()).toEqual(before);
  expect(() => report('2026-06', '2026-01')).toThrow(InvalidPeriodError);
});

test('a booking shared by two deposits counts once', () => {
  stand(giro, '2026-01', 2_000_000);
  const tx = book('2026-02-10', -2_000_000, 'transfer');
  deposit(1, TERMS);
  deposit(2, TERMS);
  h.apply([1, 2].map((depositId) => ({ type: 'linkDeposit', depositId, transactionId: tx, role: 'open', cents: -1_000_000 }) as const));
  stand(giro, '2026-02', 0);
  expect(change('2026-02', '2026-02')).toMatchObject({ investedCents: 0, transferCents: 0, unexplainedCents: 0, totalCents: 0 });
});

const invest = (...ops: PortfolioOp[]) => h.apply(ops);
const pf = (from: string, to: string) => report(from, to).points.map((p) => p.portfolioCents);

test.each([['saving', false], ['saving', true], ['transfer', true]] as const)('a purchase booked as %s, linked %s, moves money only', (kind, linked) => {
  stand(giro, '2026-01', 100_000);
  const tx = book('2026-02-03', -30_000, kind);
  invest(security(1, 'Muster ETF'), ...saves(db, trade('buy', '2026-02-03', 10, 30_000, { transactionId: linked ? tx : null })), price(1, '2026-02', 33));
  stand(giro, '2026-02', 70_000);
  expect(change('2026-02', '2026-02')).toEqual({ ...ZERO, from: '2026-01', to: '2026-02', priceCents: 3_000, totalCents: 3_000 });
});

test('a purchase without a booking shows under other investments', () => {
  stand(giro, '2026-01', 100_000);
  invest(security(1, 'Muster ETF'), ...saves(db, trade('buy', '2026-02-03', 10, 30_000)), price(1, '2026-02', 33));
  stand(giro, '2026-02', 100_000);
  expect(change('2026-02', '2026-02')).toMatchObject({ priceCents: 3_000, investedCents: 30_000, newCents: 0, totalCents: 33_000 });
});

test('a complete sale leaves its gain as price change', () => {
  invest(security(1, 'Muster ETF'), ...saves(db, trade('open', '2026-01-01', 10, 20_000), trade('sell', '2026-02-10', 10, 34_900)), price(1, '2026-01', 30));
  stand(giro, '2026-01', 100_000);
  book('2026-02-10', 34_900, 'saving');
  stand(giro, '2026-02', 134_900);
  expect(change('2026-02', '2026-02')).toMatchObject({ priceCents: 4_900, investedCents: 0, unexplainedCents: 0, totalCents: 4_900 });
});

test.each([25_000, null])('an opening inside the period counts as newly recorded at its value (invest %s)', (amount) => {
  stand(giro, '2026-01', 100_000);
  invest(security(1, 'Muster ETF'), ...saves(db, trade('open', '2026-02-01', 10, amount)), price(1, '2026-02', 30));
  stand(giro, '2026-02', 100_000);
  expect(change('2026-02', '2026-02')).toMatchObject({ newCents: 30_000, newNames: ['Muster ETF'], priceCents: 0, investedCents: 0 });
});

test('a missing price is carried forward and keeps the month comparable', () => {
  invest(security(1, 'Muster ETF'), ...saves(db, trade('open', '2026-01-01', 10, 30_000)), price(1, '2026-01', 30), price(1, '2026-03', 33));
  for (const month of ['2026-01', '2026-02', '2026-03']) stand(giro, month, 100_000);
  const feb = report('2026-02', '2026-02').points[0]!;
  expect(feb).toMatchObject({ portfolioCents: 30_000, deltaCents: 0, portfolio: { positions: 1, carriedPrices: 1, unpriced: 0 } });
  expect(change('2026-03', '2026-03')).toMatchObject({ from: '2026-02', priceCents: 3_000, unexplainedCents: 0 });
});

test('one booking for two purchases counts once', () => {
  stand(giro, '2026-01', 100_000);
  const transactionId = book('2026-02-03', -60_000, 'transfer');
  invest(security(1, 'Muster ETF'), ...saves(db, trade('buy', '2026-02-03', 10, 30_000, { transactionId }), trade('buy', '2026-02-03', 10, 30_000, { transactionId })), price(1, '2026-02', 30));
  stand(giro, '2026-02', 40_000);
  expect(change('2026-02', '2026-02')).toEqual({ ...ZERO, from: '2026-01', to: '2026-02' });
});

test('a dividend counts as saved and not as price change', () => {
  invest(security(1, 'Muster ETF'), ...saves(db, trade('open', '2026-01-01', 10, 30_000), trade('dividend', '2026-02-15', 0, 500)), price(1, '2026-01', 30), price(1, '2026-02', 30));
  stand(giro, '2026-01', 100_000);
  book('2026-02-15', 500, 'income');
  stand(giro, '2026-02', 100_500);
  expect(change('2026-02', '2026-02')).toMatchObject({ savedCents: 500, priceCents: 0, totalCents: 500 });
});

test('without balances the report starts with the earlier of deposit and portfolio', () => {
  deposit(1, TERMS); // ab 2026-02
  invest(security(1, 'Muster ETF'), ...saves(db, trade('buy', '2026-01-05', 10, 30_000)));
  expect(report('2026-01', '2026-02')).toMatchObject({ recorded: true, hasDeposits: true, hasPortfolio: true });
  expect(pf('2026-01', '2026-02')).toEqual([30_000, 30_000]);
  stand(giro, '2026-02', 1);
  expect(report('2026-01', '2026-02').points.map((p) => p.month)).toEqual(['2026-02']);
});

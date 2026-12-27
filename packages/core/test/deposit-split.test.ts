import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount } from '../src/ledger/accounts';
import { LedgerHistory } from '../src/ledger/history';
import { getDeposit, listDeposits, depositsByExcelName, sumStandsOf } from '../src/deposits/store';
import { creditsOf, standAt, standBefore, closeDateOf } from '../src/deposits/calc';
import { linkBooking } from '../src/deposits/actions';
import { previewSplit, splitDeposit } from '../src/deposits/split';
import { balanceReport } from '../src/balances/report';
import { InvalidDepositError } from '../src/errors';
import type { DepositTerms } from '../src/deposits/types';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-deposit-split-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

let db: Db;
let h: LedgerHistory;
let account: number;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
  account = createAccount(db, 'Giro').id;
});

/** Legt eine Buchung ohne Kategorie an und gibt ihre Id zurück. */
const book = (date: string, cents: number, text: string): number =>
  h.apply([{ type: 'create', input: { date, accountId: account, text, lines: [{ categoryId: null, amountCents: cents }] } }]).created[0]!;

const T = (principalCents: number, start = '2025-06-01', months = 24): DepositTerms =>
  ({ principalCents, rateMilli: 2750, start, months, mode: 'end' });
const save = (depositId: number, name: string, terms: DepositTerms | null = null) =>
  h.apply([{ type: 'saveDeposit', depositId, name, terms, closedOn: null }]);

const M = '2026-01';

const RAISIN = () => {
  save(1, 'Raisin');
  h.apply([
    { type: 'setDepositStand', depositId: 1, month: '2025-06', value: { cents: 2_500_000, expression: null }, source: 'excel', excel: { cents: 2_500_000, expression: null } },
    { type: 'setDepositStand', depositId: 1, month: '2025-12', value: { cents: 3_000_000, expression: null }, source: 'excel', excel: { cents: 3_000_000, expression: null } },
  ]);
};
const A = { name: 'Bank A', terms: T(1_000_000) };
const B = { name: 'Bank B', terms: T(1_500_000) };

test('splits into contracts and keeps the rest under the old name', () => {
  RAISIN();
  expect(previewSplit(db, 1, { month: M, parts: [A, B], keepRest: true })).toMatchObject({ standCents: 3_000_000, partsCents: 2_500_000, restCents: 500_000, deviations: [] });
  const ids = splitDeposit(db, h, 1, { month: M, parts: [A, B], keepRest: true });
  expect(listDeposits(db).map((d) => [d.deposit.name, standAt(d, M).cents])).toEqual([['Bank A', 1_000_000], ['Bank B', 1_500_000], ['Raisin', 500_000]]);
  expect(depositsByExcelName(db, 'Raisin').map((d) => d.id)).toEqual(ids);
  expect(sumStandsOf(db, 'Raisin').get('2025-12')).toEqual({ cents: 3_000_000, expression: null });
  h.undo();
  expect(listDeposits(db).map((d) => d.deposit.name)).toEqual(['Raisin']);
  expect(getDeposit(db, 1).stands).toHaveLength(2);
  h.redo();
  expect(listDeposits(db)).toHaveLength(3);
});

test('refuses to drop money or to split into one', () => {
  RAISIN();
  expect(() => splitDeposit(db, h, 1, { month: M, parts: [A, B], keepRest: false })).toThrow(InvalidDepositError);
  expect(() => splitDeposit(db, h, 1, { month: '2025-07', parts: [{ name: 'X', terms: T(2_500_000) }], keepRest: false })).toThrow(InvalidDepositError);
  expect(listDeposits(db)).toHaveLength(1);
});

test('reports months in which the parts differ from the old stand', () => {
  RAISIN();
  expect(previewSplit(db, 1, { month: '2025-07', parts: [A, B], keepRest: false }).deviations)
    .toEqual([{ month: '2025-12', oldCents: 3_000_000, newCents: 2_500_000 }]);
});

test('shares a linked booking and restores the whole link on undo', () => {
  RAISIN();
  const tx = book('2025-06-01', -2_500_000, 'Raisin');
  linkBooking(db, h, 1, tx, 'open');
  expect(previewSplit(db, 1, { month: M, parts: [A, B], keepRest: true }).bookings[0]!.shares).toEqual([-1_000_000, -1_500_000, 0]);
  const [a] = splitDeposit(db, h, 1, { month: M, parts: [A, B], keepRest: true });
  expect(getDeposit(db, a!).links).toMatchObject([{ role: 'open', cents: -1_000_000 }]);
  h.undo();
  expect(getDeposit(db, 1).links).toMatchObject([{ cents: -2_500_000, shared: false }]);
});

test('a repayment closes only the parts that receive a share', () => {
  save(1, 'Raisin', null);
  h.apply([{ type: 'setDepositStand', depositId: 1, month: '2025-06', value: { cents: 2_500_000, expression: null }, source: 'manual' }]);
  const tx = book('2026-06-01', 1_027_500, 'Rückzahlung');
  linkBooking(db, h, 1, tx, 'repayment');
  const short = { name: 'Bank A', terms: T(1_000_000, '2025-06-01', 12) };
  const [a, b] = splitDeposit(db, h, 1, { month: '2026-05', parts: [short, B], keepRest: false });
  expect(closeDateOf(getDeposit(db, a!))).toBe('2026-06-01');
  expect(closeDateOf(getDeposit(db, b!))).toBeNull();
});

test('cash does not change', () => {
  RAISIN();
  const before = balanceReport(db, M);
  splitDeposit(db, h, 1, { month: M, parts: [A, B], keepRest: true });
  expect(balanceReport(db, M)).toEqual(before);
});

test('the preview shows a rest without keepRest and does not throw for a negative rest', () => {
  RAISIN();
  expect(previewSplit(db, 1, { month: M, parts: [A, B], keepRest: false }).restCents).toBe(500_000);
  expect(previewSplit(db, 1, { month: M, parts: [A, { name: 'Bank C', terms: T(3_000_000) }], keepRest: true }).restCents).toBe(-1_000_000);
  expect(previewSplit(db, 1, { month: M, parts: [A], keepRest: false }).restCents).toBe(2_000_000);
});

test('an interest booking before all parts start stays unlinked', () => {
  save(1, 'Raisin');
  h.apply([{ type: 'setDepositStand', depositId: 1, month: '2025-06', value: { cents: 2_500_000, expression: null }, source: 'manual' }]);
  const tx = book('2025-05-01', 10_000, 'Zins');
  linkBooking(db, h, 1, tx, 'interest');
  const [a, b] = splitDeposit(db, h, 1, { month: '2025-06', parts: [A, B], keepRest: false });
  expect(getDeposit(db, a!).links).toEqual([]);
  expect(getDeposit(db, b!).links).toEqual([]);
});

test('splitting a part keeps the sibling targets of a shared Excel name', () => {
  RAISIN();
  const [a, b, rest] = splitDeposit(db, h, 1, { month: M, parts: [A, B], keepRest: true });
  const before = sumStandsOf(db, 'Raisin');
  const [a1, a2] = splitDeposit(db, h, a!, { month: M, parts: [{ name: 'Bank A1', terms: T(400_000) }, { name: 'Bank A2', terms: T(600_000) }], keepRest: false });
  expect(depositsByExcelName(db, 'Raisin').map((d) => d.id)).toEqual([b, rest, a1, a2]);
  expect(sumStandsOf(db, 'Raisin')).toEqual(before);
});

test('the parts and the rest add up to the old stand in every month', () => {
  save(1, 'Raisin');
  h.apply([{ type: 'setDepositStand', depositId: 1, month: '2025-06', value: { cents: 3_000_000, expression: null }, source: 'excel', excel: { cents: 3_000_000, expression: null } }]);
  const ids = splitDeposit(db, h, 1, { month: '2026-01', parts: [{ name: 'A', terms: T(1_000_000, '2025-06-01') }, { name: 'B', terms: T(1_500_000, '2025-12-15') }], keepRest: true });
  for (const month of ['2025-06', '2025-07', '2025-11', '2025-12', '2026-01']) {
    expect(ids.reduce((acc, id) => acc + standAt(getDeposit(db, id), month).cents, 0)).toBe(3_000_000);
  }
});

test('an opening booking gives each part one opening share', () => {
  RAISIN();
  const first = book('2025-06-01', -1_000_000, 'Anlage 1');
  const second = book('2025-06-02', -1_000_000, 'Anlage 2');
  linkBooking(db, h, 1, first, 'open');
  linkBooking(db, h, 1, second, 'open');
  const preview = previewSplit(db, 1, { month: M, parts: [A, { name: 'Bank B', terms: T(1_000_000) }], keepRest: true });
  expect(preview.bookings.find((b) => b.transactionId === first)!.shares).toEqual([-1_000_000, 0, 0]);
  expect(preview.bookings.find((b) => b.transactionId === second)!.shares).toEqual([0, -1_000_000, 0]);
});

test('a part counts as started up to five days after the booking', () => {
  RAISIN();
  const tx = book('2025-06-01', -1_000_000, 'Anlage');
  linkBooking(db, h, 1, tx, 'open');
  const late = [{ name: 'Bank A', terms: T(1_000_000, '2025-06-04') }, { name: 'Bank B', terms: T(1_000_000, '2025-06-07') }];
  expect(previewSplit(db, 1, { month: M, parts: late, keepRest: false }).bookings[0]!.shares).toEqual([-1_000_000, 0]);
});

test('splitting the rest again keeps the earlier parts under the Excel name', () => {
  RAISIN();
  const rest = splitDeposit(db, h, 1, { month: M, parts: [A, B], keepRest: true })[2]!;
  const sums = sumStandsOf(db, 'Raisin');
  splitDeposit(db, h, rest, { month: M, parts: [{ name: 'Bank C', terms: T(200_000) }], keepRest: true });
  expect(depositsByExcelName(db, 'Raisin').map((d) => d.name).sort()).toEqual(['Bank A', 'Bank B', 'Bank C', 'Raisin']);
  expect(sumStandsOf(db, 'Raisin')).toEqual(sums);
});

/** Sparplan ohne Ende, 10.000 Cent monatlich, Startkapital wie angegeben. */
const PLAN = (principalCents: number, start = '2025-06-01'): DepositTerms =>
  ({ principalCents, rateMilli: 2750, start, months: 0, mode: 'compound', saving: { cents: 10_000, everyMonths: 1 } });
const SAVING = () => {
  save(1, 'Sparplan', PLAN(1_000_000));
  h.apply([{ type: 'setDepositStand', depositId: 1, month: '2025-06', value: { cents: 1_010_000, expression: null }, source: 'manual' }]);
};

test('splits a savings plan into a fixed contract and a plan, the rest keeps the plan', () => {
  SAVING();
  const fixed = { name: 'Bank A', terms: T(600_000) };
  const plan = { name: 'Bank B', terms: PLAN(300_000) };
  const old = getDeposit(db, 1);
  const preview = previewSplit(db, 1, { month: M, parts: [fixed, plan], keepRest: true });
  const partsCents = standAt({ deposit: { id: 0, name: 'Bank A', terms: fixed.terms, closedOn: null, sortOrder: 0 }, stands: [], links: [] }, M).cents
    + standAt({ deposit: { id: 0, name: 'Bank B', terms: plan.terms, closedOn: null, sortOrder: 0 }, stands: [], links: [] }, M).cents;
  expect(preview.standCents).toBe(standAt(old, M).cents);
  expect(preview.partsCents).toBe(partsCents);
  expect(preview.restCents).toBe(preview.standCents - partsCents);
  expect(preview.restCents).toBeGreaterThan(0);

  const ids = splitDeposit(db, h, 1, { month: M, parts: [fixed, plan], keepRest: true });
  const rest = getDeposit(db, ids[2]!);
  expect(rest.deposit.name).toBe('Sparplan');
  expect(getDeposit(db, ids[1]!).deposit.terms).toEqual(PLAN(300_000));
  expect(standAt(getDeposit(db, ids[1]!), M).cents).toBe(preview.partsCents - standAt(getDeposit(db, ids[0]!), M).cents);

  h.undo();
  expect(getDeposit(db, 1).deposit.terms).toEqual(PLAN(1_000_000));
  expect(listDeposits(db).map((d) => d.deposit.name)).toEqual(['Sparplan']);
});

test('an interest booking on a savings plan is distributed by the stand before the booking', () => {
  SAVING();
  const tx = book('2025-12-31', 3_000, 'Zinsen');
  linkBooking(db, h, 1, tx, 'interest');
  const fixed = { name: 'Bank A', terms: T(1_000_000, '2025-06-01', 24) };
  const plan = { name: 'Bank B', terms: PLAN(0) };
  const [shares] = [previewSplit(db, 1, { month: M, parts: [fixed, plan], keepRest: false }).bookings[0]!.shares];
  const wantFixed = fixed.terms.principalCents + creditsOf(fixed.terms).reduce((s, c) => s + c.cents, 0);
  const wantPlan = standBefore({ deposit: { id: 0, name: 'x', terms: plan.terms, closedOn: null, sortOrder: 0 }, stands: [], links: [] }, '2025-12-31');
  expect(shares!.reduce((s, c) => s + c, 0)).toBe(3_000);
  expect(wantPlan).toBeGreaterThan(0);
  expect(Math.abs(shares![1]! - 3_000 * wantPlan / (wantFixed + wantPlan))).toBeLessThanOrEqual(1);
});

test('a repayment on maturity never goes to a plan without end', () => {
  SAVING();
  const tx = book('2027-06-01', 1_500_000, 'Rückzahlung');
  linkBooking(db, h, 1, tx, 'repayment');
  const fixed = { name: 'Bank A', terms: T(1_000_000, '2025-06-01', 24) };
  const plan = { name: 'Bank B', terms: PLAN(0) };
  expect(previewSplit(db, 1, { month: '2027-05', parts: [fixed, plan], keepRest: false }).bookings[0]!.shares).toEqual([1_500_000, 0]);
});

test('an opening booking never goes to a savings plan without starting capital', () => {
  SAVING();
  const tx = book('2025-06-01', -500_000, 'Anlage');
  linkBooking(db, h, 1, tx, 'open');
  const plan = { name: 'Bank B', terms: PLAN(0) };
  const fixed = { name: 'Bank A', terms: T(1_000_000) };
  expect(previewSplit(db, 1, { month: M, parts: [plan, fixed], keepRest: false }).bookings[0]!.shares).toEqual([0, -500_000]);
});

test('splitting a savings plan leaves the cash unchanged', () => {
  SAVING();
  const before = balanceReport(db, M);
  splitDeposit(db, h, 1, { month: M, parts: [{ name: 'Bank A', terms: T(600_000) }, { name: 'Bank B', terms: PLAN(300_000) }], keepRest: true });
  expect(balanceReport(db, M)).toEqual(before);
});

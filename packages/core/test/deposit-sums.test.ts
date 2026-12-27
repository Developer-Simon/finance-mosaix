import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { InvalidDepositError, UnresolvedConflictsError } from '../src/errors';
import { standAt } from '../src/deposits/calc';
import { getDeposit } from '../src/deposits/store';
import type { DepositData, DepositTerms } from '../src/deposits/types';
import { reconcileSum, sumOpsOf } from '../src/import/depositSums';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import type { BalanceValue } from '../src/ledger/types';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-deposit-sums-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

let db: ReturnType<typeof freshDb>;
let h: LedgerHistory;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
});

const terms = (principalCents: number, start: string, months = 36, mode: DepositTerms['mode'] = 'end'): DepositTerms =>
  ({ principalCents, rateMilli: 2750, start, months, mode });
const data = (id: number, name: string, t: DepositTerms | null, closedOn: string | null = null): DepositData =>
  ({ deposit: { id, name, terms: t, closedOn, sortOrder: 0 }, stands: [], links: [] });
const value = (cents: number): BalanceValue => ({ cents, expression: null });
const A = () => data(1, 'Bank A', terms(1_000_000, '2025-01-01'));
const B = () => data(2, 'Bank B', terms(1_500_000, '2025-01-01'));
/** Summe der Stände aller Mitglieder im Monat, wie reconcileSum sie rechnet. */
const sumAt = (members: DepositData[], month: string): number => members.reduce((s, m) => s + standAt(m, month).cents, 0);
const sum = (excel: number, members: DepositData[], month = '2026-01', last: BalanceValue | null = null) =>
  reconcileSum({ key: `deposit:${month}#raisin`, name: 'Raisin', month, excel: value(excel), members, last });

test('an equal sum is unchanged and takes the Excel value', () => {
  const row = sum(2_500_000, [A(), B()]);
  expect(row).toMatchObject({
    key: 'deposit:2026-01#raisin', name: 'Raisin', depositId: null, status: 'unchanged',
    defaultAction: 'take_excel', allowed: ['take_excel'], assign: null,
  });
  expect(row.diffCents).toBeUndefined();
  expect(row.suggested).toBeUndefined();
});

test('a sum that equals the last Excel value is app_changed and keeps the app by default', () => {
  const row = sum(2_502_000, [A(), B()], '2026-01', value(2_502_000));
  expect(row).toMatchObject({ status: 'app_changed', defaultAction: 'keep_app', allowed: ['keep_app', 'take_excel'] });
  expect(row.base).toEqual(value(2_502_000));
});

test('a changed Excel value with an unchanged app sum is excel_changed; without a contract there is no default', () => {
  const row = sum(2_502_000, [A(), B()]);
  expect(row).toMatchObject({
    status: 'excel_changed', defaultAction: null, assign: null, diffCents: 2_000, allowed: ['take_excel', 'keep_app'],
  });
  expect(row.app).toEqual(value(2_500_000));
});

test('a last Excel value that equals the app sum is excel_changed too', () => {
  const row = sum(2_502_000, [A(), B()], '2026-01', value(2_500_000));
  expect(row).toMatchObject({ status: 'excel_changed', diffCents: 2_000 });
});

test('a value that differs from both the app sum and the last Excel value is a conflict', () => {
  const row = sum(2_502_000, [A(), B()], '2026-01', value(2_600_000));
  expect(row).toMatchObject({ status: 'conflict', defaultAction: null, allowed: ['take_excel', 'keep_app'], diffCents: 2_000 });
});

test('a part before its start or from its closing month is not eligible', () => {
  const late = data(3, 'Spät', terms(500_000, '2026-03-01'));
  const closed = data(4, 'Beendet', terms(500_000, '2025-01-01'), '2026-01-10');
  const row = sum(3_002_000, [A(), late, closed], '2026-01');
  expect(row.parts!.map((p) => [p.depositId, p.eligible])).toEqual([[1, true], [3, false], [4, false]]);
});

test('a part whose stand would turn negative is not eligible', () => {
  const row = sum(1_000_000, [A(), B()]);
  expect(row.diffCents).toBe(-1_500_000);
  expect(row.parts!.map((p) => [p.depositId, p.eligible])).toEqual([[1, false], [2, true]]);
  // B hat Vertragsdaten ohne Gutschrift in diesem Monat: keine Zuordnung.
  expect(row.assign).toBeNull();
});

test('no eligible part leaves only keep_app', () => {
  const row = sum(100, [A(), B()]);
  expect(row).toMatchObject({ status: 'excel_changed', defaultAction: 'keep_app', allowed: ['keep_app'] });
});

test('the only eligible part with a credit in the month is assigned', () => {
  const credit = data(3, 'Zins', terms(1_000_000, '2025-12-15', 12));
  const month = '2026-12';
  const members = [A(), credit];
  const row = sum(sumAt(members, month) + 1_000, members, month);
  expect(row).toMatchObject({ assign: 3, defaultAction: 'take_excel', allowed: ['take_excel', 'keep_app'] });
});

test('two parts with a credit in the month leave the assignment open', () => {
  const first = data(3, 'Zins 1', terms(1_000_000, '2025-12-15', 12));
  const second = data(4, 'Zins 2', terms(1_000_000, '2025-12-15', 12));
  const members = [first, second];
  const row = sum(sumAt(members, '2026-12') + 1_000, members, '2026-12');
  expect(row).toMatchObject({ assign: null, defaultAction: null });
});

test('without a credit the only part without contract data is assigned', () => {
  const unknown = data(5, 'Ohne Vertrag', null);
  const row = sum(2_502_000, [A(), unknown]);
  expect(row).toMatchObject({ assign: 5, defaultAction: 'take_excel' });
});

test('two parts without contract data leave the assignment open', () => {
  const row = sum(2_502_000, [data(5, 'Ohne 1', null), data(6, 'Ohne 2', null)]);
  expect(row.assign).toBeNull();
});

test('a positive difference is interest when a part has a credit in the month', () => {
  const credit = data(3, 'Zins', terms(1_000_000, '2025-12-15', 12));
  const members = [A(), credit];
  const row = sum(sumAt(members, '2026-12') + 500_000, members, '2026-12');
  expect(row.suggested).toBe('interest');
});

test('a positive difference up to 8 percent of the sum is interest', () => {
  expect(sum(2_500_000 + 200_000, [A(), B()]).suggested).toBe('interest');
});

test('a larger positive difference is a flow', () => {
  expect(sum(2_500_000 + 200_001, [A(), B()]).suggested).toBe('flow');
});

test('a negative difference is a flow', () => {
  expect(sum(2_400_000, [A(), B()]).suggested).toBe('flow');
});

// --- sumOpsOf: Schreiben gegen eine echte Datenbank ---

const saveDeposits = () => h.apply([
  { type: 'saveDeposit', depositId: 1, name: 'Bank A', terms: terms(1_000_000, '2025-01-01'), closedOn: null },
  { type: 'saveDeposit', depositId: 2, name: 'Bank B', terms: terms(1_500_000, '2025-01-01'), closedOn: null },
]);
const members = () => [getDeposit(db, 1), getDeposit(db, 2)];
/** Echte Stände eines Festgelds als [Monat, Cent]. */
const realOf = (id: number) => getDeposit(db, id).stands
  .filter((s) => s.value !== null).map((s) => [s.month, s.value!.cents]);

beforeEach(() => saveDeposits());

test('a difference does not leak into a later month', () => {
  const m = members();
  const rows = [
    { row: sum(2_502_000, m, '2026-01'), action: 'take_excel' as const, month: '2026-01' },
    { row: sum(2_500_000, m, '2026-02'), action: 'take_excel' as const, month: '2026-02' },
  ];
  const { ops, count } = sumOpsOf(db, rows, { 'deposit:2026-01#raisin': 2 }, {});
  expect(count).toBe(1);
  h.apply(ops);
  expect(realOf(2)).toEqual([['2026-01', 1_502_000], ['2026-02', 1_500_000]]);
  expect(realOf(1)).toEqual([]);
  expect(getDeposit(db, 2).stands.find((s) => s.month === '2026-01')?.kind).toBe('interest');
});

test('keeping the app value writes only the sum stand', () => {
  const m = members();
  const row = sum(2_502_000, m);
  expect(sumOpsOf(db, [{ row, action: 'keep_app', month: '2026-01' }], {}, {})).toEqual({
    ops: [{ type: 'setDepositSumStand', name: 'Raisin', month: '2026-01', excel: value(2_502_000) }],
    count: 0,
  });
});

test('taking a difference without a contract is an unresolved conflict', () => {
  const row = sum(2_502_000, members());
  expect(() => sumOpsOf(db, [{ row, action: 'take_excel', month: '2026-01' }], {}, {})).toThrow(UnresolvedConflictsError);
});

test('a contract outside the sum is refused', () => {
  const row = sum(2_502_000, members());
  expect(() => sumOpsOf(db, [{ row, action: 'take_excel', month: '2026-01' }], { 'deposit:2026-01#raisin': 9 }, {}))
    .toThrow(InvalidDepositError);
});

test('a contract that cannot take the difference is refused', () => {
  const row = sum(1_000_000, members());
  expect(() => sumOpsOf(db, [{ row, action: 'take_excel', month: '2026-01' }], { 'deposit:2026-01#raisin': 1 }, {}))
    .toThrow(InvalidDepositError);
});

test('an end action closes every part of the sum at the end of the month', () => {
  const m = members();
  const row = sum(2_500_000, m, '2026-02');
  const { ops, count } = sumOpsOf(db, [{ row, action: 'end', month: '2026-02' }], {}, {});
  expect(count).toBe(1);
  h.apply(ops);
  expect([1, 2].map((id) => getDeposit(db, id).deposit.closedOn)).toEqual(['2026-02-28', '2026-02-28']);
  expect(sumAt(m, '2026-02')).toBe(2_500_000);
});

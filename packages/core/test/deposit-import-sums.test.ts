import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import { DuplicateNameError, UnresolvedConflictsError } from '../src/errors';
import { depositsByExcelName, getDeposit, listDeposits } from '../src/deposits/store';
import type { DepositTerms } from '../src/deposits/types';
import { reconcileDeposits, resolveDepositTargets } from '../src/import/depositReconcile';
import { commitImport } from '../src/import';
import type { CommitRequest } from '../src/import/commit';
import type { ParsedSheet } from '../src/import/types';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-deposit-import-sums-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

let db: ReturnType<typeof freshDb>;
let h: LedgerHistory;
let backupCalls = 0;

const T = (principalCents: number, start = '2025-06-01', months = 24): DepositTerms =>
  ({ principalCents, rateMilli: 2750, start, months, mode: 'end' });

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
  backupCalls = 0;
  h.apply([{ type: 'saveDeposit', depositId: 1, name: 'Bank A', terms: T(1_000_000), closedOn: null }]);
  h.apply([{ type: 'saveDeposit', depositId: 2, name: 'Bank B', terms: T(1_500_000), closedOn: null }]);
  h.apply([{ type: 'setDepositAliases', name: 'Raisin', depositIds: [1, 2] }]);
});

const backup = () => { backupCalls++; return '/tmp/x'; };
/** Import mit Blättern ohne Buchungen; nur Festgeld-Blöcke. */
const commit = (sheets: ParsedSheet[], extra: Partial<CommitRequest> = {}) => commitImport(db, h, backup, {
  fileName: 'test.xlsx', data: new Uint8Array(), workbook: { sheets, skipped: [], sha256: 'x' },
  sheets: sheets.map((s) => ({ name: s.name, month: s.month! })), columns: {}, accounts: {}, decisions: {}, ...extra,
});
/** Blatt eines Monats mit Festgeld-Block aus [Name, Cent]-Paaren. */
const withEntries = (month: string, entries: [string, number][]): ParsedSheet => ({
  name: month, month, hidden: false, columns: [], rows: [], opening: null, issues: [],
  balances: null,
  deposits: entries.map(([name, cents], i) => ({ name, sheetRow: i + 1, cents, expression: null })),
});
/** Blatt mit einer Excel-Summenzeile „Raisin“. */
const raisin = (month: string, cents: number): ParsedSheet => withEntries(month, [['Raisin', cents]]);
const rowsOf = (sheets: ParsedSheet[]) => [...reconcileDeposits(db, sheets, resolveDepositTargets(db, sheets)).values()].flat();
/** Echte Stände eines Festgelds als [Monat, Cent]. */
const real = (id: number) => getDeposit(db, id).stands
  .filter((s) => s.value !== null).map((s) => [s.month, s.value!.cents]);
const KEY = 'deposit:2026-01#raisin';

test('an equal sum changes nothing, also the second time', () => {
  expect(rowsOf([raisin('2026-01', 2_500_000)])).toMatchObject([{ key: KEY, status: 'unchanged', depositId: null }]);
  commit([raisin('2026-01', 2_500_000)]);
  expect([real(1), real(2)]).toEqual([[], []]);
  expect(rowsOf([raisin('2026-01', 2_500_000)])).toMatchObject([{ status: 'unchanged' }]);
});

test('a difference needs a contract and is written there', () => {
  const sheets = [raisin('2026-01', 2_502_000)];
  expect(rowsOf(sheets)).toMatchObject([{ status: 'excel_changed', defaultAction: null, assign: null, diffCents: 2_000, allowed: ['take_excel', 'keep_app'] }]);
  expect(() => commit(sheets, { decisions: { [KEY]: 'take_excel' } })).toThrow(UnresolvedConflictsError);
  expect(backupCalls).toBe(0);
  commit(sheets, { decisions: { [KEY]: 'take_excel' }, depositAssignments: { [KEY]: 2 }, depositKinds: { [KEY]: 'interest' } });
  expect([real(1), real(2)]).toEqual([[], [['2026-01', 1_502_000]]]);
  expect(rowsOf(sheets)).toMatchObject([{ status: 'unchanged' }]);
});

test('a difference does not leak into later months of the same import', () => {
  const sheets = [raisin('2026-01', 2_502_000), raisin('2026-02', 2_500_000)];
  commit(sheets, { decisions: { [KEY]: 'take_excel' }, depositAssignments: { [KEY]: 2 } });
  expect(real(2)).toEqual([['2026-01', 1_502_000], ['2026-02', 1_500_000]]);
  expect(rowsOf(sheets).every((r) => r.status === 'unchanged')).toBe(true);
});

test('keeping the app value is remembered', () => {
  const sheets = [raisin('2026-01', 2_502_000)];
  commit(sheets, { decisions: { [KEY]: 'keep_app' } });
  expect(rowsOf(sheets)).toMatchObject([{ status: 'app_changed', defaultAction: 'keep_app' }]);
});

test('a contract with its own row does not count in the sum', () => {
  const sheets = [withEntries('2026-01', [['Raisin', 1_500_000], ['Bank A', 1_000_000]])];
  expect(rowsOf(sheets).map((r) => [r.name, r.status])).toEqual([['Raisin', 'unchanged'], ['Bank A', 'unchanged']]);
});

test('a missing sum row is one question for all parts', () => {
  const sheets = [raisin('2026-01', 2_500_000), withEntries('2026-02', [])];
  const gone = rowsOf(sheets).filter((r) => r.status === 'missing_in_excel');
  expect(gone).toMatchObject([{ key: 'deposit:2026-02#gone:raisin', name: 'Raisin', allowed: ['keep', 'end'] }]);
  commit(sheets, { decisions: { [gone[0]!.key]: 'end' } });
  expect([1, 2].map((id) => getDeposit(db, id).deposit.closedOn)).toEqual(['2026-02-28', '2026-02-28']);
});

test('an Excel name can be mapped to existing contracts', () => {
  h.apply([{ type: 'setDepositAliases', name: 'Raisin', depositIds: [] }]);
  commit([raisin('2026-01', 2_500_000)], { deposits: { Raisin: { depositIds: [1, 2] } } });
  expect(depositsByExcelName(db, 'Raisin').map((d) => d.id)).toEqual([1, 2]);
  expect(listDeposits(db)).toHaveLength(2);
});

test('the same contract under two sums is refused', () => {
  const sheets = [withEntries('2026-01', [['X', 1], ['Y', 1]])];
  expect(() => commit(sheets, { deposits: { X: { depositIds: [1, 2] }, Y: { depositIds: [2, 1] } } })).toThrow(DuplicateNameError);
});

const addDeposit = (id: number, name: string, terms: DepositTerms | null = null) =>
  h.apply([{ type: 'saveDeposit', depositId: id, name, terms, closedOn: null }]);
const aliasesOf = (name: string) => (db.prepare('SELECT deposit_id AS id FROM deposit_aliases WHERE source_name = ? COLLATE NOCASE ORDER BY deposit_id')
  .all(name) as { id: number }[]).map((r) => r.id);

test('a shared Excel name mapped to one contract keeps only that contract', () => {
  addDeposit(3, 'Bank C');
  commit([raisin('2026-01', 2_500_000)], { deposits: { Raisin: { depositId: 3 } } });
  expect(depositsByExcelName(db, 'Raisin').map((d) => d.id)).toEqual([3]);
});

test('a shared Excel name mapped to a new contract keeps only that contract', () => {
  commit([raisin('2026-01', 2_500_000)], { deposits: { Raisin: { create: { name: 'Bank D' } } } });
  const created = depositsByExcelName(db, 'Raisin');
  expect(created.map((d) => d.name)).toEqual(['Bank D']);
});

test('a shared Excel name mapped to a contract with the same name keeps only that contract', () => {
  addDeposit(3, 'Raisin');
  commit([raisin('2026-01', 2_500_000)], { deposits: { Raisin: { depositId: 3 } } });
  expect(aliasesOf('Raisin')).toEqual([3]);
});

test('a shared name that dropped to one contract takes the sum only after a decision', () => {
  commit([raisin('2026-01', 2_500_000)]);
  h.apply([{ type: 'deleteDeposit', depositId: 2 }]);
  const sheets = [raisin('2026-01', 2_500_000)];
  expect(rowsOf(sheets)).toMatchObject([{ status: 'conflict', defaultAction: null, allowed: ['take_excel', 'keep_app'] }]);
  commit(sheets, { decisions: { [KEY]: 'take_excel' } });
  expect(rowsOf(sheets)).toMatchObject([{ status: 'unchanged' }]);
});

test('a sum row with own rows of its parts later does not report those parts as missing', () => {
  const sheets = [raisin('2026-01', 2_500_000), withEntries('2026-02', [['Bank A', 1_000_000], ['Bank B', 1_500_000]])];
  expect(rowsOf(sheets).filter((r) => r.status === 'missing_in_excel')).toEqual([]);
});

test('without any sum row one missing row covers all parts of a shared name', () => {
  const sheets = [withEntries('2026-01', [])];
  const gone = rowsOf(sheets).filter((r) => r.status === 'missing_in_excel');
  expect(gone).toMatchObject([{ key: 'deposit:2026-01#gone:raisin', name: 'Raisin', allowed: ['keep', 'end'] }]);
  expect(gone[0]!.parts).toHaveLength(2);
});

test('ending a missing sum leaves a contract that starts later open', () => {
  addDeposit(3, 'Bank C', T(500_000, '2026-03-01', 12));
  h.apply([{ type: 'setDepositAliases', name: 'Raisin', depositIds: [1, 2, 3] }]);
  const sheets = [withEntries('2026-01', [])];
  const gone = rowsOf(sheets).filter((r) => r.status === 'missing_in_excel');
  commit(sheets, { decisions: { [gone[0]!.key]: 'end' } });
  expect([1, 2, 3].map((id) => getDeposit(db, id).deposit.closedOn)).toEqual(['2026-01-31', '2026-01-31', null]);
});

test('a second identical import reports a February row unchanged after a January sum difference', () => {
  const sheets = [raisin('2026-01', 2_502_000), withEntries('2026-02', [['Bank B', 1_502_000]])];
  commit(sheets, { decisions: { [KEY]: 'take_excel' }, depositAssignments: { [KEY]: 2 } });
  expect(rowsOf(sheets).filter((r) => r.key.startsWith('deposit:2026-02')))
    .toMatchObject([{ key: 'deposit:2026-02#bank b', status: 'unchanged' }]);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { createBankAccount } from '../src/balances/bankAccounts';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import { saveDepositAlias } from '../src/deposits/store';
import type { DepositTerms, InterestMode } from '../src/deposits/types';
import { proposeDeposits, reconcileDeposits, resolveDepositTargets } from '../src/import/depositReconcile';
import type { ParsedSheet } from '../src/import/types';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-deposit-import-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const terms = (principalCents: number, rateMilli: number, start: string, months: number, mode: InterestMode): DepositTerms =>
  ({ principalCents, rateMilli, start, months, mode });
const END = terms(1_500_000, 2800, '2025-12-15', 12, 'end');
const COMPOUND = terms(800_000, 2600, '2025-03-01', 36, 'compound');

let db: ReturnType<typeof freshDb>;
let h: LedgerHistory;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
});

const save = (depositId: number, name: string, t: DepositTerms | null, closedOn: string | null = null) =>
  h.apply([{ type: 'saveDeposit', depositId, name, terms: t, closedOn }]);
const alias = (name: string, depositId: number) => saveDepositAlias(db, name, depositId);
// value null und excel null löschen den Stand bzw. den Excel-Wert.
const stand = (depositId: number, month: string, value: number | null, excel: number | null) => h.apply([{
  type: 'setDepositStand', depositId, month,
  value: value === null ? null : { cents: value, expression: null }, source: 'manual',
  excel: excel === null ? null : { cents: excel, expression: null },
}]);

/** Blatt eines Monats mit Festgeld-Block; entries null = kein Block. */
const sheet = (month: string, entries: [string, number][] | null): ParsedSheet => ({
  name: month, month, hidden: false, columns: [], rows: [], opening: null, issues: [],
  balances: null,
  deposits: entries === null ? null : entries.map(([name, cents], i) => ({ name, sheetRow: i + 1, cents, expression: null })),
});

const rows = (sheets: ParsedSheet[], targets = {}) => {
  const resolved = resolveDepositTargets(db, sheets, targets);
  return [...reconcileDeposits(db, sheets, resolved).values()].flat();
};

test('proposals by alias, name, savings account and new', () => {
  save(1, 'Nordbank', END); alias('Account 05', 1); save(2, 'Südbank', END);
  createBankAccount(db, { name: 'Tagesgeld', kind: 'savings' });
  const p = proposeDeposits(db, [sheet('2026-06', [['account 05', 1], ['SÜDBANK', 1], ['tagesgeld', 1], ['Neu', 1]])]);
  expect(p.map((x) => [x.target, x.source])).toEqual([
    [{ depositId: 1 }, 'saved'], [{ depositId: 2 }, 'name'], [{ skip: true }, 'savings'], [{ create: { name: 'Neu' } }, 'new']]);
});

test('a name that is also in the balance check is skipped', () => {
  const s = { ...sheet('2026-06', [['Tagesgeld', 100]]), balances: [{ name: 'Tagesgeld', sheetRow: 1, cents: 100, expression: null }] };
  expect(proposeDeposits(db, [s])[0]).toMatchObject({ target: { skip: true }, source: 'savings' });
});

test('a computed stand gives way to Excel', () => {
  save(1, 'A', END);                                        // 1.500.000 ab 2025-12
  expect(rows([sheet('2026-03', [['A', 1_500_000]])])).toMatchObject([{ status: 'unchanged', depositId: 1 }]);
  expect(rows([sheet('2026-03', [['A', 1_501_000]])])).toMatchObject([{
    status: 'excel_changed', defaultAction: 'take_excel', allowed: ['take_excel', 'keep_app'], app: { cents: 1_500_000 }, base: null }]);
});

test('a kept app value is not asked again as a change in Excel', () => {
  save(1, 'A', END); stand(1, '2026-03', null, 1_501_000);  // Wert, Excel-Wert
  expect(rows([sheet('2026-03', [['A', 1_501_000]])])).toMatchObject([{ status: 'app_changed', defaultAction: 'keep_app' }]);
});

test('a manual stand conflicts with Excel', () => {
  save(1, 'A', END); stand(1, '2026-03', 1_502_000, null);
  expect(rows([sheet('2026-03', [['A', 1_501_000]])])).toMatchObject([{ status: 'conflict', defaultAction: null }]);
});

test('an ended deposit asks to check the mapping', () => {
  save(1, 'A', END, '2026-06-30');
  expect(rows([sheet('2026-06', [['A', 0]])])).toMatchObject([{ status: 'unchanged' }]);
  expect(rows([sheet('2026-07', [['A', 1_500_000]])])).toMatchObject([{ status: 'app_changed', outside: true, allowed: ['keep_app'] }]);
});

test('a deposit that ends within the import is reported once', () => {
  const list = rows([
    sheet('2026-03', [['Neu', 500]]), sheet('2026-04', [['Neu', 600]]), sheet('2026-05', []), sheet('2026-06', []), sheet('2026-07', null)]);
  expect(list.map((r) => r.key)).toEqual(['deposit:2026-03#neu', 'deposit:2026-04#neu', 'deposit:2026-05#gone:neu']);
  expect(list[2]).toMatchObject({ status: 'missing_in_excel', depositId: null, app: { cents: 600 }, defaultAction: 'keep', allowed: ['keep', 'end'] });
});

test('gaps, zero balances and sheets without the block are not missing', () => {
  expect(rows([sheet('2026-03', [['Neu', 500]]), sheet('2026-04', []), sheet('2026-05', [['Neu', 500]])])).toHaveLength(2);
  expect(rows([sheet('2026-03', [['Neu', 500]]), sheet('2026-04', [['Neu', 0]]), sheet('2026-05', [])])).toHaveLength(2);
  save(1, 'A', END);
  expect(rows([sheet('2026-03', null)])).toEqual([]);
});

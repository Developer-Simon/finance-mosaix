import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { createBankAccount } from '../src/balances/bankAccounts';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import { balanceReport } from '../src/balances/report';
import { DuplicateNameError, InvalidDepositError } from '../src/errors';
import { interestOf, standAt } from '../src/deposits/calc';
import { depositMonthRow } from '../src/deposits/monthRow';
import { findDepositByExcelName, getDeposit, listDeposits, saveDepositAlias } from '../src/deposits/store';
import type { DepositTerms, InterestMode } from '../src/deposits/types';
import { proposeDeposits, reconcileDeposits, resolveDepositTargets } from '../src/import/depositReconcile';
import { commitImport, parseWorkbook, previewImport } from '../src/import';
import type { CommitRequest } from '../src/import/commit';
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
let backupCalls = 0;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
  backupCalls = 0;
});

const backup = () => { backupCalls++; return '/tmp/x'; };
/** Import mit Blättern ohne Buchungen; nur Festgeld-Blöcke. */
const commit = (sheets: ParsedSheet[], extra: Partial<CommitRequest> = {}) => commitImport(db, h, backup, {
  fileName: 'test.xlsx', data: new Uint8Array(), workbook: { sheets, skipped: [], sha256: 'x' },
  sheets: sheets.map((s) => ({ name: s.name, month: s.month! })), columns: {}, accounts: {}, decisions: {}, ...extra,
});
/** Echte Stände eines Festgelds als [Monat, Cent]. */
const stands = (id: number) => getDeposit(db, id).stands
  .filter((s) => s.value !== null).map((s) => [s.month, s.value!.cents]);
const sampleRequest = async (): Promise<CommitRequest> => {
  const data = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'SampleDE.xlsx')));
  const workbook = await parseWorkbook(data);
  return {
    fileName: 'SampleDE.xlsx', data, workbook,
    sheets: [{ name: workbook.sheets[0]!.name, month: '2026-06' }], columns: {}, accounts: {}, decisions: {},
  };
};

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
  balances: null, portfolio: null,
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
    [{ depositId: 1 }, 'saved'], [{ depositId: 2 }, 'name'], [{ savingsAccountId: 1 }, 'savings'], [{ create: { name: 'Neu' } }, 'new']]);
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

test('a deposit alias is undone with its step', () => {
  save(1, 'Nordbank', END);
  h.apply([{ type: 'setDepositAlias', depositId: 1, name: 'Account 05' }]);
  expect(findDepositByExcelName(db, 'Account 05')?.id).toBe(1);
  h.undo();
  expect(findDepositByExcelName(db, 'Account 05')).toBeNull();
});

test('the sample creates three deposits in one undo step and stays unchanged', async () => {
  const request = await sampleRequest();
  const result = commitImport(db, h, backup, request);
  expect(result.deposits).toBe(3);
  expect(listDeposits(db).map((d) => [d.deposit.name, d.deposit.terms, standAt(d, '2026-06').cents]))
    .toEqual([['Account 05', null, 4_319_404], ['Account 06', null, 411_286], ['Account 07', null, 4_317_821]]);
  expect(balanceReport(db, '2026-06').total).toMatchObject({ bankCents: 6_855_666, diffCents: -1832 });
  const [again] = previewImport(db, request);
  expect(again!.deposits.every((r) => r.status === 'unchanged')).toBe(true);
  h.undo();
  expect(listDeposits(db)).toEqual([]);
});

test('a later month keeps its Excel value when an earlier month changes', () => {
  commit([sheet('2026-01', [['A', 100]])]);
  commit([sheet('2026-02', [['A', 110]]), sheet('2026-03', [['A', 100]])]);   // März passte vorher zufällig
  expect(['2026-01', '2026-02', '2026-03'].map((m) => standAt(listDeposits(db)[0]!, m).cents)).toEqual([100, 110, 100]);
});

test('a matching computed stand is not stored', () => {
  save(1, 'A', END);
  commit([sheet('2026-03', [['A', 1_500_000]])]);
  expect(stands(1)).toEqual([]);
});

test('keep app remembers the Excel value only', () => {
  save(1, 'A', END);
  commit([sheet('2026-03', [['A', 1_501_000]])], { decisions: { 'deposit:2026-03#a': 'keep_app' } });
  expect(getDeposit(db, 1).stands).toEqual([{ month: '2026-03', value: null, source: 'manual', excel: { cents: 1_501_000, expression: null } }]);
});

test('ending a deposit clears it from that month on', () => {
  commit([sheet('2026-04', [['Neu', 600]]), sheet('2026-05', [])], { decisions: { 'deposit:2026-05#gone:neu': 'end' } });
  const [d] = listDeposits(db);
  expect(d!.deposit.closedOn).toBe('2026-05-31');
  expect(['2026-04', '2026-05'].map((m) => standAt(d!, m).cents)).toEqual([600, 0]);
});

test('a different app name survives undo and redo', () => {
  const s = [sheet('2026-04', [['Account 05', 600]])];
  commit(s, { deposits: { 'Account 05': { create: { name: 'Nordbank' } } } });
  h.undo(); h.redo();
  commit(s);
  expect(listDeposits(db).map((d) => d.deposit.name)).toEqual(['Nordbank']);
});

test('duplicate targets and names are refused before the backup', () => {
  save(1, 'A', END);
  const two = [sheet('2026-04', [['X', 1], ['Y', 2]])];
  expect(() => commit(two, { deposits: { X: { depositId: 1 }, Y: { depositId: 1 } } })).toThrow(DuplicateNameError);
  expect(() => commit(two, { deposits: { X: { create: { name: 'a' } } } })).toThrow(DuplicateNameError);
  expect(backupCalls).toBe(0);
});

const preview = (sheets: ParsedSheet[]) => previewImport(db, {
  workbook: { sheets, skipped: [], sha256: 'x' }, sheets: sheets.map((x) => ({ name: x.name, month: x.month! })), columns: {}, accounts: {},
});

test('a rename by import keeps the alias when the old deposit ends in the same import', () => {
  save(1, 'Festgeld A', END);
  const s = [sheet('2026-03', [['Festgeld A', 2_000_000]]), sheet('2026-04', [['Festgeld A', 2_000_000]])];
  commit(s, { deposits: { 'Festgeld A': { create: { name: 'Festgeld A neu' } } }, decisions: { 'deposit:2026-03#gone:festgeld a': 'end' } });
  const neu = listDeposits(db).find((d) => d.deposit.name === 'Festgeld A neu')!;
  expect(findDepositByExcelName(db, 'Festgeld A')?.id).toBe(neu.deposit.id);
  expect(getDeposit(db, 1).deposit.closedOn).toBe('2026-03-31');
  expect(preview(s).flatMap((d) => d.deposits).map((r) => [r.key, r.status])).toEqual([
    ['deposit:2026-03#festgeld a', 'unchanged'], ['deposit:2026-04#festgeld a', 'unchanged']]);
  h.undo();
  expect(findDepositByExcelName(db, 'Festgeld A')?.id).toBe(1);
  h.redo();
  expect(findDepositByExcelName(db, 'Festgeld A')?.id).toBe(neu.deposit.id);
  expect(preview(s).flatMap((d) => d.deposits).every((r) => r.status === 'unchanged')).toBe(true);
});

test('a negative fixed deposit stand is refused before the backup and writes nothing', () => {
  expect(() => commit([sheet('2026-03', [['A', -500]])])).toThrow(InvalidDepositError);
  expect(backupCalls).toBe(0);
  expect(listDeposits(db)).toEqual([]);
});

test('a fixed deposit name longer than 60 characters is refused before the backup and writes nothing', () => {
  expect(() => commit([sheet('2026-03', [['X', 500]])], { deposits: { X: { create: { name: 'a'.repeat(61) } } } }))
    .toThrow(InvalidDepositError);
  expect(backupCalls).toBe(0);
  expect(listDeposits(db)).toEqual([]);
});

test('an outside row with keep app writes nothing', () => {
  save(1, 'A', END, '2026-06-30');
  commit([sheet('2026-07', [['A', 1_500_000]])], { decisions: { 'deposit:2026-07#a': 'keep_app' } });
  expect(getDeposit(db, 1).stands).toEqual([]);
});

test('a name like an object property is an ordinary name', () => {
  expect(rows([sheet('2026-03', [['constructor', 500]])])).toMatchObject([{ status: 'new', name: 'constructor' }]);
  commit([sheet('2026-03', [['constructor', 500]])]);
  expect(listDeposits(db).map((d) => d.deposit.name)).toEqual(['constructor']);
});

test('contract terms entered during the import are stored with the new deposit', () => {
  const t = terms(100_000, 3000, '2026-01-01', 12, 'end');
  commit([sheet('2026-01', [['Neu', 100_000]])], { deposits: { Neu: { create: { name: 'Neu', terms: t } } } });
  expect(listDeposits(db)[0]!.deposit.terms).toEqual(t);
});

test('invalid contract terms are refused before the backup', () => {
  const t = terms(100_000, 3000, '2026-01-01', 0, 'end');
  expect(() => commit([sheet('2026-01', [['Neu', 100_000]])], { deposits: { Neu: { create: { name: 'Neu', terms: t } } } }))
    .toThrow(InvalidDepositError);
  expect(backupCalls).toBe(0);
});

test('a change to the month before is offered as interest or as a payment', () => {
  const list = rows([
    sheet('2026-01', [['Neu', 100_000]]), sheet('2026-02', [['Neu', 101_000]]),
    sheet('2026-03', [['Neu', 151_000]]), sheet('2026-04', [['Neu', 150_000]]),
  ]);
  expect(list.map((r) => [r.diffCents, r.suggested])).toEqual([
    [undefined, undefined], [1_000, 'interest'], [50_000, 'flow'], [-1_000, 'flow']]);
});

test('the chosen kind is stored, drives the month row and survives undo and redo', () => {
  const sheets = [sheet('2026-01', [['Neu', 100_000]]), sheet('2026-02', [['Neu', 101_000]]), sheet('2026-03', [['Neu', 151_000]])];
  commit(sheets, { depositKinds: { 'deposit:2026-03#neu': 'interest' } });
  const read = () => {
    const data = listDeposits(db)[0]!;
    return ['2026-02', '2026-03'].map((m) => {
      const r = depositMonthRow(data, m)!;
      return [r.movesCents, r.interestCents];
    });
  };
  expect(read()).toEqual([[0, 1_000], [0, 50_000]]);
  expect(interestOf(listDeposits(db)[0]!, '2026-12-31').map((e) => e.cents)).toEqual([1_000, 50_000]);
  h.undo();
  expect(listDeposits(db)).toEqual([]);
  h.redo();
  expect(read()).toEqual([[0, 1_000], [0, 50_000]]);
});

test('a fixed deposit entry can be imported as a new savings account', () => {
  const sheets = [sheet('2026-01', [['Flex', 100_000]]), sheet('2026-02', [['Flex', 110_000]])];
  const result = commit(sheets, {
    deposits: { Flex: { createSavings: true } },
    decisions: { 'balance:2026-01#flex': 'add', 'balance:2026-02#flex': 'add' },
  });
  expect([result.balances, result.deposits]).toEqual([2, 0]);
  expect(listDeposits(db)).toEqual([]);
  expect(db.prepare('SELECT name, kind FROM bank_accounts').all()).toEqual([{ name: 'Flex', kind: 'savings' }]);
  expect(db.prepare('SELECT month, amount_cents FROM balance_checks ORDER BY month').all())
    .toEqual([{ month: '2026-01', amount_cents: 100_000 }, { month: '2026-02', amount_cents: 110_000 }]);
});

test('an existing savings account is proposed and takes the stands without flagging other accounts', () => {
  const other = createBankAccount(db, { name: 'Giro' });
  h.apply([{ type: 'setBalance', bankAccountId: other.id, month: '2026-01', value: { cents: 1, expression: null }, source: 'excel', excel: { cents: 1, expression: null } }]);
  const flex = createBankAccount(db, { name: 'Flex', kind: 'savings' });
  const sheets = [sheet('2026-01', [['Flex', 100_000]])];
  expect(proposeDeposits(db, sheets).map((p) => p.target)).toEqual([{ savingsAccountId: flex.id }]);
  const preview = previewImport(db, {
    workbook: { sheets, skipped: [], sha256: 'x' }, sheets: [{ name: '2026-01', month: '2026-01' }], columns: {}, accounts: {},
  });
  expect(preview[0]!.balances.map((r) => [r.name, r.bankAccountId, r.status])).toEqual([['Flex', flex.id, 'new']]);
  expect(preview[0]!.deposits).toEqual([]);
});

test('a savings target that is no savings account is rejected', () => {
  const giro = createBankAccount(db, { name: 'Flex' });
  expect(() => commit([sheet('2026-01', [['Flex', 1]])], { deposits: { Flex: { createSavings: true } } })).toThrow();
  expect(() => commit([sheet('2026-01', [['Flex', 1]])], { deposits: { Flex: { savingsAccountId: giro.id } } })).toThrow();
});

test('an interest-bearing clearing account takes the stands of its block entry', () => {
  const tr = createBankAccount(db, { name: 'Trade Republic', kind: 'broker_cash', rateMilli: 2000 });
  const sheets = [sheet('2026-01', [['Trade Republic', 800_000]])];
  expect(proposeDeposits(db, sheets)[0]).toMatchObject({ target: { savingsAccountId: tr.id }, source: 'savings' });
  commit(sheets, { deposits: { 'Trade Republic': { savingsAccountId: tr.id } }, decisions: { 'balance:2026-01#trade republic': 'add' } });
  expect(listDeposits(db)).toEqual([]);
  expect(db.prepare('SELECT kind, rate_milli FROM bank_accounts').all()).toEqual([{ kind: 'broker_cash', rate_milli: 2000 }]);
  expect(db.prepare('SELECT amount_cents FROM balance_checks').all()).toEqual([{ amount_cents: 800_000 }]);
  commit(sheets, { deposits: { 'Trade Republic': { createSavings: true } } });
  expect(listDeposits(db)).toEqual([]);
  expect(db.prepare('SELECT kind, rate_milli FROM bank_accounts').all()).toEqual([{ kind: 'broker_cash', rate_milli: 2000 }]);
  expect(db.prepare('SELECT amount_cents FROM balance_checks').all()).toEqual([{ amount_cents: 800_000 }]);
});

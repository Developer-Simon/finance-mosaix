import { describe, expect, test } from 'vitest';
import type { BalanceDiffRow, DepositDiffRow, DiffAction, DiffRow, DiffStatus, SheetDiff } from '../../src/renderer/src/api/imports';
import { bulkDecisions, keptDecisions } from '../../src/renderer/src/import/bulk';

function row(key: string, status: DiffRow['status'], allowed: DiffAction[]): DiffRow {
  return {
    key, sheet: 'S', month: '2026-01', excelNr: null, transactionId: null,
    status, renumbered: false, previouslyDeleted: false, adopted: false,
    excel: null, app: null, base: null, defaultAction: null, allowed,
  };
}

function sheet(rows: DiffRow[]): SheetDiff {
  return { sheet: 'S', month: '2026-01', rows, counts: {} as SheetDiff['counts'], balances: [], deposits: [] };
}

test('bulkDecisions setzt die Aktion nur bei erlaubten Zeilen und zählt die übrigen als übersprungen', () => {
  const s = sheet([
    row('a', 'new', ['add', 'skip']),
    row('b', 'conflict', ['take_excel', 'keep_app']),
    row('c', 'excel_changed', ['add', 'skip']),
  ]);
  const result = bulkDecisions(s, 'add');
  expect(result.applied).toBe(2);
  expect(result.skipped).toBe(1);
  expect(result.decisions).toEqual({ a: 'add', c: 'add' });
});

test('unveränderte Zeilen werden weder gezählt noch gesetzt', () => {
  const s = sheet([
    row('u', 'unchanged', ['add', 'skip']),
    row('n', 'new', ['add', 'skip']),
  ]);
  const result = bulkDecisions(s, 'skip');
  expect(result).toEqual({ decisions: { n: 'skip' }, applied: 1, skipped: 0 });
});

test('app_changed-Zeilen zählen mit (eingeklappte Zeilen sind sichtbar für die Aktion)', () => {
  const s = sheet([row('x', 'app_changed', ['keep_app', 'take_excel'])]);
  expect(bulkDecisions(s, 'keep_app')).toEqual({ decisions: { x: 'keep_app' }, applied: 1, skipped: 0 });
});

test('geteilte Zeilen bleiben bei „Excel übernehmen“ außen vor, andere Aktionen setzen sie', () => {
  const split: DiffRow = { ...row('s', 'new', ['add', 'take_excel']), split: true };
  const s = sheet([split, row('p', 'new', ['add', 'take_excel'])]);
  expect(bulkDecisions(s, 'take_excel')).toEqual({ decisions: { p: 'take_excel' }, applied: 1, skipped: 1 });
  expect(bulkDecisions(s, 'add')).toEqual({ decisions: { s: 'add', p: 'add' }, applied: 2, skipped: 0 });
});

function balance(key: string, status: BalanceDiffRow['status'], allowed: DiffAction[]): BalanceDiffRow {
  return {
    key, name: 'Kasse', bankAccountId: 1, status,
    excel: { cents: 100, expression: null }, app: null, base: null, defaultAction: null, allowed,
  };
}

test('bulk decisions cover balances', () => {
  const s: SheetDiff = {
    ...sheet([]),
    balances: [
      balance('balance:2026-01#kasse', 'new', ['add', 'skip']),
      balance('balance:2026-01#konto', 'conflict', ['take_excel', 'keep_app']),
      balance('balance:2026-01#spar', 'unchanged', ['take_excel']),
    ],
  };
  expect(bulkDecisions(s, 'add')).toEqual({ decisions: { 'balance:2026-01#kasse': 'add' }, applied: 1, skipped: 1 });
});

function deposit(key: string, status: DiffStatus, allowed: DiffAction[]): DepositDiffRow {
  return {
    key, name: 'Festgeld', depositId: 1, status,
    excel: { cents: 100, expression: null }, app: null, base: null,
    defaultAction: null, allowed,
  };
}

test('bulk decisions cover fixed deposits', () => {
  const s: SheetDiff = {
    ...sheet([]),
    deposits: [
      deposit('deposit:2026-01#a', 'new', ['add', 'skip']),
      deposit('deposit:2026-01#b', 'missing_in_excel', ['keep', 'end']),
      deposit('deposit:2026-01#c', 'unchanged', ['take_excel']),
    ],
  };
  expect(bulkDecisions(s, 'add')).toEqual({ decisions: { 'deposit:2026-01#a': 'add' }, applied: 1, skipped: 1 });
  expect(bulkDecisions(s, 'end')).toEqual({ decisions: { 'deposit:2026-01#b': 'end' }, applied: 1, skipped: 1 });
});

describe('keptDecisions', () => {
  const row = (key: string, allowed: string[], defaultAction: string | null = null) => ({ key, allowed, defaultAction });
  const diffs = [{ rows: [row('a', ['take_excel', 'keep_app']), row('b', ['add', 'skip'], 'add')], balances: [], deposits: [] }] as unknown as SheetDiff[];

  test('behält gültige Wahlen, ergänzt Vorgaben und verwirft unpassende', () => {
    expect(keptDecisions(diffs, { a: 'keep_app', b: 'delete', weg: 'skip' })).toEqual({ a: 'keep_app', b: 'add' });
  });
});

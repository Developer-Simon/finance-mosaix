import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { parseWorkbook } from '../src/import';
import type { ParsedSheet } from '../src/import';

const load = async (name: string) => parseWorkbook(new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', name))));
const row = (s: ParsedSheet, nr: number) => s.rows.find((r) => r.excelNr === nr)!;
const letter = (s: ParsedSheet, col: number) => s.columns.find((c) => c.col === col)!.letter;

test.each(['SampleDE.xlsx', 'SampleEN.xlsx'])('%s: structure and totals', async (file) => {
  const wb = await load(file);
  expect(wb.skipped).toEqual([]);
  const s = wb.sheets[0]!;
  expect(s.month).toBe('2026-06');
  expect(s.columns.map((c) => c.letter)).toEqual('CDEFGHIJKLMNOPQRSTUVWXY'.split(''));
  expect(s.rows).toHaveLength(62);
  expect(s.rows.flatMap((r) => r.cells)).toHaveLength(65);
  expect(s.rows.flatMap((r) => r.cells).reduce((a, c) => a + c.cents, 0)).toBe(62098);
  expect(s.opening).toEqual({ account: 'Sample Bank', cents: 6795400 });
  expect(s.rows.filter((r) => r.account === 'Sample Bank')).toHaveLength(10);
  expect(s.rows.filter((r) => r.account === 'Sample Broker')).toHaveLength(52);
  expect(s.issues).toEqual([]);
});

test('SampleDE: labels and formula cells', async () => {
  const s = (await load('SampleDE.xlsx')).sheets[0]!;
  expect(s.columns[0]).toEqual({ col: 3, letter: 'C', main: 'Einnahmen', sub: 'Gehalt', label: 'Einnahmen/Gehalt' });
  expect(s.columns.find((c) => c.letter === 'X')).toMatchObject({ main: '', sub: 'Darlehn', label: '/Darlehn' });
  expect(row(s, 1)).toMatchObject({ text: 'Expense 01', account: 'Sample Bank', totalCents: null, cells: [{ col: 20, cents: -3283, kind: 'value' }] });
  expect(row(s, 4).cells).toEqual([{ col: 17, cents: -64500, kind: 'expression', expression: '=-145-500', linkTo: null, warning: null }]);
  expect(row(s, 17).cells[0]).toMatchObject({ cents: -3637, kind: 'expression', expression: '=-36,37' });
  expect(row(s, 11)).toMatchObject({ totalCents: 0, remainderCol: 11 });
  expect(row(s, 11).cells.map((c) => [letter(s, c.col), c.cents, c.kind])).toEqual([['K', -2968, 'value'], ['L', 2968, 'value']]);
  expect(row(s, 20)).toMatchObject({ totalCents: -89347, remainderCol: 16 });
  expect(row(s, 20).cells.map((c) => [letter(s, c.col), c.cents, c.kind, c.linkTo])).toEqual([
    ['P', -4248, 'value', null], ['X', -85099, 'link', { sheetRow: 31, col: 24 }],
  ]);
  expect(row(s, 22)).toMatchObject({ totalCents: -496, remainderCol: 13 });
  expect(row(s, 27).cells[0]).toMatchObject({ col: 24, cents: 85099, kind: 'value' });
});

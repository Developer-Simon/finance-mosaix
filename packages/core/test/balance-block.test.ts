import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { parseWorkbook } from '../src/import';
import { buildWorkbook } from './fixtures/build';

const load = async (name: string) => parseWorkbook(new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', name))));

test.each(['SampleDE.xlsx', 'SampleEN.xlsx'])('%s has four balances and no fixed deposit rows', async (file) => {
  const s = (await load(file)).sheets[0]!;
  expect(s.balances!.map((b) => [b.name, b.cents])).toEqual([
    ['Account 01', 335023],
    ['Account 02', 1688985],
    ['Account 03', 257291],
    ['Account 04', 4574367],
  ]);
  expect(s.balances![0]!.expression).toBe('=2208,09-13+145+500+42,56+55,08+12,5+400');
  expect(s.balances!.slice(1).every((b) => b.expression === null)).toBe(true);
});

const HEAD_MAIN = [null, null, 'Wohnen', 'Wohnen', 'Hobby', null];
const HEAD = ['Nr.', 'Bezeichnung', 'Lebensmittel', 'Kosten', 'Abos', 'Cash'];
const END = [null, null, null, null, null, 'Bilanz:'];
const at = (col: number, value: string | number | { formula: string; result: number } | null) => {
  const row: (string | number | { formula: string; result: number } | null)[] = Array(col).fill(null);
  row[col - 1] = value;
  return row;
};

test('a one-cell marker, blank rows, duplicates, references and text amounts', async () => {
  const data = await buildWorkbook([
    HEAD_MAIN,
    HEAD,
    [1, 'A', 5],
    [2, 'B', 6],
    END,
    [],
    at(8, 'Kontostandkontrolle:'),
    [...at(8, 'Giro'), null, 1234.5],
    [],
    [...at(8, 'Giro'), null, 99],
    [...at(8, 'Formel'), null, { formula: '100+23.5', result: 123.5 }],
    [...at(8, 'Tagesgeld'), null, { formula: 'J8+100', result: 1334.5 }],
    [...at(8, 'Text'), null, '12,50'],
    [...at(8, 'Kaputt'), null, 'abc'],
    at(8, 'Leer'),
    at(8, 'Summe:'),
    [...at(8, 'Nach Ende'), null, 5],
  ]);
  const s = (await parseWorkbook(data)).sheets[0]!;
  expect(s.balances).toEqual([
    { name: 'Giro', sheetRow: 8, cents: 123450, expression: null },
    { name: 'Formel', sheetRow: 11, cents: 12350, expression: '=100+23,5' },
    { name: 'Tagesgeld', sheetRow: 12, cents: 133450, expression: null },
    { name: 'Text', sheetRow: 13, cents: 1250, expression: null },
  ]);
  expect(s.issues).toEqual([
    { code: 'balance_duplicate', sheetRow: 10, col: 8 },
    { code: 'formula_flattened', sheetRow: 12, col: 10 },
    { code: 'text_number', sheetRow: 13, col: 10 },
    { code: 'not_a_number', sheetRow: 14, col: 10 },
  ]);
});

test('a sheet without the block yields null', async () => {
  const data = await buildWorkbook([HEAD_MAIN, HEAD, [1, 'A', 5], END]);
  const s = (await parseWorkbook(data)).sheets[0]!;
  expect(s.balances).toBeNull();
});

test('empty merged cells below the ledger do not break the upload', async () => {
  const data = await buildWorkbook(
    [HEAD_MAIN, HEAD, [1, 'A', 5], END, [], at(8, 'Kontostandkontrolle:'), [...at(8, 'Giro'), null, 7]],
    'Juni 2026',
    ['A9:C10', 'H8:I8'],
  );
  const s = (await parseWorkbook(data)).sheets[0]!;
  expect(s.balances!.map((b) => [b.name, b.cents])).toEqual([['Giro', 700]]);
});

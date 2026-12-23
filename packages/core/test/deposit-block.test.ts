import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { parseWorkbook } from '../src/import';
import { buildWorkbook } from './fixtures/build';

const load = async (name: string) => parseWorkbook(new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', name))));

test.each(['SampleDE.xlsx', 'SampleEN.xlsx'])('%s has three deposits', async (file) => {
  const s = (await load(file)).sheets[0]!;
  expect(s.deposits!.map((d) => [d.name, d.cents])).toEqual([['Account 05', 4_319_404], ['Account 06', 411_286], ['Account 07', 4_317_821]]);
  expect(s.balances).toHaveLength(4);
});

const HEAD_MAIN = [null, null, 'Wohnen', 'Wohnen', 'Hobby', null];
const HEAD = ['Nr.', 'Bezeichnung', 'Lebensmittel', 'Kosten', 'Abos', 'Cash'];
const END = [null, null, null, null, null, 'Bilanz:'];
const at = (col: number, value: string | number | { formula: string; result: number } | null) => {
  const row: (string | number | { formula: string; result: number } | null)[] = Array(col).fill(null);
  row[col - 1] = value;
  return row;
};
const TABLE = ['Name', 'Zins', 'fällig', 'Anfang', 'Zu/Ab', 'Zinsen', 'Stand'];
const stand = (row: number, result: number) => ({ formula: `K${row}+L${row}+M${row}`, result });

test('the app table is read by its header, also without merged cells', async () => {
  const data = await buildWorkbook([
    HEAD_MAIN, HEAD, [1, 'A', 5], END, [],
    at(8, 'Festgeld:'),                                                             // Zeile 6
    [...Array(7).fill(null), ...TABLE],                                             // H … N
    [...at(8, 'Festgeld A'), 0.03, '01.06.2027', 10000, 0, 0, stand(8, 10000)],
    [...at(8, 'Festgeld B'), 0.028, '15.12.2026', 15000, -15420, 420, stand(9, 0)],
    [],
    [...Array(12).fill(null), 'Summe:', 10000],
    [...at(8, 'Nach Ende'), null, null, null, null, null, 5],
  ]);
  const s = (await parseWorkbook(data)).sheets[0]!;
  expect(s.deposits).toEqual([
    { name: 'Festgeld A', sheetRow: 8, cents: 1_000_000, expression: null },
    { name: 'Festgeld B', sheetRow: 9, cents: 0, expression: null },
  ]);
  expect(s.issues).toEqual([]);   // Verweise der eigenen Tabelle sind kein Hinweis
});

test('a name-and-balance block keeps its own formula', async () => {
  const data = await buildWorkbook([
    HEAD_MAIN, HEAD, [1, 'A', 5], END, [],
    at(8, 'Fixed Deposit:'),
    [...at(8, 'A'), null, { formula: '100+23.5', result: 123.5 }],
    [...at(8, 'a'), null, 7],
  ]);
  const s = (await parseWorkbook(data)).sheets[0]!;
  expect(s.deposits).toEqual([{ name: 'A', sheetRow: 7, cents: 12_350, expression: '=100+23,5' }]);
  expect(s.issues).toEqual([{ code: 'balance_duplicate', sheetRow: 8, col: 8 }]);
});

test('no block means null', async () => {
  const data = await buildWorkbook([HEAD_MAIN, HEAD, [1, 'A', 5], END]);
  expect((await parseWorkbook(data)).sheets[0]!.deposits).toBeNull();
});

import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { describe, expect, test } from 'vitest';
import { parseWorkbook } from '../src/import';
import { parsePortfolioBlock } from '../src/import/portfolioBlock';
import type { SheetIssue } from '../src/import/types';

const S = 100_000_000;
const load = async (name: string) => parseWorkbook(new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', name))));

test.each(['SampleDE.xlsx', 'SampleEN.xlsx'])('%s has 19 positions', async (file) => {
  const { sheets } = await load(file);
  const list = sheets[0]!.portfolio!;
  expect(list).toHaveLength(19);
  expect(list[14]).toMatchObject({ name: 'Asset 15', code: 'TKR015', quantity: 65 * S, previousMicro: 614_340_000, micro: 3_304_000, sold: false });
  expect(list[15]!.micro).toBe(88_279_167);
  const total = list.reduce((sum, p) => sum + (p.quantity / S) * (p.micro! / 1e6), 0);
  expect(total).toBeCloseTo(210_945.19, 2);
  expect(sheets[0]!.issues.filter((i) => i.sheetRow !== null && i.sheetRow >= 77 && i.col !== null && i.col <= 10)).toEqual([]);
});

type Cell = string | number | null | { formula: string; result: number };
type Lang = 'de' | 'en';

const HEAD_DE: Cell[] = ['Nr.', 'Bezeichnung', 'WKN/SYMB', 'Stück', 'Kurs alt', 'Kurs', 'Δ [€]', 'Δ [%]', 'Gesamtwert', 'Depotwert'];
const HEAD_EN: Cell[] = ['No.', 'Description', 'WKN/SYMB', 'Quantity', 'Previous Price', 'Price', 'Δ [€]', 'Δ [%]', 'Total Value', 'Portfolio Value'];

/**
 * Blatt mit Marke in B1, Kopfzeile in Zeile 3, „Kaufwert“ in Zeile 4 und Positionen ab Zeile 5.
 * Die Bilanzzeile steht in Spalte G zwei Zeilen nach der letzten Position, außer `bilanz` ist false.
 * `tail` wird direkt nach den Positionen (ab derselben Zeile wie die Bilanz) geschrieben.
 */
function block(opts: { rows: Cell[][]; head?: Cell[]; language?: Lang; bilanz?: boolean; tail?: Cell[][] }): ExcelJS.Worksheet {
  const language = opts.language ?? 'de';
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Depot');
  const put = (row: number, values: Cell[]) => {
    values.forEach((v, i) => {
      if (v !== null) ws.getCell(row, i + 1).value = v as ExcelJS.CellValue;
    });
  };
  ws.getCell('B1').value = language === 'de' ? 'Depot / Wallet' : 'Portfolio / Wallet';
  put(3, opts.head ?? (language === 'de' ? HEAD_DE : HEAD_EN));
  put(4, [null, language === 'de' ? 'Kaufwert' : 'Purchase Value']);
  opts.rows.forEach((values, i) => put(5 + i, values));
  const after = 5 + opts.rows.length + 1;
  (opts.tail ?? []).forEach((values, i) => put(after + i, values));
  if (opts.bilanz !== false) {
    ws.getCell(after + (opts.tail ?? []).length + 1, 7).value = language === 'de' ? 'Bilanz [%]:' : 'Balance [%]:';
  }
  return ws;
}

/** Eine Position in der Standardkopfzeile (A bis J). */
const pos = (nr: number, name: string, code: string | null, quantity: Cell, price: Cell, total: Cell = null, previous: Cell = null): Cell[] =>
  [nr, name, code, quantity, previous, price, null, null, total, null];

const run = (ws: ExcelJS.Worksheet, fromRow = 1) => {
  const issues: SheetIssue[] = [];
  const list = parsePortfolioBlock(ws, fromRow, issues);
  return { list, issues };
};

describe('Depot-Block', () => {
  test('a sheet without the marker has no block and no hint', () => {
    const ws = new ExcelJS.Workbook().addWorksheet('Ohne Depot');
    ws.getCell('B2').value = 'Anderes';
    expect(run(ws)).toEqual({ list: null, issues: [] });
  });

  test('the English marker and header are read too', () => {
    const { list } = run(block({ language: 'en', rows: [pos(1, 'Asset A', 'TKR1', 2, 10)] }));
    expect(list).toEqual([
      { name: 'Asset A', code: 'TKR1', sheetRow: 5, quantity: 2 * S, previousMicro: null, micro: 10_000_000, sold: false },
    ]);
  });

  test('sold is only set by the number 0 in the total, not by a formula with result 0', () => {
    const { list } = run(block({
      rows: [
        pos(1, 'Null Wert', 'T1', 10, 5, 0),
        pos(2, 'Formel Null', 'T2', 10, null, { formula: 'D6*F6', result: 0 }),
        pos(3, 'Kurs Null', 'T3', 10, 0),
      ],
    }));
    expect(list).toHaveLength(3);
    expect(list![0]).toMatchObject({ sold: true, micro: 5_000_000 });
    expect(list![1]).toMatchObject({ sold: false, micro: null });
    expect(list![2]).toMatchObject({ sold: false, micro: null });
  });

  test('columns are found by the header, also when they are in another order', () => {
    const head: Cell[] = ['Kurs', 'Bezeichnung', 'Stück', 'WKN/SYMB'];
    const { list, issues } = run(block({ head, rows: [[614.34, 'Asset X', 2, 'TKR X']] }));
    expect(issues).toEqual([]);
    expect(list).toEqual([
      { name: 'Asset X', code: 'TKR X', sheetRow: 5, quantity: 2 * S, previousMicro: null, micro: 614_340_000, sold: false },
    ]);
  });

  test('a missing Stück header gives no block and exactly one portfolio_header hint', () => {
    const head: Cell[] = ['Nr.', 'Bezeichnung', 'WKN/SYMB', 'Kurs'];
    const { list, issues } = run(block({ head, rows: [[1, 'A', 'T', 10]] }));
    expect(list).toBeNull();
    expect(issues).toEqual([{ code: 'portfolio_header', sheetRow: 3, col: null }]);
  });

  test('the first of two rows with the same name and code counts, the second is a duplicate hint', () => {
    const { list, issues } = run(block({
      rows: [pos(1, 'Asset A', 'TKR1', 5, 10), pos(2, 'Asset A', 'TKR1', 7, 10), pos(3, 'Asset A', 'TKR2', 3, 10)],
    }));
    expect(list!.map((p) => [p.sheetRow, p.quantity])).toEqual([[5, 5 * S], [7, 3 * S]]);
    expect(issues).toEqual([{ code: 'position_duplicate', sheetRow: 6, col: 2 }]);
  });

  test('a text instead of a number in Stück gives not_a_number with row and column, the other rows count', () => {
    const { list, issues } = run(block({
      rows: [pos(1, 'Asset A', 'T1', 'zehn', 10), pos(2, 'Asset B', 'T2', 3, 10)],
    }));
    expect(list!.map((p) => p.name)).toEqual(['Asset B']);
    expect(issues).toEqual([{ code: 'not_a_number', sheetRow: 5, col: 4 }]);
  });

  test('„Sachwerte / Abschreibung“ ends the block without a Bilanz row', () => {
    const { list } = run(block({
      rows: [pos(1, 'Asset A', 'T1', 1, 2)],
      bilanz: false,
      tail: [[null, 'Sachwerte / Abschreibung'], pos(2, 'Spät', 'T2', 1, 2)],
    }));
    expect(list!.map((p) => p.name)).toEqual(['Asset A']);
  });

  test('a row without a name, the purchase value row and a row without a positive quantity are skipped', () => {
    const { list, issues } = run(block({
      rows: [
        [null, null, null, 4, null, 10],
        [null, 'Kaufwert', null, null, null, null, null, null, 1000],
        pos(1, 'Asset A', 'T1', 0, 10),
        pos(2, 'Asset B', 'T2', 1, 10),
      ],
    }));
    expect(list!.map((p) => p.name)).toEqual(['Asset B']);
    expect(issues).toEqual([]);
  });

  test('a price or previous price that is not positive after rounding to millionths is missing', () => {
    const { list, issues } = run(block({
      rows: [
        pos(1, 'Negativ', 'T1', 2, -1, null, -2),
        pos(2, 'Winzig', 'T2', 2, 0.0000004, null, 0.0000004),
        pos(3, 'Positiv', 'T3', 2, 1.5, null, 1),
      ],
    }));
    expect(issues).toEqual([]);
    expect(list).toEqual([
      { name: 'Negativ', code: 'T1', sheetRow: 5, quantity: 2 * S, previousMicro: null, micro: null, sold: false },
      { name: 'Winzig', code: 'T2', sheetRow: 6, quantity: 2 * S, previousMicro: null, micro: null, sold: false },
      { name: 'Positiv', code: 'T3', sheetRow: 7, quantity: 2 * S, previousMicro: 1_000_000, micro: 1_500_000, sold: false },
    ]);
  });

  test('a quantity that is not positive after rounding to hundred-millionths is skipped', () => {
    const { list, issues } = run(block({
      rows: [
        pos(1, 'Winzig', 'T1', 0.000000004, 10),
        pos(2, 'Negativ', 'T2', -0.000000001, 10),
        pos(3, 'Klein', 'T3', 0.000000005, 10),
      ],
    }));
    expect(issues).toEqual([]);
    expect(list!.map((p) => [p.name, p.quantity])).toEqual([['Klein', 1]]);
  });
});

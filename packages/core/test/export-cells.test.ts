import { expect, test } from 'vitest';
import { cellsFor, euroLiteral, excelFormulaOf } from '../src/export';
import type { ExportColumn } from '../src/export/types';
import type { Line, Transaction } from '../src/ledger/types';

const cols: ExportColumn[] = [
  { categoryId: 10, main: '', sub: 'Lifestyle' },
  { categoryId: 11, main: 'Schulden', sub: 'Darlehn' },
];
const darlehn27LineId = 99;

const line = (over: Partial<Line> & { id: number; position: number }): Line => ({
  categoryId: 10,
  amountCents: 0,
  expression: null,
  linkedLineId: null,
  ...over,
});

const tx = (over: Partial<Transaction>): Transaction => ({
  id: 1,
  date: '2026-12-01',
  dateIsEstimated: false,
  accountId: 1,
  text: 'Test',
  note: '',
  totalCents: null,
  lines: [],
  excelNr: null,
  ...over,
});

// Nr. 20: Aufteilung, Rest in Lifestyle, Darlehn-Teil verknüpft mit Nr. 27
const t20 = tx({
  id: 20,
  totalCents: -89347,
  lines: [
    line({ id: 1, position: 0, categoryId: 10, amountCents: -4248 }),
    line({ id: 2, position: 1, categoryId: 11, amountCents: -85099, linkedLineId: darlehn27LineId }),
  ],
});

// Gegenbuchung, deren Ziel in einem anderen Monat liegt
const linkedTx = tx({
  id: 27,
  lines: [line({ id: 5, position: 0, categoryId: 11, amountCents: -85099, linkedLineId: 777 })],
});

// Buchung mit Teilzeilen aus Kategorie-Index `cat` (0 = Lifestyle, 1 = Darlehn)
const txWith = (parts: { cat: number; cents: number; expression?: string }[]): Transaction =>
  tx({
    id: 30,
    lines: parts.map((p, i) =>
      line({
        id: 100 + i,
        position: i,
        categoryId: cols[p.cat]!.categoryId,
        amountCents: p.cents,
        expression: p.expression ?? null,
      }),
    ),
  });

test('literals and expressions', () => {
  expect([-89347, -64500, 1050, 0].map(euroLiteral)).toEqual(['-893.47', '-645', '10.5', '0']);
  expect(excelFormulaOf('=-893,47-12,5')).toBe('-893.47-12.5');
  expect(excelFormulaOf('=-145-500')).toBe('-145-500');
});

test('split with a remainder and a counter-booking in the same sheet (Nr. 20 → Nr. 27)', () => {
  const { cells } = cellsFor(t20, cols, (id) =>
    id === darlehn27LineId ? { rowIndex: 26, col: 1, plain: true } : null,
  );
  expect(cells).toEqual([
    { kind: 'remainder', col: 0, cents: -4248, totalCents: -89347 },
    { kind: 'link', col: 1, cents: -85099, target: { rowIndex: 26, col: 1 } },
  ]);
});

test('a counter-booking whose target is in another month becomes a value', () => {
  const r = cellsFor(linkedTx, cols, () => null);
  expect(r.cells).toEqual([{ kind: 'value', col: 1, cents: -85099 }]);
  expect(r.flattened).toBe(1);
});

test('two lines of one category merge into one expression', () => {
  const r = cellsFor(
    txWith([
      { cat: 0, cents: -1000 },
      { cat: 0, expression: '=-20,5', cents: -2050 },
    ]),
    cols,
    () => null,
  );
  expect(r.cells).toEqual([{ kind: 'expression', col: 0, cents: -3050, formula: '-10+(-20.5)' }]);
  expect(r.merged).toBe(1);
});

test('two plain values of one category merge with a minus, not a plus-minus', () => {
  const r = cellsFor(
    txWith([
      { cat: 0, cents: -1000 },
      { cat: 0, cents: -2050 },
    ]),
    cols,
    () => null,
  );
  expect(r.cells).toEqual([{ kind: 'expression', col: 0, cents: -3050, formula: '-10-20.5' }]);
});

test('a plain line merged with a linked line gives a value with the sum, flattened 1', () => {
  const r = cellsFor(
    txWith([
      { cat: 0, cents: -1000 },
      { cat: 0, cents: -2050 },
    ]),
    cols,
    () => null,
  );
  expect(r.cells).toEqual([{ kind: 'expression', col: 0, cents: -3050, formula: '-10-20.5' }]);
  const linked = tx({
    id: 31,
    lines: [
      line({ id: 200, position: 0, categoryId: 10, amountCents: -1000 }),
      line({ id: 201, position: 1, categoryId: 10, amountCents: -2050, linkedLineId: 777 }),
    ],
  });
  const m = cellsFor(linked, cols, () => ({ rowIndex: 3, col: 0, plain: true }));
  expect(m.cells).toEqual([{ kind: 'value', col: 0, cents: -3050 }]);
  expect(m.merged).toBe(1);
  expect(m.flattened).toBe(1);
});

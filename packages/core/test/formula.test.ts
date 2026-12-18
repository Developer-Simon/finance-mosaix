import { expect, test } from 'vitest';
import { Fraction } from '../src/money/fraction';
import {
  colToLetter,
  evaluateFormula,
  formulaRefs,
  FormulaError,
  negatedRef,
  parseAddr,
  parseFormula,
  toGermanExpression,
} from '../src/import/formula';

const val = (text: string, cells: Record<string, number> = {}) =>
  Number(evaluateFormula(parseFormula(text), (a) => {
    const key = `${colToLetter(a.col)}${a.row}`;
    if (!(key in cells)) throw new FormulaError('no_value', key);
    const n = cells[key] as number;
    const f = Fraction.parse(String(Math.abs(n)));
    return n < 0 ? f.neg() : f;
  }).toCentsRounded());

test.each([
  ['-145-500', -64500], ['-36.37', -3637], ['-893.47-X24', -4248], ['-L15', -2968], ['-4.96-S26', 562],
  ['2*(3.5+1)', 900], ['SUM(C5:C7)', 600], ['SUMME(C5;C6)+1', 500], ['$Z4+(SUM(C5:E5))', 1000],
])('%s → %i cents', (text, cents) => {
  expect(val(text, { X24: -850.99, L15: 29.68, S26: -10.58, C5: 1, C6: 3, C7: 2, D5: 2, E5: 3, Z4: 4 })).toBe(cents);
});

test('refs, negated refs and German expressions', () => {
  expect(formulaRefs(parseFormula('-893.47-X24'))).toEqual([{ row: 24, col: 24 }]);
  expect(formulaRefs(parseFormula('SUM(C5:D6)')).length).toBe(4);
  expect(negatedRef(parseFormula('-X31'))).toEqual({ row: 31, col: 24 });
  expect(negatedRef(parseFormula('X31'))).toBeNull();
  expect(negatedRef(parseFormula('-X31-1'))).toBeNull();
  expect(toGermanExpression('-145-500')).toBe('=-145-500');
  expect(toGermanExpression('-36.37')).toBe('=-36,37');
  expect(colToLetter(27)).toBe('AA');
  expect(parseAddr('$Z$4')).toEqual({ row: 4, col: 26 });
});

test.each([
  ["'Mai 2026'!X12", 'unsupported'], ['VLOOKUP(A1,B1:C9,2)', 'unsupported'], ['A1^2', 'unsupported'],
  ['(1+2', 'syntax'], ['1/0', 'syntax'], ['', 'syntax'],
])('%s → %s', (text, reason) => {
  expect(() => val(text)).toThrow(FormulaError);
  try { val(text); } catch (e) { expect((e as FormulaError).reason).toBe(reason); }
});

import { describe, expect, test } from 'vitest';
import { AmountParseError, formatCents, parseAmountInput } from '../src/money';

describe('parseAmountInput: plain numbers', () => {
  test.each([
    ['12,50', 1250], ['-12,50', -1250], ['1.234,56', 123456], ['1234.56', 123456],
    ['1.234', 123400], ['12.5', 1250], ['12,5', 1250], ['-0,01', -1], ['€ 12', 1200],
    ['12,345', 1235], ['-12,345', -1235], ['+7', 700], ['1.234.567,8', 123456780],
  ])('%s → %i cents', (input, cents) => {
    expect(parseAmountInput(input)).toEqual({ cents, expression: null });
  });
});

describe('parseAmountInput: expressions', () => {
  test.each([
    ['=-145-500', -64500, '=-145-500'],
    ['= -145,50 - 500', -64550, '=-145,50-500'],
    ['=10/3', 333, '=10/3'],
    ['=-10/3', -333, '=-10/3'],
    ['=2*(3,5+1)', 900, '=2*(3,5+1)'],
    ['=--5', 500, '=--5'],
    ['=0,005', 1, '=0,005'],
    ['=-0.005', -1, '=-0,005'],
  ])('%s → %i', (input, cents, expression) => {
    expect(parseAmountInput(input)).toEqual({ cents, expression });
  });
});

describe('parseAmountInput: errors', () => {
  test.each([
    ['', 'empty'], ['   ', 'empty'], ['abc', 'syntax'], ['12,3,4', 'syntax'], ['=', 'syntax'],
    ['=1/0', 'division_by_zero'], ['=(1+2', 'syntax'], ['=A1+2', 'syntax'], ['2000000000', 'too_large'],
  ])('%j → %s', (input, reason) => {
    expect(() => parseAmountInput(input)).toThrow(AmountParseError);
    try { parseAmountInput(input); } catch (e) { expect((e as AmountParseError).reason).toBe(reason); }
  });
});

test.each([
  [0, '0,00'], [1, '0,01'], [-1, '-0,01'], [123456, '1.234,56'], [-64500, '-645,00'], [100000000, '1.000.000,00'],
])('formatCents(%i) = %s', (cents, text) => {
  expect(formatCents(cents)).toBe(text);
});

describe('parseAmountInput: thousand groups and length', () => {
  test.each([['0.500', 50], ['-0.500', -50], ['1.000', 100000]])('%s → %i cents', (input, cents) => {
    expect(parseAmountInput(input)).toEqual({ cents, expression: null });
  });

  test('english grouping stays a syntax error', () => {
    expect(() => parseAmountInput('1,234.56')).toThrow(AmountParseError);
  });

  test('overlong input is rejected as syntax before it is parsed', () => {
    const err = (() => { try { parseAmountInput('=' + '-'.repeat(20000) + '5'); } catch (e) { return e; } })();
    expect(err).toBeInstanceOf(AmountParseError);
    expect((err as AmountParseError).reason).toBe('syntax');
  });
});

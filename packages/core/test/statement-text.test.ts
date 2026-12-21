import { expect, test } from 'vitest';
import type { Line } from '../../anonymize/src/types.ts';
import { amountsIn, failer, parseAmount } from '../src/statements/parsers/text.ts';
import { StatementRejectedError } from '../src/statements/types.ts';

function lineOn(page: number, text: string): Line {
  return { page, items: [], text, starts: [] };
}

test('amounts with currency, sign and glued text', () => {
    expect(parseAmount('-68,14 EUR')).toBe(-6814);
    expect(parseAmount('+7.200,00 EUR')).toBe(720000);
    expect(parseAmount('12,40-')).toBe(-1240);
    expect(parseAmount('64,30 €')).toBe(6430);
    expect(parseAmount('123,4')).toBeNull();
    expect(amountsIn('Verrechnungskonto78.300,09 €\t1.083.005,30 €')).toEqual([7830009, 108300530]);
    expect(amountsIn('Kurs 123,40')).toEqual([]);
    expect(amountsIn('-12,00 €')).toEqual([-1200]);
});

test('failer counts lines per page', () => {
    const lines = [lineOn(1, 'a'), lineOn(2, 'b'), lineOn(2, 'c')];
    const fail = failer(lines);
    let caught: unknown;
    try {
      fail('unreadable_line', 2);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(StatementRejectedError);
    expect((caught as StatementRejectedError).rejection).toEqual({
      reason: 'unreadable_line',
      page: 2,
      line: 2,
    });
});

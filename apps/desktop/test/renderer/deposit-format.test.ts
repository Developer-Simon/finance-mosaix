import { beforeEach, describe, expect, test } from 'vitest';
import { setLocale } from '../../src/renderer/src/i18n';
import { formatDate, formatRate, parseRateMilli } from '../../src/renderer/src/deposits/format';

describe('deposit format', () => {
  beforeEach(() => setLocale('de'));

  test.each([['2,75', 2750], ['2.75', 2750], ['3', 3000], ['0', 0], ['2,755 %', 2755], ['100', 100_000]])('rate %s', (text, milli) => {
    expect(parseRateMilli(text)).toBe(milli);
  });

  test.each(['', 'abc', '-1', '100,001', '2,7555', '1.000,5'])('invalid rate %s', (text) => {
    expect(parseRateMilli(text)).toBeNull();
  });

  test('rates and dates follow the language', () => {
    expect([formatRate(2750), formatRate(3000), formatRate(2755)]).toEqual(['2,75 %', '3,00 %', '2,755 %']);
    expect(formatDate('2026-12-16')).toBe('16.12.2026');
    setLocale('en');
    expect([formatRate(2750), formatDate('2026-12-16')]).toEqual(['2.75 %', '12/16/2026']);
  });
});

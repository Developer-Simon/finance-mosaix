import { afterEach, describe, expect, test } from 'vitest';
import { ApiError } from '../../src/renderer/src/api/client';
import { errorText, setLocale } from '../../src/renderer/src/i18n';
import { inputDecimal } from '../../src/renderer/src/portfolio/format';

afterEach(() => setLocale('de'));

describe('inputDecimal', () => {
  test('schreibt mit Komma und ohne überflüssige Nullen', () => {
    expect(inputDecimal(118_400_000, 6)).toBe('118,4');
    expect(inputDecimal(1_234_500_000, 6)).toBe('1234,5');
  });

  test('bleibt bei Komma, auch in Englisch', () => {
    setLocale('en');
    expect(inputDecimal(118_400_000, 6)).toBe('118,4');
    expect(inputDecimal(1_234_500_000, 6)).toBe('1234,5');
  });

  test('lässt ganze Zahlen ohne Komma und die Null ohne Rest', () => {
    expect(inputDecimal(2_000_000, 6)).toBe('2');
    expect(inputDecimal(0, 6)).toBe('0');
    expect(inputDecimal(50_000_001, 6)).toBe('50,000001');
  });
});

describe('errorText', () => {
  test('nennt das Datum bei oversold', () => {
    setLocale('de');
    const err = new ApiError(409, 'oversold', 'The sale on 2026-03-05 exceeds the holdings.', '2026-03-05');
    expect(errorText(err)).toBe('Für den Verkauf am 05.03.2026 fehlen Stücke.');
  });

  test('setzt bei oversold das Datum im Englischen ein', () => {
    setLocale('en');
    const err = new ApiError(409, 'oversold', '', '2026-03-05');
    expect(errorText(err)).toContain('03/05/2026');
  });

  test('übersetzt invalid_trade ohne Datum', () => {
    expect(errorText(new ApiError(400, 'invalid_trade', ''))).toBe('Die Angaben zum Vorgang sind ungültig.');
  });
});

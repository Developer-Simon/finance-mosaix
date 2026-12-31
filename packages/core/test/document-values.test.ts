import { describe, expect, test } from 'vitest';
import { assertPrice, dayOf, decimalOf, digitsOf } from '../src/documents/parsers/values';

describe('decimalOf', () => {
  test('Komma als Dezimaltrennzeichen', () => {
    expect(decimalOf('0,2468', 8, 'comma')).toBe(24_680_000);
    expect(decimalOf('12,5', 2, 'comma')).toBe(1250);
  });

  test('Punkt als Dezimaltrennzeichen', () => {
    expect(decimalOf('0.2468', 8, 'point')).toBe(24_680_000);
    expect(decimalOf('12.5', 2, 'point')).toBe(1250);
  });

  test('Tausender je nach Stil', () => {
    expect(decimalOf('1.234,5', 2, 'comma')).toBe(123_450);
    expect(decimalOf('1,234.5', 2, 'point')).toBe(123_450);
    expect(decimalOf('1.234', 0, 'comma')).toBe(1234);
    expect(decimalOf('1,234', 0, 'point')).toBe(1234);
    expect(decimalOf('12.34', 0, 'comma')).toBeNull();
    expect(decimalOf('12,34', 0, 'point')).toBeNull();
  });

  test('Vorzeichen', () => {
    expect(decimalOf('-2,5', 1, 'comma')).toBe(-25);
    expect(decimalOf('−2,5', 1, 'comma')).toBe(-25);
    expect(decimalOf('+2,5', 1, 'comma')).toBe(25);
    expect(decimalOf('-1.234,5', 1, 'comma')).toBe(-12_345);
    expect(decimalOf('-1.5', 1, 'point')).toBe(-15);
  });

  test('Einheit am Ende ist erlaubt', () => {
    expect(decimalOf('1.234,5 Stk.', 1, 'comma')).toBe(12_345);
    expect(decimalOf('0,2468 EUR', 4, 'comma')).toBe(2468);
    expect(decimalOf('12,50 €', 2, 'comma')).toBe(1250);
    expect(decimalOf('5,00 %', 2, 'comma')).toBe(500);
    expect(decimalOf('1.20 USD', 2, 'point')).toBe(120);
  });

  test('überzählige Stellen werden kaufmännisch gerundet', () => {
    expect(decimalOf('0,123456', 2, 'comma')).toBe(12);
    expect(decimalOf('0,125', 2, 'comma')).toBe(13);
    expect(decimalOf('0,124', 2, 'comma')).toBe(12);
  });

  test('leer und doppeltes Trennzeichen sind ungültig', () => {
    expect(decimalOf('', 2, 'comma')).toBeNull();
    expect(decimalOf('1,2,3', 2, 'comma')).toBeNull();
    expect(decimalOf('1.2.3', 2, 'point')).toBeNull();
  });
});

describe('digitsOf', () => {
  test('zählt gedruckte Nachkommastellen ohne Einheit', () => {
    expect(digitsOf('0,2468', 'comma')).toBe(4);
    expect(digitsOf('1.234,5 Stk.', 'comma')).toBe(1);
    expect(digitsOf('12.50 USD', 'point')).toBe(2);
    expect(digitsOf('1.234', 'comma')).toBe(0);
    expect(digitsOf('12', 'point')).toBe(0);
  });

  test('leer und ungültig ergeben 0', () => {
    expect(digitsOf('', 'comma')).toBe(0);
    expect(digitsOf('1,2,3', 'comma')).toBe(0);
  });
});

describe('dayOf', () => {
  test('deutsches und ISO-Datum', () => {
    expect(dayOf('21.10.2016')).toBe('2016-10-21');
    expect(dayOf('2021-03-18')).toBe('2021-03-18');
  });

  test('ungültige Daten ergeben null', () => {
    expect(dayOf('31.02.2022')).toBeNull();
    expect(dayOf('2022-13-01')).toBeNull();
    expect(dayOf('22.12.17')).toBeNull();
    expect(dayOf('')).toBeNull();
  });
});

describe('assertPrice', () => {
  test('genau stimmende Summe in Anteilseinheiten', () => {
    // 2,5 Stk. zu 10,00 EUR = 25,00 EUR
    expect(assertPrice({ quantity: 250_000_000, quantityDigits: 1, priceMicro: 10_000_000, priceDigits: 2, cents: 2500 })).toBe(true);
  });

  test('Rundungsdifferenz innerhalb der Toleranz', () => {
    // 0,416667 Stk. zu 120,00 EUR = 50,00004 EUR; gedruckt 50,00 EUR
    expect(assertPrice({ quantity: 41_666_700, quantityDigits: 6, priceMicro: 120_000_000, priceDigits: 2, cents: 5000 })).toBe(true);
  });

  test('Abweichung über der Toleranz', () => {
    expect(assertPrice({ quantity: 41_666_700, quantityDigits: 6, priceMicro: 120_000_000, priceDigits: 2, cents: 5002 })).toBe(false);
    expect(assertPrice({ quantity: 250_000_000, quantityDigits: 1, priceMicro: 10_000_000, priceDigits: 2, cents: 2600 })).toBe(false);
  });
});

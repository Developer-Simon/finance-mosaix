import { describe, expect, it } from 'vitest';
import { scaleAmounts, shiftDates } from '../src/rules.ts';

describe('scaleAmounts', () => {
  it.each([
    ['1.234,56', '3.703,68'],
    ['-1.234,56', '-3.703,68'],
    ['+0,00', '+0,00'],
    ['1234,56', '3703,68'],
    ['1.234,56 €', '3.703,68 €'],
    ['12,00 EUR', '36,00 EUR'],
    ['1.234,56-', '3.703,68-'],
    ['−1,00', '−3,00'],
    ['Alter Saldo +333,34', 'Alter Saldo +1.000,02'],
    ['999,99', '2.999,97'],
  ])('%s × 3 → %s', (input, expected) => {
    expect(scaleAmounts(input, 3)).toBe(expected);
  });
  it('lässt Datumsangaben und ganze Zahlen stehen', () => {
    expect(scaleAmounts('01.12.2025 Nr. 12', 3)).toBe('01.12.2025 Nr. 12');
  });
  it('erhält Summen centgenau', () => {
    const parts = ['1.422,24', '-53,88', '-39,95'];
    const cents = (s: string) => Number(s.replace(/\./g, '').replace(',', ''));
    const scaled = parts.map((p) => scaleAmounts(p, 7));
    expect(scaled.reduce((a, s) => a + cents(s), 0)).toBe(7 * parts.reduce((a, s) => a + cents(s), 0));
  });
});

describe('shiftDates', () => {
  it.each([
    ['09.12.2025', '09.12.2021'],
    ['29.02.2024', '29.02.2020'],
    ['01.02.26', '01.02.22'],
    ['Finanzreport per 31.12.2025', 'Finanzreport per 31.12.2021'],
    ['Dezember 2025', 'Dezember 2021'],
    ['01 Dez. 2025', '01 Dez. 2021'],
  ])('%s − 4 Jahre → %s', (input, expected) => {
    expect(shiftDates(input, 4)).toBe(expected);
  });
  it('macht aus dem 29.02. den 28.02., wenn das Zieljahr kein Schaltjahr ist', () => {
    expect(shiftDates('29.02.2024', 3)).toBe('28.02.2021');
  });
});

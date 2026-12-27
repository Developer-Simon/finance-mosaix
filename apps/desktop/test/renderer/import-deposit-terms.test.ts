import { describe, expect, test } from 'vitest';
import { maturityAfter, termsOf } from '../../src/renderer/src/import/depositTerms';

const defaults = { cents: 1_500_000, start: '2026-01-01' };

describe('Vertragsfelder beim Import', () => {
  test('ohne Zinssatz und Fälligkeit gibt es keinen Vertrag', () => {
    expect(termsOf(undefined, defaults)).toBeNull();
    expect(termsOf({ rate: '', maturity: '', principal: '1' }, defaults)).toBeNull();
  });

  test('Betrag und Beginn kommen aus dem Excel-Block', () => {
    expect(termsOf({ rate: '2,875', maturity: '2027-01-01' }, defaults))
      .toEqual({ principalCents: 1_500_000, rateMilli: 2875, start: '2026-01-01', months: 12, mode: 'end' });
  });

  test('unvollständige oder unmögliche Angaben sind ungültig', () => {
    for (const draft of [
      { rate: '2', maturity: '' }, { rate: '', maturity: '2027-01-01' }, { rate: 'x', maturity: '2027-01-01' },
      { rate: '2', maturity: '2026-01-15' }, { rate: '2', maturity: '2027-01-01', principal: '0' },
    ]) expect(termsOf(draft, defaults)).toBe('invalid');
  });

  test('die Fälligkeit nach ganzen Monaten bleibt im Monat', () => {
    expect(maturityAfter('2026-01-31', 1)).toBe('2026-02-28');
  });
});

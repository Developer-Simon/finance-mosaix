import { describe, expect, test } from 'vitest';
import type { DepositTerms } from '@mosaix/core';
import { defaultRole, nextName, parseForm, preview } from '../../src/renderer/src/deposits/formModel';

const TERMS: DepositTerms = { principalCents: 1_500_000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' };

describe('deposit form model', () => {
  test('preview per interest mode', () => {
    expect(preview(TERMS)).toEqual({ maturity: '2026-12-15', interestCents: 42_000, finalCents: 1_542_000 });
    expect(preview({ ...TERMS, mode: 'payout' }).finalCents).toBe(1_500_000);
  });

  test('parsing accepts German input and rejects gaps', () => {
    const form = { name: ' A ', amount: '15.000', rate: '2,8', start: '2025-12-15', months: '12', mode: 'end' as const };
    expect(parseForm(form, false)).toEqual({ name: 'A', terms: TERMS });
    for (const bad of [{ name: ' ' }, { amount: '0' }, { amount: '-5' }, { rate: 'x' }, { start: '' }, { months: '0' }, { months: '361' }, { months: '1,5' }]) {
      expect(parseForm({ ...form, ...bad }, false)).toBeNull();
    }
    const bare = { ...form, amount: '', rate: '', start: '', months: '' };
    expect([parseForm(bare, true), parseForm(bare, false), parseForm({ ...bare, rate: '2' }, true)]).toEqual([{ name: 'A', terms: null }, null, null]);
  });

  test('the next name is free', () => {
    expect(nextName('Südbank', ['Südbank'])).toBe('Südbank 2');
    expect(nextName('Südbank 2', ['südbank', 'südbank 2', 'SÜDBANK 3'])).toBe('Südbank 4');
  });

  test('the role follows sign and date', () => {
    expect(defaultRole(-1, '2025-12-15', TERMS)).toBe('open');
    expect(defaultRole(1, '2026-06-01', TERMS)).toBe('repayment');
    const payout = { ...TERMS, mode: 'payout' as const, months: 24 };
    expect([defaultRole(1, '2026-12-16', payout), defaultRole(1, '2027-12-12', payout)]).toEqual(['interest', 'repayment']);   // ab 5 Tage vor Fälligkeit
  });
});

import { describe, expect, test } from 'vitest';
import type { DepositTerms } from '@mosaix/core';
import { defaultRole, nextName, parseForm, preview } from '../../src/renderer/src/deposits/formModel';

const TERMS: DepositTerms = { principalCents: 1_500_000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' };

describe('deposit form model', () => {
  test('preview per interest mode', () => {
    expect(preview(TERMS)).toEqual({ maturity: '2026-12-15', paidCents: null, interestCents: 42_000, finalCents: 1_542_000 });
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

test('ein Sparplan braucht Rate und Zinssatz; Startkapital und Laufzeit dürfen leer sein', () => {
  const form = { name: 'Bausparer', kind: 'plan' as const, amount: '', saving: '100', every: '1' as const, rate: '1,2', start: '2026-03-01', months: '', mode: 'end' as const };
  const terms = { principalCents: 0, rateMilli: 1200, start: '2026-03-01', months: 0, mode: 'compound' as const, saving: { cents: 10_000, everyMonths: 1 as const } };
  expect(parseForm(form, false)).toEqual({ name: 'Bausparer', terms });
  expect(parseForm({ ...form, saving: '' }, false)).toBeNull();
  expect(parseForm({ ...form, amount: 'x' }, false)).toBeNull();
  expect(preview(terms)).toEqual({ maturity: null, paidCents: null, interestCents: null, finalCents: null });
  expect(preview({ ...terms, months: 24 })).toEqual({ maturity: '2028-03-01', paidCents: 240_000, interestCents: 2_937 + 75, finalCents: 243_012 });
});

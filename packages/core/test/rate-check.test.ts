import { expect, test } from 'vitest';
import { suggestRate, type RateCheckInput } from '../src/deposits/rateCheck';

/** Stand 12.000 € Ende jedes Monats; 2 % ergeben 20 € je Monat. */
const stands = new Map(Array.from({ length: 24 }, (_, i) => [`${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`, 1_200_000]));
const paid = (cents: number[], day = '02') => cents.map((c, i) => ({ date: `2026-${String(i + 2).padStart(2, '0')}-${day}`, cents: c }));
const run = (over: Partial<RateCheckInput>) =>
  suggestRate({ month: '2026-07', payments: [], stands, rate: { rateMilli: 2000, rateChanges: [] }, ...over });

test('a lasting lower rate is suggested from the first deviating period', () => {
  expect(run({ payments: paid([2000, 2000, 1750, 1750, 1750]) })).toEqual({ from: '2026-03-01', rateMilli: 1750, payments: 3 });
});

test('matching, short or noisy deviations give no suggestion', () => {
  expect(run({ payments: paid([2000, 2000, 2000, 2000, 2000]) })).toBeNull();
  expect(run({ payments: paid([2000, 2000, 2000, 1750, 1750]) })).toBeNull();
  expect(run({ payments: paid([2000, 1000, 2600, 1400, 900]) })).toBeNull();
});

test('interest after withholding tax counts as matching', () => {
  expect(run({ payments: paid([1472, 1472, 1472, 1472, 1472]) })).toBeNull();
});

test('without a recorded rate the observed one is suggested', () => {
  expect(run({ month: '2026-06', payments: paid([2000, 2000, 2000, 2000]), rate: { rateMilli: null, rateChanges: [] } }))
    .toEqual({ from: '2026-02-01', rateMilli: 2000, payments: 3 });
});

test('quarterly payments are spread over their months', () => {
  const payments = ['2025-09-30', '2025-12-31', '2026-03-31', '2026-06-30'].map((date) => ({ date, cents: 3750 }));
  expect(run({ payments })).toEqual({ from: '2025-10-01', rateMilli: 1250, payments: 3 });
});

test('an old run or missing stands give nothing', () => {
  expect(run({ month: '2026-12', payments: paid([1750, 1750, 1750, 1750]) })).toBeNull();
  expect(run({ payments: paid([1750, 1750, 1750, 1750]), stands: new Map() })).toBeNull();
});

test('payments after the shown month are ignored', () => {
  expect(run({ month: '2026-05', payments: paid([2000, 1750, 1750, 1750, 2000]) })).toEqual({ from: '2026-02-01', rateMilli: 1750, payments: 3 });
});

test('credits before the latest recorded change do not count', () => {
  const rate = { rateMilli: 2000, rateChanges: [{ from: '2026-04-15', rateMilli: 2500 }] };
  expect(run({ payments: paid([1750, 1750, 1750, 1750, 1750]), rate })).toBeNull();
});

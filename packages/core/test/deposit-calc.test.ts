import { expect, test } from 'vitest';
import { addMonths, creditsOf, interestCents, interestOf, isDue, standAt } from '../src/deposits/calc';
import type { DepositData, DepositRole, DepositStand, DepositTerms, InterestMode } from '../src/deposits/types';

const terms = (principalCents: number, rateMilli: number, start: string, months: number, mode: InterestMode): DepositTerms =>
  ({ principalCents, rateMilli, start, months, mode });
const data = (t: DepositTerms | null, extra: { closedOn?: string; stands?: DepositStand[]; links?: [DepositRole, string, number][] } = {}): DepositData => ({
  deposit: { id: 1, name: 'A', terms: t, closedOn: extra.closedOn ?? null, sortOrder: 1 },
  stands: extra.stands ?? [],
  links: (extra.links ?? []).map(([role, date, cents], i) => ({ depositId: 1, transactionId: i + 1, role, date, cents, shared: false })),
});
const excel = (month: string, cents: number): DepositStand => ({ month, value: { cents, expression: null }, source: 'excel', excel: { cents, expression: null } });
const stands = (d: DepositData, months: string[]) => months.map((m) => standAt(d, m).cents);

const END = terms(1_500_000, 2800, '2025-12-15', 12, 'end');
const COMPOUND = terms(800_000, 2600, '2025-03-01', 36, 'compound');
const PAYOUT = terms(500_000, 2400, '2026-02-01', 18, 'payout');

test('month arithmetic keeps to the last day', () => {
  expect([addMonths('2026-01-31', 1), addMonths('2024-02-29', 12), addMonths('2026-12-31', 2)])
    .toEqual(['2026-02-28', '2025-02-28', '2027-02-28']);
});
test('interest is rounded half up', () => {
  expect([interestCents(1, 50_000, 12), interestCents(100, 500, 12), interestCents(333_333, 2750, 7)]).toEqual([1, 1, 5347]);
});
test('credits per interest mode', () => {
  expect(creditsOf(END)).toEqual([{ date: '2026-12-15', cents: 42_000 }]);
  expect(creditsOf(COMPOUND)).toEqual([
    { date: '2026-03-01', cents: 20_800 }, { date: '2027-03-01', cents: 21_341 }, { date: '2028-03-01', cents: 21_896 }]);
  expect(creditsOf(PAYOUT)).toEqual([{ date: '2027-02-01', cents: 12_000 }, { date: '2027-08-01', cents: 6000 }]);
});
test('the stand rises with the credit and stays bound until repaid', () => {
  expect(stands(data(END), ['2025-11', '2025-12', '2026-11', '2026-12', '2027-02'])).toEqual([0, 1_500_000, 1_500_000, 1_542_000, 1_542_000]);
  expect(stands(data(COMPOUND), ['2026-02', '2026-03', '2027-03', '2028-03'])).toEqual([800_000, 820_800, 842_141, 864_037]);
  expect(stands(data(PAYOUT), ['2026-02', '2027-02', '2027-08'])).toEqual([500_000, 500_000, 500_000]);
  expect([isDue(data(END), '2026-12-14'), isDue(data(END), '2026-12-15')]).toEqual([false, true]);
});
test('a linked repayment ends the deposit', () => {
  const d = data(END, { links: [['repayment', '2026-12-16', 1_530_000]] });
  expect(stands(d, ['2026-11', '2026-12'])).toEqual([1_500_000, 0]);
  expect(isDue(d, '2026-12-23')).toBe(false);
});
test('a real stand wins and later credits are added', () => {
  expect(stands(data(COMPOUND, { stands: [excel('2026-01', 810_000)] }), ['2025-12', '2026-01', '2026-02', '2026-03']))
    .toEqual([800_000, 810_000, 810_000, 830_800]);
  // Stand im Monat der Gutschrift enthält sie schon
  expect(stands(data(COMPOUND, { stands: [excel('2026-03', 810_000)] }), ['2026-03', '2026-04'])).toEqual([810_000, 810_000]);
  expect(standAt(data(COMPOUND, { stands: [excel('2026-01', 810_000)] }), '2026-01').kind).toBe('excel');
});
test('without terms the last real stand carries on', () => {
  expect(stands(data(null, { stands: [excel('2026-01', 810_000)] }), ['2025-12', '2026-01', '2026-05'])).toEqual([0, 810_000, 810_000]);
  expect(stands(data(null, { stands: [excel('2026-01', 810_000)], closedOn: '2026-04-30' }), ['2026-03', '2026-04'])).toEqual([810_000, 0]);
});
test('received interest is what the bank paid', () => {
  expect(interestOf(data(END), '2026-12-23')).toEqual([{ month: '2026-12', cents: 42_000, received: false }]);
  expect(interestOf(data(END, { links: [['repayment', '2026-12-16', 1_530_000]] }), '2026-12-23')).toEqual([{ month: '2026-12', cents: 30_000, received: true }]);
  // vorzeitig zurückgezahlt
  expect(interestOf(data(END, { links: [['repayment', '2026-06-10', 1_505_000]] }), '2026-12-23')).toEqual([{ month: '2026-06', cents: 5000, received: true }]);
  // von Hand beendet: der berechnete Betrag
  expect(interestOf(data(END, { closedOn: '2026-12-20' }), '2026-12-23')).toEqual([{ month: '2026-12', cents: 42_000, received: true }]);
});
test('a real stand after maturity does not swallow the interest', () => {
  const d = data(END, { stands: [excel('2026-12', 1_542_000)], links: [['repayment', '2027-01-05', 1_530_000]] });
  expect(interestOf(d, '2027-02-01')).toEqual([{ month: '2027-01', cents: 30_000, received: true }]);
});
test('credited and paid out interest', () => {
  expect(interestOf(data(COMPOUND), '2026-12-23').map((e) => e.received)).toEqual([true, false, false]);
  expect(interestOf(data(PAYOUT, { links: [['interest', '2027-02-03', 8800]] }), '2027-03-01')).toEqual([
    { month: '2027-02', cents: 8800, received: true }, { month: '2027-08', cents: 6000, received: false }]);
});

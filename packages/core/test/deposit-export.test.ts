import { expect, test } from 'vitest';
import { depositMonthRow } from '../src/deposits/monthRow';
import type { DepositData, DepositRole, DepositStand, DepositTerms, InterestMode } from '../src/deposits/types';

const terms = (principalCents: number, rateMilli: number, start: string, months: number, mode: InterestMode): DepositTerms =>
  ({ principalCents, rateMilli, start, months, mode });
const data = (t: DepositTerms | null, extra: { closedOn?: string; stands?: DepositStand[]; links?: [DepositRole, string, number][] } = {}): DepositData => ({
  deposit: { id: 1, name: 'A', terms: t, closedOn: extra.closedOn ?? null, sortOrder: 1 },
  stands: extra.stands ?? [],
  links: (extra.links ?? []).map(([role, date, cents], i) => ({ depositId: 1, transactionId: i + 1, role, date, cents })),
});
const excel = (month: string, cents: number): DepositStand => ({ month, value: { cents, expression: null }, source: 'excel', excel: { cents, expression: null } });

const END = terms(1_500_000, 2800, '2025-12-15', 12, 'end');
const PAYOUT = terms(500_000, 2400, '2026-02-01', 18, 'payout');

const amounts = (d: DepositData, m: string) => { const r = depositMonthRow(d, m); return r && [r.startCents, r.movesCents, r.interestCents, r.stand.cents]; };
test('month rows always add up', () => {
  expect(amounts(data(END), '2025-11')).toBeNull();
  expect(amounts(data(END), '2025-12')).toEqual([0, 1_500_000, 0, 1_500_000]);
  expect(amounts(data(END), '2026-12')).toEqual([1_500_000, 0, 42_000, 1_542_000]);
  const repaid = data(END, { links: [['repayment', '2026-12-16', 1_542_000]] });
  expect(amounts(repaid, '2026-12')).toEqual([1_500_000, -1_542_000, 42_000, 0]);
  expect(amounts(repaid, '2027-01')).toBeNull();
  // Rückzahlung erst im Folgemonat, nach Steuern
  expect(amounts(data(END, { links: [['repayment', '2027-01-05', 1_530_000]] }), '2027-01')).toEqual([1_542_000, -1_530_000, -12_000, 0]);
  expect(amounts(data(PAYOUT), '2027-02')).toEqual([500_000, 0, 0, 500_000]);
  expect(amounts(data(null, { stands: [excel('2026-01', 100), excel('2026-02', 130)] }), '2026-02')).toEqual([100, 30, 0, 130]);
});

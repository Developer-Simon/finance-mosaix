import { expect, test } from 'vitest';
import { portfolioTable } from '../src/portfolio/monthTable';
import type { MonthPrice, SecurityData } from '../src/portfolio';
import { numbered, S, trade } from './portfolio-helpers';

const sec = (id: number, more: Partial<SecurityData['security']> = {}): SecurityData['security'] =>
  ({ id, name: `Wert ${id}`, isin: null, symbol: null, excelCode: null, sortOrder: id, ...more });

const px = (month: string, euro: number): MonthPrice =>
  ({ month, value: { micro: euro * 1_000_000, expression: null }, date: null, source: 'manual', provider: null, excel: null });

const data = (security: SecurityData['security'], trades: ReturnType<typeof numbered>, prices: MonthPrice[] = []): SecurityData =>
  ({ security, trades, prices, marks: [] });

test('a new purchase with two buys in the month uses the average price as previous price', () => {
  const d = data(sec(1), numbered(trade('buy', '2026-03-05', 10, 500_00), trade('buy', '2026-03-20', 10, 700_00)), [px('2026-03', 55)]);
  expect(portfolioTable([d], '2026-03')).toEqual({
    purchaseCents: 0,
    rows: [{ name: 'Wert 1', code: null, quantity: 20 * S, previousMicro: 60_000_000, micro: 55_000_000, carried: false, sold: false }],
  });
});

test('the opening holding uses the price of its month and the opening value as purchase value', () => {
  const d = data(sec(1), numbered(trade('open', '2026-01-01', 10, null)), [px('2026-01', 50)]);
  // 10 Stück zu 50 € sind 500 € = 50 000 Cent.
  expect(portfolioTable([d], '2026-01')).toEqual({
    purchaseCents: 50_000,
    rows: [{ name: 'Wert 1', code: null, quantity: 10 * S, previousMicro: 50_000_000, micro: 50_000_000, carried: false, sold: false }],
  });
});

test('a full sale in two parts becomes a sold row with the sale price and the previous month value', () => {
  const d = data(
    sec(1),
    numbered(
      trade('buy', '2026-01-05', 10, 500_00),
      trade('sell', '2026-03-05', 4, 280_00),
      trade('sell', '2026-03-20', 6, 420_00),
    ),
    [px('2026-01', 50), px('2026-02', 60)],
  );
  // Vormonat: 10 Stück zu 60 € = 60 000 Cent. Verkauf: 700 € für 10 Stück = 70 €.
  expect(portfolioTable([d], '2026-03')).toEqual({
    purchaseCents: 60_000,
    rows: [{ name: 'Wert 1', code: null, quantity: 10 * S, previousMicro: 60_000_000, micro: 70_000_000, carried: false, sold: true }],
  });
});

test('a price from an earlier month is carried and marked as such', () => {
  const d = data(sec(1), numbered(trade('buy', '2026-01-05', 10, 500_00)), [px('2026-02', 60)]);
  const table = portfolioTable([d], '2026-03');
  expect(table?.rows).toEqual([{ name: 'Wert 1', code: null, quantity: 10 * S, previousMicro: 60_000_000, micro: 60_000_000, carried: true, sold: false }]);
  expect(table?.purchaseCents).toBe(60_000);
});

test('months before the first booking and after a full sale have no table', () => {
  const d = data(
    sec(1),
    numbered(trade('buy', '2026-01-05', 10, 500_00), trade('sell', '2026-02-05', 10, 600_00)),
    [px('2026-01', 50)],
  );
  expect(portfolioTable([d], '2025-12')).toBeNull();
  expect(portfolioTable([d], '2026-03')).toBeNull();
  expect(portfolioTable([d], '2026-02')?.rows.map((r) => r.sold)).toEqual([true]);
});

test('rows follow sortOrder, sold rows come last, the code falls back from excel code to ISIN to symbol', () => {
  const symbolOnly = data(sec(3, { symbol: 'AAA' }), numbered(trade('buy', '2026-01-05', 1, 10_00, { securityId: 3 })), [px('2026-01', 10)]);
  const soldOut = data(
    sec(1, { excelCode: 'WKN1', isin: 'DE0001' }),
    numbered(trade('buy', '2026-01-05', 1, 10_00, { securityId: 1 }), trade('sell', '2026-01-20', 1, 12_00, { securityId: 1 })),
  );
  const isinOnly = data(sec(2, { isin: 'DE0002' }), numbered(trade('buy', '2026-01-05', 1, 10_00, { securityId: 2 })), [px('2026-01', 10)]);
  const table = portfolioTable([symbolOnly, soldOut, isinOnly], '2026-01');
  expect(table?.rows.map((r) => [r.code, r.sold])).toEqual([
    ['DE0002', false],
    ['AAA', false],
    ['WKN1', true],
  ]);
});

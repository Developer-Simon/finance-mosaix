import { expect, test } from 'vitest';
import { holdingAt, lotsOn, openingValue, priceAt, priceHistory, shortfalls, unitPrice, valueOf, type MonthPrice, type TradeInput } from '../src/portfolio';
import { numbered, S, split, trade } from './portfolio-helpers';

const at = (month: string, euro: number): MonthPrice =>
  ({ month, value: { micro: euro * 1_000_000, expression: null }, date: null, source: 'manual', provider: null, excel: null });

test('values are exact for fractions and eight decimals', () => {
  expect(valueOf(82.5 * S, 104_200_000)).toBe(859_650);
  expect(valueOf(1, 60_000_000_000)).toBe(0);
  expect(valueOf(12_345_678, 60_000_123_456)).toBe(740_742);
  expect(unitPrice(100_00, 3 * S)).toBe(33_333_333);
});

test('a partial sale takes the oldest lots first and leaves no cent behind', () => {
  const list = numbered(trade('buy', '2026-01-05', 10, 500_00), trade('buy', '2026-02-05', 10, 700_00), trade('sell', '2026-03-05', 10, 650_00));
  expect(holdingAt(list, [], '2026-03')).toMatchObject({ quantity: 10 * S, investCents: 700_00, soldInvestCents: 500_00, realisedCents: 150_00 });
  const thirds = numbered(trade('buy', '2026-01-05', 3, 100_00), ...['02', '03', '04'].map((m) => trade('sell', `2026-${m}-05`, 1, 40_00)));
  expect(holdingAt(thirds, [], '2026-03').investCents).toBe(33_33);
  expect(holdingAt(thirds, [], '2026-04')).toMatchObject({ quantity: 0, investCents: 0, soldInvestCents: 100_00, realisedCents: 20_00, lots: [] });
});

test('FIFO runs per depot, then uses lots without a depot', () => {
  const list = numbered(
    trade('buy', '2026-01-01', 5, 100_00, { depotId: 2 }), trade('buy', '2026-01-02', 5, 200_00), trade('buy', '2026-01-03', 5, 300_00, { depotId: 1 }),
    trade('sell', '2026-02-01', 7, 700_00, { depotId: 1 }),
  );
  const h = holdingAt(list, [], '2026-02');
  expect(h.soldInvestCents).toBe(380_00);
  expect(h.lots).toEqual([{ depotId: 2, quantity: 5 * S, costCents: 100_00 }, { depotId: null, quantity: 3 * S, costCents: 120_00 }]);
  // Stücke eines anderen Depots zählen nicht.
  expect(() => holdingAt(numbered(list[0]!, trade('sell', '2026-02-01', 1, 1, { depotId: 1 })), [], '2026-02')).toThrow(/2026-02-01/);
  // Ohne Depotangabe gehen die ältesten Stücke aller Depots.
  expect(holdingAt(numbered(...list.slice(0, 3), trade('sell', '2026-02-01', 6, 1)), [], '2026-02').soldInvestCents).toBe(140_00);
});

test('on one day buys come before sales, whatever was entered first', () => {
  const list = numbered(trade('sell', '2026-01-05', 1, 12_00), trade('buy', '2026-01-05', 1, 10_00));
  expect(holdingAt(list, [], '2026-01').realisedCents).toBe(2_00);
});

test('a split changes the quantity in all depots, not the invest', () => {
  const list = numbered(trade('buy', '2026-01-05', 1, 100_00, { depotId: 1 }), trade('buy', '2026-01-06', 2, 200_00), split('2026-02-01', 10, 1),
    trade('sell', '2026-03-01', 5, 60_00, { depotId: 1 }));
  expect(holdingAt(list, [], '2026-02')).toMatchObject({ quantity: 30 * S, investCents: 300_00 });
  expect(holdingAt(list, [], '2026-03')).toMatchObject({ quantity: 25 * S, soldInvestCents: 50_00, realisedCents: 10_00 });
});

test('a missing price is carried forward and adjusted for splits', () => {
  const list = numbered(trade('buy', '2026-01-05', 1, 90_00), split('2026-03-10', 10, 1));
  expect(priceAt(list, [], '2025-12')).toBeNull();
  expect(priceAt(list, [], '2026-02')).toEqual({ micro: 90_000_000, month: '2026-01', kind: 'trade' });
  expect(priceAt(list, [at('2026-02', 100)], '2026-02')).toEqual({ micro: 100_000_000, month: '2026-02', kind: 'actual' });
  expect(priceAt(list, [at('2026-02', 100)], '2026-04')).toEqual({ micro: 10_000_000, month: '2026-02', kind: 'carried' });
  // Ein Kurs aus dem Split-Monat gilt schon für die neuen Stücke.
  expect(priceAt(list, [at('2026-03', 11)], '2026-04')?.micro).toBe(11_000_000);
});

test('a split in the month of the purchase or opening does not distort the value', () => {
  const bought = numbered(trade('buy', '2026-01-05', 2, 200_00), split('2026-01-20', 10, 1));
  expect(holdingAt(bought, [], '2026-01').valueCents).toBe(200_00);
  const opened = numbered(trade('open', '2026-01-01', 2, null), split('2026-01-20', 10, 1));
  expect(openingValue(opened, [at('2026-01', 11)], opened[0]!)).toBe(220_00);
  expect(holdingAt(opened, [at('2026-01', 11)], '2026-01')).toMatchObject({ valueCents: 220_00, investCents: 220_00 });
});

test('dividends add up and need no holding', () => {
  const list = numbered(trade('buy', '2026-01-05', 1, 10_00), trade('sell', '2026-02-05', 1, 10_00), trade('dividend', '2026-03-05', 0, 1_23));
  expect(holdingAt(list, [], '2026-03')).toMatchObject({ quantity: 0, dividendCents: 1_23 });
});

test('without an earlier price the first later one counts, adjusted for splits', () => {
  const opened = numbered(trade('open', '2026-01-01', 10, null), split('2026-02-10', 2, 1));
  expect(priceAt(opened, [at('2026-03', 90)], '2026-01')).toEqual({ micro: 180_000_000, month: '2026-03', kind: 'later' });
  expect(priceAt(opened, [at('2026-03', 90)], '2026-02')).toEqual({ micro: 90_000_000, month: '2026-03', kind: 'later' });
  expect(openingValue(opened, [at('2026-03', 90)], opened[0]!)).toBe(1800_00);
  // Ein bekannter Kaufbetrag geht vor.
  expect(priceAt(numbered(trade('buy', '2026-01-05', 1, 80_00)), [at('2026-03', 90)], '2026-01')?.kind).toBe('trade');
  expect(priceAt(opened, [], '2026-01')).toBeNull();
});

test('the price history speaks in shares of its last month', () => {
  const list = numbered(trade('buy', '2026-01-05', 1, 90_00), split('2026-03-10', 10, 1));
  expect(priceHistory(list, [at('2026-02', 100), at('2026-03', 11)], '2025-06', '2026-03')).toEqual([
    { month: '2026-01', micro: 9_000_000 }, { month: '2026-02', micro: 10_000_000 }, { month: '2026-03', micro: 11_000_000 },
  ]);
});

const moved = (to: number | null, more: TradeInput[] = []) => numbered(
  trade('buy', '2026-01-01', 5, 100_00, { depotId: 1 }), trade('buy', '2026-01-02', 5, 200_00, { depotId: 1 }),
  trade('transfer', '2026-02-01', 7, null, { depotId: 1, toDepotId: to }), ...more);

test('a transfer moves the oldest lots with their invest and order', () => {
  expect(holdingAt(moved(2), [], '2026-02')).toMatchObject({ quantity: 10 * S, investCents: 300_00, soldInvestCents: 0, realisedCents: 0 });
  const h = holdingAt(moved(2, [trade('sell', '2026-03-01', 6, 200_00, { depotId: 2 })]), [], '2026-03');
  expect(h.soldInvestCents).toBe(140_00);
  expect(h.lots).toEqual([{ depotId: 1, quantity: 3 * S, costCents: 120_00 }, { depotId: 2, quantity: 1 * S, costCents: 40_00 }]);
});
test('a transfer to a foreign depot removes lots without a gain', () => {
  expect(holdingAt(moved(null), [], '2026-02')).toMatchObject({ quantity: 3 * S, investCents: 120_00, soldInvestCents: 0, realisedCents: 0 });
});
test('on one day: buy, transfer, sell', () => {
  const list = numbered(trade('sell', '2026-01-05', 1, 12_00, { depotId: 2 }), trade('transfer', '2026-01-05', 1, null, { depotId: 1, toDepotId: 2 }),
    trade('buy', '2026-01-05', 1, 10_00, { depotId: 1 }));
  expect(holdingAt(list, [], '2026-01').realisedCents).toBe(2_00);
});
test('shortfalls names every uncovered trade and does not throw', () => {
  const list = numbered(trade('buy', '2026-01-01', 5, 100_00, { depotId: 1 }), trade('sell', '2026-01-02', 7, 1, { depotId: 1 }),
    trade('transfer', '2026-01-03', 1, null, { depotId: 1, toDepotId: 2 }));
  expect(shortfalls(list)).toEqual([{ tradeId: 2, missing: 2 * S }, { tradeId: 3, missing: 1 * S }]);
  expect(shortfalls(list.slice(0, 1))).toEqual([]);
});
test('lotsOn stops at the day', () => {
  expect(lotsOn(moved(2), '2026-01-01')).toEqual([{ depotId: 1, quantity: 5 * S, costCents: 100_00 }]);
});

test('a free credit as the first purchase is not taken as a price of zero', () => {
  const free = { id: 1, securityId: 1, depotId: null, kind: 'buy' as const, date: '2026-01-31', quantity: 100_000_000, amountCents: 0, feeCents: 0, priceMicro: null, split: null, source: 'excel' as const, estimated: false, transactionId: null };
  const paid = { ...free, id: 2, date: '2026-02-28', amountCents: 500 };
  expect(priceAt([free, paid], [], '2026-03')?.micro).toBe(5_000_000);
});

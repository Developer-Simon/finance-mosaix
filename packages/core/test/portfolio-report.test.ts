import { beforeEach, expect, test } from 'vitest';
import { balanceReport } from '../src/balances';
import type { Db } from '../src/db/database';
import type { LedgerHistory } from '../src/ledger/history';
import { listSecurities, portfolioReport, portfolioValues, type PerformanceParts } from '../src/portfolio';
import { example, price, S, saves, security, setup, split, trade } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
beforeEach(() => { ({ db, history } = setup()); });

const KEYS = ['gainCents', 'realisedCents', 'dividendCents', 'investCents', 'soldInvestCents'] as const;

test('an empty depot gives an empty report', () => {
  history.apply([security(1, 'Welt ETF')]);
  expect(portfolioReport(db, { month: '2026-03', through: '2026-03' })).toEqual({ months: [], positions: [], missingPrices: 0, withoutInvest: [] });
});

test('months show value, invest, flow and the price change', () => {
  example(db, history);
  const { months } = portfolioReport(db, { month: '2026-03', through: '2026-03' });
  expect(months.map((m) => [m.month, m.valueCents, m.investCents, m.flowCents, m.priceChangeCents, m.dividendCents])).toEqual([
    ['2026-01', 1208_00, 1100_00, 1200_00, null, 0],
    ['2026-02', 1848_00, 1690_00, 590_00, 50_00, 7_00],
    ['2026-03', 1650_00, 1490_00, -260_00, 62_00, 3_00],
  ]);
});

test('positions add up to the headline for every part', () => {
  example(db, history);
  for (const month of ['2026-01', '2026-02', '2026-03']) {
    const { months, positions } = portfolioReport(db, { month, through: '2026-03' });
    const head = months.find((m) => m.month === month)!;
    expect(positions.reduce((s, p) => s + p.valueCents, 0)).toBe(head.valueCents);
    for (const key of KEYS) expect(positions.reduce((s, p) => s + ((p.performance as PerformanceParts | null)?.[key] ?? 0), 0)).toBe(head.performance[key]);
  }
});

test('missing invest is left out of performance in every month', () => {
  example(db, history);
  const report = portfolioReport(db, { month: '2026-03', through: '2026-03' });
  expect(report.withoutInvest).toEqual([3]);
  expect(report.positions.find((p) => p.security.id === 3)).toMatchObject({ performance: null, investCents: 80_00, valueCents: 90_00 });
  expect(report.months.at(-1)!.performance).toEqual({ gainCents: 150_00, realisedCents: 60_00, dividendCents: 10_00, investCents: 1410_00, soldInvestCents: 200_00 });
});

test('positions carry depots, price state and sold ones last', () => {
  example(db, history);
  const report = portfolioReport(db, { month: '2026-03', through: '2026-03' });
  expect(report.positions.map((p) => [p.security.name, p.quantity / S, p.price?.kind, p.price?.month, p.dividends12Cents])).toEqual([
    ['Welt ETF', 15, 'carried', '2026-02', 3_00], ['Gold', 1, 'actual', '2026-03', 0], ['Muster AG', 0, 'carried', '2026-01', 7_00],
  ]);
  expect(report.positions[0]!.depots).toEqual([
    { depotId: 1, name: 'Bank A', quantity: 10 * S, investCents: 900_00 }, { depotId: null, name: null, quantity: 5 * S, investCents: 510_00 },
  ]);
  expect(report.missingPrices).toBe(1);
});

test('without any price the month counts the position as unpriced', () => {
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('open', '2026-01-01', 10, null))]);
  const report = portfolioReport(db, { month: '2026-01', through: '2026-01' });
  expect(report.months[0]!.unpriced).toBe(1);
  expect(report.positions[0]!.price).toBeNull();
});

test('a position without invest and without price counts once as incomplete', () => {
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('open', '2026-01-01', 10, null))]);
  const { months } = portfolioReport(db, { month: '2026-01', through: '2026-01' });
  expect(months[0]).toMatchObject({ unpriced: 1, withoutInvest: 1, incomplete: 1 });
});

test('an opening priced later causes no jump', () => {
  history.apply([
    security(1, 'Welt ETF'),
    ...saves(db, trade('open', '2026-01-01', 10, null), split('2026-02-15', 2, 1)),
    price(1, '2026-03', 90),
  ]);
  const { months } = portfolioReport(db, { month: '2026-03', through: '2026-03' });
  expect(months.map((m) => m.valueCents)).toEqual([1800_00, 1800_00, 1800_00]);
  expect(months.map((m) => m.priceChangeCents)).toEqual([null, 0, 0]);
});

test('cash figures do not change', () => {
  const before = balanceReport(db, '2026-03');
  example(db, history);
  expect(balanceReport(db, '2026-03')).toEqual(before);
});

test('a transfer out of the book is an outflow at its value, a transfer to an own depot is no flow', () => {
  history.apply([
    { type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: null },
    security(1, 'Welt ETF'),
    ...saves(db, trade('open', '2026-01-01', 10, 300_00, { depotId: 1 }), trade('transfer', '2026-02-05', 7, null, { depotId: 1, toDepotId: null })),
    price(1, '2026-01', 30), price(1, '2026-02', 30),
  ]);
  const { months } = portfolioReport(db, { month: '2026-02', through: '2026-02' });
  expect(months.map((m) => [m.flowCents, m.priceChangeCents])).toEqual([[300_00, null], [-210_00, 0]]);
});

test('a transfer to an own depot moves the invest between depots without flow', () => {
  history.apply([
    { type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: null },
    { type: 'saveDepot', depotId: 2, name: 'Bank B', bankAccountId: null },
    security(1, 'Welt ETF'),
    ...saves(db, trade('open', '2026-01-01', 10, 300_00, { depotId: 1 }), trade('transfer', '2026-02-05', 7, null, { depotId: 1, toDepotId: 2 })),
    price(1, '2026-01', 30), price(1, '2026-02', 30),
  ]);
  const report = portfolioReport(db, { month: '2026-02', through: '2026-02' });
  expect(report.months.at(-1)).toMatchObject({ flowCents: 0, investCents: 300_00 });
  expect(report.positions[0]!.depots).toEqual([
    { depotId: 1, name: 'Bank A', quantity: 3 * S, investCents: 90_00 },
    { depotId: 2, name: 'Bank B', quantity: 7 * S, investCents: 210_00 },
  ]);
});

test('a full transfer to a foreign depot counts as the last sale', () => {
  history.apply([
    { type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: null },
    security(1, 'Welt ETF'),
    ...saves(db, trade('open', '2026-01-01', 10, 300_00, { depotId: 1 }), trade('transfer', '2026-02-05', 10, null, { depotId: 1, toDepotId: null })),
    price(1, '2026-01', 30), price(1, '2026-02', 30),
  ]);
  const report = portfolioReport(db, { month: '2026-02', through: '2026-02' });
  expect(report.positions[0]).toMatchObject({ quantity: 0, lastSale: '2026-02-05' });
});

test('values match the report month by month', () => {
  history.apply([
    security(1, 'Welt ETF'), security(2, 'Muster AG'),
    ...saves(db,
      trade('open', '2026-01-01', 10, null),
      trade('buy', '2026-02-10', 5, 500_00),
      split('2026-03-01', 2, 1),
      trade('sell', '2026-03-15', 4, 300_00),
      trade('buy', '2026-01-10', 4, 200_00, { securityId: 2 })),
    price(1, '2026-01', 100), price(1, '2026-03', 60), price(2, '2026-02', 52),
  ]);
  const { months } = portfolioReport(db, { month: '2026-03', through: '2026-03' });
  const values = portfolioValues(listSecurities(db), months.map((m) => m.month));
  expect(values.map((v) => v.month)).toEqual(months.map((m) => m.month));
  months.forEach((m, i) => {
    const v = values[i]!;
    expect(v.valueCents).toBe(m.valueCents);
    expect(v.tradedCents + v.openings.reduce((s, o) => s + o.cents, 0)).toBe(m.flowCents);
  });
});

test('values count positions, carried prices and positions without any price', () => {
  history.apply([
    security(1, 'A'), security(2, 'B'), security(3, 'C'), security(4, 'D'),
    ...saves(db,
      trade('buy', '2026-01-10', 1, 100_00, { securityId: 1 }),
      trade('buy', '2026-01-10', 1, 100_00, { securityId: 2 }),
      trade('open', '2026-01-01', 1, null, { securityId: 3 }),
      trade('buy', '2026-01-10', 1, 100_00, { securityId: 4 }),
      trade('sell', '2026-02-10', 1, 120_00, { securityId: 4 })),
    price(1, '2026-03', 110), price(2, '2026-02', 105),
  ]);
  const values = portfolioValues(listSecurities(db), ['2026-03']);
  expect(values[0]).toMatchObject({ positions: 3, carriedPrices: 1, unpriced: 1 });
});

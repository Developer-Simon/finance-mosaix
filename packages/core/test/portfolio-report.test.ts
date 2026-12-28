import { beforeEach, expect, test } from 'vitest';
import { balanceReport } from '../src/balances';
import type { Db } from '../src/db/database';
import type { LedgerHistory } from '../src/ledger/history';
import { portfolioReport, type PerformanceParts } from '../src/portfolio';
import { price, S, saves, security, setup, trade } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
beforeEach(() => { ({ db, history } = setup()); });

const KEYS = ['gainCents', 'realisedCents', 'dividendCents', 'investCents', 'soldInvestCents'] as const;

function example(): void {
  history.apply([
    { type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: null }, security(1, 'Welt ETF'), security(2, 'Muster AG'), security(3, 'Gold'),
    ...saves(db,
      trade('open', '2026-01-01', 10, 900_00, { depotId: 1 }), trade('buy', '2026-02-10', 5, 510_00),
      trade('buy', '2026-01-10', 4, 200_00, { securityId: 2 }), trade('sell', '2026-03-10', 4, 260_00, { securityId: 2 }),
      trade('dividend', '2026-02-20', 0, 7_00, { securityId: 2 }), trade('dividend', '2026-03-20', 0, 3_00),
      trade('open', '2026-02-01', 1, null, { securityId: 3 })),
    price(1, '2026-01', 100), price(1, '2026-02', 104), price(2, '2026-01', 52), price(3, '2026-02', 80), price(3, '2026-03', 90),
  ]);
}

test('an empty depot gives an empty report', () => {
  history.apply([security(1, 'Welt ETF')]);
  expect(portfolioReport(db, { month: '2026-03', through: '2026-03' })).toEqual({ months: [], positions: [], missingPrices: 0, withoutInvest: [] });
});

test('months show value, invest, flow and the price change', () => {
  example();
  const { months } = portfolioReport(db, { month: '2026-03', through: '2026-03' });
  expect(months.map((m) => [m.month, m.valueCents, m.investCents, m.flowCents, m.priceChangeCents, m.dividendCents])).toEqual([
    ['2026-01', 1208_00, 1100_00, 1200_00, null, 0],
    ['2026-02', 1848_00, 1690_00, 590_00, 50_00, 7_00],
    ['2026-03', 1650_00, 1490_00, -260_00, 62_00, 3_00],
  ]);
});

test('positions add up to the headline for every part', () => {
  example();
  for (const month of ['2026-01', '2026-02', '2026-03']) {
    const { months, positions } = portfolioReport(db, { month, through: '2026-03' });
    const head = months.find((m) => m.month === month)!;
    expect(positions.reduce((s, p) => s + p.valueCents, 0)).toBe(head.valueCents);
    for (const key of KEYS) expect(positions.reduce((s, p) => s + ((p.performance as PerformanceParts | null)?.[key] ?? 0), 0)).toBe(head.performance[key]);
  }
});

test('missing invest is left out of performance in every month', () => {
  example();
  const report = portfolioReport(db, { month: '2026-03', through: '2026-03' });
  expect(report.withoutInvest).toEqual([3]);
  expect(report.positions.find((p) => p.security.id === 3)).toMatchObject({ performance: null, investCents: 80_00, valueCents: 90_00 });
  expect(report.months.at(-1)!.performance).toEqual({ gainCents: 150_00, realisedCents: 60_00, dividendCents: 10_00, investCents: 1410_00, soldInvestCents: 200_00 });
});

test('positions carry depots, price state and sold ones last', () => {
  example();
  const report = portfolioReport(db, { month: '2026-03', through: '2026-03' });
  expect(report.positions.map((p) => [p.security.name, p.quantity / S, p.price?.kind, p.price?.month, p.dividends12Cents])).toEqual([
    ['Welt ETF', 15, 'carried', '2026-02', 3_00], ['Gold', 1, 'actual', '2026-03', 0], ['Muster AG', 0, 'carried', '2026-01', 7_00],
  ]);
  expect(report.positions[0]!.depots).toEqual([
    { depotId: 1, name: 'Bank A', quantity: 10 * S, investCents: 900_00 }, { depotId: null, name: null, quantity: 5 * S, investCents: 510_00 },
  ]);
  expect(report.missingPrices).toBe(1);
});

test('cash figures do not change', () => {
  const before = balanceReport(db, '2026-03');
  example();
  expect(balanceReport(db, '2026-03')).toEqual(before);
});

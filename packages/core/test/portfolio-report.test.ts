import { beforeEach, expect, test } from 'vitest';
import { balanceReport } from '../src/balances';
import type { Db } from '../src/db/database';
import type { LedgerHistory } from '../src/ledger/history';
import { portfolioReport, type PerformanceParts } from '../src/portfolio';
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

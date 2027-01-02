import { beforeEach, expect, test } from 'vitest';
import type { Db } from '../src/db/database';
import type { LedgerHistory } from '../src/ledger/history';
import { portfolioOptions, securityDetail } from '../src/portfolio';
import { example, S, saves, security, setup, trade } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
beforeEach(() => { ({ db, history } = setup()); });

test('a sold security in March has no quantity, its dividends and realised gain', () => {
  example(db, history);
  const detail = securityDetail(db, 2, '2026-03');
  expect(detail.quantity).toBe(0);
  expect(detail.dividendsByYear).toEqual([{ year: 2026, cents: 7_00 }]);
  expect(detail.performance?.realisedCents).toBe(60_00);
});

test('the trades list keeps later trades and shows the newest first', () => {
  example(db, history);
  const detail = securityDetail(db, 1, '2026-01');
  expect(detail.trades.map((t) => t.date)).toEqual(['2026-03-20', '2026-02-10', '2026-01-01']);
  expect(detail.trades[0]!.booking).toBeNull();
});

test('the chart runs from the first trade to the month', () => {
  example(db, history);
  const detail = securityDetail(db, 1, '2026-02');
  expect(detail.chart).toEqual([{ month: '2026-01', micro: 100_000_000 }, { month: '2026-02', micro: 104_000_000 }]);
  expect(detail.quantity / S).toBe(15);
  expect(detail.prices.map((p) => p.month)).toEqual(['2026-01', '2026-02']);
});

test('options list every security and whether a trade uses the depot', () => {
  example(db, history);
  history.apply([{ type: 'saveDepot', depotId: 2, name: 'Bank B', bankAccountId: null }]);
  const options = portfolioOptions(db);
  expect(options.securities.map((s) => s.name)).toEqual(['Welt ETF', 'Muster AG', 'Gold']);
  expect(options.depots).toEqual([
    { id: 1, name: 'Bank A', bankAccountId: null, archived: false, used: true },
    { id: 2, name: 'Bank B', bankAccountId: null, archived: false, used: false },
  ]);
});

test('depot names stay known when no depot holds the security any more', () => {
  history.apply([
    { type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: null },
    { type: 'saveDepot', depotId: 2, name: 'Bank B', bankAccountId: null },
    security(1, 'Welt ETF'),
    ...saves(db,
      trade('buy', '2026-01-05', 10, 1000_00, { depotId: 1 }),
      trade('transfer', '2026-02-05', 10, null, { depotId: 1, toDepotId: 2 }),
      trade('sell', '2026-03-05', 10, 1200_00, { depotId: 2 })),
  ]);
  const detail = securityDetail(db, 1, '2026-03');
  expect(detail.depots).toEqual([]);
  expect(detail.depotNames).toEqual([{ id: 1, name: 'Bank A' }, { id: 2, name: 'Bank B' }]);
});

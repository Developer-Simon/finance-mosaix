import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import { nextPortfolioId, type PortfolioOp, type Trade, type TradeInput } from '../src/portfolio';

export const S = 100_000_000;

export function trade(kind: TradeInput['kind'], date: string, shares: number, amountCents: number | null, more: Partial<TradeInput> = {}): TradeInput {
  return {
    securityId: 1, depotId: null, kind, date, quantity: Math.round(shares * S), amountCents, feeCents: 0, priceMicro: null,
    split: null, source: 'manual', estimated: false, transactionId: null, ...more,
  };
}
export const split = (date: string, neu: number, old: number, more: Partial<TradeInput> = {}): TradeInput =>
  trade('split', date, 0, null, { split: { new: neu, old }, ...more });

/** Für reine Rechentests: Ids nach Reihenfolge. */
export const numbered = (...list: TradeInput[]): Trade[] => list.map((t, i) => ({ ...t, id: i + 1 }));

export function setup(): { db: Db; history: LedgerHistory } {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-pf-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return { db, history: new LedgerHistory(db) };
}

export const security = (securityId: number, name: string, more: Partial<Extract<PortfolioOp, { type: 'saveSecurity' }>> = {}): PortfolioOp =>
  ({ type: 'saveSecurity', securityId, name, isin: null, symbol: null, excelCode: null, ...more });
export const price = (securityId: number, month: string, euro: number): PortfolioOp => ({
  type: 'setPrice', securityId, month, value: { micro: Math.round(euro * 1_000_000), expression: null }, date: null, source: 'manual', provider: null,
});
export const saves = (db: Db, ...list: TradeInput[]): PortfolioOp[] => {
  const first = nextPortfolioId(db, 'trades');
  return list.map((t, i) => ({ type: 'saveTrade', tradeId: first + i, trade: t }));
};

/** Beispieldepot: zwei Depots, drei Wertpapiere, Kurse für Januar bis März 2026. */
export function example(db: Db, history: LedgerHistory): void {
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

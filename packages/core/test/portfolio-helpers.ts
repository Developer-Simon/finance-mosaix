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

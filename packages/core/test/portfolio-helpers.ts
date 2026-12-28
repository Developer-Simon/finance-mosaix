import type { Trade, TradeInput } from '../src/portfolio';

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

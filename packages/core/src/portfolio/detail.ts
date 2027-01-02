import type { Db } from '../db/database';
import { holdingAt, priceHistory, sortTrades, type Holding, type PriceAt } from './calc';
import type { PerformanceParts, PortfolioPosition } from './report';
import type { TradeLinkCandidate } from './suggest';
import { getSecurity, listDepots, listSecurities } from './store';
import type { Depot, MonthPrice, Security, Trade } from './types';

/** Ein Vorgang mit seiner verknüpften Buchung, falls er eine hat. */
export interface TradeRow extends Trade { booking: TradeLinkCandidate | null }

export interface SecurityDetail {
  security: Security; month: string; quantity: number; price: PriceAt | null; valueCents: number; investCents: number;
  /** null, wenn das Invest fehlt. */
  performance: PerformanceParts | null;
  /** Bis month, neuestes Jahr zuerst. */
  dividendsByYear: { year: number; cents: number }[];
  depots: PortfolioPosition['depots'];
  /** Namen aller Depots, auch derer ohne Bestand; Überträge nennen sie. */
  depotNames: { id: number; name: string }[];
  /** Alle Vorgänge, auch nach month, neueste zuerst. */
  trades: TradeRow[];
  /** Alle Kurse, wie gespeichert. */
  prices: MonthPrice[];
  /** Kursverlauf vom ersten Vorgang bis month. */
  chart: { month: string; micro: number }[];
}

/** Wahr, wenn jeder Anfangsbestand ein bekanntes Invest hat. Nur dann gibt es eine Performance. */
export function hasInvest(trades: readonly Trade[]): boolean {
  return trades.every((t) => t.kind !== 'open' || t.amountCents !== null);
}

export const partsOf = (h: Holding): PerformanceParts => ({
  gainCents: h.valueCents - h.investCents, realisedCents: h.realisedCents, dividendCents: h.dividendCents,
  investCents: h.investCents, soldInvestCents: h.soldInvestCents,
});

/** Aufteilung eines Bestands auf die Depots. Ohne Depotangabe steht der Eintrag mit depotId null. */
export function depotsOf(h: Holding, names: ReadonlyMap<number, string>): PortfolioPosition['depots'] {
  const depots = new Map<number | null, PortfolioPosition['depots'][number]>();
  for (const lot of h.lots) {
    const entry = depots.get(lot.depotId)
      ?? { depotId: lot.depotId, name: lot.depotId === null ? null : names.get(lot.depotId) ?? null, quantity: 0, investCents: 0 };
    entry.quantity += lot.quantity;
    entry.investCents += lot.costCents;
    depots.set(lot.depotId, entry);
  }
  return [...depots.values()];
}

function bookingOf(db: Db, transactionId: number): TradeLinkCandidate | null {
  return (db.prepare(
    `SELECT t.id AS transactionId, t.date, t.text, t.account_id AS accountId, COALESCE(SUM(l.amount_cents), 0) AS cents
       FROM transactions t LEFT JOIN transaction_lines l ON l.transaction_id = t.id
      WHERE t.id = ? GROUP BY t.id`,
  ).get(transactionId) as TradeLinkCandidate | undefined) ?? null;
}

/** Alle Angaben zu einem Wertpapier am Ende von `month`. */
export function securityDetail(db: Db, securityId: number, month: string): SecurityDetail {
  const { security, trades, prices } = getSecurity(db, securityId);
  const h = holdingAt(trades, prices, month);
  const depotNames = listDepots(db).map((d) => ({ id: d.id, name: d.name }));
  const names = new Map(depotNames.map((d) => [d.id, d.name]));

  const byYear = new Map<number, number>();
  for (const t of trades) {
    if (t.kind !== 'dividend' || t.date.slice(0, 7) > month) continue;
    const year = Number(t.date.slice(0, 4));
    byYear.set(year, (byYear.get(year) ?? 0) + t.amountCents!);
  }
  const dividendsByYear = [...byYear.entries()].sort((a, b) => b[0] - a[0]).map(([year, cents]) => ({ year, cents }));

  const first = sortTrades(trades)[0]?.date.slice(0, 7);
  return {
    security, month, quantity: h.quantity, price: h.price, valueCents: h.valueCents, investCents: h.investCents,
    performance: hasInvest(trades) ? partsOf(h) : null,
    dividendsByYear,
    depots: depotsOf(h, names),
    depotNames,
    trades: [...sortTrades(trades)].reverse().map((t): TradeRow => ({
      ...t, booking: t.transactionId === null ? null : bookingOf(db, t.transactionId),
    })),
    prices,
    chart: first === undefined ? [] : priceHistory(trades, prices, first, month),
  };
}

/** Auswahl für die Formulare: alle Wertpapiere, alle Depots mit Angabe, ob ein Vorgang sie benutzt. */
export function portfolioOptions(db: Db): { securities: Security[]; depots: (Depot & { used: boolean })[] } {
  const used = new Set((db.prepare(`SELECT depot_id AS id FROM trades WHERE depot_id IS NOT NULL
                                    UNION SELECT to_depot_id AS id FROM trades WHERE to_depot_id IS NOT NULL`).all() as { id: number }[])
    .map((r) => r.id));
  return {
    securities: listSecurities(db).map((d) => d.security),
    depots: listDepots(db).map((d) => ({ ...d, used: used.has(d.id) })),
  };
}

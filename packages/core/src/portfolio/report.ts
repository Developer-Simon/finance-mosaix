import { lastMonths, monthsBetween } from '../analytics/months';
import type { Db } from '../db/database';
import { holdingAt, openingValue, type Holding, type PriceAt } from './calc';
import { listDepots, listSecurities } from './store';
import type { Security, SecurityData } from './types';

/**
 * Anteile der Performance, aufgelaufen bis Monatsende. Nur Wertpapiere mit bekanntem Invest.
 * soldInvestCents gehört in den Nenner der Rendite, sobald Verkäufe eingerechnet werden.
 */
export interface PerformanceParts { gainCents: number; realisedCents: number; dividendCents: number; investCents: number; soldInvestCents: number }
export interface PortfolioMonth {
  month: string; valueCents: number;
  /** Mit Ersatzwert, wo das Invest fehlt. */
  investCents: number;
  /** Käufe minus Verkäufe im Monat. */
  flowCents: number;
  /** Rest der Wertänderung; null im ersten Monat. */
  priceChangeCents: number | null;
  /** Dividenden im Monat, alle Wertpapiere. */
  dividendCents: number;
  performance: PerformanceParts;
}
export interface PortfolioPosition {
  security: Security; quantity: number; price: PriceAt | null; valueCents: number; investCents: number;
  /** null, wenn das Invest fehlt. */
  performance: PerformanceParts | null;
  dividends12Cents: number; estimated: boolean;
  depots: { depotId: number | null; name: string | null; quantity: number; investCents: number }[];
}
export interface PortfolioReport {
  months: PortfolioMonth[];
  /** Positionen des gewählten Monats nach Wert, danach vollständig verkaufte (quantity 0). */
  positions: PortfolioPosition[];
  missingPrices: number;
  /** Wertpapiere ohne Invest; sie fehlen in jeder Performance-Zahl. */
  withoutInvest: number[];
}

const partsOf = (h: Holding): PerformanceParts => ({
  gainCents: h.valueCents - h.investCents, realisedCents: h.realisedCents, dividendCents: h.dividendCents,
  investCents: h.investCents, soldInvestCents: h.soldInvestCents,
});

function dividendsBetween(data: SecurityData, from: string, to: string): number {
  return data.trades.reduce((sum, t) => {
    const month = t.date.slice(0, 7);
    return t.kind === 'dividend' && month >= from && month <= to ? sum + t.amountCents! : sum;
  }, 0);
}

/** Käufe minus Verkäufe eines Monats. Ein Anfangsbestand zählt mit seinem Wert, damit er kein Kursgewinn ist. */
function flowOf(data: SecurityData, month: string): number {
  return data.trades.reduce((sum, t) => {
    if (t.date.slice(0, 7) !== month) return sum;
    if (t.kind === 'buy') return sum + t.amountCents!;
    if (t.kind === 'sell') return sum - t.amountCents!;
    if (t.kind === 'open') return sum + openingValue(data.trades, data.prices, t);
    return sum;
  }, 0);
}

/** Bericht für den Depot-Bereich: alle Monate vom ersten Vorgang bis `through`, Positionen für `month`. */
export function portfolioReport(db: Db, options: { month: string; through: string }): PortfolioReport {
  const { month, through } = options;
  const all = listSecurities(db).filter((d) => d.trades.length > 0);
  const first = all.map((d) => d.trades[0]!.date.slice(0, 7)).sort()[0];
  if (first === undefined) return { months: [], positions: [], missingPrices: 0, withoutInvest: [] };
  // Einmal für die ganze Zeit entschieden, damit die Performance-Linie nicht springt.
  const known = new Set(all.filter((d) => d.trades.every((t) => t.kind !== 'open' || t.amountCents !== null)).map((d) => d.security.id));

  let previousValue: number | null = null;
  const months = monthsBetween(first, through).map((m): PortfolioMonth => {
    const performance: PerformanceParts = { gainCents: 0, realisedCents: 0, dividendCents: 0, investCents: 0, soldInvestCents: 0 };
    let valueCents = 0;
    let investCents = 0;
    let flowCents = 0;
    let dividendCents = 0;
    for (const data of all) {
      const h = holdingAt(data.trades, data.prices, m);
      valueCents += h.valueCents;
      investCents += h.investCents;
      flowCents += flowOf(data, m);
      dividendCents += dividendsBetween(data, m, m);
      if (!known.has(data.security.id)) continue;
      const parts = partsOf(h);
      for (const key of Object.keys(performance) as (keyof PerformanceParts)[]) performance[key] += parts[key];
    }
    const priceChangeCents = previousValue === null ? null : valueCents - previousValue - flowCents;
    previousValue = valueCents;
    return { month: m, valueCents, investCents, flowCents, priceChangeCents, dividendCents, performance };
  });

  const depotNames = new Map(listDepots(db).map((d) => [d.id, d.name]));
  const yearStart = lastMonths(month, 12)[0]!;
  const positions = all.flatMap((data): PortfolioPosition[] => {
    if (data.trades[0]!.date.slice(0, 7) > month) return [];
    const h = holdingAt(data.trades, data.prices, month);
    const depots = new Map<number | null, PortfolioPosition['depots'][number]>();
    for (const lot of h.lots) {
      const entry = depots.get(lot.depotId)
        ?? { depotId: lot.depotId, name: lot.depotId === null ? null : depotNames.get(lot.depotId) ?? null, quantity: 0, investCents: 0 };
      entry.quantity += lot.quantity;
      entry.investCents += lot.costCents;
      depots.set(lot.depotId, entry);
    }
    return [{
      security: data.security, quantity: h.quantity, price: h.price, valueCents: h.valueCents, investCents: h.investCents,
      performance: known.has(data.security.id) ? partsOf(h) : null,
      dividends12Cents: dividendsBetween(data, yearStart, month),
      estimated: data.trades.some((t) => t.estimated && t.date.slice(0, 7) <= month),
      depots: [...depots.values()],
    }];
  }).sort((a, b) => Number(b.quantity > 0) - Number(a.quantity > 0) || b.valueCents - a.valueCents || a.security.sortOrder - b.security.sortOrder);

  return {
    months, positions,
    missingPrices: positions.filter((p) => p.quantity > 0 && p.price?.kind !== 'actual').length,
    withoutInvest: all.filter((d) => !known.has(d.security.id)).map((d) => d.security.id),
  };
}

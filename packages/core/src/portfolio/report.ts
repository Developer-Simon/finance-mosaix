import { lastMonths, monthsBetween } from '../analytics/months';
import type { Db } from '../db/database';
import { holdingAt, isExit, openingValue, priceHistory, type PriceAt } from './calc';
import { depotsOf, hasInvest, partsOf } from './detail';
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
  /** Positionen mit Bestand ohne Kurs. */
  unpriced: number;
  /** Wertpapiere, die in diesem Monat unpriced oder ohne Invest sind; jedes einmal. */
  incomplete: number;
  /** Wertpapiere ohne Invest, deren erster Vorgang nicht nach dem Monat liegt. */
  withoutInvest: number;
}
export interface PortfolioPosition {
  security: Security; quantity: number; price: PriceAt | null; valueCents: number; investCents: number;
  /** null, wenn das Invest fehlt. */
  performance: PerformanceParts | null;
  dividends12Cents: number; estimated: boolean;
  depots: { depotId: number | null; name: string | null; quantity: number; investCents: number }[];
  /** Kursverlauf der zwölf Monate bis zum gewählten Monat, ohne Monate ohne Kurs. */
  history: { month: string; micro: number }[];
  /** Datum des letzten Verkaufs bis zum gewählten Monat. */
  lastSale: string | null;
  /** Gespeicherter Ausdruck des Monatskurses; nur wenn der Kurs für den Monat gilt. */
  priceExpression: string | null;
}
export interface PortfolioReport {
  months: PortfolioMonth[];
  /** Positionen des gewählten Monats nach Wert, danach vollständig verkaufte (quantity 0). */
  positions: PortfolioPosition[];
  missingPrices: number;
  /** Wertpapiere ohne Invest; sie fehlen in jeder Performance-Zahl. */
  withoutInvest: number[];
}

function dividendsBetween(data: SecurityData, from: string, to: string): number {
  return data.trades.reduce((sum, t) => {
    const month = t.date.slice(0, 7);
    return t.kind === 'dividend' && month >= from && month <= to ? sum + t.amountCents! : sum;
  }, 0);
}

/** Käufe minus Verkäufe eines Monats, ohne Anfangsbestände. Ein Übertrag in ein fremdes Depot zählt als Abgang zum Wert. */
function tradedOf(data: SecurityData, month: string): number {
  return data.trades.reduce((sum, t) => {
    if (t.date.slice(0, 7) !== month) return sum;
    if (t.kind === 'buy') return sum + t.amountCents!;
    if (t.kind === 'sell') return sum - t.amountCents!;
    if (isExit(t)) return sum - openingValue(data.trades, data.prices, t);
    return sum;
  }, 0);
}

/** Marktwert der Anfangsbestände eines Monats. Sie zählen mit ihrem Wert, damit sie kein Kursgewinn sind. */
function openingsOf(data: SecurityData, month: string): number {
  return data.trades.reduce((sum, t) => {
    if (t.date.slice(0, 7) !== month || t.kind !== 'open') return sum;
    return sum + openingValue(data.trades, data.prices, t);
  }, 0);
}

/** Käufe minus Verkäufe eines Monats, Anfangsbestände mit ihrem Wert. */
function flowOf(data: SecurityData, month: string): number {
  return tradedOf(data, month) + openingsOf(data, month);
}

/** Depotwert je Monat mit Zerlegung in Käufe, Anfangsbestände und Kursstand. */
export interface PortfolioValue {
  month: string;
  valueCents: number;
  /** Käufe minus Verkäufe, ohne Anfangsbestände. */
  tradedCents: number;
  openings: { name: string; cents: number }[];
  /** Wertpapiere mit Bestand am Monatsende. */
  positions: number;
  /** Davon ohne Kurs des Monats, aber mit einem anderen (carried, trade, later). */
  carriedPrices: number;
  /** Davon ganz ohne Kurs, Wert 0. */
  unpriced: number;
}

/** Werte je Monat für die übergebenen Wertpapiere; die Aufrufer filtern nach Vorgängen. */
export function portfolioValues(all: readonly SecurityData[], months: readonly string[]): PortfolioValue[] {
  return months.map((month): PortfolioValue => {
    let valueCents = 0;
    let tradedCents = 0;
    let positions = 0;
    let carriedPrices = 0;
    let unpriced = 0;
    const openings: { name: string; cents: number }[] = [];
    for (const data of all) {
      const h = holdingAt(data.trades, data.prices, month);
      valueCents += h.valueCents;
      tradedCents += tradedOf(data, month);
      const cents = openingsOf(data, month);
      if (cents !== 0) openings.push({ name: data.security.name, cents });
      if (h.quantity > 0) {
        positions++;
        if (h.price === null) unpriced++;
        else if (h.price.kind !== 'actual') carriedPrices++;
      }
    }
    return { month, valueCents, tradedCents, openings, positions, carriedPrices, unpriced };
  });
}

/** Positionen mit Bestand im Monat, deren Kurs fehlt oder nur gemerkt ist. */
export function missingPriceCount(db: Db, month: string): number {
  return portfolioReport(db, { month, through: month }).missingPrices;
}

/** Bericht für den Depot-Bereich: alle Monate vom ersten Vorgang bis `through`, Positionen für `month`. */
export function portfolioReport(db: Db, options: { month: string; through: string }): PortfolioReport {
  const { month, through } = options;
  const all = listSecurities(db).filter((d) => d.trades.length > 0);
  const first = all.map((d) => d.trades[0]!.date.slice(0, 7)).sort()[0];
  if (first === undefined) return { months: [], positions: [], missingPrices: 0, withoutInvest: [] };
  // Einmal für die ganze Zeit entschieden, damit die Performance-Linie nicht springt.
  const known = new Set(all.filter((d) => hasInvest(d.trades)).map((d) => d.security.id));

  let previousValue: number | null = null;
  const months = monthsBetween(first, through).map((m): PortfolioMonth => {
    const performance: PerformanceParts = { gainCents: 0, realisedCents: 0, dividendCents: 0, investCents: 0, soldInvestCents: 0 };
    let valueCents = 0;
    let investCents = 0;
    let flowCents = 0;
    let dividendCents = 0;
    let unpriced = 0;
    let withoutInvest = 0;
    let incomplete = 0;
    for (const data of all) {
      const h = holdingAt(data.trades, data.prices, m);
      valueCents += h.valueCents;
      investCents += h.investCents;
      flowCents += flowOf(data, m);
      dividendCents += dividendsBetween(data, m, m);
      const isUnpriced = h.quantity > 0 && h.price === null;
      const isWithoutInvest = !known.has(data.security.id) && data.trades[0]!.date.slice(0, 7) <= m;
      if (isUnpriced) unpriced++;
      if (isWithoutInvest) withoutInvest++;
      if (isUnpriced || isWithoutInvest) incomplete++;
      if (!known.has(data.security.id)) continue;
      const parts = partsOf(h);
      for (const key of Object.keys(performance) as (keyof PerformanceParts)[]) performance[key] += parts[key];
    }
    const priceChangeCents = previousValue === null ? null : valueCents - previousValue - flowCents;
    previousValue = valueCents;
    return { month: m, valueCents, investCents, flowCents, priceChangeCents, dividendCents, performance, unpriced, withoutInvest, incomplete };
  });

  const depotNames = new Map(listDepots(db).map((d) => [d.id, d.name]));
  const yearStart = lastMonths(month, 12)[0]!;
  const positions = all.flatMap((data): PortfolioPosition[] => {
    if (data.trades[0]!.date.slice(0, 7) > month) return [];
    const h = holdingAt(data.trades, data.prices, month);
    const lastSale = data.trades
      .filter((t) => isExit(t) && t.date.slice(0, 7) <= month)
      .map((t) => t.date).sort().at(-1) ?? null;
    return [{
      security: data.security, quantity: h.quantity, price: h.price, valueCents: h.valueCents, investCents: h.investCents,
      performance: known.has(data.security.id) ? partsOf(h) : null,
      dividends12Cents: dividendsBetween(data, yearStart, month),
      estimated: data.trades.some((t) => t.estimated && t.date.slice(0, 7) <= month),
      depots: depotsOf(h, depotNames),
      history: priceHistory(data.trades, data.prices, yearStart, month),
      lastSale,
      priceExpression: h.price?.kind === 'actual' ? data.prices.find((p) => p.month === month)?.value?.expression ?? null : null,
    }];
  }).sort((a, b) => Number(b.quantity > 0) - Number(a.quantity > 0) || b.valueCents - a.valueCents || a.security.sortOrder - b.security.sortOrder);

  return {
    months, positions,
    missingPrices: positions.filter((p) => p.quantity > 0 && p.price?.kind !== 'actual').length,
    withoutInvest: all.filter((d) => !known.has(d.security.id)).map((d) => d.security.id),
  };
}

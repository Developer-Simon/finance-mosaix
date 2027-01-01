import { OversoldError } from '../errors';
import { Fraction } from '../money/fraction';
import { MICRO_PER_EURO, UNITS_PER_SHARE, type MonthPrice, type Trade, type TradeKind } from './types';

/** Ein Kauf mit den noch vorhandenen Stücken und ihrem Anteil am Invest. */
export interface Lot { depotId: number | null; quantity: number; costCents: number }
export interface PriceAt { micro: number; month: string; kind: 'actual' | 'carried' | 'trade' | 'later' }
/** Zustand am Monatsende. Verkaufsgewinn und Dividenden sind seit Beginn aufgelaufen. */
export interface Holding {
  lots: Lot[]; quantity: number; investCents: number; soldInvestCents: number; realisedCents: number;
  dividendCents: number; price: PriceAt | null; valueCents: number;
}

const ORDER: Record<TradeKind, number> = { open: 0, split: 1, buy: 2, transfer: 3, sell: 4, dividend: 5 };

/** Reihenfolge: Datum, dann Anfangsbestand, Split, Kauf, Verkauf, Dividende, dann Anlage. */
export function sortTrades(trades: readonly Trade[]): Trade[] {
  return [...trades].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || ORDER[a.kind] - ORDER[b.kind] || a.id - b.id);
}

/** a × b / c, kaufmännisch gerundet. Nur für nicht negative Werte. */
function mulDiv(a: number, b: number, c: number): number {
  const num = BigInt(a) * BigInt(b);
  const den = BigInt(c);
  return Number((2n * num + den) / (2n * den));
}

/** Wert einer Stückzahl zum Kurs, in Cent. */
export function valueOf(quantity: number, micro: number): number {
  return Number(new Fraction(BigInt(quantity) * BigInt(micro), BigInt(UNITS_PER_SHARE) * BigInt(MICRO_PER_EURO)).toCentsRounded());
}

/** Kurs je Stück in Millionstel Euro aus Betrag und Stückzahl. */
export function unitPrice(cents: number, quantity: number): number {
  return Number((2n * BigInt(cents) * BigInt(MICRO_PER_EURO / 100) * BigInt(UNITS_PER_SHARE) + BigInt(quantity)) / (2n * BigInt(quantity)));
}

/** Rechnet einen Kurs über Splits bis `month` um. */
function adjustForSplits(micro: number, splits: readonly Trade[], month: string): number {
  return splits.reduce((result, t) => (t.split && t.date.slice(0, 7) <= month ? mulDiv(result, t.split.old, t.split.new) : result), micro);
}

/**
 * Kurs des Monats, sonst der letzte frühere, sonst der Preis je Stück des ersten Kaufs mit bekanntem Betrag,
 * sonst der erste spätere Kurs. Splits sind umgerechnet.
 */
export function priceAt(trades: readonly Trade[], prices: readonly MonthPrice[], month: string): PriceAt | null {
  let best: { month: string; micro: number } | null = null;
  for (const p of prices) {
    if (p.value && p.month <= month && (best === null || p.month > best.month)) best = { month: p.month, micro: p.value.micro };
  }
  const sorted = sortTrades(trades);
  if (best) {
    if (best.month === month) return { micro: best.micro, month, kind: 'actual' };
    const { month: from, micro } = best;
    return { micro: adjustForSplits(micro, sorted.filter((t) => t.date.slice(0, 7) > from), month), month: from, kind: 'carried' };
  }
  const index = sorted.findIndex((t) => (t.kind === 'open' || t.kind === 'buy') && !!t.amountCents && t.date.slice(0, 7) <= month);
  if (index >= 0) {
    const first = sorted[index]!;
    const micro = adjustForSplits(unitPrice(first.amountCents!, first.quantity), sorted.slice(index + 1), month);
    return { micro, month: first.date.slice(0, 7), kind: 'trade' };
  }
  // Noch kein früherer Kurs und kein bekannter Betrag: der erste spätere Kurs, zurück bis zu diesem Monat umgerechnet.
  let later: { month: string; micro: number } | null = null;
  for (const p of prices) {
    if (p.value && p.month > month && (later === null || p.month < later.month)) later = { month: p.month, micro: p.value.micro };
  }
  if (later === null) return null;
  const target = later;
  const micro = sorted.reduce((result, t) => {
    const splitMonth = t.date.slice(0, 7);
    return t.split && splitMonth > month && splitMonth <= target.month ? mulDiv(result, t.split.new, t.split.old) : result;
  }, target.micro);
  return { micro, month: target.month, kind: 'later' };
}

/** Folgemonat von `YYYY-MM`. */
function nextMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, '0')}`;
}

/**
 * Kurse von `from` bis `to` in Stücken des letzten Monats. Der Verlauf beginnt beim späteren von `from` und dem Monat
 * des ersten Vorgangs. Monate ohne Kurs entfallen.
 */
export function priceHistory(
  trades: readonly Trade[], prices: readonly MonthPrice[], from: string, to: string,
): { month: string; micro: number }[] {
  const sorted = sortTrades(trades);
  const firstTrade = sorted[0]?.date.slice(0, 7);
  const result: { month: string; micro: number }[] = [];
  for (let month = firstTrade !== undefined && firstTrade > from ? firstTrade : from; month <= to; month = nextMonth(month)) {
    const price = priceAt(trades, prices, month);
    if (price === null) continue;
    const micro = sorted.reduce((current, t) => {
      const splitMonth = t.date.slice(0, 7);
      return t.split && splitMonth > month && splitMonth <= to ? mulDiv(current, t.split.old, t.split.new) : current;
    }, price.micro);
    result.push({ month, micro });
  }
  return result;
}

/** Marktwert eines Anfangsbestands in seinem Monat. Ein Split im selben Monat steckt schon im Kurs, also auch in der Stückzahl. */
export function openingValue(trades: readonly Trade[], prices: readonly MonthPrice[], opening: Trade): number {
  const month = opening.date.slice(0, 7);
  const sorted = sortTrades(trades);
  const later = sorted.slice(sorted.findIndex((t) => t.id === opening.id) + 1);
  const quantity = later.reduce((q, t) => (t.split && t.date.slice(0, 7) === month ? mulDiv(q, t.split.new, t.split.old) : q), opening.quantity);
  return valueOf(quantity, priceAt(trades, prices, month)?.micro ?? 0);
}

/**
 * Nimmt `trade.quantity` nach FIFO aus den Losen: erst aus dem Depot, dann ohne Depotangabe. Ohne Depot aus allen.
 * Ein Übertrag legt die genommenen Lose in das Zieldepot: ein ganz genommenes Los wechselt an seiner Stelle das Depot,
 * von einem geteilten kommt das neue Stück direkt hinter den Rest. Ohne Ziel (null) verschwinden sie.
 * Fehlt Bestand, wird der Fehlbetrag gemeldet und ohne ihn weitergerechnet.
 */
function takeLots(lots: Lot[], trade: Trade, onShort: (missing: number) => void): number {
  let open = trade.quantity;
  let costCents = 0;
  const own = lots.filter((l) => trade.depotId === null || l.depotId === trade.depotId);
  const queue = trade.depotId === null ? own : [...own, ...lots.filter((l) => l.depotId === null)];
  const target = trade.kind === 'transfer' ? trade.toDepotId : undefined;
  for (const lot of queue) {
    if (open === 0) break;
    const take = Math.min(open, lot.quantity);
    if (take === 0) continue;
    if (take === lot.quantity) {
      // Der letzte Rest eines Loses nimmt den ganzen Restbetrag mit, damit kein Cent übrig bleibt.
      costCents += lot.costCents;
      if (typeof target === 'number') lot.depotId = target;
      else lot.quantity = 0;
    } else {
      const cost = mulDiv(lot.costCents, take, lot.quantity);
      lot.quantity -= take;
      lot.costCents -= cost;
      costCents += cost;
      if (typeof target === 'number') {
        // Das neue Stück liegt direkt hinter dem Rest des geteilten Loses.
        lots.splice(lots.indexOf(lot) + 1, 0, { depotId: target, quantity: take, costCents: cost });
      }
    }
    open -= take;
  }
  if (open > 0) onShort(open);
  // Leere Lose fallen weg; die Reihenfolge der übrigen bleibt.
  const live = lots.filter((l) => l.quantity > 0);
  lots.splice(0, lots.length, ...live);
  return costCents;
}

/**
 * Rechnet alle Vorgänge bis einschließlich des Tages `end` (YYYY-MM-DD) durch. `onShort` bekommt jeden Fehlbetrag
 * mit dem Vorgang, der ihn verursacht.
 */
function replay(
  trades: readonly Trade[], prices: readonly MonthPrice[], end: string,
  onShort: (trade: Trade, missing: number) => void,
): { lots: Lot[]; soldInvestCents: number; realisedCents: number; dividendCents: number } {
  const lots: Lot[] = [];
  let soldInvestCents = 0;
  let realisedCents = 0;
  let dividendCents = 0;
  for (const t of sortTrades(trades)) {
    if (t.date > end) break;
    if (t.kind === 'open' || t.kind === 'buy') {
      // Fehlt das Invest, steht ersatzweise der Marktwert im ersten Monat.
      lots.push({ depotId: t.depotId, quantity: t.quantity, costCents: t.amountCents ?? openingValue(trades, prices, t) });
    } else if (t.kind === 'split' && t.split) {
      for (const lot of lots) lot.quantity = mulDiv(lot.quantity, t.split.new, t.split.old);
    } else if (t.kind === 'transfer') {
      takeLots(lots, t, (missing) => onShort(t, missing));
    } else if (t.kind === 'sell') {
      const costCents = takeLots(lots, t, (missing) => onShort(t, missing));
      soldInvestCents += costCents;
      realisedCents += t.amountCents! - costCents;
    } else if (t.kind === 'dividend') {
      dividendCents += t.amountCents!;
    }
  }
  return { lots, soldInvestCents, realisedCents, dividendCents };
}

/** Bestand, Invest und aufgelaufene Erträge am Ende von `month`. Wirft OversoldError, wenn ein Verkauf nicht gedeckt ist. */
export function holdingAt(trades: readonly Trade[], prices: readonly MonthPrice[], month: string): Holding {
  const { lots, soldInvestCents, realisedCents, dividendCents } = replay(trades, prices, `${month}-31`, (t) => {
    throw new OversoldError(t.date);
  });
  const quantity = lots.reduce((sum, l) => sum + l.quantity, 0);
  const price = priceAt(trades, prices, month);
  return {
    lots, quantity, soldInvestCents, realisedCents, dividendCents, price,
    investCents: lots.reduce((sum, l) => sum + l.costCents, 0),
    valueCents: price === null ? 0 : valueOf(quantity, price.micro),
  };
}

/** Lose am Ende von `date` (YYYY-MM-DD). Rechnet nach einem Fehlbetrag mit null weiter und wirft nicht. */
export function lotsOn(trades: readonly Trade[], date: string): Lot[] {
  return replay(trades, [], date, () => {}).lots;
}

/** Verkäufe und Überträge ohne genug Stücke. Rechnet nach einem Fehlbetrag mit null weiter und wirft nicht. */
export function shortfalls(trades: readonly Trade[]): { tradeId: number; missing: number }[] {
  const result: { tradeId: number; missing: number }[] = [];
  replay(trades, [], '9999-12-31', (t, missing) => result.push({ tradeId: t.id, missing }));
  return result;
}

/** Abgang aus dem Buch: Verkauf oder Übertrag in ein fremdes Depot (ohne Ziel). */
export function isExit(t: Pick<Trade, 'kind' | 'toDepotId'>): boolean {
  return t.kind === 'sell' || (t.kind === 'transfer' && (t.toDepotId ?? null) === null);
}

/** Änderung des Gesamtbestands: Kauf und Anfang +, Abgang −, sonst 0. */
export function netQuantity(t: Pick<Trade, 'kind' | 'quantity' | 'toDepotId'>): number {
  if (t.kind === 'open' || t.kind === 'buy') return t.quantity;
  if (isExit(t)) return -t.quantity;
  return 0;
}

/** Stückzahl vor Beginn von `month`, ohne Prüfung der Deckung; darf negativ sein. */
export function quantityBefore(trades: readonly Trade[], month: string): number {
  let quantity = 0;
  for (const t of sortTrades(trades)) {
    if (t.date.slice(0, 7) >= month) break;
    if (t.kind === 'split' && t.split) quantity = Math.sign(quantity) * mulDiv(Math.abs(quantity), t.split.new, t.split.old);
    else quantity += netQuantity(t);
  }
  return quantity;
}

/** Prüft alle Verkäufe eines Wertpapiers. */
export function assertCovered(trades: readonly Trade[]): void {
  holdingAt(trades, [], '9999-12');
}

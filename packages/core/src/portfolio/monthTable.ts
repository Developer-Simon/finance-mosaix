import { holdingAt, isExit, openingValue, priceAt, unitPrice, type Holding } from './calc';
import type { SecurityData, Trade } from './types';

export interface PortfolioTableRow {
  name: string; code: string | null; quantity: number; previousMicro: number | null; micro: number | null; carried: boolean; sold: boolean;
}
export interface PortfolioTable { purchaseCents: number; rows: PortfolioTableRow[] }

const previousMonth = (month: string): string => {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  const date = new Date(Date.UTC(year, mon - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** Kurs alt: Vormonatskurs bei Vormonatsbestand, sonst Kurs des Monats beim Anfangsbestand, sonst Durchschnitt der Käufe. */
function previousPrice(data: SecurityData, before: Holding, month: string, monthTrades: readonly Trade[]): number | null {
  if (before.quantity > 0) return priceAt(data.trades, data.prices, previousMonth(month))?.micro ?? null;
  if (monthTrades.some((t) => t.kind === 'open')) return priceAt(data.trades, data.prices, month)?.micro ?? null;
  const buys = monthTrades.filter((t) => t.kind === 'buy');
  const quantity = buys.reduce((sum, t) => sum + t.quantity, 0);
  if (quantity === 0) return null;
  return unitPrice(buys.reduce((sum, t) => sum + t.amountCents!, 0), quantity);
}

/** Depottabelle eines Monats: Bestände nach sortOrder, danach Verkaufszeilen. null ohne Bestand und ohne vollständigen Verkauf. */
export function portfolioTable(data: readonly SecurityData[], month: string): PortfolioTable | null {
  const prev = previousMonth(month);
  const firstTrade = data.flatMap((d) => d.trades.map((t) => t.date.slice(0, 7))).sort()[0];
  const sorted = [...data].sort((a, b) => a.security.sortOrder - b.security.sortOrder || a.security.id - b.security.id);
  const holdings: PortfolioTableRow[] = [];
  const sold: PortfolioTableRow[] = [];
  let purchaseCents = 0;

  for (const item of sorted) {
    const { security, trades, prices } = item;
    const now = holdingAt(trades, prices, month);
    const before = holdingAt(trades, prices, prev);
    // Kaufwert: im ersten Monat mit Buchungen der Anfangsbestand, sonst der Depotwert des Vormonats.
    purchaseCents += firstTrade === month
      ? trades.filter((t) => t.kind === 'open' && t.date.slice(0, 7) === month).reduce((sum, t) => sum + openingValue(trades, prices, t), 0)
      : before.valueCents;

    const monthTrades = trades.filter((t) => t.date.slice(0, 7) === month);
    const code = security.excelCode || security.isin || security.symbol || null;
    if (now.quantity > 0) {
      holdings.push({
        name: security.name, code, quantity: now.quantity, previousMicro: previousPrice(item, before, month, monthTrades),
        micro: now.price?.micro ?? null, carried: now.price !== null && now.price.kind !== 'actual', sold: false,
      });
    } else {
      const sales = monthTrades.filter(isExit);
      if (sales.length === 0) continue;
      const quantity = sales.reduce((sum, t) => sum + t.quantity, 0);
      // Ein Übertrag in ein fremdes Depot hat kein Entgelt; er zählt zum Wert des Anfangsbestands.
      const cents = (t: Trade): number => (t.kind === 'sell' ? t.amountCents! : openingValue(trades, prices, t));
      sold.push({
        name: security.name, code, quantity, previousMicro: previousPrice(item, before, month, monthTrades),
        micro: unitPrice(sales.reduce((sum, t) => sum + cents(t), 0), quantity), carried: false, sold: true,
      });
    }
  }

  const rows = [...holdings, ...sold];
  return rows.length === 0 ? null : { purchaseCents, rows };
}

/** Ein Stück sind 100 000 000 Einheiten, ein Euro sind 1 000 000 Kurseinheiten. */
export const UNITS_PER_SHARE = 100_000_000;
export const MICRO_PER_EURO = 1_000_000;

export interface Security { id: number; name: string; isin: string | null; symbol: string | null; excelCode: string | null; sortOrder: number }
/** archived: steht in keiner Auswahl mehr; Verlauf und Werte zählen weiter. */
export interface Depot { id: number; name: string; bankAccountId: number | null; archived: boolean }

export type TradeKind = 'open' | 'buy' | 'sell' | 'dividend' | 'split' | 'transfer';
export type TradeSource = 'manual' | 'excel' | 'statement' | 'note';
/**
 * amountCents: bezahlt (mit Gebühr) oder erhalten (nach Gebühr und Steuern). null nur bei open (Invest fehlt) und split.
 * priceMicro: Kurs laut Beleg, nur zur Anzeige. split: neu : alt, nur bei Splits.
 */
export interface TradeInput {
  securityId: number; depotId: number | null; kind: TradeKind; date: string; quantity: number; amountCents: number | null;
  feeCents: number; priceMicro: number | null; split: { new: number; old: number } | null;
  source: TradeSource; estimated: boolean; transactionId: number | null;
  /** Zieldepot eines Übertrags; null = fremdes Depot. Bei allen anderen Arten weglassen. */
  toDepotId?: number | null;
}
export interface Trade extends TradeInput { id: number }

export type PriceSource = 'manual' | 'excel' | 'online' | 'statement';
export interface PriceValue { micro: number; expression: string | null }
/** value null: kein echter Kurs, nur der gemerkte Excel-Wert. */
export interface MonthPrice { month: string; value: PriceValue | null; date: string | null; source: PriceSource; provider: string | null; excel: PriceValue | null }

/**
 * Vom Excel-Import gemerkt. quantity: bewusst gelassene Stückzahl. sold: der Verkauf dieser Stückzahl wurde gelassen.
 * seen: Stückzahl im gelesenen Blatt. bridge: Der Bestand ab diesem Monat steht fest; tradeId ist der geschätzte Vorgang,
 * der ihn ausgleicht, null ohne Ausgleich oder nach einer Änderung von Hand. loose: geschätzter Vorgang (tradeId) hinter
 * einer Lücke zwischen den Blättern; liest ein späterer Import die Lücke, wird er zum Ausgleich dieses Monats.
 */
export interface ExcelMark { month: string; kind: 'quantity' | 'sold' | 'seen' | 'bridge' | 'loose'; quantity: number; tradeId?: number | null }

export interface SecurityData { security: Security; trades: Trade[]; prices: MonthPrice[]; marks: ExcelMark[] }

/** Operationen auf das Depot. Neue Ids kommen vorab aus nextPortfolioId. */
export type PortfolioOp =
  | { type: 'saveSecurity'; securityId: number; name: string; isin: string | null; symbol: string | null; excelCode: string | null }
  | { type: 'deleteSecurity'; securityId: number }
  | { type: 'mergeSecurity'; fromId: number; intoId: number }
  | { type: 'saveDepot'; depotId: number; name: string; bankAccountId: number | null; archived?: boolean }
  | { type: 'deleteDepot'; depotId: number }
  | { type: 'saveTrade'; tradeId: number; trade: TradeInput }
  | { type: 'deleteTrade'; tradeId: number }
  | { type: 'linkTrade'; tradeId: number; transactionId: number | null }
  | { type: 'setPrice'; securityId: number; month: string; value: PriceValue | null; date: string | null; source: PriceSource; provider: string | null; excel?: PriceValue | null }
  | { type: 'setExcelMark'; securityId: number; month: string; kind: ExcelMark['kind']; quantity: number | null; tradeId?: number | null }
  | { type: 'setSecurityAlias'; securityId: number; name: string; code: string | null }
  // create = Index unter den create-Operationen des Batches, wie bei linkNewBooking.
  | { type: 'linkNewTrade'; tradeId: number; create: number }
  | { type: 'setTradeOrigin'; tradeId: number; origin: TradeOrigin }
  // on false entfernt den Eintrag.
  | { type: 'skipDocument'; broker: Broker; fingerprint: string; facts: string | null; kind: 'skipped' | 'storno'; on: boolean }
  | { type: 'setDepotNumber'; broker: Broker; number: string; depotId: number }
  // difference null entfernt den Merker.
  | { type: 'setQuantityMark'; depotId: number; securityId: number; difference: number | null };

/** Broker, aus dessen Dokumenten Vorgänge und Depots stammen. */
export type Broker = 'trade_republic' | 'scalable';
/** Herkunft eines Vorgangs aus einem Dokument. part: 0 Verkauf, 1 Kauf eines Umtauschs. valueDate: Valuta, falls das Dokument sie nennt. */
export interface TradeOrigin { broker: Broker; fingerprint: string; part: number; valueDate: string | null }

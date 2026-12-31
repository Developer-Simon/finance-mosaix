import type { Line } from '@mosaix/anonymize/types';
import type { Broker } from '../portfolio/types.ts';

// Wertpapier wie im Beleg genannt; ISIN und Kürzel nur, wenn gedruckt.
export interface SecurityRef { name: string; isin: string | null; symbol: string | null }

// Depot beim Broker; number null, wenn die Depotnummer nicht gedruckt ist.
export interface DepotRef { broker: Broker; number: string | null }

// Kauf, Verkauf oder Dividende aus einer Abrechnung. Beträge in Cent, Kurs in Mikro.
export interface TradeDoc {
  form: 'trade'; depot: DepotRef; ref: string | null; iban: string | null; security: SecurityRef;
  kind: 'buy' | 'sell' | 'dividend'; label: 'order' | 'savings_plan' | 'round_up' | 'saveback' | 'dividend';
  date: string; valueDate: string; quantity: number; priceMicro: number | null;   // Dividende: Stück laut Beleg, Kurs null
  amountCents: number; feeCents: number;
}

// Storno einer Abrechnung; enthält die stornierte Abrechnung.
export interface StornoDoc { form: 'storno'; ref: string | null; trade: TradeDoc }

export interface TransferPosition { security: SecurityRef; quantity: number; date: string; valueDate: string }

// Depotübertrag, Richtung 'in' (Zugang) oder 'out' (Abgang).
export interface TransferDoc { form: 'transfer'; depot: DepotRef; ref: string | null; direction: 'in' | 'out'; positions: TransferPosition[] }

// Tausch von einem Wertpapier in ein anderes.
export interface ExchangeDoc {
  form: 'exchange'; depot: DepotRef; ref: string | null; date: string; valueDate: string;
  from: { security: SecurityRef; quantity: number }; to: { security: SecurityRef; quantity: number }; taxCents: number;
}

/** digits: gedruckte Nachkommastellen der Stückzahl. costCents: Kaufwert, wenn gedruckt. */
export interface HoldingPosition { security: SecurityRef; quantity: number; digits: number; priceMicro: number; priceDate: string; valueCents: number; costCents: number | null }

/** scope 'isin': Das Dokument nennt nur Wertpapiere mit ISIN. */
export interface HoldingsDoc { form: 'holdings'; depot: DepotRef; date: string; scope: 'all' | 'isin'; positions: HoldingPosition[]; omitted: string[] }

// Zinsabrechnung eines Verrechnungskontos; Zinssatz in Tausendstel Prozent.
export interface InterestDoc { form: 'interest'; broker: Broker; iban: string; date: string; periods: { from: string; to: string; rateMilli: number }[]; netCents: number; bookedOn: string }

export type BrokerDocument = TradeDoc | StornoDoc | TransferDoc | ExchangeDoc | HoldingsDoc | InterestDoc;

export interface DocumentFile { fileName: string; sha256: string; document: BrokerDocument }

/** sums false: Summen nicht prüfen. Nur für die lokale Gegenprobe mit anonymisierten Beispielen. */
export interface DocumentParser { id: string; detect(lines: Line[]): boolean; parse(lines: Line[], options?: { sums?: boolean }): BrokerDocument }

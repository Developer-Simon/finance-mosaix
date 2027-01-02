import type { Broker } from '../portfolio/types.ts';
import type { PortfolioDraft } from './draft.ts';
import type { DepotRef, DocumentFile, SecurityRef, TradeDoc } from './types.ts';

// Entscheidungen des Nutzers zu einem Import. Schlüssel sind die Schlüssel aus dem Plan (depotKey, securityKey, ...).
export type DepotChoices = Record<string /* depotKey */, { id: number } | { create: { name: string } }>;
export type BookingPick = { id: number } | { row: string };          // Buchung oder neue Zeile dieses Imports
export type EntryChoice =
  | { as: 'new' } | { as: 'skip' } | { as: 'fill'; tradeId: number }  // Abrechnung, Umtausch, Übertrag
  | { as: 'remove'; tradeId: number } | { as: 'keep' };               // Storno zu einem vorhandenen Vorgang
export interface EntryDecision {
  choice?: EntryChoice;
  booking?: BookingPick | null;          // null: ausdrücklich nicht verknüpfen
  otherDepot?: number | 'foreign';       // Übertrag
  investCents?: number | null;           // Eingang aus fremdem Depot
  estimate?: number | null;              // Vorgangs-Id der Schätzung, die verrechnet wird; null: keine
}
export interface DocumentDecisions {
  securities?: Record<string, { id: number } | { create: { name: string } }>;
  entries?: Record<string, EntryDecision>;
  prices?: Record<string, 'take' | 'keep'>;
  tradePrices?: boolean;                 // Kurse aus Käufen und Verkäufen für Monate ohne Kurs übernehmen
  quantities?: Record<string, 'add' | 'leave' | 'assign'>;
  rates?: Record<string, 'take' | 'keep'>;
  interest?: Record<string, boolean>;    // Als Zins zählen
  rowLinks?: Record<string, boolean>;    // Zeile eines Auszugs mit einem älteren Vorgang verknüpfen
}
/** Neue Einzelbuchung aus einem Kontoauszug desselben Imports. */
export interface ImportRow { key: string; iban: string; accountId: number | null; date: string; cents: number; text: string }
export interface DocumentInput {
  files: DocumentFile[]; depots: DepotChoices; interestAccounts: Record<string /* IBAN */, number>;
  decisions: DocumentDecisions; rows: ImportRow[]; statementIbans: string[];
}
export interface PlannedSecurity { key: string; ref: SecurityRef; target: { id: number } | { create: { name: string } }; known: boolean }
export type EntryReason = 'estimated' | 'manual' | 'before_opening' | 'skipped' | 'stornoed' | 'cancelled' | 'no_match' | 'same_depot';
export interface PlannedEntry {
  key: string; form: 'trade' | 'storno' | 'transfer' | 'exchange'; label: TradeDoc['label'] | 'storno' | 'in' | 'out' | 'exchange';
  securityKey: string; toSecurityKey: string | null; depotId: number | null; otherDepot: number | 'foreign' | null;
  date: string; valueDate: string; quantity: number; amountCents: number | null; feeCents: number;
  choice: EntryChoice | null;             // gültige Wahl aus Entscheidung oder Vorgabe; null = offen
  options: { tradeId: number; date: string; quantity: number; amountCents: number | null }[];   // Ziele für fill oder remove
  reason: EntryReason | null;
  estimates?: { tradeId: number; date: string; quantity: number }[];   // wählbare Schätzungen
  estimateId?: number | null;             // gewählte Schätzung; null: keine
  estimate: { from: number; to: number } | null;   // Stückzahl der Schätzung vorher und nachher; 0, wenn ihre Richtung kippt
  missing: number;                        // fehlende Stücke; > 0 sperrt
  depotFixed?: boolean;                   // Übertrag: das andere Depot steht durch die Belege fest
  booking: { candidates: { pick: BookingPick; date: string; text: string }[]; picked: BookingPick | null } | null;
}
export interface PlannedHoldings {
  key: string; broker: Broker; depotId: number | null; date: string; omitted: string[];
  prices: { key: string; securityKey: string; month: string; micro: number; appMicro: number | null; state: 'new' | 'conflict'; choice: 'take' | 'keep' | null }[];
  equalPrices: number;
  quantities: { key: string; securityKey: string; statement: number; app: number; loose: number;
    options: ('add' | 'leave' | 'assign')[]; addAs: 'open' | 'buy' | 'sell'; noPrice: boolean; choice: 'add' | 'leave' | 'assign' | null }[];
}
export type InterestState = 'done' | 'mark' | 'no_category' | 'other_amount' | 'missing' | 'with_statement';
export interface PlannedInterest {
  key: string; bankAccountId: number | null; bankName: string | null; date: string; netCents: number; bookedOn: string;
  rates: { key: string; from: string; rateMilli: number; appMilli: number | null; state: 'new' | 'conflict'; choice: 'take' | 'keep' | null }[];
  state: InterestState; booking: { id: number; date: string; cents: number } | null; mark: boolean; firstRate: boolean;
}
export interface PlannedRowLink { row: string; tradeId: number; kind: 'buy' | 'sell' | 'dividend'; securityName: string; linked: boolean }
export interface DocumentPlan {
  securities: PlannedSecurity[]; /** archived nur bei archivierten Depots; sie stehen in keiner Auswahl. */
  depots: { id: number; name: string; archived?: boolean }[]; entries: PlannedEntry[]; known: number;
  holdings: PlannedHoldings[]; interest: PlannedInterest[]; rowLinks: PlannedRowLink[];
  open: string[];                         // Schlüssel mit fehlender Entscheidung, in Anzeigereihenfolge
  tradePrices: number;                    // Monate ohne Kurs, die Abrechnungen füllen können
  counts: { trades: number; prices: number; rates: number };
}

/** Kontext für die Abgleiche eines Imports: Entwurf, Entscheidungen und die Ids, die schon zugeordnet sind. */
export interface EntryContext {
  draft: PortfolioDraft;
  decisions: DocumentDecisions;
  securityId(ref: SecurityRef): number;
  depotId(ref: DepotRef): number | null;
  used: Set<number>;
}

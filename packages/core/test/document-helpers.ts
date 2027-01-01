import { createHash } from 'node:crypto';
import type { Db } from '../src/db/database';
import {
  assignSecurities, cancelPairs, type DepotChoices, depotKey, type DocumentDecisions, type DocumentPlan, type EntryContext,
  PortfolioDraft, planDocuments, type PlannedEntry, planExchanges, planStornos, planTrades, planTransfers, proposeDepots,
  securityKey, settleExchanges,
} from '../src/documents';
import type {
  BrokerDocument, DepotRef, DocumentFile, ExchangeDoc, HoldingsDoc, InterestDoc, SecurityRef, StornoDoc, TradeDoc, TransferDoc,
} from '../src/documents/types';
import { LedgerHistory } from '../src/ledger/history';
import { UNITS_PER_SHARE } from '../src/portfolio/types';

// Stückzahlen im Beleg in 1/UNITS_PER_SHARE Stück, wie der Parser sie liefert: `shares` ist die ganze Stückzahl.
const units = (shares: number): number => Math.round(shares * UNITS_PER_SHARE);

// Objekt-Bauer für Tests, ohne PDF. Beispiel ETF, Depot scalable 2345678901, fortlaufende ref.
// Beträge in Cent. Die Bauer-Argumente stehen in der Reihenfolge: Datum, Stück, Cent, Zusätze (Partial).

export const IBAN_A = 'DE89370400440532013000';
export const IBAN_B = 'DE02120300000000202051';

export const EXAMPLE: SecurityRef = { name: 'Beispiel ETF', isin: 'IE00B0000001', symbol: null };
export const OTHER: SecurityRef = { name: 'Beispiel Fonds', isin: 'IE00B0000002', symbol: null };
const DEPOT: DepotRef = { broker: 'scalable', number: '2345678901' };

let counter = 0;
const nextRef = (): string => `REF-${++counter}`;

const trade = (kind: TradeDoc['kind'], label: TradeDoc['label'], date: string, shares: number, cents: number, more: Partial<TradeDoc>): TradeDoc => ({
  form: 'trade', depot: { ...DEPOT }, ref: nextRef(), iban: null, security: { ...EXAMPLE }, kind, label, date, valueDate: date,
  quantity: units(shares), priceMicro: null, amountCents: cents, feeCents: 0, ...more,
});

export const doc = {
  buy: (date: string, shares: number, cents: number, more: Partial<TradeDoc> = {}): TradeDoc => trade('buy', 'order', date, shares, cents, more),
  sell: (date: string, shares: number, cents: number, more: Partial<TradeDoc> = {}): TradeDoc => trade('sell', 'order', date, shares, cents, more),
  dividend: (date: string, shares: number, cents: number, more: Partial<TradeDoc> = {}): TradeDoc =>
    trade('dividend', 'dividend', date, shares, cents, more),
  storno: (stornoed: TradeDoc, more: Partial<StornoDoc> = {}): StornoDoc => ({ form: 'storno', ref: nextRef(), trade: stornoed, ...more }),
  transfer: (date: string, shares: number, direction: 'in' | 'out' = 'in', more: Partial<TransferDoc> = {}): TransferDoc => ({
    form: 'transfer', depot: { ...DEPOT }, ref: nextRef(), direction,
    positions: [{ security: { ...EXAMPLE }, quantity: units(shares), date, valueDate: date }], ...more,
  }),
  exchange: (date: string, shares: number, more: Partial<ExchangeDoc> = {}): ExchangeDoc => ({
    form: 'exchange', depot: { ...DEPOT }, ref: nextRef(), date, valueDate: date,
    from: { security: { ...EXAMPLE }, quantity: units(shares) }, to: { security: { ...OTHER }, quantity: units(shares) }, taxCents: 0, ...more,
  }),
  /** Kurs 100 Euro je Stück. */
  holdings: (date: string, shares: number, more: Partial<HoldingsDoc> = {}): HoldingsDoc => ({
    form: 'holdings', depot: { ...DEPOT }, date, scope: 'all',
    positions: [{ security: { ...EXAMPLE }, quantity: units(shares), digits: 0, priceMicro: 100_000_000, priceDate: date, valueCents: shares * 10_000, costCents: null }],
    omitted: [], ...more,
  }),
  interest: (iban: string, date: string, cents: number, more: Partial<InterestDoc> = {}): InterestDoc => ({
    form: 'interest', broker: 'scalable', iban, date, periods: [{ from: '2026-01-01', to: date, rateMilli: 2000 }],
    netCents: cents, bookedOn: date, ...more,
  }),
};

/** Verpackt ein Dokument als Datei. sha256 aus dem Inhalt, damit gleiche Dokumente gleich bleiben. */
export function file(document: BrokerDocument, fileName?: string): DocumentFile {
  const sha256 = createHash('sha256').update(JSON.stringify(document)).digest('hex');
  return { fileName: fileName ?? `beleg-${sha256.slice(0, 8)}.pdf`, sha256, document };
}

/** Schreibt die Operationen des Entwurfs als einen Batch in die Datenbank. */
export function apply(db: Db, draft: PortfolioDraft): void {
  new LedgerHistory(db).apply(draft.ops());
}

/**
 * Ein Import wie der Abgleich: Paare, Abrechnungen, Stornos, Umtausche und ihre Beträge, dann in die Datenbank.
 * Liefert den Kontext und alle geplanten Zeilen.
 */
export function applyPlan(db: Db, files: readonly DocumentFile[], decisions: DocumentDecisions = {}): { ctx: EntryContext; entries: PlannedEntry[] } {
  const ctx = contextFor(db, files, decisions);
  const paired = cancelPairs(files, ctx);
  const entries = [
    ...paired.entries,
    ...planTrades(paired.rest, ctx).entries,
    ...planStornos(paired.rest, ctx),
    ...planTransfers(paired.rest, ctx).entries,
    ...planExchanges(paired.rest, ctx).entries,
  ];
  const securityIds = new Set(files.flatMap(({ document }) => securityRefsOf(document)).map((ref) => ctx.securityId(ref)));
  settleExchanges(ctx, securityIds);
  apply(db, ctx.draft);
  return { ctx, entries };
}

// Wertpapiere, die ein Dokument nennt.
const securityRefsOf = (document: BrokerDocument): SecurityRef[] => {
  switch (document.form) {
    case 'trade': return [document.security];
    case 'storno': return [document.trade.security];
    case 'transfer': return document.positions.map((position) => position.security);
    case 'exchange': return [document.from.security, document.to.security];
    case 'holdings': return document.positions.map((position) => position.security);
    case 'interest': return [];
  }
};

/**
 * Kontext wie beim Abgleich: Depots und Wertpapiere nach den Vorschlägen im Entwurf angelegt.
 * Liefert die Ids des Entwurfs für Wertpapiere und Depots der Dokumente.
 */
export function contextFor(db: Db, files: readonly DocumentFile[], decisions: DocumentDecisions = {}): EntryContext {
  const draft = new PortfolioDraft(db);
  const depotIds = new Map<string, number>();
  for (const proposal of proposeDepots(db, files, []).depots) {
    const depotId = draft.depot(proposal.suggestion);
    depotIds.set(proposal.key, depotId);
    draft.number({ broker: proposal.broker, number: proposal.number }, depotId);
  }
  const securityIds = new Map<string, number>();
  const refs = files.flatMap(({ document }) => securityRefsOf(document));
  for (const planned of assignSecurities(db, refs, decisions.securities)) securityIds.set(planned.key, draft.security(planned));
  return {
    draft,
    decisions,
    securityId: (ref) => {
      const id = securityIds.get(securityKey(ref));
      if (id === undefined) throw new Error(`No security for ${ref.name}`);
      return id;
    },
    depotId: (ref) => (ref.number === null ? null : depotIds.get(depotKey(ref)) ?? null),
    used: new Set<number>(),
  };
}

/** Depot der Beispiele, falls es noch nicht bekannt ist. */
export const EXAMPLE_DEPOTS: DepotChoices = { 'scalable|2345678901': { create: { name: 'Scalable' } } };

/** Plan eines Imports ohne Zeilen und ohne Bankkonten. Schreibt nichts. */
export function plan(db: Db, documents: readonly DocumentFile[], decisions: DocumentDecisions = {}, depots: DepotChoices = EXAMPLE_DEPOTS): DocumentPlan {
  return planDocuments(db, { files: [...documents], depots, interestAccounts: {}, decisions, rows: [], statementIbans: [] });
}

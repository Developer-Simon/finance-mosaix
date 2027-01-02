import type { Db } from '../db/database.ts';
import { listBankAccounts } from '../balances/bankAccounts.ts';
import { UnresolvedConflictsError } from '../errors.ts';
import { shortfalls } from '../portfolio/calc.ts';
import type { Trade } from '../portfolio/types.ts';
import { assignSecurities, depotKey, proposeDepots, securityKey } from './assign.ts';
import { PortfolioDraft } from './draft.ts';
import { dayGap, planTrades } from './entries.ts';
import { planHoldings } from './holdings.ts';
import { planInterest } from './interest.ts';
import { planLinks } from './links.ts';
import { cancelPairs, planExchanges, planStornos, planTransfers, settleExchanges } from './moves.ts';
import type {
  BookingPick, DocumentInput, DocumentPlan, EntryContext, PlannedEntry, PlannedHoldings, PlannedSecurity,
} from './planTypes.ts';
import type { PortfolioDraft as Draft } from './draft.ts';
import type { Broker } from '../portfolio/types.ts';
import type { BrokerDocument, DocumentFile, SecurityRef } from './types.ts';

// Höchstens so viele Tage zwischen Buchungstag und Tag des Vorgangs, wie bei der Verknüpfung.
const CLAIM_DAYS = 5;

const ibanOf = (iban: string): string => iban.replace(/\s+/g, '').toUpperCase();

/**
 * Ids aus der Eingabe müssen es in der Datenbank geben. Sonst stoppt der Abgleich mit UnresolvedConflictsError, bevor
 * etwas geplant oder geschrieben wird. Neue Depots und Wertpapiere des Imports kennt der Client nicht, also zählen nur
 * die Bestände.
 */
function assertKnownIds(db: Db, input: DocumentInput): void {
  const exists = (table: 'depots' | 'securities' | 'trades', id: number): boolean =>
    db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) !== undefined;
  const unknown = (): never => {
    throw new UnresolvedConflictsError('Eine Eingabe verweist auf einen unbekannten Eintrag.');
  };
  const bankIds = new Set(listBankAccounts(db).map((bank) => bank.id));
  for (const choice of Object.values(input.depots)) if ('id' in choice && !exists('depots', choice.id)) unknown();
  for (const choice of Object.values(input.decisions.securities ?? {})) if ('id' in choice && !exists('securities', choice.id)) unknown();
  for (const id of Object.values(input.interestAccounts)) if (!bankIds.has(id)) unknown();
  for (const decision of Object.values(input.decisions.entries ?? {})) {
    const choice = decision.choice;
    if (choice && (choice.as === 'fill' || choice.as === 'remove') && !exists('trades', choice.tradeId)) unknown();
    if (typeof decision.otherDepot === 'number' && !exists('depots', decision.otherDepot)) unknown();
  }
}

/** Wertpapiere, die ein Dokument nennt. */
function securityRefsOf(document: BrokerDocument): SecurityRef[] {
  switch (document.form) {
    case 'trade': return [document.security];
    case 'storno': return [document.trade.security];
    case 'transfer': return document.positions.map((position) => position.security);
    case 'exchange': return [document.from.security, document.to.security];
    case 'holdings': return document.positions.map((position) => position.security);
    case 'interest': return [];
  }
}

/**
 * Wertpapiere des Plans: die des Imports, dazu die Wertpapiere des Bestands, die im Auszug fehlen (Sollwert 0). Die
 * Oberfläche zeigt die Zeilen über den Namen dieser Liste, also braucht auch ein solches Wertpapier einen Eintrag.
 */
function withHeldSecurities(draft: Draft, securities: PlannedSecurity[], holdings: PlannedHoldings[]): PlannedSecurity[] {
  const named = new Set(securities.map((security) => security.key));
  const referenced = new Set(holdings.flatMap((item) => [...item.prices, ...item.quantities].map((row) => row.securityKey)));
  const held: PlannedSecurity[] = [];
  for (const securityId of draft.securityIds()) {
    const ref = draft.securityRef(securityId);
    const key = securityKey(ref);
    if (!referenced.has(key) || named.has(key)) continue;
    named.add(key);
    held.push({ key, ref, target: { id: securityId }, known: true });
  }
  return [...securities, ...held];
}

/** Zeilen, die eine Zinsabrechnung mit dem Auszug belegt. Sie gelten nicht als Buchungs- oder Vorgangszeile. */
function rowsClaimedByInterest(plan: DocumentPlan['interest'], rows: DocumentInput['rows']): Set<string> {
  const claimed = new Set<string>();
  for (const item of plan) {
    if (item.state !== 'with_statement') continue;
    const iban = item.key.split('|')[1] ?? '';
    for (const row of rows) {
      if (ibanOf(row.iban) === iban && row.cents === item.netCents && dayGap(row.date, item.bookedOn) <= CLAIM_DAYS) claimed.add(row.key);
    }
  }
  return claimed;
}

/** Ein Vorgang des Entwurfs, den eine Zeile dieses Imports angelegt oder übernommen hat. */
interface Owned { securityId: number; tradeId: number }

/** Der erste Vorgang im Entwurf, der zu einer Zeile dieses Imports passt und noch keiner anderen Zeile gehört. */
function findTrade(
  draft: Draft, used: ReadonlySet<number>, taken: ReadonlySet<number>, securityId: number, match: (trade: Trade) => boolean,
): number | null {
  for (const trade of draft.trades(securityId)) {
    if (taken.has(trade.id) || !used.has(trade.id) || trade.transactionId !== null) continue;
    if (match(trade)) return trade.id;
  }
  return null;
}

/**
 * Die Vorgänge des Entwurfs, die eine Abrechnung, ein Umtausch oder eine Zeile dieses Imports angelegt oder übernommen
 * hat. Ein Umtausch hat zwei: zuerst den Verkauf von A, dann den Kauf von B. Leer, wenn die Zeile keinen Vorgang hat.
 */
function ownedTrades(
  draft: Draft, ctx: EntryContext, entry: PlannedEntry, idOfKey: (key: string) => number | undefined, taken: Set<number>,
): Owned[] {
  if (entry.choice === null || entry.choice.as === 'skip' || entry.choice.as === 'keep' || entry.choice.as === 'remove') return [];
  if (entry.choice.as === 'fill') {
    taken.add(entry.choice.tradeId);
    return [{ securityId: idOfKey(entry.securityKey) ?? -1, tradeId: entry.choice.tradeId }];
  }
  if (entry.choice.as !== 'new') return [];
  const found: Owned[] = [];
  if (entry.form === 'exchange') {
    const fromId = idOfKey(entry.securityKey);
    const toId = entry.toSecurityKey === null ? undefined : idOfKey(entry.toSecurityKey);
    if (fromId !== undefined) {
      const sell = findTrade(draft, ctx.used, taken, fromId, (t) => t.kind === 'sell' && t.depotId === entry.depotId
        && t.date === entry.date && t.quantity === entry.quantity);
      if (sell !== null) { taken.add(sell); found.push({ securityId: fromId, tradeId: sell }); }
    }
    if (toId !== undefined) {
      const buy = findTrade(draft, ctx.used, taken, toId, (t) => t.kind === 'buy' && t.depotId === entry.depotId
        && t.date === entry.date && t.amountCents === entry.amountCents);
      if (buy !== null) { taken.add(buy); found.push({ securityId: toId, tradeId: buy }); }
    }
    return found;
  }
  if (entry.form !== 'trade') return [];
  const securityId = idOfKey(entry.securityKey);
  if (securityId === undefined) return [];
  const quantity = entry.label === 'dividend' ? 0 : entry.quantity;
  const id = findTrade(draft, ctx.used, taken, securityId, (t) => t.depotId === entry.depotId && t.date === entry.date
    && t.quantity === quantity && t.amountCents === entry.amountCents);
  if (id === null) return [];
  taken.add(id);
  return [{ securityId, tradeId: id }];
}

/**
 * Fehlbestände genau einmal, nach allen Dokumenten des Imports. Jeder Fehlbetrag geht an den Vorgang, der ihn
 * braucht; ist es ein Vorgang aus der Datenbank, an die letzte Zeile dieses Wertpapiers in diesem Import.
 */
function assignShortfalls(
  draft: Draft, ctx: EntryContext, entries: PlannedEntry[], idOfKey: (key: string) => number | undefined, touched: ReadonlySet<number>,
): void {
  for (const entry of entries) entry.missing = 0;
  const taken = new Set<number>();
  const owner = new Map<number, PlannedEntry>();
  for (const entry of entries) {
    for (const { tradeId } of ownedTrades(draft, ctx, entry, idOfKey, taken)) owner.set(tradeId, entry);
  }
  const lastOf = new Map<number, PlannedEntry>();
  for (const entry of entries) {
    for (const key of [entry.securityKey, entry.toSecurityKey]) {
      const id = key === null ? undefined : idOfKey(key);
      if (id !== undefined && touched.has(id)) lastOf.set(id, entry);
    }
  }
  for (const securityId of touched) {
    for (const { tradeId, missing } of shortfalls(draft.trades(securityId))) {
      const target = owner.get(tradeId) ?? lastOf.get(securityId);
      if (target) target.missing += missing;
    }
  }
}

/**
 * Prüft einen Import, ohne etwas zu schreiben. Liefert den Plan, den Entwurf für die Übernahme und die Verknüpfungen
 * zu den Vorgängen. Wirft UnresolvedConflictsError, wenn eine neue Depotnummer oder ein Bankkonto ohne Wahl bleibt.
 */
/** Ein Übertrag braucht das andere Depot, außer er wird übersprungen. */
const needsDepot = (entry: DocumentPlan['entries'][number]): boolean =>
  entry.form === 'transfer' && entry.otherDepot === null && entry.choice?.as !== 'skip';

export function evaluateDocuments(db: Db, input: DocumentInput): {
  plan: DocumentPlan; draft: PortfolioDraft; links: { tradeId: number; pick: BookingPick }[]; depotIds: Map<string, number>;
} {
  assertKnownIds(db, input);
  const draft = new PortfolioDraft(db);
  const proposals = proposeDepots(db, input.files, input.statementIbans);

  // Depots: die gewählte Nummer im Entwurf merken. Ein neues Depot braucht eine Wahl.
  const depotIds = new Map<string, number>();
  const depots: DocumentPlan['depots'] = [];
  for (const proposal of proposals.depots) {
    const chosen = input.depots[proposal.key];
    if (chosen === undefined && 'create' in proposal.suggestion) {
      throw new UnresolvedConflictsError(`Für das neue Depot ${proposal.number} fehlt die Wahl.`);
    }
    // Eine bekannte Depotnummer bleibt bei ihrem Depot; die Wahl gilt nur für unbekannte Nummern.
    const choice = proposal.settled ? proposal.suggestion : chosen ?? proposal.suggestion;
    const depotId = draft.depot(choice);
    draft.number({ broker: proposal.broker, number: proposal.number }, depotId);
    depotIds.set(proposal.key, depotId);
    if (!depots.some((depot) => depot.id === depotId)) {
      const name = 'create' in choice
        ? choice.create.name.trim()
        : (db.prepare('SELECT name FROM depots WHERE id = ?').get(depotId) as { name: string } | undefined)?.name ?? '';
      depots.push({ id: depotId, name });
    }
  }

  // Als anderes Depot eines Übertrags steht jedes vorhandene Depot zur Wahl, auch ohne eigenen Beleg im Import.
  for (const depot of db.prepare('SELECT id, name, archived FROM depots ORDER BY id').all() as { id: number; name: string; archived: number }[]) {
    if (depots.some((known) => known.id === depot.id)) continue;
    depots.push({ id: depot.id, name: depot.name, ...(depot.archived === 1 ? { archived: true } : {}) });
  }

  // Bankkonten der Zinsabrechnungen: aus der Datenbank oder der Eingabe. Ohne beides und ohne Auszug gibt es keinen Plan.
  const interestAccounts: Record<string, number> = { ...input.interestAccounts };
  const statementSet = new Set(input.statementIbans.map((iban) => ibanOf(iban)));
  for (const proposal of proposals.interest) {
    if (proposal.bankAccountId !== null && interestAccounts[proposal.iban] === undefined) {
      interestAccounts[proposal.iban] = proposal.bankAccountId;
    }
    if (interestAccounts[proposal.iban] === undefined && !statementSet.has(proposal.iban)) {
      throw new UnresolvedConflictsError(`Für die Zinsabrechnung ${proposal.iban} fehlt das Bankkonto.`);
    }
  }
  const effective: DocumentInput = { ...input, interestAccounts };

  // Wertpapiere und ihre Ids im Entwurf.
  const refs = input.files.flatMap(({ document }) => securityRefsOf(document));
  const securities = assignSecurities(db, refs, input.decisions.securities);
  const securityIds = new Map<string, number>();
  for (const planned of securities) securityIds.set(planned.key, draft.security(planned));
  const securityOf = (ref: SecurityRef): number => {
    const id = securityIds.get(securityKey(ref));
    if (id === undefined) throw new Error(`No security for ${ref.name}`);
    return id;
  };
  const touched = new Set(refs.map((ref) => securityOf(ref)));

  const ctx: EntryContext = {
    draft,
    decisions: input.decisions,
    securityId: securityOf,
    depotId: (ref) => (ref.number === null ? null : depotIds.get(depotKey(ref)) ?? null),
    used: new Set<number>(),
  };

  // Paare, Abrechnungen, Überträge und Umtausche, dann die Umtausch-Beträge, Stornos und Depotauszüge.
  const paired = cancelPairs(input.files, ctx);
  const trades = planTrades(paired.rest, ctx);
  const transfers = planTransfers(paired.rest, ctx);
  const exchanges = planExchanges(paired.rest, ctx);
  settleExchanges(ctx, touched);
  const stornos = planStornos(paired.rest, ctx);
  const entries: PlannedEntry[] = [
    ...paired.entries, ...trades.entries, ...transfers.entries, ...exchanges.entries, ...stornos,
  ];
  const idOfKey = (key: string): number | undefined => securityIds.get(key);
  assignShortfalls(draft, ctx, entries, idOfKey, touched);
  const holdings = planHoldings(paired.rest, ctx);
  const tradePrices = planTradePrices(paired.rest, ctx, input.decisions.tradePrices === true);

  // Zinsen: ihre Zeilen gelten nicht mehr als Buchung oder als Zeile eines Vorgangs.
  const interest = planInterest(db, effective);
  const claimed = rowsClaimedByInterest(interest, input.rows);
  const { rowLinks } = planLinks(db, ctx, entries, { ...effective, rows: input.rows.filter((row) => !claimed.has(row.key)) });

  // Offen: fehlende Wahl, fehlende Stücke, offenes Zieldepot bei Übertrag, Kurse, Stückzahlen und Sätze.
  const open: string[] = [];
  for (const entry of entries) {
    if (entry.choice === null || entry.missing > 0 || needsDepot(entry)) open.push(entry.key);
  }
  for (const item of holdings) {
    for (const price of item.prices) if (price.choice === null) open.push(price.key);
    for (const quantity of item.quantities) if (quantity.choice === null) open.push(quantity.key);
  }
  for (const item of interest) {
    for (const rate of item.rates) if (rate.choice === null) open.push(rate.key);
  }

  const plan: DocumentPlan = {
    securities: withHeldSecurities(draft, securities, holdings),
    depots,
    entries,
    known: trades.known + transfers.known + exchanges.known,
    holdings,
    interest,
    rowLinks,
    open,
    tradePrices,
    counts: {
      trades: entries.filter((entry) => entry.choice !== null && ['new', 'fill', 'remove'].includes(entry.choice.as)).length,
      prices: holdings.reduce((sum, item) => sum + item.prices.filter((price) => price.choice === 'take').length, 0)
        + (input.decisions.tradePrices === true ? tradePrices : 0),
      rates: interest.reduce((sum, item) => sum + item.rates.filter((rate) => rate.choice === 'take').length, 0),
    },
  };

  // Verknüpfungen: der erste Vorgang je gewählter Abrechnung oder neuem Umtausch (der Verkauf von A), mit der Buchung.
  // Jede Zeile reserviert ihre Vorgänge, auch ohne gewählte Buchung, damit gleiche Käufe nicht vertauscht werden.
  const links: { tradeId: number; pick: BookingPick }[] = [];
  const taken = new Set<number>();
  for (const entry of entries) {
    const owned = ownedTrades(draft, ctx, entry, idOfKey, taken);
    const pick = entry.booking?.picked;
    if (!pick) continue;
    // Die Steuerbuchung eines Umtauschs hängt nur am Verkauf von A; ohne ihn gibt es keine Verknüpfung.
    const first = entry.form === 'exchange'
      ? owned.find((o) => o.securityId === idOfKey(entry.securityKey))
      : owned[0];
    if (first) links.push({ tradeId: first.tradeId, pick });
  }

  return { plan, draft, links, depotIds };
}

/** Kurse aus Käufen und Verkäufen für Monate ohne Kurs; je Monat zählt der späteste Handelstag. */
function planTradePrices(files: readonly DocumentFile[], ctx: EntryContext, take: boolean): number {
  const latest = new Map<string, { securityId: number; month: string; micro: number; date: string; broker: Broker }>();
  for (const { document: d } of files) {
    if (d.form !== 'trade' || d.kind === 'dividend' || d.priceMicro === null) continue;
    const securityId = ctx.securityId(d.security);
    const month = d.date.slice(0, 7);
    if (ctx.draft.prices(securityId).some((p) => p.month === month && p.value !== null)) continue;
    const key = `${securityId}|${month}`;
    const known = latest.get(key);
    if (known === undefined || known.date < d.date) {
      latest.set(key, { securityId, month, micro: d.priceMicro, date: d.date, broker: d.depot.broker });
    }
  }
  if (take) {
    for (const price of latest.values()) {
      ctx.draft.setPrice(price.securityId, { month: price.month, micro: price.micro, date: price.date, provider: price.broker });
    }
  }
  return latest.size;
}

/** Plan eines Imports. Schreibt nichts in die Datenbank. */
export function planDocuments(db: Db, input: DocumentInput): DocumentPlan {
  return evaluateDocuments(db, input).plan;
}

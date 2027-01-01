import { lotsOn, shortfalls } from '../portfolio/calc.ts';
import type { Broker, Trade, TradeInput, TradeOrigin } from '../portfolio/types.ts';
import { securityKey } from './assign.ts';
import { absorb, dayGap, exchangeFacts, factsOf, fingerprintOf, sameAccount, sameChoice } from './entries.ts';
import type { EntryChoice, EntryContext, PlannedEntry } from './planTypes.ts';
import type { DocumentFile, SecurityRef, TradeDoc, TransferDoc, TransferPosition } from './types.ts';

const NEW: EntryChoice = { as: 'new' };
const SKIP: EntryChoice = { as: 'skip' };
const KEEP: EntryChoice = { as: 'keep' };

/** Invest der Stücke, die FIFO aus einem Depot genommen werden. unknown: ein Anfangsbestand dieses Depots hat kein Invest. */
interface Invest { costCents: number; unknown: boolean }

/**
 * FIFO-Invest für `quantity` Stück am Tag `date`, ohne den Vorgang `exceptId`. Ein Anfangsbestand ohne Invest gilt als unbekannt.
 * Fehlende Stücke bleiben ohne Invest; die Fehlmenge meldet `shortfalls`.
 */
function investFor(trades: readonly Trade[], depotId: number | null, quantity: number, date: string, exceptId: number | null): Invest {
  const pool = trades.filter((t) => t.id !== exceptId && t.date <= date);
  let rest = quantity;
  let costCents = 0;
  for (const lot of lotsOn(pool, date)) {
    if (rest <= 0) break;
    if (lot.depotId !== depotId || lot.quantity <= 0) continue;
    const take = Math.min(lot.quantity, rest);
    costCents += take === lot.quantity ? lot.costCents : Math.round(lot.costCents * take / lot.quantity);
    rest -= take;
  }
  const unknown = pool.some((t) => t.kind === 'open' && t.amountCents === null && t.depotId === depotId);
  return { costCents, unknown };
}

/** Merkt ein Storno: Abrechnung und Storno-Beleg mit den Fakten der Abrechnung. */
function rememberStorno(ctx: EntryContext, broker: Broker, facts: string, fingerprints: string[]): void {
  for (const fingerprint of fingerprints) ctx.draft.skip({ broker, fingerprint, facts, kind: 'storno' });
}

/** Vor planTrades: entfernt Paare aus Abrechnung und Storno desselben Imports und merkt beide. */
export function cancelPairs(files: readonly DocumentFile[], ctx: EntryContext): { rest: DocumentFile[]; entries: PlannedEntry[] } {
  const dropped = new Set<DocumentFile>();
  const entries: PlannedEntry[] = [];
  for (const storno of files) {
    if (storno.document.form !== 'storno') continue;
    const facts = factsOf(storno.document.trade);
    const mate = files.find((f) => !dropped.has(f) && f.document.form === 'trade' && factsOf(f.document) === facts);
    if (!mate || mate.document.form !== 'trade') continue;
    dropped.add(storno);
    dropped.add(mate);
    const d = mate.document;
    const broker = d.depot.broker;
    const tradeFingerprint = fingerprintOf(d);
    rememberStorno(ctx, broker, facts, [tradeFingerprint, fingerprintOf(storno.document)]);
    entries.push({
      key: tradeFingerprint, form: 'storno', label: 'storno', securityKey: securityKey(d.security), toSecurityKey: null,
      depotId: ctx.depotId(d.depot), otherDepot: null, date: d.date, valueDate: d.valueDate, quantity: d.quantity,
      amountCents: d.amountCents, feeCents: d.feeCents, choice: SKIP, options: [], reason: 'cancelled',
      estimate: null, missing: 0, booking: null,
    });
  }
  return { rest: files.filter((f) => !dropped.has(f)), entries };
}

/**
 * Stornos, die nach ihrer Abrechnung kommen. Trifft ein Vorgang im Depot (Art, Tag, Stück, Betrag), wählt der Nutzer
 * `remove` oder `keep`. Ohne Treffer wird das Storno gemerkt (Grund `no_match`), damit eine spätere Abrechnung entfällt.
 */
export function planStornos(files: readonly DocumentFile[], ctx: EntryContext): PlannedEntry[] {
  const { draft, decisions } = ctx;
  const { memory } = draft;
  const entries: PlannedEntry[] = [];
  for (const { document } of files) {
    if (document.form !== 'storno') continue;
    const fingerprint = fingerprintOf(document);
    const d = document.trade;
    const { broker } = d.depot;
    // Schon bearbeitet, etwa ein gemerktes Storno aus einem früheren Import.
    if (memory.skipped.some((row) => row.broker === broker && row.fingerprint === fingerprint)) continue;

    const securityId = ctx.securityId(d.security);
    const depotId = ctx.depotId(d.depot);
    const options = draft.trades(securityId)
      .filter((t) => !ctx.used.has(t.id) && t.kind === d.kind && t.date === d.date
        && (d.kind === 'dividend' || t.quantity === d.quantity) && t.amountCents === d.amountCents && sameAccount(t.depotId, depotId))
      .map((t) => ({ tradeId: t.id, date: t.date, quantity: t.quantity, amountCents: t.amountCents }));
    const allowed: EntryChoice[] = options.length > 0 ? [...options.map((o): EntryChoice => ({ as: 'remove', tradeId: o.tradeId })), KEEP] : [KEEP];
    const requested = decisions.entries?.[fingerprint]?.choice;
    const choice = requested === undefined ? (options.length > 0 ? null : KEEP)
      : allowed.some((a) => sameChoice(a, requested)) ? requested : null;

    entries.push({
      key: fingerprint, form: 'storno', label: 'storno', securityKey: securityKey(d.security), toSecurityKey: null,
      depotId, otherDepot: null, date: d.date, valueDate: d.valueDate, quantity: d.quantity, amountCents: d.amountCents,
      feeCents: d.feeCents, choice, options, reason: options.length > 0 ? null : 'no_match', estimate: null, missing: 0, booking: null,
    });
    if (choice === null) continue;

    const facts = factsOf(d);
    if (choice.as === 'remove') {
      draft.remove(choice.tradeId);
      rememberStorno(ctx, broker, facts, [fingerprintOf(d), fingerprint]);
    } else if (options.length === 0) {
      rememberStorno(ctx, broker, facts, [fingerprint]);
    } else {
      // Behalten: das Storno ist erledigt und wird nicht erneut angeboten.
      draft.skip({ broker, fingerprint, facts, kind: 'skipped' });
    }
  }
  return entries;
}

/**
 * Umtausche: je Tausch ein Verkauf von A (part 0) und ein Kauf von B (part 1). Der Kauf von B kostet das FIFO-Invest
 * der abgegebenen Stücke, der Verkauf von A das Invest abzüglich der Steuer.
 */
export function planExchanges(files: readonly DocumentFile[], ctx: EntryContext): { entries: PlannedEntry[]; known: number } {
  const { draft, decisions } = ctx;
  const { memory } = draft;
  const exchanges = files
    .flatMap(({ document }) => (document.form === 'exchange' ? [document] : []))
    .map((document) => ({ document, fingerprint: fingerprintOf(document) }))
    .sort((a, b) => a.document.date.localeCompare(b.document.date) || a.fingerprint.localeCompare(b.fingerprint));

  const entries: PlannedEntry[] = [];
  const seen = new Set<string>();
  let known = 0;
  for (const { document: x, fingerprint } of exchanges) {
    const { broker } = x.depot;
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    if (memory.origins.some((row) => row.broker === broker && row.fingerprint === fingerprint)) {
      known++;
      continue;
    }

    const fromId = ctx.securityId(x.from.security);
    const toId = ctx.securityId(x.to.security);
    const depotId = ctx.depotId(x.depot);
    const invest = investFor(draft.trades(fromId), depotId, x.from.quantity, x.date, null);
    const skipped = memory.skipped.find((row) => row.broker === broker && row.fingerprint === fingerprint && row.kind === 'skipped');
    const requested = decisions.entries?.[fingerprint]?.choice;
    const allowed = [NEW, SKIP];
    const fallback = skipped ? SKIP : NEW;
    const choice = requested === undefined ? fallback : allowed.some((a) => sameChoice(a, requested)) ? requested : null;

    const entry: PlannedEntry = {
      key: fingerprint, form: 'exchange', label: 'exchange', securityKey: securityKey(x.from.security),
      toSecurityKey: securityKey(x.to.security), depotId, otherDepot: null, date: x.date, valueDate: x.valueDate,
      quantity: x.from.quantity, amountCents: invest.costCents, feeCents: 0, choice, options: [],
      reason: skipped ? 'skipped' : null, estimate: null, missing: 0, booking: null,
    };
    entries.push(entry);
    if (choice === null) continue;
    if (choice.as === 'skip') {
      draft.skip({ broker, fingerprint, facts: exchangeFacts(x), kind: 'skipped' });
      continue;
    }

    if (skipped) draft.unskip(broker, fingerprint);
    const sellId = draft.add({
      securityId: fromId, depotId, kind: 'sell', date: x.date, quantity: x.from.quantity,
      amountCents: Math.max(0, invest.costCents - x.taxCents), feeCents: 0, priceMicro: null, split: null,
      source: 'statement', estimated: invest.unknown, transactionId: null,
    }, { broker, fingerprint, part: 0, valueDate: x.valueDate });
    const buyId = draft.add({
      securityId: toId, depotId, kind: 'buy', date: x.date, quantity: x.to.quantity,
      amountCents: invest.costCents, feeCents: 0, priceMicro: null, split: null,
      source: 'statement', estimated: invest.unknown, transactionId: null,
    }, { broker, fingerprint, part: 1, valueDate: x.valueDate });
    ctx.used.add(sellId);
    ctx.used.add(buyId);
    entry.missing = shortfalls(draft.trades(fromId)).filter((s) => s.tradeId === sellId).reduce((sum, s) => sum + s.missing, 0);
  }
  return { entries, known };
}

/**
 * Rechnet die Beträge aller Umtausche neu, deren Wertpapier A sich in diesem Import geändert hat. Ein Paar wird nur
 * angepasst, solange der Kauf von B dem FIFO-Invest vor diesem Import entspricht; sonst wurde er von Hand geändert.
 * Die Steuer bleibt als Differenz von Kauf und Verkauf erhalten.
 */
export function settleExchanges(ctx: EntryContext, securityIds: ReadonlySet<number>): void {
  const { draft } = ctx;
  const { memory } = draft;
  for (const sellOrigin of memory.origins.filter((row) => row.part === 0)) {
    const buyOrigin = memory.origins.find((row) => row.part === 1 && row.broker === sellOrigin.broker && row.fingerprint === sellOrigin.fingerprint);
    if (!buyOrigin) continue;
    const sell = draft.get(sellOrigin.tradeId);
    const buy = draft.get(buyOrigin.tradeId);
    if (!sell || !buy || !securityIds.has(sell.securityId)) continue;
    if (sell.source !== 'statement' || buy.source !== 'statement' || sell.amountCents === null || buy.amountCents === null) continue;

    const before = investFor(draft.committedTrades(sell.securityId), sell.depotId, sell.quantity, sell.date, sell.id);
    if (buy.amountCents !== before.costCents) continue;

    const now = investFor(draft.trades(sell.securityId), sell.depotId, sell.quantity, sell.date, sell.id);
    const tax = buy.amountCents - sell.amountCents;
    const { id: _sellId, ...sellInput } = sell;
    const { id: _buyId, ...buyInput } = buy;
    draft.put(buy.id, { ...buyInput, amountCents: now.costCents, estimated: now.unknown });
    draft.put(sell.id, { ...sellInput, amountCents: Math.max(0, now.costCents - tax), estimated: now.unknown });
  }
}

// Übertrag: je Position eine Zeile. Ein Eingang und ein Ausgang gleicher ISIN und Stückzahl gehören zusammen, wenn ihr Abstand
// höchstens TRANSFER_DAYS beträgt.
const TRANSFER_DAYS = 14;

/** Ein Bein eines Übertrags: eine Position, Eingang oder Ausgang. */
interface Leg {
  fingerprint: string; broker: Broker; direction: 'in' | 'out'; security: SecurityRef; securityId: number;
  depotId: number | null; quantity: number; date: string; valueDate: string; isin: string;
}

/** Eine geplante Zeile, das Wertpapier und die Vorgänge, die sie anlegt oder ändert (für Fehlbestände). */
interface Planned { entry: PlannedEntry; securityId: number; ids: number[] }

/** Fingerabdruck einer Position: transfer|<in|out>|<ref oder Depotnummer oder Platzhalter>|ISIN|Stück|Tag. Unabhängig von der Lage der Datei im Import. */
export function transferFingerprint(document: TransferDoc, position: TransferPosition): string {
  const isin = (position.security.isin ?? '').trim().toUpperCase();
  const number = document.ref?.trim() || document.depot.number || '-';
  return ['transfer', document.direction, number, isin, position.quantity, position.date].join('|');
}

const legFacts = (leg: Leg): string => [leg.isin, leg.quantity, leg.date].join('|');
const originOf = (leg: Leg, part: number): TradeOrigin => ({ broker: leg.broker, fingerprint: leg.fingerprint, part, valueDate: leg.valueDate });

/** Übertrag: Quelle `depotId`, Ziel `toDepotId` (null: fremdes Depot). Beträge gibt ein Übertrag nicht an. */
const movement = (securityId: number, depotId: number, toDepotId: number | null, date: string, quantity: number): TradeInput => ({
  securityId, depotId, toDepotId, kind: 'transfer', date, quantity, amountCents: null, feeCents: 0, priceMicro: null, split: null,
  source: 'statement', estimated: false, transactionId: null,
});

/** Anfangsbestand aus einem Eingang aus fremdem Depot; das Invest ist null, wenn es nicht bekannt ist. */
const openingOf = (securityId: number, depotId: number, date: string, quantity: number, amountCents: number | null): TradeInput => ({
  securityId, depotId, kind: 'open', date, quantity, amountCents, feeCents: 0, priceMicro: null, split: null,
  source: 'statement', estimated: false, transactionId: null,
});

const entryOf = (leg: Leg, patch: Partial<PlannedEntry>): PlannedEntry => ({
  key: leg.fingerprint, form: 'transfer', label: leg.direction, securityKey: securityKey(leg.security), toSecurityKey: null,
  depotId: leg.depotId, otherDepot: null, date: leg.date, valueDate: leg.valueDate, quantity: leg.quantity, amountCents: null,
  feeCents: 0, choice: null, options: [], reason: null, estimate: null, missing: 0, booking: null, ...patch,
});

const skipLeg = (ctx: EntryContext, leg: Leg): void => {
  ctx.draft.skip({ broker: leg.broker, fingerprint: leg.fingerprint, facts: legFacts(leg), kind: 'skipped' });
};

/**
 * Gegenstücke aus einem früheren Import: ein Ausgang ohne Ziel für einen Eingang, ein Anfangsbestand aus einem Eingang
 * für einen Ausgang. Gleiche Stückzahl, höchstens TRANSFER_DAYS Abstand.
 */
function counterparts(ctx: EntryContext, leg: Leg): Trade[] {
  const wanted = leg.direction === 'in' ? 'out' : 'in';
  const { memory } = ctx.draft;
  return ctx.draft.trades(leg.securityId).filter((t) => {
    if (ctx.used.has(t.id) || t.depotId === null || t.quantity !== leg.quantity || dayGap(t.date, leg.date) > TRANSFER_DAYS) return false;
    const shaped = leg.direction === 'in' ? t.kind === 'transfer' && (t.toDepotId ?? null) === null : t.kind === 'open';
    return shaped && memory.origins.some((row) => row.tradeId === t.id && row.fingerprint.startsWith(`transfer|${wanted}|`));
  });
}

/** Entfernt ein früheres Gegenstück und merkt sein Dokument, damit es nicht erneut angeboten wird. */
function dropCounterpart(ctx: EntryContext, trade: Trade): void {
  const row = ctx.draft.memory.origins.find((r) => r.tradeId === trade.id);
  ctx.draft.remove(trade.id);
  if (row) ctx.draft.skip({ broker: row.broker, fingerprint: row.fingerprint, facts: null, kind: 'skipped' });
}

/** Ein Eingang hat nur dann ein vorausgewähltes anderes Depot, wenn genau ein Depot am Tag genug Stücke hat. */
function preselectDepot(ctx: EntryContext, leg: Leg): number | undefined {
  const trades = ctx.draft.trades(leg.securityId);
  const lots = lotsOn(trades, leg.date);
  const depots = [...new Set(trades.map((t) => t.depotId))].filter((d): d is number => d !== null && d !== leg.depotId);
  const enough = depots.filter((d) => lots.filter((l) => l.depotId === d).reduce((sum, l) => sum + l.quantity, 0) >= leg.quantity);
  return enough.length === 1 ? enough[0] : undefined;
}

/** Anfangsbestand (Excel oder manuell) am Tag oder nach `date` im Depot. Regel 5. */
function openingAfter(ctx: EntryContext, securityId: number, date: string, depotId: number | null): boolean {
  return ctx.draft.trades(securityId).some((t) => t.kind === 'open' && (t.source === 'excel' || t.source === 'manual')
    && t.date >= date && sameAccount(t.depotId, depotId));
}

/**
 * Übertrag aus einem früheren Import, dessen anderes Bein dieses Bein ist: gleiche ISIN und Stückzahl, höchstens
 * TRANSFER_DAYS Abstand. Der Ausgang findet ihn im Quelldepot, der Eingang im Zieldepot.
 */
function linkedTransfer(ctx: EntryContext, leg: Leg): Trade | undefined {
  const { memory } = ctx.draft;
  const wanted = leg.direction === 'in' ? 'out' : 'in';
  return ctx.draft.trades(leg.securityId).find((t) => {
    if (ctx.used.has(t.id) || t.kind !== 'transfer' || t.quantity !== leg.quantity || dayGap(t.date, leg.date) > TRANSFER_DAYS) return false;
    const depotMatches = leg.direction === 'in' ? (t.toDepotId ?? null) === leg.depotId : t.depotId === leg.depotId;
    return depotMatches && memory.origins.some((row) => row.tradeId === t.id && row.fingerprint.startsWith(`transfer|${wanted}|`));
  });
}

/** Ein einzelnes Bein: Gegenstück im selben Depot, Gegenstück aus früherem Import, sonst anderes Depot oder fremd. */
function single(ctx: EntryContext, leg: Leg): Planned {
  const { draft, decisions } = ctx;
  const plan = (entry: PlannedEntry, ids: number[] = []): Planned => ({ entry, securityId: leg.securityId, ids });
  const { depotId, securityId } = leg;
  if (depotId === null) return plan(entryOf(leg, {}));

  // Übertrag steht schon, der andere Beleg kam früher: die Herkunft kommt dazu, ohne neuen Vorgang.
  const linked = linkedTransfer(ctx, leg);
  if (linked) {
    ctx.used.add(linked.id);
    draft.originate(linked.id, originOf(leg, leg.direction === 'in' ? 1 : 0));
    const other = leg.direction === 'in' ? linked.depotId : (linked.toDepotId ?? null);
    return plan(entryOf(leg, { choice: { as: 'fill', tradeId: linked.id }, otherDepot: other, depotFixed: true }), [linked.id]);
  }

  // Regel 3: Gegenstück im selben Depot. Es entfällt, beide Belege sind erledigt, ohne Vorgang.
  const same = counterparts(ctx, leg).find((c) => c.depotId === depotId);
  if (same) {
    dropCounterpart(ctx, same);
    skipLeg(ctx, leg);
    return plan(entryOf(leg, { choice: SKIP, reason: 'same_depot', otherDepot: depotId, depotFixed: true }));
  }

  // Regel 2: Gegenstück aus einem früheren Import; Vorgabe ist das Ausfüllen, bei mehreren offen.
  const requested = decisions.entries?.[leg.fingerprint];
  const cands = counterparts(ctx, leg);
  const fills: EntryChoice[] = cands.map((c) => ({ as: 'fill', tradeId: c.id }));
  // Regel 4: anderes Depot. Beim Ausgang bleibt es offen, beim Eingang nur bei genau einem Depot mit genug Stücken.
  const preselect = leg.direction === 'in' ? preselectDepot(ctx, leg) : undefined;
  const other = requested?.otherDepot ?? preselect;
  // Regel 5: Anfangsbestand am Tag oder danach, Vorgabe überspringen.
  const beforeOpening = openingAfter(ctx, securityId, leg.date, depotId);

  let fallback: EntryChoice | null;
  let reason: PlannedEntry['reason'] = null;
  if (fills.length > 0) {
    fallback = fills.length === 1 ? (fills[0] ?? null) : null;
    reason = fills.length > 1 ? 'manual' : null;
  } else if (beforeOpening) {
    fallback = SKIP;
    reason = 'before_opening';
  } else {
    fallback = other === undefined ? null : NEW;
  }
  const allowed: EntryChoice[] = [...fills, NEW, SKIP];
  const wanted = requested?.choice;
  const picked: EntryChoice | null = wanted === undefined ? fallback : allowed.some((a) => sameChoice(a, wanted)) ? wanted : null;
  const options = cands.map((c) => ({ tradeId: c.id, date: c.date, quantity: c.quantity, amountCents: c.amountCents }));
  const patch: Partial<PlannedEntry> = { reason, options, otherDepot: other ?? null };
  // Neu ohne anderes Depot ist noch offen.
  if (picked === null || (picked.as === 'new' && other === undefined)) return plan(entryOf(leg, { ...patch, choice: null }));
  if (picked.as === 'skip') {
    skipLeg(ctx, leg);
    return plan(entryOf(leg, { ...patch, choice: picked }));
  }

  if (picked.as === 'fill') {
    const c = cands.find((x) => x.id === picked.tradeId);
    if (!c) return plan(entryOf(leg, { ...patch, choice: null }));
    ctx.used.add(c.id);
    if (leg.direction === 'in') {
      // Der Ausgang bekommt das Ziel; die Herkunft des Eingangs kommt dazu. Das Depot des Eingangs bekommt die Stücke.
      const { id: _id, ...input } = c;
      draft.put(c.id, { ...input, toDepotId: depotId });
      draft.originate(c.id, originOf(leg, 1));
      const estimate = absorb(ctx, { securityId, depotId, date: leg.date, signed: leg.quantity, costCents: null });
      return plan(entryOf(leg, { ...patch, choice: picked, otherDepot: c.depotId, depotFixed: true, estimate }), [c.id]);
    }
    // Der Anfangsbestand aus dem Eingang wird durch den Übertrag ersetzt; die Herkunft des Eingangs wandert mit.
    const row = ctx.draft.memory.origins.find((r) => r.tradeId === c.id && r.fingerprint.startsWith('transfer|in|'));
    if (!row) return plan(entryOf(leg, { ...patch, choice: null }));
    draft.remove(c.id);
    const id = draft.add(movement(securityId, depotId, c.depotId, c.date, leg.quantity), originOf(leg, 0));
    draft.originate(id, { broker: row.broker, fingerprint: row.fingerprint, part: 1, valueDate: row.valueDate });
    ctx.used.add(id);
    const estimate = absorb(ctx, { securityId, depotId, date: leg.date, signed: -leg.quantity, costCents: null });
    return plan(entryOf(leg, { ...patch, choice: picked, otherDepot: c.depotId, depotFixed: true, estimate }), [id, c.id]);
  }

  // Neu: der Vorgang nach dem gewählten anderen Depot.
  const target = other as number | 'foreign';
  if (target === depotId) return plan(entryOf(leg, { ...patch, choice: null }));
  if (leg.direction === 'in') {
    if (target === 'foreign') {
      // Eingang aus fremdem Depot: Anfangsbestand mit dem Invest, nicht geschätzt.
      const invest = requested?.investCents ?? null;
      const id = draft.add(openingOf(securityId, depotId, leg.date, leg.quantity, invest), originOf(leg, 0));
      ctx.used.add(id);
      const estimate = absorb(ctx, { securityId, depotId, date: leg.date, signed: leg.quantity, costCents: invest });
      return plan(entryOf(leg, { ...patch, choice: picked, estimate }), [id]);
    }
    const id = draft.add(movement(securityId, target, depotId, leg.date, leg.quantity), originOf(leg, 1));
    ctx.used.add(id);
    const from = absorb(ctx, { securityId, depotId: target, date: leg.date, signed: -leg.quantity, costCents: null });
    const to = absorb(ctx, { securityId, depotId, date: leg.date, signed: leg.quantity, costCents: null });
    return plan(entryOf(leg, { ...patch, choice: picked, estimate: from ?? to }), [id]);
  }
  if (target === 'foreign') {
    const id = draft.add(movement(securityId, depotId, null, leg.date, leg.quantity), originOf(leg, 0));
    ctx.used.add(id);
    const estimate = absorb(ctx, { securityId, depotId, date: leg.date, signed: -leg.quantity, costCents: null });
    return plan(entryOf(leg, { ...patch, choice: picked, estimate }), [id]);
  }
  const id = draft.add(movement(securityId, depotId, target, leg.date, leg.quantity), originOf(leg, 0));
  ctx.used.add(id);
  const from = absorb(ctx, { securityId, depotId, date: leg.date, signed: -leg.quantity, costCents: null });
  const to = absorb(ctx, { securityId, depotId: target, date: leg.date, signed: leg.quantity, costCents: null });
  return plan(entryOf(leg, { ...patch, choice: picked, estimate: from ?? to }), [id]);
}

/** Ein Paar im Import: Zeile am Eingang. Gleiches Depot: kein Vorgang. Sonst ein Übertrag vom Ausgangs- ins Eingangsdepot. */
function pair(ctx: EntryContext, incoming: Leg, outgoing: Leg): Planned {
  const { draft, decisions } = ctx;
  const plan = (entry: PlannedEntry, ids: number[] = []): Planned => ({ entry, securityId: incoming.securityId, ids });
  const depotIn = incoming.depotId;
  const depotOut = outgoing.depotId;
  if (depotIn === null || depotOut === null) return plan(entryOf(incoming, {}));

  // Regel 3 für Paare: gleiches Depot. Ein früheres Gegenstück in diesem Depot entfällt.
  if (depotIn === depotOut) {
    const earlier = counterparts(ctx, incoming).find((c) => c.depotId === depotIn);
    if (earlier) dropCounterpart(ctx, earlier);
    skipLeg(ctx, incoming);
    skipLeg(ctx, outgoing);
    return plan(entryOf(incoming, { choice: SKIP, reason: 'same_depot', otherDepot: depotOut, depotFixed: true }));
  }

  // Regel 5 wie bei einzelnen Belegen: Anfangsbestand am Tag des Paars oder danach in einem der beiden Depots.
  const beforeOpening = openingAfter(ctx, incoming.securityId, incoming.date, depotIn) || openingAfter(ctx, incoming.securityId, incoming.date, depotOut);
  const requested = decisions.entries?.[incoming.fingerprint]?.choice;
  const fallback: EntryChoice = beforeOpening ? SKIP : NEW;
  const choice: EntryChoice | null = requested === undefined ? fallback : [NEW, SKIP].some((a) => sameChoice(a, requested)) ? requested : null;
  const patch: Partial<PlannedEntry> = { otherDepot: depotOut, depotFixed: true, reason: beforeOpening ? 'before_opening' : null };
  if (choice === null) return plan(entryOf(incoming, patch));
  if (choice.as === 'skip') {
    skipLeg(ctx, incoming);
    skipLeg(ctx, outgoing);
    return plan(entryOf(incoming, { ...patch, choice }));
  }

  const id = draft.add(movement(incoming.securityId, depotOut, depotIn, incoming.date, incoming.quantity), originOf(outgoing, 0));
  draft.originate(id, originOf(incoming, 1));
  ctx.used.add(id);
  const from = absorb(ctx, { securityId: incoming.securityId, depotId: depotOut, date: incoming.date, signed: -incoming.quantity, costCents: null });
  const to = absorb(ctx, { securityId: incoming.securityId, depotId: depotIn, date: incoming.date, signed: incoming.quantity, costCents: null });
  return plan(entryOf(incoming, { ...patch, choice, estimate: from ?? to }), [id]);
}

/**
 * Übertrag: Eingang und Ausgang desselben Imports werden zu einer Zeile; sonst Vorgaben aus früheren Importen,
 * ein anderes Depot oder fremd. Liefert die Zeilen und die Zahl der schon importierten Positionen.
 */
export function planTransfers(files: readonly DocumentFile[], ctx: EntryContext): { entries: PlannedEntry[]; known: number } {
  const { draft } = ctx;
  const { memory } = draft;
  const legs: Leg[] = [];
  files.forEach(({ document }) => {
    if (document.form !== 'transfer') return;
    for (const position of document.positions) {
      legs.push({
        fingerprint: transferFingerprint(document, position), broker: document.depot.broker, direction: document.direction,
        security: position.security, securityId: ctx.securityId(position.security), depotId: ctx.depotId(document.depot),
        quantity: position.quantity, date: position.date, valueDate: position.valueDate,
        isin: (position.security.isin ?? '').trim().toUpperCase(),
      });
    }
  });
  legs.sort((a, b) => a.date.localeCompare(b.date) || a.fingerprint.localeCompare(b.fingerprint));

  let known = 0;
  const seen = new Set<string>();
  const open: Leg[] = [];
  for (const leg of legs) {
    const stamp = `${leg.broker}|${leg.fingerprint}`;
    const done = seen.has(stamp)
      || memory.origins.some((row) => row.broker === leg.broker && row.fingerprint === leg.fingerprint)
      || memory.skipped.some((row) => row.broker === leg.broker && row.fingerprint === leg.fingerprint);
    seen.add(stamp);
    if (done) known++;
    else open.push(leg);
  }

  // Regel 1: Eingang und Ausgang gleicher ISIN, Stückzahl und höchstens TRANSFER_DAYS Abstand gehören zusammen.
  const partner = new Map<Leg, Leg>();
  for (const incoming of open) {
    if (incoming.direction !== 'in' || incoming.depotId === null) continue;
    const outgoing = open.find((o) => o.direction === 'out' && o.depotId !== null && !partner.has(o)
      && o.securityId === incoming.securityId && o.quantity === incoming.quantity && dayGap(o.date, incoming.date) <= TRANSFER_DAYS);
    if (outgoing) {
      partner.set(incoming, outgoing);
      partner.set(outgoing, incoming);
    }
  }

  const planned: Planned[] = [];
  const handled = new Set<Leg>();
  for (const leg of open) {
    if (handled.has(leg)) continue;
    handled.add(leg);
    const other = partner.get(leg);
    if (other) {
      handled.add(other);
      planned.push(leg.direction === 'in' ? pair(ctx, leg, other) : pair(ctx, other, leg));
    } else {
      planned.push(single(ctx, leg));
    }
  }

  // Fehlbestände wie bei den Abrechnungen: dem Vorgang zugeordnet, den die Zeile anlegt oder ändert.
  const shortOf = new Map<number, number>();
  for (const securityId of new Set(planned.map((p) => p.securityId))) {
    for (const s of shortfalls(draft.trades(securityId))) shortOf.set(s.tradeId, s.missing);
  }
  for (const p of planned) p.entry.missing = p.ids.reduce((sum, id) => sum + (shortOf.get(id) ?? 0), 0);
  return { entries: planned.map((p) => p.entry), known };
}

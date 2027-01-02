import { UnresolvedConflictsError } from '../errors.ts';
import { shortfalls } from '../portfolio/calc.ts';
import { type Trade, type TradeInput, type TradeKind, type TradeOrigin, UNITS_PER_SHARE } from '../portfolio/types.ts';
import { securityKey } from './assign.ts';
import type { PortfolioDraft } from './draft.ts';
import type { EntryChoice, EntryContext, EntryDecision, EntryReason, PlannedEntry } from './planTypes.ts';
import type { DocumentFile, ExchangeDoc, StornoDoc, TradeDoc } from './types.ts';

const MAX_DAYS_APART = 5;
const DAY_MS = 86_400_000;

const refOf = (ref: string | null): string | null => ref?.trim() || null;
const isinOf = (isin: string | null): string => isin?.trim().toUpperCase() ?? '';

/** Vergleichsfakten eines Kaufs, Verkaufs oder einer Dividende. Ohne Referenz entscheiden sie über Gleichheit. */
export function factsOf(t: TradeDoc): string {
  return [isinOf(t.security.isin), t.kind, t.date, t.quantity, t.amountCents].join('|');
}

export const exchangeFacts = (x: ExchangeDoc): string =>
  [isinOf(x.from.security.isin), isinOf(x.to.security.isin), x.date, x.from.quantity, x.to.quantity].join('|');

/** Schlüssel eines Belegs: die Referenz, ohne Referenz die Fakten. Die Art steht vorn, damit Belegarten sich nicht treffen. */
export function fingerprintOf(document: TradeDoc | StornoDoc | ExchangeDoc): string {
  switch (document.form) {
    case 'trade': return `trade|${refOf(document.ref) ?? factsOf(document)}`;
    case 'storno': return `storno|${refOf(document.ref) ?? factsOf(document.trade)}`;
    case 'exchange': return `exchange|${refOf(document.ref) ?? exchangeFacts(document)}`;
  }
}

/** Tage zwischen zwei ISO-Daten. */
export const dayGap = (a: string, b: string): number => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS;

/** Depot gleich oder leer: ein fehlendes Depot passt zu jedem. */
export const sameAccount = (a: number | null, b: number | null): boolean => a === null || b === null || a === b;

export const sameChoice = (a: EntryChoice, b: EntryChoice): boolean =>
  a.as === b.as && (!('tradeId' in a) || !('tradeId' in b) || a.tradeId === b.tradeId);

const NEW: EntryChoice = { as: 'new' };
const SKIP: EntryChoice = { as: 'skip' };

interface Verdict {
  fallback: EntryChoice | null;     // Vorgabe ohne Entscheidung; null = offen
  reason: EntryReason | null;
  options: PlannedEntry['options'];
  allowed: EntryChoice[];           // Wahlen, die für diese Zeile gültig sind
}

/**
 * Die Regeln je Abrechnung in Reihenfolge; die erste passende gilt. Ein Treffer bei einer Regel setzt Vorgabe und Grund.
 * `held` sind die Vorgänge des Wertpapiers im Entwurf.
 */
function judge(d: TradeDoc, fingerprint: string, depotId: number | null, held: readonly Trade[], ctx: EntryContext): Verdict {
  const { memory } = ctx.draft;
  const isTrade = d.kind !== 'dividend';
  const facts = factsOf(d);

  // Regel 2: gemerkt als übersprungen oder als Storno.
  const skipped = memory.skipped.find((row) => row.broker === d.depot.broker && row.fingerprint === fingerprint);
  if (skipped?.kind === 'skipped') return { fallback: SKIP, reason: 'skipped', options: [], allowed: [NEW, SKIP] };
  if (memory.skipped.some((row) => row.kind === 'storno' && row.facts === facts)) {
    return { fallback: SKIP, reason: 'stornoed', options: [], allowed: [NEW, SKIP] };
  }

  // Regel 3: Kauf oder Verkauf, der eine Schätzung ausgleicht.
  const estimated = isTrade && held.some((t) => t.estimated && sameAccount(t.depotId, depotId) && (
    (t.source === 'excel' && t.kind === d.kind && t.date.slice(0, 7) === d.date.slice(0, 7))
    || (t.source === 'statement' && t.date >= d.date)));
  if (estimated) return { fallback: NEW, reason: 'estimated', options: [], allowed: [NEW, SKIP] };

  // Regel 4: vorhandener Vorgang ohne Herkunft, den dieser Beleg bestätigt.
  const matches = held.filter((t) => !t.estimated && !ctx.used.has(t.id)
    && !memory.origins.some((row) => row.tradeId === t.id)
    && t.kind === d.kind && (!isTrade || t.quantity === d.quantity)
    && sameAccount(t.depotId, depotId) && dayGap(t.date, d.date) <= MAX_DAYS_APART);
  if (matches.length > 0) {
    const options = matches.map((t) => ({ tradeId: t.id, date: t.date, quantity: t.quantity, amountCents: t.amountCents }));
    const fills = matches.map((t): EntryChoice => ({ as: 'fill', tradeId: t.id }));
    return { fallback: fills.length === 1 ? (fills[0] ?? null) : null, reason: 'manual', options, allowed: [...fills, NEW, SKIP] };
  }

  // Regel 5: Kauf oder Verkauf vor oder am Tag eines Anfangsbestands.
  const opening = isTrade && held.some((t) => t.kind === 'open' && (t.source === 'excel' || t.source === 'manual')
    && t.date >= d.date && sameAccount(t.depotId, depotId));
  if (opening) return { fallback: SKIP, reason: 'before_opening', options: [], allowed: [NEW, SKIP] };

  // Regel 6: sonst neu.
  return { fallback: NEW, reason: null, options: [], allowed: [NEW, SKIP] };
}

/** Vorzeichenbehafteter Bestand eines Vorgangs: Anfangsbestand und Kauf positiv, Verkauf negativ. */
const signedOf = (t: Trade): number => (t.kind === 'sell' ? -t.quantity : t.quantity);

/** Schreibt einen geschätzten Vorgang neu oder entfernt ihn bei Stückzahl null. */
function replaceEstimate(draft: PortfolioDraft, t: Trade, next: { kind: TradeKind; quantity: number; date: string; amountCents: number | null }): void {
  if (next.quantity === 0) {
    draft.remove(t.id);
    return;
  }
  const { id: _id, ...input } = t;
  draft.put(t.id, { ...input, ...next });
}

type Move = { securityId: number; depotId: number | null; date: string; signed: number; costCents: number | null };

/** Die Schätzung, die ohne Wahl verrechnet wird: Excel im selben Monat, sonst der früheste Auszug-Vorgang ab dem Tag. */
export function autoEstimate(held: readonly Trade[], move: Move): Trade | undefined {
  const direction: TradeKind = move.signed > 0 ? 'buy' : 'sell';
  return held.find((t) => t.estimated && t.source === 'excel' && t.kind === direction
    && t.date.slice(0, 7) === move.date.slice(0, 7) && sameAccount(t.depotId, move.depotId))
    ?? held.find((t) => t.estimated && t.source === 'statement'
      && (t.kind === 'open' || t.kind === 'buy' || t.kind === 'sell')
      && t.date >= move.date && (move.depotId === null || t.depotId === move.depotId));
}

/** Wählbare Schätzungen: gleiche Richtung, bei Käufen auch der Anfangsbestand, dazu immer die automatische. */
function estimatesFor(held: readonly Trade[], move: Move): Trade[] {
  const auto = autoEstimate(held, move);
  return held.filter((t) => t === auto || (t.estimated && sameAccount(t.depotId, move.depotId)
    && (t.kind === (move.signed > 0 ? 'buy' : 'sell') || (move.signed > 0 && t.kind === 'open'))));
}

/**
 * Gleicht einen geschätzten Bestand nach einem Vorgang aus. signed: + Eingang, − Abgang.
 * Excel-Schätzung: Stück sinkt, der Betrag anteilig. Depotauszug-Schätzung: der Bestand sinkt um signed, ein Verkauf
 * der ihn vergrößert, rückt den Tag vor; ein Anfangsbestand verliert sein Invest bei einem Kauf.
 * `target` ist die gewählte Schätzung (Vorgangs-Id); null: keine; ohne Angabe die automatische.
 */
export function absorb(ctx: EntryContext, move: Move, target?: number | null): PlannedEntry['estimate'] {
  const { draft } = ctx;
  const held = draft.trades(move.securityId);
  if (target === null) return null;
  const chosen = target === undefined ? autoEstimate(held, move) : held.find((t) => t.id === target);
  if (!chosen) return null;

  if (chosen.source === 'excel') {
    const excel = chosen;
    const from = excel.quantity;
    const to = Math.max(0, from - Math.abs(move.signed));
    const amountCents = excel.amountCents === null || from === 0 ? excel.amountCents : Math.round(excel.amountCents * to / from);
    replaceEstimate(draft, excel, { kind: excel.kind, quantity: to, date: excel.date, amountCents });
    return { from, to };
  }

  // Depotauszug: der früheste geschätzte Vorgang ab dem Tag des Vorgangs, gleiches Depot. Ist das Depot des Vorgangs unbekannt,
  // darf er auch eine Schätzung mit Depot ausgleichen; eine Schätzung ohne Depot bleibt bei bekanntem Depot unberührt.
  const statement = chosen;

  const before = signedOf(statement);
  const after = before - move.signed;
  const size = Math.abs(after);
  const from = Math.abs(before);
  const kind: TradeKind = after > 0 ? (statement.kind === 'sell' ? 'buy' : statement.kind) : 'sell';
  const grows = size > from;
  const date = move.signed < 0 && grows && move.date < statement.date ? move.date : statement.date;
  const ratio = size / from;

  let amountCents: number | null;
  if (statement.kind === 'open' && after > 0) {
    // Invest des Anfangsbestands: ein Kauf mindert es bis null, ein Verkauf wächst im Verhältnis der Stückzahl.
    if (statement.amountCents === null) amountCents = null;
    else if (move.signed > 0) amountCents = Math.max(0, statement.amountCents - (move.costCents ?? 0));
    else amountCents = Math.round(statement.amountCents * ratio);
  } else if (statement.priceMicro !== null) {
    // Stück mal Kurs; Kurs in Mikro je Euro, Stück in Einheiten.
    amountCents = Math.round(size / UNITS_PER_SHARE * statement.priceMicro / 10_000);
  } else {
    amountCents = statement.amountCents === null ? null : Math.round(statement.amountCents * ratio);
  }

  replaceEstimate(draft, statement, { kind, quantity: size, date, amountCents });
  // Kippt die Richtung, ist von der Schätzung nichts übrig; der Rest ist die Gegenbuchung.
  return { from, to: Math.sign(after) === -Math.sign(before) ? 0 : size };
}

/**
 * Spielt Abrechnungen nach Datum durch. Liefert Zeilen und die Zahl der schon importierten.
 * Übernommene Vorgänge gehen direkt in den Entwurf des Kontexts; `ctx.used` merkt die zugeordneten Vorgänge.
 */
export function planTrades(files: readonly DocumentFile[], ctx: EntryContext): { entries: PlannedEntry[]; known: number } {
  const { draft, decisions } = ctx;
  const { memory } = draft;
  const documents = files
    .flatMap(({ document }) => (document.form === 'trade' ? [document] : []))
    .map((document) => ({ document, fingerprint: fingerprintOf(document) }))
    .sort((a, b) => a.document.date.localeCompare(b.document.date) || a.fingerprint.localeCompare(b.fingerprint));

  const entries: PlannedEntry[] = [];
  const seen = new Set<string>();
  const lastOfSecurity = new Map<number, PlannedEntry>();
  const rowOfTrade = new Map<number, PlannedEntry>();   // neu angelegte Vorgänge dieses Imports
  let known = 0;

  for (const { document: d, fingerprint } of documents) {
    const { broker } = d.depot;
    // Regel 1: schon übernommen oder schon in diesem Import.
    const stamp = `${broker}|${fingerprint}`;
    const duplicate = seen.has(stamp) || memory.origins.some((row) => row.broker === broker && row.fingerprint === fingerprint);
    seen.add(stamp);
    if (duplicate) {
      known++;
      continue;
    }

    const securityId = ctx.securityId(d.security);
    const depotId = ctx.depotId(d.depot);
    const held = draft.trades(securityId);
    const verdict = judge(d, fingerprint, depotId, held, ctx);

    // Die Entscheidung gewinnt, wenn sie für diese Zeile gültig ist; sonst bleibt sie offen.
    const requested: EntryDecision['choice'] = decisions.entries?.[fingerprint]?.choice;
    const choice = requested === undefined ? verdict.fallback
      : verdict.allowed.some((allowed) => sameChoice(allowed, requested)) ? requested : null;

    const entry: PlannedEntry = {
      key: fingerprint, form: 'trade', label: d.label, securityKey: securityKey(d.security), toSecurityKey: null,
      depotId, otherDepot: null, date: d.date, valueDate: d.valueDate, quantity: d.quantity, amountCents: d.amountCents,
      feeCents: d.feeCents, choice, options: verdict.options, reason: verdict.reason, estimate: null, missing: 0, booking: null,
    };
    entries.push(entry);
    lastOfSecurity.set(securityId, entry);

    const origin: TradeOrigin = { broker, fingerprint, part: 0, valueDate: d.valueDate };
    if (choice === null) continue;
    if (choice.as === 'skip') {
      draft.skip({ broker, fingerprint, facts: factsOf(d), kind: 'skipped' });
    } else if (choice.as === 'fill') {
      // Übernimmt Betrag, Datum, Gebühr und Kurs; Depot nur, wenn es fehlt; die Verknüpfung bleibt.
      const existing = held.find((t) => t.id === choice.tradeId);
      if (!existing) throw new UnresolvedConflictsError('Der Vorgang zum Übernehmen fehlt im Import.');
      const { id: _id, ...input } = existing;
      draft.put(existing.id, {
        ...input, date: d.date, amountCents: d.amountCents, feeCents: d.feeCents, priceMicro: d.priceMicro,
        // Eine Dividende hat keine Stückzahl; der Vorgang trägt null.
        quantity: d.kind === 'dividend' ? 0 : existing.quantity,
        source: 'statement', estimated: false, depotId: existing.depotId ?? depotId,
      });
      draft.originate(existing.id, origin);
      ctx.used.add(existing.id);
    } else {
      // Ein neuer Vorgang nach früherem Überspringen entfernt den Merker. Dividenden haben Stückzahl 0.
      if (memory.skipped.some((row) => row.broker === broker && row.fingerprint === fingerprint && row.kind === 'skipped')) {
        draft.unskip(broker, fingerprint);
      }
      const input: TradeInput = {
        securityId, depotId, kind: d.kind, date: d.date, quantity: d.kind === 'dividend' ? 0 : d.quantity,
        amountCents: d.amountCents, feeCents: d.feeCents, priceMicro: d.priceMicro, split: null,
        source: 'statement', estimated: false, transactionId: null,
      };
      const id = draft.add(input, origin);
      ctx.used.add(id);
      rowOfTrade.set(id, entry);
      if (d.kind !== 'dividend') {
        const move: Move = {
          securityId, depotId, date: d.date, signed: d.kind === 'buy' ? d.quantity : -d.quantity,
          costCents: d.kind === 'buy' ? d.amountCents : null,
        };
        const now = draft.trades(securityId).filter((t) => t.id !== id);
        const options = estimatesFor(now, move);
        const wanted = decisions.entries?.[fingerprint]?.estimate;
        // Eine Wahl, die es nicht mehr gibt, fällt auf die Vorauswahl zurück.
        const target = wanted === null ? null : (options.find((t) => t.id === wanted)?.id ?? autoEstimate(now, move)?.id ?? null);
        entry.estimates = options.map((t) => ({ tradeId: t.id, date: t.date, quantity: t.quantity }));
        entry.estimateId = target;
        entry.estimate = absorb(ctx, move, target);
        if (entry.estimate !== null && entry.reason === null) entry.reason = 'estimated';
      }
    }
  }

  // Fehlbestände: dem Vorgang zugeordnet, wenn er neu in diesem Import ist, sonst der letzten Zeile des Wertpapiers.
  for (const [securityId, last] of lastOfSecurity) {
    for (const { tradeId, missing } of shortfalls(draft.trades(securityId))) {
      const target = rowOfTrade.get(tradeId) ?? last;
      target.missing += missing;
    }
  }
  return { entries, known };
}

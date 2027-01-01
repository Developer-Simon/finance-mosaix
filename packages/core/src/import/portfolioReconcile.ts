import { OversoldError } from '../errors';
import { assertCovered, holdingAt, isExit, netQuantity, priceAt, quantityBefore, valueOf } from '../portfolio/calc';
import type { ExcelMark, MonthPrice, SecurityData, Trade, TradeInput } from '../portfolio/types';
import { uniqueMatches } from '../statements/match';
import type { ParsedPosition } from './types';

/** Buchung im Buch (Id) oder Buchung, die dieser Import anlegt (Schlüssel der Zeile im Abgleich). */
export type BookingRef = number | `row:${string}`;
export interface EvidenceBooking { ref: BookingRef; date: string; text: string; cents: number }
export type PortfolioAction = 'estimate' | 'gift' | 'leave' | 'reset' | 'keep' | 'take_excel' | 'keep_app' | `booking:${string}`;

export interface QuantityRow {
  key: string; month: string; side: 'buy' | 'sell';
  /** Stückzahl davor und danach laut Excel; rest ist der fehlende Teil, immer positiv. */
  from: number; to: number; rest: number;
  priceMicro: number | null; amountCents: number | null;
  evidence: EvidenceBooking[];
  /** bridge: hält einen feststehenden Bestand gleich, etwa ab dem alten Anfang. maybe_sold: Hinweis im neuesten Blatt. left: früher gelassen. */
  note: 'bridge' | 'maybe_sold' | 'left' | null;
  defaultAction: PortfolioAction | null; allowed: PortfolioAction[];
}
export interface PriceRow {
  key: string; month: string; status: 'new' | 'unchanged' | 'excel_changed' | 'app_changed' | 'conflict';
  excelMicro: number; appMicro: number | null; defaultAction: 'take_excel' | 'keep_app' | null; allowed: ('take_excel' | 'keep_app')[];
}
export interface OpeningMove { key: string; from: string; to: string; allowed: ['reset', 'keep'] }

/** Ein Wertpapier des Imports. data ist null, wenn es neu ist. entries: Monat → Zeile. */
export interface PositionInput { id: string; name: string; data: SecurityData | null; depotId: number | null; entries: Map<string, ParsedPosition> }
export interface ReconcileInput {
  positions: PositionInput[];
  /** Alle Monate der Datei mit Depot-Block, aufsteigend. */
  blocks: string[];
  /** Monat des ersten Vorgangs im Buch, null im leeren Depot. */
  bookStart: string | null;
  /** Monate, deren Depot-Block schon einmal eingelesen wurde. */
  seen: string[];
  bookings: EvidenceBooking[];
  decisions: Record<string, PortfolioAction>;
}
export type PlannedTrade = Omit<TradeInput, 'securityId' | 'transactionId'> & { booking: BookingRef | null };
export interface PositionPlan {
  id: string; name: string; opening: { month: string; quantity: number } | null; openingMove: OpeningMove | null;
  quantities: QuantityRow[]; prices: PriceRow[]; problem: { code: 'oversold'; date: string } | null;
  removeTradeIds: number[]; trades: PlannedTrade[]; marks: ExcelMark[];
  priceWrites: { month: string; value: number | null; excel: number }[];
  /**
   * Marken mit Vorgang. bridge: Der Bestand ab dem Monat steht fest. loose: geschätzte Änderung hinter einer Lücke.
   * trade: Stelle in trades, keep: Id eines vorhandenen Vorgangs, beide null ohne Vorgang.
   */
  bridges: { month: string; kind: 'bridge' | 'loose'; quantity: number; trade: number | null; keep: number | null }[];
}

const monthOf = (date: string): string => date.slice(0, 7);
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}
const lastDay = (month: string): string => new Date(Date.parse(`${shiftMonth(month, 1)}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Kauf: höchstens 2 % daneben. Verkauf: 65 % bis 101 %, weil Steuern abgehen können. */
export function fits(side: 'buy' | 'sell', cents: number, value: number): boolean {
  if (value <= 0) return false;
  return side === 'buy' ? cents < 0 && Math.abs(-cents - value) * 100 <= value * 2 : cents * 100 >= value * 65 && cents * 100 <= value * 101;
}

/** Entscheidung, sonst Vorgabe. Eine nicht mehr erlaubte Entscheidung zählt als fehlend. */
export function actionOf(row: { key: string; defaultAction: PortfolioAction | null; allowed: PortfolioAction[] }, decisions: Record<string, PortfolioAction>): PortfolioAction | null {
  const wanted = decisions[row.key];
  return wanted !== undefined && row.allowed.includes(wanted) ? wanted : row.defaultAction;
}

/** Bestand, der ab diesem Monat feststeht, und sein Ausgleich: eine neue Zeile, ein vorhandener Vorgang (keep) oder keiner. */
interface Fixed { month: string; quantity: number; row: QuantityRow | null; keep: number | null }
interface Draft {
  input: PositionInput; opening: PositionPlan['opening']; openingMove: OpeningMove | null; rows: QuantityRow[]; prices: PriceRow[];
  removeTradeIds: number[]; marks: ExcelMark[]; fixed: Fixed[];
  /** Zeilen nach einer Lücke zwischen den Blättern: Der Monat der Änderung ist offen, der Bestand ab diesem Monat nicht. */
  loose: Map<QuantityRow, string>;
}

export function reconcilePortfolio(input: ReconcileInput): PositionPlan[] {
  const drafts = input.positions.map((p) => draftOf(p, input));
  // Belege: eine Buchung darf nur zu einer Zeile gehören, sonst bleibt die Wahl offen.
  const all = drafts.flatMap((d) => d.rows);
  const suggest = (rows: QuantityRow[]): void => {
    const matches = uniqueMatches(new Map(rows.map((r) => [r.key, r.evidence.map((e) => `booking:${e.ref}`)])));
    for (const row of rows) {
      const match = matches.get(row.key) as PortfolioAction | undefined;
      if (row.note === null && match !== undefined) row.defaultAction = match;
    }
  };
  suggest(all);
  return drafts.map((d) => finish(d, input));
}

/** Der geschätzte Vorgang eines festen Monats, solange ihn niemand geändert oder belegt hat. Einer hinter einer Lücke zählt ebenso. */
interface Bridge { month: string; trade: Trade }
function bridgesOf(data: SecurityData | null, fixed: string[]): Bridge[] {
  return fixed.flatMap((month) => {
    const marks = (data?.marks ?? []).filter((m) => m.month === month);
    const mark = marks.find((m) => m.kind === 'bridge') ?? marks.find((m) => m.kind === 'loose');
    const trade = mark?.tradeId != null ? data!.trades.find((t) => t.id === mark.tradeId) : undefined;
    return trade && trade.source === 'excel' && trade.estimated && trade.transactionId === null ? [{ month, trade }] : [];
  });
}

/**
 * Vergleicht ein Wertpapier mit der Datei. Manche Bestände stehen fest und dürfen sich durch ältere Blätter nicht ändern:
 * ab einem verschobenen Anfang, ab einem früher gemerkten Monat und ab dem ersten schon gelesenen Blatt nach neuen Blättern.
 * Ändern sich Vorgänge davor, wird der geschätzte Ausgleich dort ersetzt, ergänzt oder entfernt.
 */
function draftOf(p: PositionInput, input: ReconcileInput): Draft {
  const { data, entries } = p;
  const { bookStart, decisions } = input;
  const seen = new Set(input.seen);
  const trades = data?.trades ?? [];
  const openings = trades.filter((t) => t.kind === 'open');
  // Ein Vorgang von Hand oder aus einem Beleg vor dem Anfangsbestand erklärt den Bestand des Buchs: Er ist der Anfang, nicht der Anfangsbestand.
  const own = trades.filter((t) => t.source !== 'excel').map((t) => monthOf(t.date));
  const start = [...openings.map((t) => monthOf(t.date)), ...own].sort()[0] ?? bookStart;
  const older = start !== null && input.blocks.length > 0 && input.blocks[0]! < start;
  let blocks = input.blocks;
  let openingMove: OpeningMove | null = null;
  let moved = older && [...entries.keys()].some((m) => m < start);
  if (moved && openings.some((t) => t.amountCents !== null)) {
    openingMove = { key: `pf-open:${p.id}`, from: start!, to: blocks[0]!, allowed: ['reset', 'keep'] };
    if (decisions[openingMove.key] !== 'reset') moved = false;
  }
  if (older && !moved) blocks = blocks.filter((m) => m >= start);

  const draft: Draft = { input: p, opening: null, openingMove, rows: [], prices: [], removeTradeIds: [], marks: [], fixed: [], loose: new Map() };
  if (blocks.length === 0) return draft;
  const first = blocks[0]!;
  const markOf = (month: string, kind: ExcelMark['kind']): number | undefined => data?.marks.find((m) => m.month === month && m.kind === kind)?.quantity;
  /** Kennt die App das Blatt davor nicht, kann eine Änderung auch in der Lücke liegen. */
  const afterGap = (month: string): boolean => !seen.has(shiftMonth(month, -1)) && !input.blocks.includes(shiftMonth(month, -1));

  // Monate mit feststehendem Bestand.
  const known = (data?.marks ?? []).filter((m) => m.kind === 'bridge').map((m) => m.month);
  const fixedMonths = new Set(known);
  const seenMonths = [...seen].sort();
  for (const block of blocks) {
    const next = seen.has(block) ? undefined : seenMonths.find((m) => m > block);
    if (next !== undefined) fixedMonths.add(next);
  }
  if (moved) for (const month of openings.length > 0 ? openings.map((t) => monthOf(t.date)) : [bookStart!]) fixedMonths.add(month);

  // Ein Ausgleich vor seinem Monat ist ein vollständiger Verkauf. Fehlt die Zeile schon in einem früheren bekannten Blatt,
  // steht der Bestand ab dort fest. Sonst könnte eine noch ältere Datei den Verkauf hinter dieses Blatt schieben.
  const knownBlocks = [...new Set([...seenMonths, ...blocks])].sort();
  const earlier = new Map<string, string>();
  const candidates = bridgesOf(data, [...fixedMonths].sort()).map(({ month, trade }): Bridge => {
    const after = knownBlocks.find((m) => m > monthOf(trade.date));
    if (after === undefined || after >= month || (blocks.includes(after) ? entries.has(after) : markOf(after, 'seen') !== undefined)) return { month, trade };
    earlier.set(month, after);
    fixedMonths.add(after);
    return { month: after, trade };
  });
  const fixed = [...fixedMonths].sort();
  // Deckt der Bestand davor einen Vorgang nach einer Änderung von Hand nicht mehr, gilt er als gewöhnlicher Vorgang.
  const bridges = candidates.filter(({ month, trade }) => monthOf(trade.date) !== month || quantityBefore(trades, month) + netQuantity(trade) >= 0);
  const bridgeIds = new Set(bridges.map((b) => b.trade.id));
  /** Monat, ab dem der Bestand samt Ausgleich gilt. */
  const visibleFrom = new Map(bridges.map(({ month, trade }) => [trade.id, monthOf(trade.date) >= month ? month : fixed.find((m) => m > monthOf(trade.date))!]));
  const heldIn = (month: string): number =>
    holdingAt(trades.filter((t) => (visibleFrom.get(t.id) ?? '') <= month), [], month).quantity;
  const soldIn = (after: string, until: string): number => trades
    .reduce((n, t) => (isExit(t) && !bridgeIds.has(t.id) && monthOf(t.date) > after && monthOf(t.date) <= until ? n + t.quantity : n), 0);
  /** Bestand der App zu Beginn eines festen Monats: vor dessen Vorgängen, mit Anfangsbestand und Ausgleich. */
  const fixedAt = (month: string): number => quantityBefore(trades, month)
    + trades.reduce((n, t) => (monthOf(t.date) === month && (bridges.some((b) => b.month === month && b.trade.id === t.id) || (moved && t.kind === 'open')) ? n + netQuantity(t) : n), 0);
  /** Früher gelassene Abweichung, die vor `month` noch gilt. Ein fester Monat gleicht ältere aus. */
  const leftMark = (month: string): ExcelMark | undefined => {
    const since = [...known, ...earlier.values()].filter((m) => m < month).sort().at(-1) ?? '';
    return data?.marks.filter((m) => m.kind === 'quantity' && m.month < month && m.month >= since).sort((a, b) => (a.month < b.month ? 1 : -1))[0];
  };
  const leftBefore = (month: string): number => {
    const mark = leftMark(month);
    return mark ? mark.quantity - heldIn(mark.month) : 0;
  };

  function pushRow(month: string, side: 'buy' | 'sell', from: number, to: number, rest: number, micro: number | null, note: QuantityRow['note']): QuantityRow | null {
    const amountCents = micro === null ? null : valueOf(rest, micro);
    const evidence = amountCents === null ? [] : input.bookings.filter((b) => monthOf(b.date) === month && fits(side, b.cents, amountCents));
    // Der Hinweis im neuesten Blatt braucht eine passende Buchung.
    if (note === 'maybe_sold' && evidence.length === 0) return null;
    const allowed: PortfolioAction[] = [
      ...evidence.map((e): PortfolioAction => `booking:${e.ref}`),
      ...(amountCents !== null || note === 'bridge' ? ['estimate' as const] : []),
      // Gutschrift ohne Kosten (Reward, Staking, Cashback). Ein Ausgleich (bridge) bleibt eine Schätzung.
      ...(side === 'buy' && note !== 'bridge' ? ['gift' as const] : []),
      ...(note === 'bridge' ? [] : ['leave' as const]),
    ];
    const defaultAction = note === 'bridge' ? 'estimate' : note === null ? null : 'leave';
    const row: QuantityRow = { key: `pf:${p.id}#${month}#${note === 'bridge' ? 'bridge' : side}`, month, side, from, to, rest, priceMicro: micro, amountCents, evidence, note, defaultAction, allowed };
    draft.rows.push(row);
    return row;
  }
  const loosen = (row: QuantityRow | null, month: string): void => { if (row !== null && afterGap(month)) draft.loose.set(row, month); };

  // Excel-Stand vor dem ersten Blatt: Bestand der App, samt früher gelassener Abweichung.
  let previous = 0;
  let previousBlock = shiftMonth(first, -1);
  const missing: { row: QuantityRow; first: string }[] = [];
  const startsHere = (bookStart === null || moved) && heldIn(previousBlock) === 0;
  /** Beginn der Datei oder eines Teils hinter schon gelesenen Blättern: Verglichen wird mit dem Bestand der App davor. */
  const startAt = (month: string): void => {
    previousBlock = shiftMonth(month, -1);
    previous = 0;
    if (fixed.includes(month)) return;
    previous = heldIn(previousBlock) + leftBefore(month);
    const imported = data !== null && (trades.some((t) => t.source === 'excel') || data.prices.some((x) => x.excel !== null));
    // Jahreswechsel: Die Zeile fehlt schon im ersten Blatt der neuen Datei.
    if (previous > 0 && imported && !entries.has(month)) {
      const rest = previous - soldIn(previousBlock, month);
      const price = priceAt(trades, data!.prices, previousBlock)?.micro ?? null;
      const row = rest > 0 ? pushRow(previousBlock, 'sell', previous, 0, rest, price, markOf(previousBlock, 'sold') === previous ? 'left' : null) : null;
      if (row !== null) missing.push({ row, first: month });
      loosen(row, month);
      previous = 0;
    }
  };
  if (!startsHere) startAt(first);
  /** Zwischen den beiden Blättern liegt eines, das nicht in dieser Datei steht, aber schon gelesen ist. */
  const splits = (from: string, to: string): boolean => seenMonths.some((m) => m > from && m < to);

  blocks.forEach((month, index) => {
    const entry = entries.get(month);
    const opens = startsHere && index === 0;
    if (index > 0 && splits(blocks[index - 1]!, month)) startAt(month);
    const crossed = opens ? undefined : fixed.filter((m) => m > previousBlock && m <= month).at(-1);
    if (entry === undefined) {
      // Der Bestand steht hier fest, Excel kennt ihn nicht mehr.
      const held = crossed !== undefined && fixedAt(crossed) > 0 ? heldIn(month) : 0;
      if (held > 0) pushRow(month, 'sell', held, 0, held, priceAt(trades, data!.prices, month)?.micro ?? null, markOf(month, 'sold') === held ? 'left' : null);
      previousBlock = month;
      previous = 0;
      return;
    }
    const following = blocks[index + 1];
    const next = following !== undefined && splits(month, following) ? undefined : following;
    // Ab einem festen Monat wird wieder mit dem Bestand der App verglichen.
    const since = crossed === undefined ? previousBlock : shiftMonth(crossed, -1);
    const base = crossed === undefined ? previous : 0;
    const appBefore = crossed !== undefined || opens ? 0 : heldIn(previousBlock);
    const nextFixed = next === undefined ? undefined : fixed.find((m) => m > month && m <= next);
    const gone = next !== undefined && !entries.has(next) && (nextFixed === undefined || fixedAt(nextFixed) === 0);
    const appSold = soldIn(since, gone ? next : month);
    // Im letzten Blatt weiß nur die App, dass die Position in diesem Monat verkauft wurde. Passt die Stückzahl auch so, war es ein Teilverkauf.
    const expected = base + heldIn(month) - appBefore;
    const terminal = entry.sold || gone || (next === undefined && appSold > 0 && entry.quantity !== expected && (heldIn(month) === 0 || (base > 0 && expected === 0)));
    // Einen vollständigen Verkauf als Ausgleich gibt es schon. Liegt er genau hier oder in der Lücke danach, passt sich seine
    // Stückzahl unten an und es bleibt keine Frage. Liegt er früher, zeigt diese Zeile seinen Monat.
    const balancing = terminal ? bridges.find((b) => monthOf(b.trade.date) < b.month && (gone ? b.month === nextFixed : monthOf(b.trade.date) === month)) : undefined;
    // Passt die Stückzahl zum Bestand am Monatsende, waren Verkäufe dieses Monats Teilverkäufe und nicht der vollständige.
    const partial = entry.quantity === expected || (balancing !== undefined && entry.quantity !== expected + soldIn(since, month));
    const covered = balancing !== undefined && monthOf(balancing.trade.date) >= month;
    // Der ganze Bestand ist in der App schon verkauft, auch wenn sich das anders auf Vorgänge verteilt.
    const heldAfter = heldIn(gone ? next : month);
    const settled = terminal && balancing === undefined && ((heldAfter === 0 && appSold >= entry.quantity && (crossed !== undefined || entry.quantity <= base)) || (crossed === undefined && base > 0 && heldAfter - appBefore === -base));
    const isNew = base === 0 && appBefore === 0;
    const price = entry.micro ?? entry.previousMicro;

    if (markOf(month, 'seen') !== entry.quantity) draft.marks.push({ month, kind: 'seen', quantity: entry.quantity });
    if (opens) {
      draft.opening = { month, quantity: entry.quantity };
    } else if (!settled) {
      const bought = heldIn(month) - appBefore + (terminal && !partial ? soldIn(since, month) : 0);
      const rest = entry.quantity - base - bought;
      if (rest !== 0) {
        const left = markOf(month, 'quantity') === entry.quantity || (crossed !== undefined && !known.includes(crossed) && rest === leftBefore(crossed));
        const row = pushRow(month, rest > 0 ? 'buy' : 'sell', base, entry.quantity, Math.abs(rest), rest > 0 && isNew ? entry.previousMicro ?? entry.micro : price, left ? 'left' : null);
        if (crossed === undefined) loosen(row, month);
      }
    }
    if (terminal) {
      const rest = settled || covered ? 0 : entry.quantity - (partial ? soldIn(month, gone ? next : month) : appSold);
      if (rest > 0) {
        const row = pushRow(month, 'sell', entry.quantity, 0, rest, price, markOf(month, 'sold') === entry.quantity ? 'left' : null);
        if (gone && !entry.sold) loosen(row, next);
      }
    } else {
      if (following === undefined && !fixed.some((m) => m > month) && !trades.some((t) => isExit(t) && monthOf(t.date) > previousBlock)) {
        pushRow(month, 'sell', entry.quantity, 0, entry.quantity, price, 'maybe_sold');
      }
      if (entry.micro !== null) draft.prices.push(priceRow(p, month, entry.micro));
    }
    // „Kurs alt“ füllt den Vormonat nur, wenn die Position dort schon Bestand hatte und nirgends ein Kurs steht.
    const before = shiftMonth(month, -1);
    if (entry.previousMicro !== null && !input.blocks.includes(before) && heldIn(before) > 0 && !data!.prices.some((x) => x.month === before)
      && priceAt(trades, data!.prices, before)?.micro !== entry.previousMicro) {
      draft.prices.push(priceRow(p, before, entry.previousMicro));
    }
    previousBlock = month;
    previous = terminal ? 0 : entry.quantity;
  });

  // Feste Bestände der Reihe nach: Jeder Ausgleich rechnet mit den Vorgängen und Ausgleichen davor.
  const planned = (kind: Trade['kind'], date: string, quantity: number): Trade => ({
    id: 0, securityId: 0, depotId: null, kind, date, quantity, amountCents: null, feeCents: 0, priceMicro: null, split: null, source: 'excel', estimated: true, transactionId: null,
  });
  if (moved) draft.removeTradeIds.push(...openings.map((t) => t.id));
  // Offene Zeilen zählen als ergänzt, damit der Rest beim Entscheiden nicht springt.
  const changes = draft.rows.filter((r) => actionOf(r, decisions) !== 'leave').map((r) => planned(r.side, lastDay(r.month), r.rest));
  if (draft.opening) changes.push(planned('open', `${draft.opening.month}-01`, draft.opening.quantity));
  let current = [...trades.filter((t) => !bridgeIds.has(t.id) && !(moved && t.kind === 'open')), ...changes];
  let changed = moved;
  for (const month of fixed) {
    const own = bridges.find((b) => b.month === month)?.trade;
    const quantity = fixedAt(month);
    const lastSeen = [...entries.keys()].filter((m) => blocks.includes(m) && m < month).sort().at(-1);
    const outdated = own !== undefined && monthOf(own.date) < month && lastSeen !== undefined && lastSeen > monthOf(own.date);
    if (!changed && !outdated && !changes.some((t) => monthOf(t.date) < month)) {
      if (own) current.push(own);
      if (lastSeen !== undefined && !known.includes(month)) draft.fixed.push({ month, quantity, row: null, keep: own?.id ?? null });
    } else {
      const running = quantityBefore(current, month);
      const delta = quantity - running;
      // Steht danach nichts mehr im Bestand, liegt der Verkauf im letzten Monat mit Bestand, sonst am festen Monat.
      const lastMonth = [...current.map((t) => monthOf(t.date)), ...(own ? [monthOf(own.date)] : []), ...(lastSeen ? [lastSeen] : [])].filter((m) => m < month).sort().at(-1);
      const place = quantity === 0 && lastMonth !== undefined ? lastMonth : month;
      if (own && netQuantity(own) === delta && monthOf(own.date) === place) {
        current.push(own);
        if (!known.includes(month)) draft.fixed.push({ month, quantity, row: null, keep: own.id });
      } else {
        if (own) { draft.removeTradeIds.push(own.id); changed = true; }
        let row: QuantityRow | null = null;
        // Ein ungedeckter Verkauf davor wird nicht mit einem Kauf verdeckt, finish meldet ihn.
        if (delta !== 0 && !(quantity === 0 && delta > 0)) {
          const seenPrice = lastSeen === undefined ? null : entries.get(lastSeen)!.micro;
          const micro = (place === month ? data?.prices.find((x) => x.month === month)?.value?.micro : undefined) ?? seenPrice ?? own?.priceMicro
            ?? (data ? priceAt(trades, data.prices, place)?.micro : null) ?? null;
          row = pushRow(place, delta > 0 ? 'buy' : 'sell', running, quantity, Math.abs(delta), micro, 'bridge')!;
          current = [...current, planned(row.side, place === month ? `${month}-01` : lastDay(place), row.rest)];
          changed = true;
        }
        if (row !== null || own || !known.includes(month)) draft.fixed.push({ month, quantity, row, keep: null });
      }
    }
    // Eine früher gelassene Abweichung gilt ab dem neuen festen Monat weiter, sonst käme sie dort als neue Frage.
    const left = known.includes(month) ? 0 : leftBefore(month);
    if (left !== 0 && lastSeen !== undefined && !blocks.includes(month) && markOf(month, 'quantity') === undefined && heldIn(month) + left > 0) {
      draft.marks.push({ month, kind: 'quantity', quantity: heldIn(month) + left });
    }
  }
  // Der Ausgleich gehört jetzt zum früheren Monat, auch wenn sich sonst nichts ändert.
  for (const [month, after] of earlier) {
    const { trade } = candidates.find((b) => b.month === after)!;
    if (!draft.fixed.some((f) => f.month === after)) draft.fixed.push({ month: after, quantity: fixedAt(after), row: null, keep: draft.removeTradeIds.includes(trade.id) ? null : trade.id });
    if (!draft.fixed.some((f) => f.month === month)) draft.fixed.push({ month, quantity: fixedAt(month), row: null, keep: null });
  }
  // Verkauft und trotzdem noch eine gelassene Abweichung: Sie ist mit entschieden und keine neue Frage.
  for (const { row, first: start } of missing) {
    if (actionOf(row, decisions) === 'leave') continue;
    const after = (month: string): number => quantityBefore(current, shiftMonth(month, 1));
    const mark = leftMark(start);
    const open = after(row.month) + (mark ? mark.quantity - after(mark.month) : 0);
    if (open > 0) draft.marks.push({ month: row.month, kind: 'sold', quantity: open });
  }
  draft.rows.sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
  draft.prices.sort((a, b) => (a.month < b.month ? -1 : 1));
  return draft;
}

function priceRow(p: PositionInput, month: string, excelMicro: number): PriceRow {
  const stored: MonthPrice | undefined = p.data?.prices.find((x) => x.month === month);
  const app = stored?.value?.micro ?? null;
  const last = stored?.excel?.micro ?? null;
  const base = { key: `pf-price:${p.id}#${month}`, month, excelMicro, appMicro: app };
  const both: PriceRow['allowed'] = ['take_excel', 'keep_app'];
  if (app === null) {
    // Derselbe fortgeschriebene Kurs bleibt fortgeschrieben.
    const shown = p.data ? priceAt(p.data.trades, p.data.prices, month)?.micro ?? null : null;
    if (shown === excelMicro) return { ...base, appMicro: shown, status: 'unchanged', defaultAction: 'keep_app', allowed: ['keep_app'] };
    if (last === excelMicro) return { ...base, appMicro: shown, status: 'app_changed', defaultAction: 'keep_app', allowed: both };
    return { ...base, status: 'new', defaultAction: 'take_excel', allowed: both };
  }
  if (app === excelMicro) return { ...base, status: 'unchanged', defaultAction: 'take_excel', allowed: ['take_excel'] };
  if (stored!.source === 'online' || last === app) return { ...base, status: 'excel_changed', defaultAction: 'take_excel', allowed: both };
  if (last === excelMicro) return { ...base, status: 'app_changed', defaultAction: 'keep_app', allowed: both };
  return { ...base, status: 'conflict', defaultAction: null, allowed: both };
}

/** Macht aus Zeilen und Entscheidungen die Vorgänge und prüft die Deckung. */
function finish(d: Draft, input: ReconcileInput): PositionPlan {
  const { data, depotId } = d.input;
  const { decisions } = input;
  const plan: PositionPlan = {
    id: d.input.id, name: d.input.name, opening: d.opening, openingMove: d.openingMove, quantities: d.rows, prices: d.prices, problem: null,
    removeTradeIds: d.removeTradeIds, trades: [], marks: [...d.marks], priceWrites: [], bridges: d.fixed.filter((f) => f.row === null).map((f) => ({ month: f.month, kind: 'bridge', quantity: f.quantity, trade: null, keep: f.keep })),
  };
  const base = { feeCents: 0, split: null, source: 'excel' as const, depotId };
  if (d.opening) {
    plan.trades.push({ ...base, kind: 'open', date: `${d.opening.month}-01`, quantity: d.opening.quantity, amountCents: null, priceMicro: null, estimated: false, booking: null });
  }
  for (const row of d.rows) {
    const action = actionOf(row, decisions);
    const kind = row.note === 'bridge' || row.note === 'maybe_sold' ? null : row.to === 0 && row.side === 'sell' ? 'sold' : 'quantity';
    if (action === 'leave' && kind !== null) plan.marks.push({ month: row.month, kind, quantity: kind === 'sold' ? row.from : row.to });
    if (action === null || action === 'leave') continue;
    const booking = row.evidence.find((e) => action === `booking:${e.ref}`) ?? null;
    const gift = action === 'gift';
    plan.trades.push({
      ...base, depotId: row.side === 'buy' ? depotId : null, kind: row.side, quantity: row.rest, priceMicro: row.priceMicro,
      date: booking?.date ?? (d.fixed.some((f) => f.row === row && f.month === row.month) ? `${row.month}-01` : lastDay(row.month)),
      amountCents: gift ? 0 : booking ? Math.abs(booking.cents) : row.amountCents ?? 0, estimated: !gift && booking === null, booking: booking?.ref ?? null,
    });
    const trade = plan.trades.length - 1;
    const at = d.fixed.find((f) => f.row === row);
    if (at) plan.bridges.push({ month: at.month, kind: 'bridge', quantity: at.quantity, trade, keep: null });
    else if (action === 'estimate' && d.loose.has(row)) {
      // Steht der Bestand ab diesem Monat schon fest und hat keinen Ausgleich, übernimmt der Vorgang diese Rolle.
      const month = d.loose.get(row)!;
      const planned = plan.bridges.find((b) => b.month === month);
      const mark = data?.marks.find((m) => m.kind === 'bridge' && m.month === month);
      if (planned) { if (planned.keep === null && planned.trade === null) planned.trade = trade; }
      else if (mark && !d.fixed.some((f) => f.month === month)) { if (mark.tradeId == null) plan.bridges.push({ month, kind: 'bridge', quantity: mark.quantity, trade, keep: null }); }
      else if (!mark && !d.fixed.some((f) => f.month === month)) plan.bridges.push({ month, kind: 'loose', quantity: row.to, trade, keep: null });
    }
  }
  // Ein geschätzter Kauf darf nicht nach dem Verkauf desselben Monats liegen.
  for (const t of plan.trades) {
    if (t.kind !== 'buy' || !t.estimated) continue;
    const sale = plan.trades.filter((s) => s.kind === 'sell' && monthOf(s.date) === monthOf(t.date)).map((s) => s.date).sort()[0];
    if (sale !== undefined && sale < t.date) t.date = sale;
  }
  // Gibt es das Wertpapier danach nicht, wird auch nichts gemerkt.
  if (data === null && plan.trades.length === 0) return { ...plan, marks: [], bridges: [] };
  for (const row of d.prices) {
    const action = actionOf(row, decisions);
    const stored = data?.prices.find((x) => x.month === row.month);
    if (row.status === 'unchanged' && (row.defaultAction === 'keep_app' || stored?.excel?.micro === row.excelMicro)) continue;
    if (action === 'take_excel') plan.priceWrites.push({ month: row.month, value: row.excelMicro, excel: row.excelMicro });
    else if (action === 'keep_app' && stored?.excel?.micro !== row.excelMicro) plan.priceWrites.push({ month: row.month, value: null, excel: row.excelMicro });
  }
  const kept = (data?.trades ?? []).filter((t) => !plan.removeTradeIds.includes(t.id));
  const maxId = kept.reduce((n, t) => Math.max(n, t.id), 0);
  const added: Trade[] = plan.trades.map(({ booking: _b, ...t }, i) => ({ ...t, id: maxId + i + 1, securityId: 0, transactionId: null }));
  try {
    assertCovered([...kept, ...added]);
  } catch (error) {
    if (!(error instanceof OversoldError)) throw error;
    plan.problem = { code: 'oversold', date: error.date };
  }
  return plan;
}

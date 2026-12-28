import { OversoldError } from '../errors';
import { assertCovered, holdingAt, priceAt, valueOf } from '../portfolio/calc';
import type { ExcelMark, MonthPrice, SecurityData, Trade, TradeInput } from '../portfolio/types';
import { uniqueMatches } from '../statements/match';
import type { ParsedPosition } from './types';

/** Buchung im Buch (Id) oder Buchung, die dieser Import anlegt (Schlüssel der Zeile im Abgleich). */
export type BookingRef = number | `row:${string}`;
export interface EvidenceBooking { ref: BookingRef; date: string; text: string; cents: number }
export type PortfolioAction = 'estimate' | 'leave' | 'reset' | 'keep' | 'take_excel' | 'keep_app' | `booking:${string}`;

export interface QuantityRow {
  key: string; month: string; side: 'buy' | 'sell';
  /** Stückzahl davor und danach laut Excel; rest ist der fehlende Teil, immer positiv. */
  from: number; to: number; rest: number;
  priceMicro: number | null; amountCents: number | null;
  evidence: EvidenceBooking[];
  /** bridge: hält den Bestand ab dem alten Anfang gleich. maybe_sold: Hinweis im neuesten Blatt. left: früher gelassen. */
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
  bookings: EvidenceBooking[];
  decisions: Record<string, PortfolioAction>;
}
export type PlannedTrade = Omit<TradeInput, 'securityId' | 'transactionId'> & { booking: BookingRef | null };
export interface PositionPlan {
  id: string; name: string; opening: { month: string; quantity: number } | null; openingMove: OpeningMove | null;
  quantities: QuantityRow[]; prices: PriceRow[]; problem: { code: 'oversold'; date: string } | null;
  removeTradeIds: number[]; trades: PlannedTrade[]; marks: ExcelMark[];
  priceWrites: { month: string; value: number | null; excel: number }[];
}

const monthOf = (date: string): string => date.slice(0, 7);
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}
const lastDay = (month: string): string => new Date(Date.parse(`${shiftMonth(month, 1)}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const quantityAt = (data: SecurityData | null, month: string): number => (data ? holdingAt(data.trades, [], month).quantity : 0);
const soldIn = (data: SecurityData | null, after: string, until: string): number => (data?.trades ?? [])
  .reduce((n, t) => (t.kind === 'sell' && monthOf(t.date) > after && monthOf(t.date) <= until ? n + t.quantity : n), 0);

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

interface Draft { input: PositionInput; opening: PositionPlan['opening']; openingMove: OpeningMove | null; moved: boolean; rows: QuantityRow[]; prices: PriceRow[]; join: { month: string; target: number } | null }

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

function draftOf(p: PositionInput, input: ReconcileInput): Draft {
  const { data, entries } = p;
  const { bookStart, decisions } = input;
  const openings = (data?.trades ?? []).filter((t) => t.kind === 'open');
  const older = bookStart !== null && input.blocks[0]! < bookStart;
  const joinMonth = openings.length > 0 ? openings.map((t) => monthOf(t.date)).sort()[0]! : bookStart;
  let blocks = input.blocks;
  let openingMove: OpeningMove | null = null;
  let moved = older && joinMonth !== null && [...entries.keys()].some((m) => m < joinMonth);
  if (moved && openings.some((t) => t.amountCents !== null)) {
    openingMove = { key: `pf-open:${p.id}`, from: joinMonth!, to: blocks[0]!, allowed: ['reset', 'keep'] };
    if (decisions[openingMove.key] !== 'reset') moved = false;
  }
  if (older && !moved && joinMonth !== null) blocks = blocks.filter((m) => m >= joinMonth);
  const join = moved ? { month: joinMonth!, target: openings.reduce((n, t) => n + t.quantity, 0) } : null;

  const draft: Draft = { input: p, opening: null, openingMove, moved, rows: [], prices: [], join };
  if (blocks.length === 0) return draft;
  const first = blocks[0]!;
  const startsHere = bookStart === null || moved;
  const markOf = (month: string, kind: ExcelMark['kind']): number | undefined => data?.marks.find((m) => m.month === month && m.kind === kind)?.quantity;

  // Excel-Stand vor dem ersten Blatt: Bestand der App, samt früher gelassener Abweichung.
  let previous = 0;
  let previousBlock = shiftMonth(first, -1);
  if (!startsHere) {
    previous = quantityAt(data, previousBlock);
    const mark = data?.marks.filter((m) => m.kind === 'quantity' && m.month < first).sort((a, b) => (a.month < b.month ? 1 : -1))[0];
    if (mark) previous = mark.quantity + previous - quantityAt(data, mark.month);
    const known = data !== null && (data.trades.some((t) => t.source === 'excel') || data.prices.some((x) => x.excel !== null));
    // Jahreswechsel: Die Zeile fehlt schon im ersten Blatt der neuen Datei.
    if (previous > 0 && known && !entries.has(first)) {
      const rest = previous - soldIn(data, previousBlock, first);
      const price = priceAt(data!.trades, data!.prices, previousBlock)?.micro ?? null;
      if (rest > 0) pushRow(previousBlock, 'sell', previous, 0, rest, price, markOf(previousBlock, 'sold') === previous ? 'left' : null);
      previous = 0;
    }
  }

  function pushRow(month: string, side: 'buy' | 'sell', from: number, to: number, rest: number, micro: number | null, note: QuantityRow['note']): void {
    const amountCents = micro === null ? null : valueOf(rest, micro);
    const evidence = amountCents === null ? [] : input.bookings.filter((b) => monthOf(b.date) === month && fits(side, b.cents, amountCents));
    // Der Hinweis im neuesten Blatt braucht eine passende Buchung.
    if (note === 'maybe_sold' && evidence.length === 0) return;
    const allowed: PortfolioAction[] = [
      ...evidence.map((e): PortfolioAction => `booking:${e.ref}`),
      ...(amountCents !== null || note === 'bridge' ? ['estimate' as const] : []),
      ...(note === 'bridge' ? [] : ['leave' as const]),
    ];
    const defaultAction = note === 'bridge' ? 'estimate' : note === null ? null : 'leave';
    draft.rows.push({ key: `pf:${p.id}#${month}#${note === 'bridge' ? 'bridge' : side}`, month, side, from, to, rest, priceMicro: micro, amountCents, evidence, note, defaultAction, allowed });
  }

  blocks.forEach((month, index) => {
    const entry = entries.get(month);
    if (entry === undefined) { previousBlock = month; previous = 0; return; }
    const next = blocks[index + 1];
    const isJoin = join !== null && month >= join.month && previousBlock < join.month;
    // Ab dem alten Anfang wird wieder mit dem Bestand der App verglichen.
    const base = isJoin ? 0 : previous;
    const appBefore = isJoin || startsHere && index === 0 ? 0 : quantityAt(data, previousBlock);
    const gone = next !== undefined && !entries.has(next) && !(join !== null && month < join.month && next >= join.month);
    const appSold = soldIn(data, previousBlock, gone ? next : month);
    // Im letzten Blatt weiß nur die App, dass die Position in diesem Monat verkauft wurde.
    const terminal = entry.sold || gone || (next === undefined && appSold > 0 && quantityAt(data, month) === 0);
    // Der ganze Bestand ist in der App schon verkauft, auch wenn sich das anders auf Vorgänge verteilt.
    const settled = terminal && base > 0 && quantityAt(data, gone ? next : month) - appBefore === -base;
    const isNew = base === 0 && appBefore === 0;
    const price = entry.micro ?? entry.previousMicro;
    const left = markOf(month, 'quantity') === entry.quantity;

    if (startsHere && index === 0) {
      draft.opening = { month, quantity: entry.quantity };
    } else if (!settled) {
      const bought = quantityAt(data, month) - appBefore + (terminal ? soldIn(data, previousBlock, month) : 0);
      const rest = entry.quantity - base - bought;
      if (rest !== 0) {
        pushRow(month, rest > 0 ? 'buy' : 'sell', base, entry.quantity, Math.abs(rest), rest > 0 && isNew ? entry.previousMicro ?? entry.micro : price, left ? 'left' : null);
      }
    }
    if (terminal) {
      const rest = settled ? 0 : entry.quantity - appSold;
      if (rest > 0) pushRow(month, 'sell', entry.quantity, 0, rest, price, markOf(month, 'sold') === entry.quantity ? 'left' : null);
    } else {
      if (next === undefined && !(join !== null && month < join.month) && soldIn(data, previousBlock, '9999-12') === 0) {
        pushRow(month, 'sell', entry.quantity, 0, entry.quantity, price, 'maybe_sold');
      }
      if (entry.micro !== null) draft.prices.push(priceRow(p, month, entry.micro));
    }
    // „Kurs alt“ füllt den Vormonat nur, wenn die Position dort schon Bestand hatte und nirgends ein Kurs steht.
    const before = shiftMonth(month, -1);
    if (entry.previousMicro !== null && !input.blocks.includes(before) && quantityAt(data, before) > 0 && !data!.prices.some((x) => x.month === before)
      && priceAt(data!.trades, data!.prices, before)?.micro !== entry.previousMicro) {
      draft.prices.push(priceRow(p, before, entry.previousMicro));
    }
    previousBlock = month;
    previous = terminal ? 0 : entry.quantity;
  });

  if (join !== null) {
    // Offene Zeilen zählen als ergänzt, damit der Rest beim Entscheiden nicht springt.
    const running = (draft.opening?.quantity ?? 0) + draft.rows.reduce((n, r) => (r.month >= join.month || (decisions[r.key] ?? r.defaultAction) === 'leave'
      ? n : n + (r.side === 'buy' ? r.rest : -r.rest)), 0);
    const rest = join.target - running;
    if (rest !== 0) {
      const lastSeen = [...entries.keys()].filter((m) => m < join.month).sort().at(-1)!;
      const month = join.target === 0 ? lastSeen : join.month;
      const micro = join.target === 0 ? entries.get(lastSeen)!.micro
        : data!.prices.find((x) => x.month === join.month)?.value?.micro ?? entries.get(lastSeen)!.micro;
      pushRow(month, rest > 0 ? 'buy' : 'sell', running, join.target, Math.abs(rest), micro, 'bridge');
    }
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
    removeTradeIds: d.moved ? (data?.trades ?? []).filter((t) => t.kind === 'open').map((t) => t.id) : [], trades: [], marks: [], priceWrites: [],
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
    plan.trades.push({
      ...base, depotId: row.side === 'buy' ? depotId : null, kind: row.side, quantity: row.rest, priceMicro: row.priceMicro,
      date: booking?.date ?? (row.note === 'bridge' && d.join!.target > 0 ? `${row.month}-01` : lastDay(row.month)),
      amountCents: booking ? Math.abs(booking.cents) : row.amountCents ?? 0, estimated: booking === null, booking: booking?.ref ?? null,
    });
  }
  // Ein geschätzter Kauf darf nicht nach dem Verkauf desselben Monats liegen.
  for (const t of plan.trades) {
    if (t.kind !== 'buy' || !t.estimated) continue;
    const sale = plan.trades.filter((s) => s.kind === 'sell' && monthOf(s.date) === monthOf(t.date)).map((s) => s.date).sort()[0];
    if (sale !== undefined && sale < t.date) t.date = sale;
  }
  // Gibt es das Wertpapier danach nicht, wird auch nichts gemerkt.
  if (data === null && plan.trades.length === 0) return { ...plan, marks: [] };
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

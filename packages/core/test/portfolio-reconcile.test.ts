import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  reconcilePortfolio, type EvidenceBooking, type OpeningMove, type PortfolioAction, type PositionInput, type PositionPlan, type QuantityRow,
} from '../src/import/portfolioReconcile';
import type { ParsedPosition } from '../src/import/types';
import { holdingAt } from '../src/portfolio/calc';
import type { MonthPrice, SecurityData } from '../src/portfolio/types';

const S = 100_000_000;
type Book = Record<string, SecurityData>;
type Sheets = Record<string, Record<string, ParsedPosition>>;
type Decide = (row: QuantityRow | OpeningMove) => PortfolioAction | undefined;

const pos = (shares: number, euro: number | null, before: number | null = null, sold = false): ParsedPosition => ({
  name: 'A', code: null, sheetRow: 1, quantity: shares * S, micro: euro === null ? null : euro * 1e6,
  previousMicro: before === null ? null : before * 1e6, sold,
});
const isRow = (row: QuantityRow | OpeningMove): row is QuantityRow => 'side' in row;

/** Gleicht ab, entscheidet und spielt das Ergebnis in ein Depot im Speicher ein. */
function run(book: Book, sheets: Sheets, decide: Decide = () => undefined, bookings: EvidenceBooking[] = []): { plans: PositionPlan[]; book: Book } {
  const blocks = Object.keys(sheets).sort();
  const names = [...new Set([...Object.keys(book), ...blocks.flatMap((m) => Object.keys(sheets[m]!))])];
  const positions = names.map((name): PositionInput => ({
    id: name, name, data: book[name] ?? null, depotId: null,
    entries: new Map(blocks.filter((m) => sheets[m]![name]).map((m) => [m, sheets[m]![name]!])),
  }));
  const bookStart = Object.values(book).flatMap((d) => d.trades.map((t) => t.date.slice(0, 7))).sort()[0] ?? null;
  const decisions: Record<string, PortfolioAction> = {};
  const plan = (): PositionPlan[] => reconcilePortfolio({ positions, blocks, bookStart, bookings, decisions });
  let plans = plan();
  // Entscheidungen können neue Zeilen auslösen, deshalb mehrere Durchgänge.
  for (let i = 0; i < 3; i++) {
    for (const row of plans.flatMap((p): (QuantityRow | OpeningMove)[] => [...p.quantities, ...(p.openingMove ? [p.openingMove] : [])])) {
      const action = decide(row);
      if (action !== undefined) decisions[row.key] = action;
    }
    plans = plan();
  }
  const next: Book = { ...book };
  let id = Math.max(0, ...Object.values(book).flatMap((d) => d.trades.map((t) => t.id)));
  for (const p of plans) {
    const old = book[p.id];
    if (!old && p.trades.length === 0) continue;
    const data: SecurityData = old
      ?? { security: { id: 1, name: p.id, isin: null, symbol: null, excelCode: null, sortOrder: 1 }, trades: [], prices: [], marks: [] };
    const trades = [
      ...data.trades.filter((t) => !p.removeTradeIds.includes(t.id)),
      ...p.trades.map(({ booking: _booking, ...t }) => ({ ...t, id: ++id, securityId: 1, transactionId: null })),
    ].sort((a, b) => (a.date < b.date ? -1 : 1));
    const prices = new Map(data.prices.map((x) => [x.month, x]));
    for (const w of p.priceWrites) {
      const stored: MonthPrice = prices.get(w.month) ?? { month: w.month, value: null, date: null, source: 'excel', provider: null, excel: null };
      prices.set(w.month, {
        ...stored, value: w.value === null ? stored.value : { micro: w.value, expression: null }, excel: { micro: w.excel, expression: null },
      });
    }
    const marks = [...data.marks.filter((m) => !p.marks.some((x) => x.month === m.month && x.kind === m.kind)), ...p.marks];
    next[p.id] = { ...data, trades, prices: [...prices.values()], marks };
  }
  return { plans, book: next };
}

const addAll: Decide = (row) => (isRow(row) && row.allowed.includes('estimate') && row.note !== 'maybe_sold' && row.note !== 'left' ? 'estimate' : undefined);
const leaveAll: Decide = (row) => (isRow(row) && row.allowed.includes('leave') ? 'leave' : undefined);
const held = (book: Book, name: string, month: string): number =>
  (book[name] ? holdingAt(book[name].trades, book[name].prices, month).quantity / S : 0);
const openRows = (plans: PositionPlan[]): QuantityRow[] => plans.flatMap((p) => p.quantities.filter((r) => r.note !== 'left' && r.note !== 'maybe_sold'));
function quiet(plans: PositionPlan[]): void {
  assert.deepEqual(openRows(plans), []);
  assert.deepEqual(plans.flatMap((p) => p.trades), []);
  assert.deepEqual(plans.flatMap((p) => p.priceWrites), []);
}
const only = (plans: PositionPlan[], name: string): PositionPlan[] => plans.filter((p) => p.id === name);

const Y25: Sheets = { '2025-11': { A: pos(8, 90), C: pos(5, 10) }, '2025-12': { A: pos(10, 95, 90) } };
const Y26: Sheets = { '2026-01': { A: pos(12, 100, 95), B: pos(1, 50, 49) }, '2026-02': { A: pos(12, 104, 100), B: pos(3, 51, 50) } };

test('the first file opens the depot and a second import changes nothing', () => {
  const first = run({}, Y26, addAll);
  assert.deepEqual(first.plans[0]!.opening, { month: '2026-01', quantity: 12 * S });
  assert.equal(held(first.book, 'B', '2026-02'), 3);
  quiet(run(first.book, Y26, addAll).plans);
});

test('files give the same holdings in either order', () => {
  const forward = run(run({}, Y25, addAll).book, Y26, addAll).book;
  const backward = run(run({}, Y26, addAll).book, Y25, addAll).book;
  for (const name of ['A', 'B', 'C']) {
    for (const month of ['2025-11', '2025-12', '2026-01', '2026-02']) assert.equal(held(forward, name, month), held(backward, name, month));
  }
  for (const book of [forward, backward]) for (const file of [Y25, Y26]) quiet(run(book, file, addAll).plans);
});

test('leaving every difference of an older file keeps the later holdings', () => {
  const book = run({}, Y26, addAll).book;
  const older = run(book, Y25, leaveAll);
  for (const name of ['A', 'B', 'C']) {
    for (const month of ['2026-01', '2026-02']) assert.equal(held(older.book, name, month), held(book, name, month));
  }
  assert.ok(older.plans.every((p) => p.problem === null));
  assert.deepEqual(openRows(run(older.book, Y25).plans), []);
});

test('a known invest asks before the opening moves', () => {
  const book = run({}, Y26, addAll).book;
  book.A!.trades[0]!.amountCents = 1_000_00;
  assert.ok(run(book, Y25, addAll).plans[0]!.openingMove);
  const kept = run(book, Y25, (row) => (isRow(row) ? addAll(row) : 'keep')).book;
  assert.deepEqual([held(kept, 'A', '2025-12'), held(kept, 'A', '2026-01')], [0, 12]);
  const reset = run(book, Y25, (row) => (isRow(row) ? addAll(row) : 'reset')).book;
  assert.deepEqual([held(reset, 'A', '2025-11'), held(reset, 'A', '2026-01')], [8, 12]);
});

test('a left difference stays quiet until Excel changes, also in the next file', () => {
  const book = run({}, { '2026-01': { A: pos(12, 100) } }).book;
  const left = run(book, { '2026-01': { A: pos(12, 100) }, '2026-02': { A: pos(14, 104) } }, leaveAll);
  assert.equal(openRows(left.plans).length, 1);
  quiet(run(left.book, { '2026-01': { A: pos(12, 100) }, '2026-02': { A: pos(14, 104) } }).plans);
  assert.deepEqual(openRows(run(left.book, { '2026-03': { A: pos(14, 104) } }).plans), []);
  assert.equal(openRows(run(left.book, { '2026-01': { A: pos(12, 100) }, '2026-02': { A: pos(15, 104) } }).plans).length, 1);
});

test('a complete sale: total 0, missing row, missing in the next yearly file', () => {
  const flagged: Sheets = { '2026-01': { A: pos(10, 100) }, '2026-02': { A: pos(10, 110, 100, true) } };
  const gone: Sheets = { '2026-01': { A: pos(10, 100) }, '2026-02': { A: pos(10, 110) }, '2026-03': {} };
  for (const file of [flagged, gone]) {
    const { book } = run({}, file, addAll);
    assert.deepEqual([held(book, 'A', '2026-01'), held(book, 'A', '2026-02')], [10, 0]);
    quiet(run(book, file, addAll).plans);
  }
  const old = run({}, { '2025-12': { A: pos(10, 100) } }, addAll).book;
  const { book } = run(old, { '2026-01': {} }, addAll);
  assert.equal(held(book, 'A', '2025-12'), 0);
  quiet(run(book, { '2026-01': {} }, addAll).plans);
});

test('a fitting income in the newest sheet is only a hint', () => {
  const sale: EvidenceBooking = { ref: 7, date: '2025-12-20', text: 'Verkauf', cents: 900_00 };
  const { plans, book } = run({}, { '2025-12': { A: pos(10, 100) } }, addAll, [sale]);
  assert.equal(plans[0]!.quantities[0]!.note, 'maybe_sold');
  assert.equal(held(book, 'A', '2025-12'), 10);
  assert.deepEqual(run({}, { '2025-12': { A: pos(10, 100) } }).plans[0]!.quantities, []);
});

test('one fitting booking is preselected, several are a choice', () => {
  const file: Sheets = { '2026-01': { A: pos(10, 100), B: pos(10, 100) }, '2026-02': { A: pos(12, 100), B: pos(10, 100) } };
  const buy = (ref: EvidenceBooking['ref'], cents: number): EvidenceBooking => ({ ref, date: '2026-02-01', text: 'Kauf', cents });
  const one = run({}, file, undefined, [buy('row:k', -201_00)]).plans[0]!;
  assert.equal(one.quantities[0]!.defaultAction, 'booking:row:k');
  assert.deepEqual([one.trades[1]!.amountCents, one.trades[1]!.estimated, one.trades[1]!.date], [201_00, false, '2026-02-01']);
  assert.equal(run({}, file, undefined, [buy(1, -201_00), buy(2, -200_00)]).plans[0]!.quantities[0]!.defaultAction, null);
  // 2 % Abstand passt noch, darüber nicht.
  assert.equal(run({}, file, undefined, [buy(1, -204_00)]).plans[0]!.quantities[0]!.evidence.length, 1);
  assert.equal(run({}, file, undefined, [buy(1, -204_01)]).plans[0]!.quantities[0]!.evidence.length, 0);
  const both: Sheets = { '2026-01': file['2026-01']!, '2026-02': { A: pos(12, 100), B: pos(12, 100) } };
  assert.deepEqual(run({}, both, undefined, [buy(1, -200_00)]).plans.map((p) => p.quantities[0]!.defaultAction), [null, null]);
});

test('an estimated buy never comes after the sale of the same month', () => {
  const file: Sheets = { '2026-01': { A: pos(10, 100) }, '2026-02': { A: pos(12, 100, 100, true) } };
  const { plans, book } = run({}, file, (row) => (isRow(row) && row.side === 'buy' ? 'estimate' : undefined), [{ ref: 1, date: '2026-02-01', text: 'x', cents: 1200_00 }]);
  assert.equal(plans[0]!.problem, null);
  assert.equal(held(book, 'A', '2026-02'), 0);
});

test('a sale without enough shares is a problem', () => {
  const file: Sheets = { '2026-01': { A: pos(10, 100) }, '2026-02': { A: pos(12, 100) }, '2026-03': { A: pos(12, 100, 100, true) } };
  const { plans } = run({}, file, (row) => (isRow(row) && row.side === 'buy' ? 'leave' : addAll(row)));
  assert.deepEqual(plans[0]!.problem, { code: 'oversold', date: '2026-03-31' });
});

test('trades of the app count, months may be missing and a carried price stays carried', () => {
  const { book } = run({}, { '2026-01': { A: pos(10, 100) } }, addAll);
  book.A!.trades.push({ ...book.A!.trades[0]!, id: 50, kind: 'buy', date: '2026-02-10', quantity: 2 * S, amountCents: 200_00, source: 'manual' });
  const next = run(book, { '2026-01': { A: pos(10, 100) }, '2026-03': { A: pos(13, 100) } }, addAll);
  assert.deepEqual(next.plans[0]!.quantities.map((r) => [r.month, r.rest]), [['2026-03', S]]);
  assert.equal(next.plans[0]!.prices.at(-1)!.status, 'unchanged');
});

test('random histories: either order, second import and leaving everything', () => {
  let seed = 1;
  const random = (): number => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
  const months = ['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04'];
  const names = ['A', 'B', 'C'];
  const part = (file: Sheets, year: string): Sheets => Object.fromEntries(Object.entries(file).filter(([m]) => m.startsWith(year)));
  for (let round = 0; round < 300; round++) {
    seed = round * 7919 + 1;
    const file: Sheets = Object.fromEntries(months.map((m) => [m, {}]));
    for (const name of names) {
      let shares = random() < 0.6 ? 1 + Math.floor(random() * 9) : 0;
      let before: number | null = null;
      for (const month of months) {
        const x = random();
        if (shares === 0) shares = x < 0.25 ? 1 + Math.floor(random() * 9) : 0;
        else if (x < 0.15) shares = 0;
        else if (x < 0.4) shares += 1 + Math.floor(random() * 3);
        else if (x < 0.5 && shares > 1) shares -= 1;
        const euro = 50 + Math.floor(random() * 100);
        if (shares > 0) file[month]![name] = pos(shares, euro, before);
        before = shares > 0 ? euro : null;
      }
    }
    // Eine Zeile, die im nächsten Blatt fehlt, ist im selben Monat verkauft.
    const wanted = (name: string, i: number): number => {
      const next = months[i + 1];
      return next !== undefined && !file[next]![name] ? 0 : (file[months[i]!]![name]?.quantity ?? 0) / S;
    };
    const [older, newer] = [part(file, '2025'), part(file, '2026')];
    const late = run({}, newer, addAll).book;
    if (Object.keys(late).length === 0) continue;
    const books = [run({}, file, addAll).book, run(run({}, older, addAll).book, newer, addAll).book, run(late, older, addAll).book];
    for (const book of books) {
      for (const name of names) months.forEach((m, i) => assert.equal(held(book, name, m), wanted(name, i), `${round} ${name} ${m}`));
      for (const again of [older, newer, file]) assert.deepEqual(openRows(run(book, again).plans), [], `${round}`);
    }
    const left = run(late, older, leaveAll).book;
    for (const name of names) for (const m of months.slice(4)) assert.equal(held(left, name, m), held(late, name, m), `${round} ${name} ${m}`);
  }
});

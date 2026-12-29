import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  actionOf, reconcilePortfolio, type EvidenceBooking, type OpeningMove, type PortfolioAction, type PositionInput, type PositionPlan, type QuantityRow,
} from '../src/import/portfolioReconcile';
import type { ParsedPosition } from '../src/import/types';
import { holdingAt } from '../src/portfolio/calc';
import type { ExcelMark, MonthPrice, SecurityData } from '../src/portfolio/types';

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
  const seen = [...new Set(Object.values(book).flatMap((d) => d.marks.filter((m) => m.kind === 'seen').map((m) => m.month)))];
  const decisions: Record<string, PortfolioAction> = {};
  const plan = (): PositionPlan[] => reconcilePortfolio({ positions, blocks, bookStart, seen, bookings, decisions });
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
    const firstId = id + 1;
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
    // Wie beim Schreiben: Eine ergänzte Zeile löscht ihre Marke, ein gelöschter Vorgang den Verweis.
    const added = p.quantities.filter((r) => r.note !== 'bridge' && r.note !== 'maybe_sold' && ![null, 'leave'].includes(actionOf(r, decisions)))
      .map((r): ExcelMark => ({ month: r.month, kind: r.to === 0 && r.side === 'sell' ? 'sold' : 'quantity', quantity: 0 }));
    const fresh = [...p.marks, ...p.bridges.map((b): ExcelMark => ({ month: b.month, kind: b.kind, quantity: b.quantity, tradeId: b.trade === null ? b.keep : firstId + b.trade }))];
    const marks = [
      ...data.marks.filter((m) => ![...added, ...fresh].some((x) => x.month === m.month && x.kind === m.kind))
        .map((m) => (p.removeTradeIds.includes(m.tradeId ?? -1) ? { ...m, tradeId: null } : m)),
      ...fresh,
    ];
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

const months3 = ['2024-10', '2024-11', '2024-12', '2025-01', '2025-02', '2025-03', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03'];
const yearOf = (file: Sheets, year: string): Sheets => Object.fromEntries(Object.entries(file).filter(([m]) => m.startsWith(year)));
const flat = (shares: (month: string) => { A: number; B?: number }): Sheets =>
  Object.fromEntries(months3.map((m) => [m, Object.fromEntries(Object.entries(shares(m)).map(([name, n]) => [name, pos(n, 100)]))]));
const pick = (file: Sheets, years: string[], decide: Decide = addAll): Book => years.reduce((book, y) => run(book, yearOf(file, y), decide).book, {} as Book);
const orders = [['2024', '2025', '2026'], ['2024', '2026', '2025'], ['2025', '2024', '2026'], ['2025', '2026', '2024'], ['2026', '2024', '2025'], ['2026', '2025', '2024']];

test('an older file joins at the opening of the security, not at the start of the book', () => {
  const file = flat((m) => (m < '2025' ? { A: 10 } : { A: 10, B: 10 }));
  const book = pick(file, ['2026', '2024', '2025']);
  for (const m of ['2025-01', '2026-01', '2026-03']) assert.equal(held(book, 'B', m), 10);

  // Anfang behalten: Dieselbe Frage kommt beim zweiten Import wieder, ohne neue Käufe.
  const known = pick(file, ['2026']);
  known.B!.trades[0]!.amountCents = 1_000_00;
  const keep: Decide = (row) => (isRow(row) ? addAll(row) : 'keep');
  const kept = run(known, yearOf(file, '2025'), keep).book;
  const again = run(kept, yearOf(file, '2025'), keep);
  assert.ok(only(again.plans, 'B')[0]!.openingMove);
  quiet(again.plans);
  assert.equal(held(again.book, 'B', '2026-01'), 10);
});

test('the bridge gives way when a third file explains the difference', () => {
  const file = flat((m) => ({ A: m < '2025-03' ? 10 : 15 }));
  const two = pick(file, ['2026', '2024']);
  assert.deepEqual(two.A!.trades.map((t) => [t.kind, t.date]), [['open', '2024-10-01'], ['buy', '2026-01-01']]);
  const three = run(two, yearOf(file, '2025'), addAll).book;
  assert.deepEqual(three.A!.trades.map((t) => [t.kind, t.date]), [['open', '2024-10-01'], ['buy', '2025-03-31']]);
  assert.equal(held(three, 'A', '2026-01'), 15);
});

test('the bridge gives way when a left difference is added later', () => {
  const file = flat((m) => ({ A: m < '2025-03' ? 10 : 15 }));
  const left = run(pick(file, ['2026']), yearOf(file, '2025'), leaveAll).book;
  assert.deepEqual([held(left, 'A', '2025-03'), held(left, 'A', '2026-01')], [10, 15]);
  const added = run(left, yearOf(file, '2025'), (row) => (isRow(row) && row.note === 'left' ? 'estimate' : undefined)).book;
  assert.deepEqual([held(added, 'A', '2025-03'), held(added, 'A', '2026-01')], [15, 15]);
  assert.equal(added.A!.trades.length, 2);
});

test('a bridge changed by hand stays, the later holdings too', () => {
  const file = flat((m) => ({ A: m < '2025-03' ? 10 : 15 }));
  const book = pick(file, ['2026', '2024']);
  const bridge = book.A!.trades.find((t) => t.kind === 'buy')!;
  Object.assign(bridge, { source: 'manual', estimated: false, amountCents: 1_234_56 });
  const next = run(book, yearOf(file, '2025'), addAll).book;
  assert.deepEqual(next.A!.trades.find((t) => t.id === bridge.id), bridge);
  assert.deepEqual([held(next, 'A', '2025-12'), held(next, 'A', '2026-01')], [15, 15]);
});

test('random histories: three files in any order', () => {
  let seed = 1;
  const random = (): number => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
  const names = ['A', 'B', 'C'];
  const history = (): Sheets => {
    const file: Sheets = Object.fromEntries(months3.map((m) => [m, {}]));
    for (const name of names) {
      let shares = random() < 0.6 ? 1 + Math.floor(random() * 9) : 0;
      let before: number | null = null;
      for (const month of months3) {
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
    return file;
  };
  const totals = (book: Book): number[][] => names.map((name) => months3.map((m) => held(book, name, m)));
  for (let round = 0; round < 200; round++) {
    seed = round * 7919 + 1;
    const file = history();
    // Jedes Blatt nennt mindestens ein Wertpapier, sonst wäre es ein leeres Depot.
    for (const m of months3) file[m]!.Z = pos(1, 10);
    const expected = totals(run({}, file, addAll).book);
    for (const order of orders) {
      const book = pick(file, order);
      assert.deepEqual(totals(book), expected, `${round} ${order}`);
      for (const year of [...order, '20']) quiet2(run(book, yearOf(file, year), addAll).plans, `${round} ${order} again ${year}`);
    }
    // Beliebige Entscheidungen, nachgetragenes Invest und geänderte Wahl.
    const order = orders[round % 6]!;
    let book: Book = {};
    for (const year of [...order, ...order]) {
      const salt = Math.floor(random() * 1000);
      const pickOne = (key: string): number => [...key].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, salt);
      const decide: Decide = (row) => (!isRow(row) ? (pickOne(row.key) % 2 ? 'keep' : 'reset')
        : row.note === 'bridge' || row.note === 'maybe_sold' ? undefined : pickOne(row.key) % 2 || !row.allowed.includes('estimate') ? 'leave' : 'estimate');
      // „left“ ist schon entschieden: Die Sammelaktionen fassen die Zeile nicht noch einmal an.
      const repeat: Decide = (row) => (isRow(row) && row.note === 'left' ? undefined : decide(row));
      const openings = names.map((name) => book[name]?.trades.find((t) => t.kind === 'open')?.date.slice(0, 7));
      const before = totals(book);
      const { plans, book: next } = run(book, yearOf(file, year), decide);
      if (plans.some((p) => p.problem !== null)) continue;
      const after = totals(next);
      names.forEach((name, i) => months3.forEach((m, j) => {
        if (openings[i] !== undefined && m >= openings[i]! && `${year}-12` < openings[i]!) assert.equal(after[i]![j], before[i]![j], `${round} ${order} ${year} ${name} ${m}`);
      }));
      const same = run(next, yearOf(file, year), repeat);
      assert.deepEqual(same.plans.flatMap((p) => [...p.trades, ...p.removeTradeIds]), [], `${round} ${order} ${year} trades`);
      const asked = run(next, yearOf(file, year), (row) => (isRow(row) ? undefined : decide(row)));
      // Eine gelassene neue Position legt nichts an und kommt laut Spec wieder.
      assert.deepEqual(openRows(asked.plans.filter((p) => next[p.id])), [], `${round} ${order} ${year} rows`);
      book = next;
      const opening = names.map((name) => book[name]?.trades.find((t) => t.kind === 'open')).find((t) => t !== undefined);
      if (opening && random() < 0.3) opening.amountCents = 100_00;
    }
  }
}, 60_000);

function quiet2(plans: PositionPlan[], message: string): void {
  assert.deepEqual([openRows(plans), plans.flatMap((p) => p.trades), plans.flatMap((p) => p.removeTradeIds)], [[], [], []], message);
}

test('random histories: single sheets and gaps in any order', () => {
  let seed = 1;
  const random = (): number => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
  const months = Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`);
  for (let round = 0; round < 1500; round++) {
    seed = round * 7919 + 1;
    const file: Sheets = Object.fromEntries(months.map((m) => [m, { Z: pos(1, 10) }]));
    let shares = random() < 0.6 ? 1 + Math.floor(random() * 9) : 0;
    for (const m of months) {
      const x = random();
      if (shares === 0) shares = x < 0.3 ? 1 + Math.floor(random() * 9) : 0;
      else if (x < 0.2) shares = 0;
      else if (x < 0.4) shares += 1 + Math.floor(random() * 3);
      if (shares > 0) file[m]!.B = pos(shares, 100);
    }
    const parts = Array.from({ length: 2 + Math.floor(random() * 4) }, (): Sheets => {
      const from = Math.floor(random() * 12);
      const picked = months.slice(from, from + (random() < 0.5 ? 1 : 1 + Math.floor(random() * 6)));
      return Object.fromEntries(picked.filter((_, i) => i === 0 || random() < 0.8).map((m) => [m, file[m]!]));
    });
    const union: Sheets = Object.assign({}, ...parts);
    const read = months.filter((m) => union[m]);
    // Fehlt B im nächsten gelesenen Blatt, liegt der Verkauf in diesem Monat oder in der Lücke danach.
    const wrong = (book: Book): string[] => read.filter((m, i) => {
      const [now, excel, next] = [held(book, 'B', m), (union[m]!.B?.quantity ?? 0) / S, read[i + 1]];
      return now !== excel && !(now === 0 && next !== undefined && !union[next]!.B);
    });
    const text = `${round} B ${months.map((m) => file[m]!.B?.quantity ?? 0).map((q) => q / S)} files ${parts.map((p) => Object.keys(p).map((m) => m.slice(5)))
      .join(' | ')}`;
    let book: Book = {};
    for (const part of parts) {
      const step = run(book, part, addAll);
      assert.deepEqual(step.plans.map((p) => p.problem), step.plans.map(() => null), text);
      book = step.book;
      assert.ok(Object.values(book).every((d) => d.marks.every((m) => m.quantity >= (m.kind === 'bridge' || m.kind === 'loose' ? 0 : 1))), text);
      quiet2(run(book, part, addAll).plans, `${text} again`);
    }
    assert.deepEqual(wrong(book), [], `${text} trades ${book.B?.trades.map((t) => `${t.kind} ${t.date} ${t.quantity / S}`)}`);
    for (const part of parts) quiet2(run(book, part, addAll).plans, `${text} at the end`);

    // Von Hand geänderte Vorgänge: Keine Marke wird ungültig, ein ungedeckter Verkauf ist ein gemeldetes Problem.
    let changed: Book = {};
    for (const part of [...parts, ...parts]) {
      const step = run(changed, part, addAll);
      if (step.plans.some((p) => p.problem !== null)) continue;
      changed = step.book;
      assert.ok(Object.values(changed).every((d) => d.marks.every((m) => m.quantity >= (m.kind === 'bridge' || m.kind === 'loose' ? 0 : 1))), `${text} by hand`);
      const own = changed.B?.trades.filter((t) => t.kind !== 'sell') ?? [];
      const target = own[Math.floor(random() * own.length)];
      if (!target || random() < 0.5) continue;
      const trades = changed.B!.trades.map((t) => (t === target ? { ...t, quantity: t.quantity + (random() < 0.5 ? S : -S), source: 'manual' as const, estimated: false } : t));
      const edited = { ...changed.B!, trades, marks: changed.B!.marks.map((m) => (m.tradeId === target.id ? { ...m, tradeId: null } : m)) };
      try { if (trades.every((t) => t.quantity > 0) && held({ B: edited }, 'B', '9999-12') >= 0) changed = { ...changed, B: edited }; } catch { /* nicht gedeckt: Der Store weist die Änderung ab. */ }
    }
  }
}, 60_000);

test('a free credit becomes a purchase for zero that keeps the invest', () => {
  const sheets: Sheets = { '2026-01': { A: pos(10, 5) }, '2026-02': { A: pos(12, 5) } };
  const first = run({}, { '2026-01': sheets['2026-01']! });
  const { plans, book } = run(first.book, { '2026-02': sheets['2026-02']! }, (row) => (isRow(row) && row.allowed.includes('gift') ? 'gift' : undefined));
  const [trade] = plans[0]!.trades;
  assert.deepEqual(
    { kind: trade!.kind, quantity: trade!.quantity, amountCents: trade!.amountCents, estimated: trade!.estimated, booking: trade!.booking },
    { kind: 'buy', quantity: 2 * S, amountCents: 0, estimated: false, booking: null },
  );
  assert.equal(held(book, 'A', '2026-02'), 12);
});

test('a sale row cannot be a free credit', () => {
  const first = run({}, { '2026-01': { A: pos(10, 5) } });
  const { plans } = run(first.book, { '2026-02': { A: pos(8, 5) } });
  assert.ok(openRows(plans).every((r) => !r.allowed.includes('gift')));
});

import { beforeEach, expect, test } from 'vitest';
import type { Db } from '../src/db/database';
import { type DocumentDecisions, PortfolioDraft } from '../src/documents';
import { absorb, factsOf, fingerprintOf, planTrades } from '../src/documents/entries';
import type { LedgerHistory } from '../src/ledger/history';
import { getTrade, loadDocumentMemory, lotsOn, shortfalls } from '../src/portfolio';
import type { DocumentFile } from '../src/documents/types';
import { apply, contextFor, doc, EXAMPLE, file } from './document-helpers';
import { S, saves, security, setup, trade } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
beforeEach(() => { ({ db, history } = setup()); });

/** Depot der Käufe im Test: das erste neue Depot des Entwurfs in leerer Datenbank hat die Id 1. */
const DEPOT = 1;
/** Depot 1 mit der Depotnummer des Beispiels, damit der Abgleich die Käufe diesem Depot zuordnet. */
const scalableDepot = (): void => {
  history.apply([
    { type: 'saveDepot', depotId: DEPOT, name: 'Scalable', bankAccountId: null },
    { type: 'setDepotNumber', broker: 'scalable', number: '2345678901', depotId: DEPOT },
  ]);
};

const trades = (): number => (db.prepare('SELECT COUNT(*) AS n FROM trades').get() as { n: number }).n;

/** Wertpapier 1 mit ISIN des Beispiel ETF und die gegebenen Vorgänge in der Datenbank. */
const saveEtf = (...list: ReturnType<typeof trade>[]): void => {
  history.apply([security(1, 'Beispiel ETF', { isin: 'IE00B0000001' }), ...saves(db, ...list)]);
};

const run = (files: DocumentFile[], decisions: DocumentDecisions = {}) => {
  const ctx = contextFor(db, files, decisions);
  return { ctx, ...planTrades(files, ctx) };
};

test('a reference is the fingerprint, without one the facts are', () => {
  expect(fingerprintOf(doc.buy('2026-01-05', 10, 500_00, { ref: 'A' }))).toBe('trade|A');
  const without = doc.buy('2026-01-05', 10, 500_00, { ref: null });
  expect(factsOf(without)).toBe(`IE00B0000001|buy|2026-01-05|${10 * S}|${500_00}`);
  expect(fingerprintOf(without)).toBe(`trade|${factsOf(without)}`);
});

test('two fills of one day with equal numbers both count', () => {
  const files = [file(doc.buy('2026-01-05', 10, 500_00, { ref: 'A' })), file(doc.buy('2026-01-05', 10, 500_00, { ref: 'B' }))];
  const { ctx, entries, known } = run(files);
  expect(known).toBe(0);
  expect(entries.map((e) => e.choice)).toEqual([{ as: 'new' }, { as: 'new' }]);
  apply(db, ctx.draft);
  expect(trades()).toBe(2);
});

test('the same file twice and a second import add nothing', () => {
  const f = file(doc.buy('2026-01-05', 10, 500_00));
  const first = run([f, f]);
  expect(first.known).toBe(1);
  expect(first.entries).toHaveLength(1);
  apply(db, first.ctx.draft);
  const second = run([f]);
  expect(second.known).toBe(1);
  expect(second.entries).toHaveLength(0);
  expect(second.ctx.draft.ops()).toEqual([]);
});

test('without a reference the facts decide', () => {
  const same = (cents: number) => file(doc.buy('2026-01-05', 10, cents, { ref: null }));
  const { known, entries } = run([same(500_00), same(500_00), same(600_00)]);
  expect(known).toBe(1);
  expect(entries).toHaveLength(2);
});

test('a manual trade within five days is filled', () => {
  saveEtf(trade('buy', '2026-01-05', 10, 500_00, { securityId: 1 }));
  const { ctx, entries } = run([file(doc.buy('2026-01-10', 10, 500_00))]);
  expect(entries[0]).toMatchObject({ choice: { as: 'fill', tradeId: 1 }, reason: 'manual' });
  apply(db, ctx.draft);
  expect(getTrade(db, 1)).toMatchObject({ source: 'statement', estimated: false, date: '2026-01-10' });
  expect(trades()).toBe(1);
});

test('a manual trade six days away is not filled but new', () => {
  saveEtf(trade('buy', '2026-01-05', 10, 500_00, { securityId: 1 }));
  const { ctx, entries } = run([file(doc.buy('2026-01-11', 10, 500_00))]);
  expect(entries[0]).toMatchObject({ choice: { as: 'new' }, reason: null });
  apply(db, ctx.draft);
  expect(trades()).toBe(2);
});

test('two manual matches stay open', () => {
  saveEtf(trade('buy', '2026-01-05', 10, 500_00, { securityId: 1 }), trade('buy', '2026-01-06', 10, 500_00, { securityId: 1 }));
  const { ctx, entries } = run([file(doc.buy('2026-01-07', 10, 500_00))]);
  expect(entries[0]).toMatchObject({ choice: null, reason: 'manual' });
  expect(entries[0]?.options.map((o) => o.tradeId)).toEqual([1, 2]);
  expect(ctx.draft.ops().filter((op) => op.type === 'saveTrade' || op.type === 'setTradeOrigin')).toEqual([]);
});

test('a purchase before a manual opening is skipped by default, a dividend is not', () => {
  saveEtf(trade('open', '2026-06-30', 10, 900_00, { securityId: 1 }));
  const { entries } = run([file(doc.buy('2026-05-10', 4, 350_00)), file(doc.dividend('2026-05-10', 4, 7_00))]);
  expect(entries.map((e) => [e.reason, e.choice])).toEqual([['before_opening', { as: 'skip' }], [null, { as: 'new' }]]);
});

test('a sale without enough shares names the missing number', () => {
  saveEtf(trade('open', '2026-01-01', 3, 300_00, { securityId: 1 }));
  const { entries } = run([file(doc.sell('2026-02-01', 5, 500_00))]);
  expect(entries[0]).toMatchObject({ choice: { as: 'new' }, missing: 2 * S });
});

test('a skipped sale without enough shares names no missing number', () => {
  saveEtf(trade('open', '2026-01-01', 3, 300_00, { securityId: 1 }));
  const sale = doc.sell('2026-02-01', 5, 500_00);
  const { entries } = run([file(sale)], { entries: { [fingerprintOf(sale)]: { choice: { as: 'skip' } } } });
  expect(entries[0]).toMatchObject({ choice: { as: 'skip' }, missing: 0 });
});

test('an earlier purchase in a later file covers the sale', () => {
  saveEtf(trade('open', '2026-01-01', 3, 300_00, { securityId: 1 }));
  const { entries } = run([file(doc.sell('2026-02-01', 5, 500_00)), file(doc.buy('2026-01-20', 2, 200_00))]);
  expect(entries.find((e) => e.date === '2026-02-01')).toMatchObject({ missing: 0 });
});

test('a skipped document is offered as skipped next time', () => {
  const buy = doc.buy('2026-01-05', 10, 500_00);
  const first = run([file(buy)], { entries: { [fingerprintOf(buy)]: { choice: { as: 'skip' } } } });
  apply(db, first.ctx.draft);
  const second = run([file(buy)]);
  expect(second.known).toBe(0);
  expect(second.entries[0]).toMatchObject({ reason: 'skipped', choice: { as: 'skip' } });
});

test('a trade whose facts match a remembered storno is skipped as stornoed', () => {
  const buy = doc.buy('2026-01-05', 10, 500_00, { ref: 'X' });
  const draft = new PortfolioDraft(db);
  draft.skip({ broker: 'scalable', fingerprint: 'storno|1', facts: factsOf(buy), kind: 'storno' });
  apply(db, draft);
  const { entries } = run([file(buy)]);
  expect(entries[0]).toMatchObject({ reason: 'stornoed', choice: { as: 'skip' } });
});

test('a new trade after an earlier skip removes the mark', () => {
  const buy = doc.buy('2026-01-05', 10, 500_00);
  const first = run([file(buy)], { entries: { [fingerprintOf(buy)]: { choice: { as: 'skip' } } } });
  apply(db, first.ctx.draft);
  const second = run([file(buy)], { entries: { [fingerprintOf(buy)]: { choice: { as: 'new' } } } });
  expect(second.ctx.draft.ops()).toContainEqual(expect.objectContaining({ type: 'skipDocument', on: false }));
  apply(db, second.ctx.draft);
  expect(loadDocumentMemory(db).skipped).toEqual([]);
  expect(trades()).toBe(1);
});

test('a new dividend is stored with quantity 0', () => {
  const { ctx } = run([file(doc.dividend('2026-01-05', 4, 7_00))]);
  apply(db, ctx.draft);
  expect(getTrade(db, 1)).toMatchObject({ kind: 'dividend', quantity: 0, amountCents: 7_00 });
});

test('an excel estimate shrinks and disappears', () => {
  saveEtf(trade('buy', '2026-06-01', 10, 1000_00, { securityId: 1, source: 'excel', estimated: true }));
  const shrunk = run([file(doc.buy('2026-06-10', 4, 400_00))]);
  expect(shrunk.entries[0]).toMatchObject({ choice: { as: 'new' }, reason: 'estimated', estimate: { from: 10 * S, to: 6 * S } });
  expect(shrunk.ctx.draft.trades(1).find((t) => t.estimated)).toMatchObject({ quantity: 6 * S, amountCents: 600_00 });

  const { ctx, entries } = run([file(doc.buy('2026-06-10', 4, 400_00)), file(doc.buy('2026-06-20', 6, 600_00))]);
  expect(entries[1]).toMatchObject({ estimate: { from: 6 * S, to: 0 } });
  apply(db, ctx.draft);
  expect(trades()).toBe(2);
  expect(lotsOn(ctx.draft.trades(1), '2026-12-31').reduce((sum, l) => sum + l.quantity, 0)).toBe(10 * S);
});

test('an opening added from a statement keeps the holding of its day', () => {
  scalableDepot();
  saveEtf(trade('open', '2025-06-30', 10, 900_00, { securityId: 1, source: 'statement', estimated: true, depotId: DEPOT }));
  const shrunk = run([file(doc.buy('2025-05-10', 4, 350_00))]);
  expect(shrunk.ctx.draft.trades(1).find((t) => t.kind === 'open')).toMatchObject({ date: '2025-06-30', quantity: 6 * S, amountCents: 550_00 });

  const { ctx, entries } = run([file(doc.buy('2025-05-10', 4, 350_00)), file(doc.sell('2025-05-20', 3, 300_00))]);
  expect(entries.map((e) => e.estimate)).toEqual([{ from: 10 * S, to: 6 * S }, { from: 6 * S, to: 9 * S }]);
  expect(ctx.draft.trades(1).find((t) => t.kind === 'open')).toMatchObject({ date: '2025-05-20', quantity: 9 * S, amountCents: 825_00 });
  apply(db, ctx.draft);
  expect(lotsOn(ctx.draft.trades(1), '2025-06-30').reduce((sum, l) => sum + l.quantity, 0)).toBe(10 * S);
  expect(shortfalls(ctx.draft.trades(1))).toEqual([]);
});

test('a purchase larger than a statement estimate turns it into a sale', () => {
  scalableDepot();
  saveEtf(trade('buy', '2026-03-10', 4, 400_00, { securityId: 1, source: 'statement', estimated: true, depotId: DEPOT, priceMicro: 100_000_000 }));
  const { ctx, entries } = run([file(doc.buy('2026-03-01', 6, 600_00))]);
  // Die ganze Schätzung ist ersetzt; der Rest läuft in die Gegenrichtung und zählt nicht.
  expect(entries[0]).toMatchObject({ estimate: { from: 4 * S, to: 0 } });
  expect(ctx.draft.trades(1).find((t) => t.estimated)).toMatchObject({ kind: 'sell', quantity: 2 * S, amountCents: 200_00 });
});

test('a sale that grows a statement estimate moves its day to the sale', () => {
  scalableDepot();
  saveEtf(trade('buy', '2026-03-10', 4, 400_00, { securityId: 1, source: 'statement', estimated: true, depotId: DEPOT, priceMicro: 100_000_000 }));
  const { ctx } = run([file(doc.sell('2026-03-01', 6, 600_00))]);
  expect(ctx.draft.trades(1).find((t) => t.estimated)).toMatchObject({ kind: 'buy', date: '2026-03-01', quantity: 10 * S, amountCents: 1000_00 });
});

test('the invest of an opening stops at zero when a purchase costs more', () => {
  scalableDepot();
  saveEtf(trade('open', '2025-06-30', 10, 900_00, { securityId: 1, source: 'statement', estimated: true, depotId: DEPOT }));
  const { ctx, entries } = run([file(doc.buy('2025-05-10', 4, 1000_00))]);
  expect(entries[0]).toMatchObject({ estimate: { from: 10 * S, to: 6 * S } });
  expect(ctx.draft.trades(1).find((t) => t.kind === 'open')).toMatchObject({ quantity: 6 * S, amountCents: 0 });
});

test('a statement estimate that a purchase covers completely is removed', () => {
  scalableDepot();
  saveEtf(trade('buy', '2026-03-10', 4, 400_00, { securityId: 1, source: 'statement', estimated: true, depotId: DEPOT, priceMicro: 100_000_000 }));
  const { ctx, entries } = run([file(doc.buy('2026-03-01', 4, 400_00))]);
  expect(entries[0]).toMatchObject({ estimate: { from: 4 * S, to: 0 } });
  apply(db, ctx.draft);
  expect(trades()).toBe(1);
  expect(lotsOn(ctx.draft.trades(1), '2026-12-31').reduce((sum, l) => sum + l.quantity, 0)).toBe(4 * S);
});

test('a statement estimate in another depot stays untouched', () => {
  history.apply([{ type: 'saveDepot', depotId: DEPOT + 1, name: 'Andere', bankAccountId: null }]);
  scalableDepot();
  saveEtf(trade('open', '2025-06-30', 10, 900_00, { securityId: 1, source: 'statement', estimated: true, depotId: DEPOT + 1 }));
  const { ctx, entries } = run([file(doc.buy('2025-05-10', 4, 350_00))]);
  expect(entries[0]).toMatchObject({ estimate: null });
  expect(ctx.draft.trades(1).find((t) => t.kind === 'open')).toMatchObject({ quantity: 10 * S, amountCents: 900_00, date: '2025-06-30' });
});

test('a statement estimate without a depot stays untouched', () => {
  saveEtf(trade('open', '2025-06-30', 10, 900_00, { securityId: 1, source: 'statement', estimated: true, depotId: null }));
  const { ctx, entries } = run([file(doc.buy('2025-05-10', 4, 350_00))]);
  expect(entries[0]).toMatchObject({ estimate: null });
  expect(ctx.draft.trades(1).find((t) => t.kind === 'open')).toMatchObject({ quantity: 10 * S, amountCents: 900_00, date: '2025-06-30' });
});

test('a move without a depot takes an estimate with a depot, a known depot leaves an estimate without one alone', () => {
  scalableDepot();
  saveEtf(trade('buy', '2026-01-10', 10, 500_00, { securityId: 1, depotId: DEPOT, source: 'statement', estimated: true }));
  const ctx = contextFor(db, []);
  expect(absorb(ctx, { securityId: 1, depotId: 2, date: '2026-01-01', signed: 2 * S, costCents: null })).toBeNull();
  expect(absorb(ctx, { securityId: 1, depotId: null, date: '2026-01-01', signed: 2 * S, costCents: null })).toEqual({ from: 10 * S, to: 8 * S });
});

test('the facts of a trade use the ISIN in upper case', () => {
  expect(factsOf(doc.buy('2026-01-05', 10, 500_00, { security: { ...EXAMPLE, isin: 'ie00b0000001' } })))
    .toBe(factsOf(doc.buy('2026-01-05', 10, 500_00)));
});

test('a dividend filled from an earlier entry has quantity 0 in the draft', () => {
  scalableDepot();
  saveEtf(trade('dividend', '2026-05-10', 0, 7_00, { securityId: 1, depotId: DEPOT }));
  const existing = db.prepare("SELECT id FROM trades WHERE kind = 'dividend'").get() as { id: number };
  const { ctx, entries } = run([file(doc.dividend('2026-05-10', 4, 7_00))]);
  expect(entries[0]).toMatchObject({ choice: { as: 'fill', tradeId: existing.id } });
  expect(ctx.draft.get(existing.id)).toMatchObject({ quantity: 0, source: 'statement', estimated: false });
  apply(db, ctx.draft);
  expect(db.prepare("SELECT quantity FROM trades WHERE kind = 'dividend'").all()).toEqual([{ quantity: 0 }]);
});

test('an excel estimate of another month is offered but not chosen', () => {
  saveEtf(trade('buy', '2026-01-15', 10, 1000_00, { securityId: 1, source: 'excel', estimated: true }));
  const { entries } = run([file(doc.buy('2026-02-10', 4, 400_00))]);
  expect(entries[0]?.estimates).toEqual([expect.objectContaining({ tradeId: 1 })]);
  expect(entries[0]).toMatchObject({ estimateId: null, estimate: null });
});

test('a chosen estimate of another month is replaced by the settlement', () => {
  saveEtf(trade('buy', '2026-01-15', 10, 1000_00, { securityId: 1, source: 'excel', estimated: true }));
  const buy = doc.buy('2026-02-10', 4, 400_00);
  const { entries } = run([file(buy)], { entries: { [fingerprintOf(buy)]: { estimate: 1 } } });
  expect(entries[0]).toMatchObject({ estimateId: 1, reason: 'estimated', estimate: { from: 10 * S, to: 6 * S } });
});

test('a same-month estimate is chosen automatically, null keeps it open', () => {
  saveEtf(trade('buy', '2026-06-01', 10, 1000_00, { securityId: 1, source: 'excel', estimated: true }));
  const buy = doc.buy('2026-06-10', 4, 400_00);
  expect(run([file(buy)]).entries[0]).toMatchObject({ estimateId: 1, estimate: { from: 10 * S, to: 6 * S } });
  const open = run([file(buy)], { entries: { [fingerprintOf(buy)]: { estimate: null } } });
  expect(open.entries[0]).toMatchObject({ estimateId: null, estimate: null });
});

test('a second settlement cannot use an estimate the first one used up', () => {
  saveEtf(trade('buy', '2026-01-15', 10, 1000_00, { securityId: 1, source: 'excel', estimated: true }));
  const a = doc.buy('2026-02-10', 10, 1000_00, { ref: 'A' });
  const b = doc.buy('2026-02-10', 10, 1000_00, { ref: 'B' });
  const { entries } = run([file(a), file(b)], { entries: { [fingerprintOf(a)]: { estimate: 1 }, [fingerprintOf(b)]: { estimate: 1 } } });
  expect(entries.map((e) => e.estimateId)).toEqual([1, null]);
});

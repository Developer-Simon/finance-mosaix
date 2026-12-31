import { beforeEach, expect, test } from 'vitest';
import type { Db } from '../src/db/database';
import { planExchanges } from '../src/documents/moves';
import { evaluateDocuments } from '../src/documents/plan';
import { fingerprintOf } from '../src/documents/entries';
import type { LedgerHistory } from '../src/ledger/history';
import { getSecurity, holdingAt, lotsOn } from '../src/portfolio';
import { applyPlan, contextFor, doc, file } from './document-helpers';
import { S, saves, security, setup, trade } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
beforeEach(() => { ({ db, history } = setup()); });

// Wertpapier 1 ist der Beispiel ETF (A), 2 das Beispiel Fonds (B) nach dem ersten Umtausch. Depot 1 ist scalable.
const ETF = 1;
const FUND = 2;

const trades = (securityId: number) => getSecurity(db, securityId).trades;
const shares = (securityId: number): number => lotsOn(trades(securityId), '9999-12-31').reduce((sum, lot) => sum + lot.quantity, 0);

/** Depot 1 mit der Depotnummer des Beispiels, damit die Dokumente diesem Depot zugeordnet werden. */
const scalableDepot = (): void => {
  history.apply([
    { type: 'saveDepot', depotId: 1, name: 'Scalable', bankAccountId: null },
    { type: 'setDepotNumber', broker: 'scalable', number: '2345678901', depotId: 1 },
  ]);
};

test('a storno before its trade keeps the trade out of the holdings', () => {
  const buy = doc.buy('2026-01-05', 10, 500_00, { ref: 'B1' });
  applyPlan(db, [file(doc.storno(buy))]);
  const { entries } = applyPlan(db, [file(buy)]);
  expect(entries[0]).toMatchObject({ reason: 'stornoed', choice: { as: 'skip' } });
  expect(trades(ETF)).toEqual([]);
  expect(shares(ETF)).toBe(0);
});

test('a storno after its trade is offered with the trade as option and removes it on remove', () => {
  const buy = doc.buy('2026-01-05', 10, 500_00, { ref: 'B2' });
  applyPlan(db, [file(buy)]);
  const tradeId = trades(ETF)[0]!.id;
  const storno = doc.storno(buy);
  const stornoFile = file(storno);
  const open = applyPlan(db, [stornoFile]);
  expect(open.entries[0]).toMatchObject({ reason: null, choice: null, options: [{ tradeId, quantity: 10 * S, amountCents: 500_00 }] });
  expect(trades(ETF)).toHaveLength(1);

  const decided = applyPlan(db, [stornoFile], { entries: { [fingerprintOf(storno)]: { choice: { as: 'remove', tradeId } } } });
  expect(decided.entries[0]).toMatchObject({ choice: { as: 'remove', tradeId } });
  expect(trades(ETF)).toEqual([]);
  expect(shares(ETF)).toBe(0);
});

test('a storno that arrives with its trade in the same import cancels both', () => {
  const buy = doc.buy('2026-01-05', 10, 500_00, { ref: 'B3' });
  const { entries } = applyPlan(db, [file(buy), file(doc.storno(buy))]);
  expect(entries).toEqual([expect.objectContaining({ reason: 'cancelled' })]);
  expect(trades(ETF)).toEqual([]);
  const later = applyPlan(db, [file(buy)]);
  expect(later.entries[0]).toMatchObject({ reason: 'stornoed' });
  expect(trades(ETF)).toEqual([]);
});

test('a storno with keep leaves the trade in place and is not offered again', () => {
  const buy = doc.buy('2026-01-05', 10, 500_00, { ref: 'B4' });
  applyPlan(db, [file(buy)]);
  const tradeId = trades(ETF)[0]!.id;
  const storno = doc.storno(buy);
  const stornoFile = file(storno);
  applyPlan(db, [stornoFile], { entries: { [fingerprintOf(storno)]: { choice: { as: 'keep' } } } });
  expect(trades(ETF).map((t) => t.id)).toEqual([tradeId]);
  const again = applyPlan(db, [stornoFile]);
  expect(again.entries).toEqual([]);
});

test('a storno without a matching trade is remembered as no match', () => {
  const buy = doc.buy('2026-01-05', 10, 500_00, { ref: 'B5' });
  const { entries } = applyPlan(db, [file(doc.storno(buy))]);
  expect(entries[0]).toMatchObject({ reason: 'no_match', choice: { as: 'keep' }, options: [] });
});

// Umtausch: 60 Stück zu 500 Euro und 40 Stück zu 400 Euro von A, dann 100 Stück A gegen 100 Stück B.
const holdingsOfA = (): void => {
  scalableDepot();
  applyPlan(db, [file(doc.buy('2026-01-05', 60, 500_00, { ref: 'K1' })), file(doc.buy('2026-02-05', 40, 400_00, { ref: 'K2' }))]);
};
const sellOfA = () => trades(ETF).find((t) => t.kind === 'sell')!;
const buyOfB = () => trades(FUND).find((t) => t.kind === 'buy')!;

test('an exchange sells A at cost less tax and buys B at cost', () => {
  holdingsOfA();
  applyPlan(db, [file(doc.exchange('2026-03-05', 100, { taxCents: 42_20 }))]);
  expect(sellOfA()).toMatchObject({ amountCents: 857_80, source: 'statement', estimated: false });
  expect(buyOfB()).toMatchObject({ amountCents: 900_00, source: 'statement', estimated: false });
  expect(holdingAt(trades(ETF), [], '2026-03').realisedCents).toBe(-42_20);
  expect(shares(ETF)).toBe(0);
  expect(shares(FUND)).toBe(100 * S);
});

test('an exchange with zero tax realises nothing', () => {
  holdingsOfA();
  applyPlan(db, [file(doc.exchange('2026-03-05', 100))]);
  expect(sellOfA().amountCents).toBe(900_00);
  expect(holdingAt(trades(ETF), [], '2026-03').realisedCents).toBe(0);
});

test('an older buy of A re-settles the exchange and keeps the tax', () => {
  holdingsOfA();
  applyPlan(db, [file(doc.exchange('2026-03-05', 100, { taxCents: 42_20 }))]);
  applyPlan(db, [file(doc.buy('2025-12-01', 10, 50_00, { ref: 'K3' }))]);
  expect(sellOfA().amountCents).toBe(807_80);
  expect(buyOfB().amountCents).toBe(850_00);
});

test('a hand-changed buy of B keeps the exchange pair as it is', () => {
  holdingsOfA();
  applyPlan(db, [file(doc.exchange('2026-03-05', 100, { taxCents: 42_20 }))]);
  const edited = { ...buyOfB(), amountCents: 910_00 };
  const { id: _id, ...input } = edited;
  history.apply([{ type: 'saveTrade', tradeId: edited.id, trade: input }]);
  applyPlan(db, [file(doc.buy('2025-12-01', 10, 50_00, { ref: 'K4' }))]);
  expect(sellOfA().amountCents).toBe(857_80);
  expect(buyOfB().amountCents).toBe(910_00);
});

test('an exchange out of an opening balance without invest is estimated', () => {
  scalableDepot();
  history.apply([security(ETF, 'Beispiel ETF', { isin: 'IE00B0000001' }), ...[trade('open', '2025-12-31', 100, null, { depotId: 1, source: 'excel' })].map((t, i) => ({ type: 'saveTrade' as const, tradeId: 1 + i, trade: t }))]);
  applyPlan(db, [file(doc.exchange('2026-03-05', 100, { taxCents: 0 }))]);
  expect(sellOfA()).toMatchObject({ estimated: true });
  expect(buyOfB()).toMatchObject({ estimated: true });
});

test('an exchange with too few shares reports the missing quantity', () => {
  scalableDepot();
  applyPlan(db, [file(doc.buy('2026-01-05', 60, 500_00, { ref: 'K5' }))]);
  // Ohne Schreiben: ein Fehlbestand sperrt den Import, die Datenbank würde ihn ablehnen.
  const files = [file(doc.exchange('2026-03-05', 100))];
  const ctx = contextFor(db, files);
  const { entries } = planExchanges(files, ctx);
  expect(entries[0]).toMatchObject({ choice: { as: 'new' }, missing: 40 * S });
});

// Übertrag. Das Depot der Beispiele ist die Nummer 2345678901, das zweite Depot 9999999999, ein drittes 8888888888.
const FIRST_NO = '2345678901';
const SECOND_NO = '9999999999';
const THIRD_NO = '8888888888';
const SECOND = { broker: 'scalable' as const, number: SECOND_NO };
const THIRD = { broker: 'scalable' as const, number: THIRD_NO };
const depotNo = (number: string): number => (db.prepare('SELECT depot_id AS id FROM depot_numbers WHERE number = ?').get(number) as { id: number }).id;
/** Drei Depots mit den Nummern der Beispiele, ids 1 bis 3; neue Depots gleichen Namens würden sonst zusammenfallen. */
const knownDepots = (): void => {
  history.apply([
    { type: 'saveDepot', depotId: 1, name: 'Erstes', bankAccountId: null },
    { type: 'setDepotNumber', broker: 'scalable', number: FIRST_NO, depotId: 1 },
    { type: 'saveDepot', depotId: 2, name: 'Zweites', bankAccountId: null },
    { type: 'setDepotNumber', broker: 'scalable', number: SECOND_NO, depotId: 2 },
    { type: 'saveDepot', depotId: 3, name: 'Drittes', bankAccountId: null },
    { type: 'setDepotNumber', broker: 'scalable', number: THIRD_NO, depotId: 3 },
  ]);
};
const outFirst = (date: string, shares: number) => doc.transfer(date, shares, 'out');
const inFirst = (date: string, shares: number) => doc.transfer(date, shares, 'in');
const outSecond = (date: string, shares: number) => doc.transfer(date, shares, 'out', { depot: SECOND });
const inSecond = (date: string, shares: number) => doc.transfer(date, shares, 'in', { depot: SECOND });
/** Bestand im ersten Depot, aus dem ein Übertrag abgeht. */
const stockFirst = () => file(doc.buy('2026-01-05', 10, 500_00));

/** Übertragene Vorgänge des Wertpapiers in lesbarer Form, ohne Ids und Beträge. */
const transfers = () => trades(ETF).filter((t) => t.kind === 'transfer' || t.kind === 'open')
  .map((t) => ({ kind: t.kind, quantity: t.quantity, date: t.date, depotId: t.depotId, toDepotId: t.toDepotId ?? null }));
const invest = (): number => lotsOn(trades(ETF), '9999-12-31').reduce((sum, lot) => sum + lot.costCents, 0);

test('an outgoing and an incoming position of one transfer become one trade with both origins', () => {
  knownDepots();
  const files = [stockFirst(), file(outFirst('2026-03-01', 10)), file(inSecond('2026-03-01', 10))];
  const { entries } = applyPlan(db, files);
  expect(entries.filter((e) => e.form === 'transfer')).toEqual([expect.objectContaining({ label: 'in', choice: { as: 'new' }, reason: null, missing: 0 })]);
  expect(transfers()).toEqual([{ kind: 'transfer', quantity: 10 * S, date: '2026-03-01', depotId: depotNo(FIRST_NO), toDepotId: depotNo(SECOND_NO) }]);
  // Zweiter Import derselben Belege: beide Herkünfte sind bekannt.
  expect(applyPlan(db, files).entries).toEqual([]);
  expect(trades(ETF)).toHaveLength(2);
});

test('a transfer whose outgoing position comes first ends as one trade in the same way', () => {
  knownDepots();
  applyPlan(db, [stockFirst()]);
  const out = outFirst('2026-03-01', 10);
  const key = applyPlan(db, [file(out)]).entries[0]!.key;
  applyPlan(db, [file(out)], { entries: { [key]: { otherDepot: 'foreign' } } });
  const { entries } = applyPlan(db, [file(inSecond('2026-03-01', 10))]);
  expect(entries[0]).toMatchObject({ choice: { as: 'fill', tradeId: expect.any(Number) }, reason: null });
  expect(transfers()).toEqual([{ kind: 'transfer', quantity: 10 * S, date: '2026-03-01', depotId: depotNo(FIRST_NO), toDepotId: depotNo(SECOND_NO) }]);
});

test('a transfer whose incoming position comes first replaces the opening with the transfer', () => {
  knownDepots();
  const inn = inSecond('2026-03-01', 10);
  const key = applyPlan(db, [file(inn)]).entries[0]!.key;
  applyPlan(db, [file(inn)], { entries: { [key]: { otherDepot: 'foreign' } } });
  applyPlan(db, [stockFirst()]);
  const { entries } = applyPlan(db, [file(outFirst('2026-03-01', 10))]);
  expect(entries[0]).toMatchObject({ label: 'out', choice: { as: 'fill', tradeId: expect.any(Number) } });
  expect(transfers()).toEqual([{ kind: 'transfer', quantity: 10 * S, date: '2026-03-01', depotId: depotNo(FIRST_NO), toDepotId: depotNo(SECOND_NO) }]);
});

test('positions 15 days apart stay separate and are left open', () => {
  knownDepots();
  const { entries } = applyPlan(db, [file(outFirst('2026-03-01', 10)), file(inSecond('2026-03-16', 10))]);
  expect(entries.map((e) => [e.label, e.choice])).toEqual([['out', null], ['in', null]]);
  expect(trades(ETF)).toEqual([]);
});

test('a transfer within one depot creates no trade', () => {
  knownDepots();
  const files = [file(outFirst('2026-03-01', 10)), file(inFirst('2026-03-01', 10))];
  const { entries } = applyPlan(db, files);
  expect(entries).toEqual([expect.objectContaining({ reason: 'same_depot', choice: { as: 'skip' } })]);
  expect(trades(ETF)).toEqual([]);
  expect(applyPlan(db, files).entries).toEqual([]);
});

test('an incoming position is preselected with the one other depot that holds enough shares', () => {
  knownDepots();
  applyPlan(db, [file(doc.buy('2026-01-05', 10, 500_00, { depot: SECOND }))]);
  const { entries } = applyPlan(db, [file(inFirst('2026-03-01', 10))]);
  expect(entries[0]).toMatchObject({ otherDepot: depotNo(SECOND_NO), choice: { as: 'new' } });
  expect(transfers()).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'transfer', depotId: depotNo(SECOND_NO), toDepotId: depotNo(FIRST_NO) })]));
});

test('two other depots with enough shares leave the incoming position open', () => {
  knownDepots();
  applyPlan(db, [file(doc.buy('2026-01-05', 10, 500_00, { depot: SECOND })), file(doc.buy('2026-01-05', 10, 500_00, { depot: THIRD }))]);
  const { entries } = applyPlan(db, [file(inFirst('2026-03-01', 10))]);
  expect(entries[0]).toMatchObject({ otherDepot: null, choice: null });
  expect(trades(ETF)).toHaveLength(2);
});

test('an incoming position from a foreign depot with its invest becomes an opening', () => {
  knownDepots();
  const inn = inFirst('2026-03-01', 10);
  const key = applyPlan(db, [file(inn)]).entries[0]!.key;
  applyPlan(db, [file(inn)], { entries: { [key]: { otherDepot: 'foreign', investCents: 900_00 } } });
  expect(trades(ETF)).toMatchObject([{ kind: 'open', amountCents: 900_00, quantity: 10 * S, depotId: depotNo(FIRST_NO), estimated: false }]);
});

test('an incoming position from a foreign depot without invest keeps the invest open', () => {
  knownDepots();
  const inn = inFirst('2026-03-01', 10);
  const key = applyPlan(db, [file(inn)]).entries[0]!.key;
  applyPlan(db, [file(inn)], { entries: { [key]: { otherDepot: 'foreign', investCents: null } } });
  expect(trades(ETF)).toMatchObject([{ kind: 'open', amountCents: null, quantity: 10 * S, estimated: false }]);
});

test('an outgoing position to a foreign depot becomes a transfer without target', () => {
  knownDepots();
  applyPlan(db, [stockFirst()]);
  const out = outFirst('2026-03-01', 4);
  const key = applyPlan(db, [file(out)]).entries[0]!.key;
  applyPlan(db, [file(out)], { entries: { [key]: { otherDepot: 'foreign' } } });
  expect(trades(ETF)).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'transfer', quantity: 4 * S, toDepotId: null })]));
});

test('the invest is the same before and after a transfer between depots', () => {
  knownDepots();
  applyPlan(db, [stockFirst()]);
  const before = invest();
  applyPlan(db, [file(outFirst('2026-03-01', 10)), file(inSecond('2026-03-01', 10))]);
  expect(invest()).toBe(before);
  expect(lotsOn(trades(ETF), '9999-12-31')).toEqual([expect.objectContaining({ depotId: depotNo(SECOND_NO), quantity: 10 * S })]);
});

test('a transfer before a manual opening is skipped by default', () => {
  knownDepots();
  history.apply([security(1, 'Beispiel ETF', { isin: 'IE00B0000001' }), ...saves(db, trade('open', '2026-06-30', 10, 900_00, { securityId: 1 }))]);
  const { entries } = applyPlan(db, [file(outFirst('2026-05-01', 10))]);
  expect(entries[0]).toMatchObject({ reason: 'before_opening', choice: { as: 'skip' } });
  expect(trades(ETF)).toHaveLength(1);
});

test('transfers without a reference keep their fingerprints in another file order and do not repeat', () => {
  knownDepots();
  applyPlan(db, [stockFirst()]);
  const out = doc.transfer('2026-03-01', 10, 'out', { ref: null });
  const inn = doc.transfer('2026-03-01', 10, 'in', { ref: null, depot: SECOND });
  const { entries } = applyPlan(db, [file(out), file(inn)]);
  expect(entries.filter((e) => e.form === 'transfer')).toEqual([expect.objectContaining({ choice: { as: 'new' } })]);
  expect(transfers()).toEqual([{ kind: 'transfer', quantity: 10 * S, date: '2026-03-01', depotId: depotNo(FIRST_NO), toDepotId: depotNo(SECOND_NO) }]);
  expect(applyPlan(db, [file(inn), file(out)]).entries).toEqual([]);
  expect(transfers()).toHaveLength(1);
});

test('a counterpart without target in the same depot is removed by the incoming position', () => {
  knownDepots();
  applyPlan(db, [stockFirst()]);
  const out = outFirst('2026-03-01', 4);
  const key = applyPlan(db, [file(out)]).entries[0]!.key;
  applyPlan(db, [file(out)], { entries: { [key]: { otherDepot: 'foreign' } } });
  expect(transfers()).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'transfer', toDepotId: null })]));
  const inn = inFirst('2026-03-01', 4);
  const { entries } = applyPlan(db, [file(inn)]);
  expect(entries[0]).toMatchObject({ reason: 'same_depot', choice: { as: 'skip' } });
  expect(transfers().filter((t) => t.kind === 'transfer')).toEqual([]);
  expect(applyPlan(db, [file(out)]).entries).toEqual([]);
});

test('a paired transfer before a manual opening is skipped by default, like a single position', () => {
  knownDepots();
  history.apply([security(1, 'Beispiel ETF', { isin: 'IE00B0000001' }), ...saves(db, trade('open', '2026-06-30', 10, 900_00, { securityId: 1 }))]);
  const { entries } = applyPlan(db, [file(outFirst('2026-05-01', 10)), file(inSecond('2026-05-01', 10))]);
  expect(entries).toEqual([expect.objectContaining({ label: 'in', reason: 'before_opening', choice: { as: 'skip' } })]);
  expect(trades(ETF)).toHaveLength(1);
});

// Übertrag Z (Depot 1, 30 Stück) nach X (Depot 2, 10 Stück) in zwei Importen. Die Reihenfolge ändert nur den Weg, nicht den Endzustand.
const sharesAt = (depotId: number): number => lotsOn(trades(ETF), '9999-12-31')
  .filter((lot) => lot.depotId === depotId).reduce((sum, lot) => sum + lot.quantity, 0);
const splitTransferSetup = (): void => {
  knownDepots();
  applyPlan(db, [file(doc.buy('2026-01-05', 30, 1500_00))]);
};
const splitEndState = () => ({
  transfers: transfers(),
  first: sharesAt(depotNo(FIRST_NO)),
  second: sharesAt(depotNo(SECOND_NO)),
  count: trades(ETF).length,
});

test('a transfer whose incoming position came first does not duplicate when the outgoing position arrives later', () => {
  splitTransferSetup();
  applyPlan(db, [file(inSecond('2026-03-01', 10))]);
  const out = file(outFirst('2026-03-05', 10));
  const { entries } = applyPlan(db, [out]);
  expect(entries).toEqual([expect.objectContaining({ label: 'out', choice: { as: 'fill', tradeId: expect.any(Number) }, missing: 0 })]);
  expect(splitEndState()).toEqual({
    transfers: [{ kind: 'transfer', quantity: 10 * S, date: '2026-03-01', depotId: depotNo(FIRST_NO), toDepotId: depotNo(SECOND_NO) }],
    first: 20 * S, second: 10 * S, count: 2, // Kauf und Übertrag
  });
  expect(applyPlan(db, [out]).entries).toEqual([]);
});

test('a transfer whose outgoing position came first does not duplicate when the incoming position arrives later', () => {
  splitTransferSetup();
  const out = outFirst('2026-03-01', 10);
  const key = applyPlan(db, [file(out)]).entries[0]!.key;
  applyPlan(db, [file(out)], { entries: { [key]: { otherDepot: depotNo(SECOND_NO) } } });
  const inn = file(inSecond('2026-03-05', 10));
  const { entries } = applyPlan(db, [inn]);
  expect(entries).toEqual([expect.objectContaining({ label: 'in', choice: { as: 'fill', tradeId: expect.any(Number) }, missing: 0 })]);
  expect(splitEndState()).toEqual({
    transfers: [{ kind: 'transfer', quantity: 10 * S, date: '2026-03-01', depotId: depotNo(FIRST_NO), toDepotId: depotNo(SECOND_NO) }],
    first: 20 * S, second: 10 * S, count: 2, // Kauf und Übertrag
  });
  expect(applyPlan(db, [inn]).entries).toEqual([]);
});

/** Der ganze Plan ohne zu speichern, mit Depotliste und offenen Stellen. */
const planOf = (files: Parameters<typeof applyPlan>[1], decisions: Parameters<typeof applyPlan>[2] = {}) =>
  evaluateDocuments(db, { files: [...files], depots: {}, interestAccounts: {}, decisions, rows: [], statementIbans: [] }).plan;

test('the plan offers every depot as the other side, also one without a document in the import', () => {
  knownDepots();
  const { depots } = planOf([file(inFirst('2026-03-01', 10))]);
  expect(depots.map((d) => d.name).sort()).toEqual(['Drittes', 'Erstes', 'Zweites']);
});

test('a transfer paired from both documents has a fixed other depot, a single position has not', () => {
  knownDepots();
  const paired = applyPlan(db, [stockFirst(), file(outFirst('2026-03-01', 10)), file(inSecond('2026-03-01', 10))]).entries.find((e) => e.form === 'transfer');
  expect(paired?.depotFixed).toBe(true);
  expect(applyPlan(db, [file(inFirst('2026-04-20', 3))]).entries[0]?.depotFixed).toBeUndefined();
});

test('a skipped transfer without another depot is not open', () => {
  knownDepots();
  const inn = inFirst('2026-03-01', 10);
  const key = planOf([file(inn)]).entries[0]!.key;
  const plan = planOf([file(inn)], { entries: { [key]: { choice: { as: 'skip' } } } });
  expect(plan.entries[0]).toMatchObject({ choice: { as: 'skip' }, otherDepot: null });
  expect(plan.open).toEqual([]);
});

import { beforeEach, expect, test } from 'vitest';
import type { Db } from '../src/db/database';
import { PortfolioDraft, type PlannedSecurity } from '../src/documents';
import type { LedgerHistory } from '../src/ledger/history';
import { getSecurity, listDepots, listSecurities, loadDocumentMemory } from '../src/portfolio';
import { price, security, setup, trade } from './portfolio-helpers';
import { apply, contextFor, doc, EXAMPLE, file } from './document-helpers';

let db: Db;
let history: LedgerHistory;
beforeEach(() => { ({ db, history } = setup()); });

const planned = (target: PlannedSecurity['target'], name: string, isin: string | null, key = `isin:${isin ?? name}`): PlannedSecurity =>
  ({ key, ref: { name, isin, symbol: null }, target, known: 'id' in target });

const tradeRows = (): number => (db.prepare('SELECT COUNT(*) AS n FROM trades').get() as { n: number }).n;
const origin = { broker: 'scalable' as const, fingerprint: 'f1', part: 0, valueDate: null };
const skipped = { broker: 'scalable' as const, fingerprint: 'f2', facts: null, kind: 'skipped' as const };

test('an unchanged draft has no operations', () => {
  expect(new PortfolioDraft(db).ops()).toEqual([]);
});

test('a trade added and removed again leaves no operation', () => {
  const draft = new PortfolioDraft(db);
  const id = draft.add(trade('buy', '2026-01-05', 1, 100_00, { securityId: 1, depotId: null }), origin);
  draft.remove(id);
  expect(draft.ops()).toEqual([]);
});

test('the draft writes nothing to the database', () => {
  const draft = new PortfolioDraft(db);
  const depotId = draft.depot({ create: { name: 'Scalable' } });
  const securityId = draft.security(planned({ create: { name: 'Beispiel ETF' } }, 'Beispiel ETF', 'IE00B0000001'));
  draft.add(trade('buy', '2026-01-05', 1, 100_00, { securityId, depotId }), origin);
  expect(draft.ops().length).toBeGreaterThan(0);
  expect(listDepots(db)).toEqual([]);
  expect(listSecurities(db)).toEqual([]);
  expect(tradeRows()).toBe(0);
});

test('new ids start at the next free id and count on inside the draft', () => {
  const draft = new PortfolioDraft(db);
  expect(draft.depot({ create: { name: 'Eins' } })).toBe(1);
  expect(draft.depot({ create: { name: 'Zwei' } })).toBe(2);
  expect(draft.add(trade('buy', '2026-01-05', 1, 100_00, { securityId: 1 }))).toBe(1);
  expect(draft.add(trade('buy', '2026-01-06', 1, 100_00, { securityId: 1 }))).toBe(2);
});

test('the same new depot name gives one depot', () => {
  const draft = new PortfolioDraft(db);
  expect(draft.depot({ create: { name: 'Scalable' } })).toBe(draft.depot({ create: { name: 'Scalable' } }));
  expect(draft.ops().filter((op) => op.type === 'saveDepot')).toHaveLength(1);
});

test('a known depot number and a known depot are not written again', () => {
  history.apply([{ type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: null }, { type: 'setDepotNumber', broker: 'scalable', number: '2345678901', depotId: 1 }]);
  const draft = new PortfolioDraft(db);
  draft.number({ broker: 'scalable', number: '2345678901' }, 1);
  draft.skip(skipped);
  expect(draft.depot({ id: 1 })).toBe(1);
  expect(draft.ops()).toEqual([{ type: 'skipDocument', broker: 'scalable', fingerprint: 'f2', facts: null, kind: 'skipped', on: true }]);
});

test('a document that is already skipped is not skipped again', () => {
  history.apply([{ type: 'skipDocument', broker: 'scalable', fingerprint: 'f2', facts: null, kind: 'skipped', on: true }]);
  const draft = new PortfolioDraft(db);
  draft.skip(skipped);
  expect(draft.ops()).toEqual([]);
});

test('a mark is only written when it changes the stored value', () => {
  const draft = new PortfolioDraft(db);
  draft.mark(1, 1, null);
  expect(draft.ops()).toEqual([]);
});

test('an ISIN is added to a known security that has none', () => {
  history.apply([security(1, 'Welt ETF')]);
  const draft = new PortfolioDraft(db);
  expect(draft.security(planned({ id: 1 }, 'Welt ETF', 'IE00B0000001'))).toBe(1);
  expect(draft.ops()).toEqual([{ type: 'saveSecurity', securityId: 1, name: 'Welt ETF', isin: 'IE00B0000001', symbol: null, excelCode: null }]);
});

test('a known security chosen under another name gets an alias', () => {
  history.apply([security(1, 'Welt ETF', { isin: 'IE00B0000001' })]);
  const draft = new PortfolioDraft(db);
  draft.security(planned({ id: 1 }, 'World ETF', 'IE00B0000001'));
  expect(draft.ops()).toEqual([{ type: 'setSecurityAlias', securityId: 1, name: 'World ETF', code: null }]);
});

test('operations come in the documented order and apply as one batch', () => {
  history.apply([
    { type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: null }, security(1, 'Welt ETF'),
    ...[trade('buy', '2026-01-05', 1, 100_00, { securityId: 1, depotId: 1 })].map((t) => ({ type: 'saveTrade' as const, tradeId: 1, trade: t })),
  ]);
  const draft = new PortfolioDraft(db);
  const depotId = draft.depot({ create: { name: 'Scalable' } });
  draft.number({ broker: 'scalable', number: '2345678901' }, depotId);
  const newId = draft.security(planned({ create: { name: 'Neu ETF' } }, 'Neu ETF', 'IE00B0000001'));
  draft.security(planned({ id: 1 }, 'Welt ETF', 'IE00B0000009'));
  draft.remove(1);
  const tradeId = draft.add(trade('buy', '2026-02-01', 2, 200_00, { securityId: 1, depotId }), origin);
  draft.skip(skipped);
  draft.setPrice(1, { month: '2026-01', micro: 100_000_000, date: '2026-01-31', provider: 'scalable' });
  draft.mark(depotId, 1, 3);
  expect(draft.ops().map((op) => op.type)).toEqual([
    'saveDepot', 'setDepotNumber', 'saveSecurity', 'saveSecurity', 'deleteTrade', 'saveTrade', 'setTradeOrigin', 'skipDocument',
    'setPrice', 'setQuantityMark',
  ]);
  expect(newId).toBe(2);
  expect(tradeId).toBe(2);
  apply(db, draft);
  expect(listDepots(db).map((d) => d.name)).toEqual(['Bank A', 'Scalable']);
  expect(getSecurity(db, 1).trades.map((t) => t.id)).toEqual([2]);
  expect(getSecurity(db, 1).security.isin).toBe('IE00B0000009');
  expect(getSecurity(db, 1).prices.map((p) => p.month)).toEqual(['2026-01']);
});

test('the draft lists its trades and prices with the changes applied', () => {
  history.apply([security(1, 'Welt ETF'), price(1, '2026-01', 10)]);
  const draft = new PortfolioDraft(db);
  const id = draft.add(trade('buy', '2026-02-01', 1, 100_00, { securityId: 1 }));
  draft.setPrice(1, { month: '2026-02', micro: 11_000_000, date: '2026-02-28', provider: 'scalable' });
  expect(draft.trades(1).map((t) => t.id)).toEqual([id]);
  expect(draft.prices(1).map((p) => p.month)).toEqual(['2026-01', '2026-02']);
  draft.remove(id);
  expect(draft.trades(1)).toEqual([]);
});

test('contextFor maps the depot and the security of a document', () => {
  const ctx = contextFor(db, [file(doc.buy('2026-01-05', 10, 500_00))]);
  expect(ctx.depotId({ broker: 'scalable', number: '2345678901' })).not.toBeNull();
  expect(ctx.depotId({ broker: 'scalable', number: null })).toBeNull();
  expect(ctx.securityId(EXAMPLE)).toBeGreaterThan(0);
  expect(ctx.used.size).toBe(0);
  apply(db, ctx.draft);
  expect(listDepots(db).map((d) => d.name)).toEqual(['Scalable']);
  expect(listSecurities(db).map((s) => s.security.name)).toEqual(['Beispiel ETF']);
});

test('an unskip removes the mark of a skipped document', () => {
  history.apply([{ type: 'skipDocument', broker: 'scalable', fingerprint: 'f2', facts: null, kind: 'skipped', on: true }]);
  const draft = new PortfolioDraft(db);
  draft.unskip('scalable', 'f2');
  expect(draft.ops()).toEqual([{ type: 'skipDocument', broker: 'scalable', fingerprint: 'f2', facts: null, kind: 'skipped', on: false }]);
  apply(db, draft);
  expect(loadDocumentMemory(db).skipped).toEqual([]);
});

test('an ISIN added to a known security is stored in capitals', () => {
  history.apply([security(1, 'Welt ETF')]);
  const draft = new PortfolioDraft(db);
  draft.security(planned({ id: 1 }, 'Welt ETF', 'ie00b0000001'));
  expect(draft.ops()).toEqual([{ type: 'saveSecurity', securityId: 1, name: 'Welt ETF', isin: 'IE00B0000001', symbol: null, excelCode: null }]);
});

test('a new security gets its ISIN in capitals', () => {
  const draft = new PortfolioDraft(db);
  draft.security(planned({ create: { name: 'Neu ETF' } }, 'Neu ETF', 'ie00b0000002'));
  expect(draft.ops()).toContainEqual(expect.objectContaining({ type: 'saveSecurity', name: 'Neu ETF', isin: 'IE00B0000002' }));
});

test('two skips of one document make one operation', () => {
  const draft = new PortfolioDraft(db);
  draft.skip(skipped);
  draft.skip(skipped);
  expect(draft.ops()).toEqual([{ type: 'skipDocument', broker: 'scalable', fingerprint: 'f2', facts: null, kind: 'skipped', on: true }]);
});

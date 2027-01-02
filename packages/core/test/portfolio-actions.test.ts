import { beforeEach, expect, test } from 'vitest';
import { balanceReport } from '../src/balances';
import type { Db } from '../src/db/database';
import { InvalidAmountError, InvalidTradeError, OversoldError, BookingLinkedError } from '../src/errors';
import type { LedgerHistory } from '../src/ledger/history';
import {
  createTrade, enterPrice, fillInvest, getSecurity, getTrade, listDepots, listSecurities, removeTrade, createDepot, removeDepot, updateDepot,
  removeSecurity, searchTradeBookings, setTradeLink, updateSecurity, updateTrade,
} from '../src/portfolio';
import { price, saves, S, security, setup, split, trade } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
beforeEach(() => { ({ db, history } = setup()); });

const TODAY = '2026-12-23';

const booking = (cents: number, date = '2026-06-05', text = 'Wertpapier'): number =>
  history.apply([{ type: 'create', input: { date, accountId: 1, text, lines: [{ amountCents: cents, categoryId: null }] } }]).created[0]!;

const fields = (date: string, quantity: number, amountCents: number | null) => ({
  depot: null, date, quantity, amountCents, feeCents: 0, priceMicro: null, split: null,
});

test('a new security, a new depot and the trade are one step', () => {
  const { id, securityId } = createTrade(db, history, {
    ...fields('2026-12-01', 10 * S, 500_00), kind: 'buy',
    security: { create: { name: 'Welt ETF', isin: null, symbol: null } }, depot: { create: { name: 'Bank A' } },
  }, TODAY);
  expect(getTrade(db, id).securityId).toBe(securityId);
  expect(listSecurities(db).map((s) => s.security.name)).toEqual(['Welt ETF']);
  expect(listDepots(db).map((d) => d.name)).toEqual(['Bank A']);
  history.undo();
  expect(listSecurities(db)).toEqual([]);
  expect(listDepots(db)).toEqual([]);
  history.redo();
  expect(listSecurities(db)).toHaveLength(1);
  expect(listDepots(db)).toHaveLength(1);
});

test('editing keeps source and link and drops the estimate', () => {
  const b = booking(-500_00);
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-06-04', 10, 500_00, { source: 'excel', estimated: true, transactionId: b }))]);
  updateTrade(db, history, 1, fields('2026-06-04', 10 * S, 510_00), TODAY);
  expect(getTrade(db, 1)).toMatchObject({ source: 'excel', estimated: false, transactionId: b, amountCents: 510_00 });
});

test('an edit or removal that uncovers a sale is refused', () => {
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-01-01', 10, 500_00), trade('sell', '2026-02-01', 10, 600_00))]);
  const before = db.prepare('SELECT * FROM trades ORDER BY id').all();
  let caught: unknown;
  try {
    removeTrade(db, history, 1);
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(OversoldError);
  expect((caught as OversoldError).date).toBe('2026-02-01');
  expect(db.prepare('SELECT * FROM trades ORDER BY id').all()).toEqual(before);
});

test('future dates and months are refused', () => {
  history.apply([security(1, 'Welt ETF')]);
  expect(() => createTrade(db, history, {
    ...fields('2026-12-24', 10 * S, 500_00), kind: 'buy', security: { id: 1 },
  }, TODAY)).toThrow(InvalidTradeError);
  expect(() => enterPrice(db, history, 1, '2027-01', '10', TODAY)).toThrow(InvalidTradeError);
});

test('prices accept expressions, can be cleared and skip no-ops', () => {
  history.apply([security(1, 'Welt ETF')]);
  enterPrice(db, history, 1, '2026-11', '=214,76/95', TODAY);
  expect(getSecurity(db, 1).prices).toEqual([expect.objectContaining({ month: '2026-11', value: { micro: 2260632, expression: '=214,76/95' } })]);
  enterPrice(db, history, 1, '2026-11', '=214,76/95', TODAY);
  history.undo();
  expect(getSecurity(db, 1).prices).toEqual([]);
  enterPrice(db, history, 1, '2026-11', '90', TODAY);
  enterPrice(db, history, 1, '2026-11', '', TODAY);
  expect(getSecurity(db, 1).prices).toEqual([]);
  expect(() => enterPrice(db, history, 1, '2026-11', '0', TODAY)).toThrow(InvalidTradeError);
  expect(() => enterPrice(db, history, 1, '2026-11', '-1', TODAY)).toThrow(InvalidTradeError);
  expect(() => enterPrice(db, history, 1, '2026-11', 'abc', TODAY)).toThrow(InvalidAmountError);
});

test('links refuse openings, splits and deposit bookings but share a booking', () => {
  const linked = booking(-510_00);
  const shared = booking(-100_00, '2026-02-02');
  const deposit = booking(-300_00, '2026-02-03');
  history.apply([
    security(1, 'Welt ETF'),
    ...saves(db, trade('open', '2026-01-01', 10, null), trade('buy', '2026-02-01', 5, 510_00), split('2026-03-01', 2, 1), trade('buy', '2026-02-01', 1, 100_00)),
    { type: 'saveDeposit', depositId: 1, name: 'Festgeld', terms: null, closedOn: null },
    { type: 'linkDeposit', depositId: 1, transactionId: deposit, role: 'open' },
  ]);
  expect(() => setTradeLink(db, history, 1, linked)).toThrow(InvalidTradeError);
  expect(() => setTradeLink(db, history, 3, linked)).toThrow(InvalidTradeError);
  expect(() => setTradeLink(db, history, 2, deposit)).toThrow(BookingLinkedError);
  setTradeLink(db, history, 2, linked);
  setTradeLink(db, history, 4, linked);
  setTradeLink(db, history, 4, shared);
  setTradeLink(db, history, 2, shared);
  expect([getTrade(db, 2).transactionId, getTrade(db, 4).transactionId]).toEqual([shared, shared]);
});

test('filling the invest covers several openings in one step', () => {
  history.apply([security(1, 'Welt ETF'), security(2, 'Muster AG'), ...saves(db, trade('open', '2026-01-01', 10, null), trade('open', '2026-01-01', 5, null), trade('buy', '2026-02-01', 1, 100_00), trade('open', '2026-01-01', 1, null, { securityId: 2 }))]);
  expect(() => fillInvest(db, history, 1, [{ tradeId: 3, amountCents: 100_00 }])).toThrow(InvalidTradeError);
  expect(() => fillInvest(db, history, 1, [{ tradeId: 4, amountCents: 100_00 }])).toThrow(InvalidTradeError);
  fillInvest(db, history, 1, [{ tradeId: 1, amountCents: 900_00 }, { tradeId: 2, amountCents: 300_00 }]);
  expect([getTrade(db, 1).amountCents, getTrade(db, 2).amountCents]).toEqual([900_00, 300_00]);
  history.undo();
  expect([getTrade(db, 1).amountCents, getTrade(db, 2).amountCents]).toEqual([null, null]);
  history.redo();
  expect([getTrade(db, 1).amountCents, getTrade(db, 2).amountCents]).toEqual([900_00, 300_00]);
});

test('no action touches bookings or balances', () => {
  const b = booking(-500_00);
  history.apply([security(1, 'Welt ETF'), { type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: null }]);
  const bookingsBefore = [
    db.prepare('SELECT * FROM transactions ORDER BY id').all(),
    db.prepare('SELECT * FROM transaction_lines ORDER BY id').all(),
  ];
  const balancesBefore = balanceReport(db, '2026-12');

  const { id } = createTrade(db, history, { ...fields('2026-06-04', 10 * S, 500_00), kind: 'buy', security: { id: 1 }, depot: { id: 1 } }, TODAY);
  updateTrade(db, history, id, fields('2026-06-04', 10 * S, 510_00), TODAY);
  setTradeLink(db, history, id, b);
  enterPrice(db, history, 1, '2026-06', '=510/10', TODAY);
  updateSecurity(db, history, 1, { name: 'Welt ETF neu', isin: null, symbol: null });
  updateDepot(db, history, 1, { name: 'Bank B' });
  removeTrade(db, history, id);

  expect([db.prepare('SELECT * FROM transactions ORDER BY id').all(), db.prepare('SELECT * FROM transaction_lines ORDER BY id').all()]).toEqual(bookingsBefore);
  expect(balanceReport(db, '2026-12')).toEqual(balancesBefore);
  expect(searchTradeBookings(db, 'Wertpapier').map((c) => c.transactionId)).toEqual([b]);
});

test('linked bookings are hidden unless asked for; a deposit booking stays hidden', () => {
  history.apply([security(1, 'Welt ETF'), { type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: null }]);
  const a = booking(-300_00);
  const b = booking(-200_00);
  const { id } = createTrade(db, history, { ...fields('2026-06-04', 10 * S, 300_00), kind: 'buy', security: { id: 1 }, depot: { id: 1 } }, TODAY);
  setTradeLink(db, history, id, a);

  expect(searchTradeBookings(db, 'Wertpapier').map((c) => c.transactionId)).not.toContain(a);
  const all = searchTradeBookings(db, 'Wertpapier', true);
  expect(all.find((c) => c.transactionId === a)?.securityName).toBeTruthy();
  expect(all.find((c) => c.transactionId === b)?.securityName).toBeUndefined();

  const c = booking(-100_00);
  const depositId = Number(db.prepare("INSERT INTO deposits (name) VALUES ('Festgeld')").run().lastInsertRowid);
  db.prepare("INSERT INTO deposit_links (transaction_id, deposit_id, role) VALUES (?, ?, 'interest')").run(c, depositId);
  expect(searchTradeBookings(db, 'Wertpapier', true).map((x) => x.transactionId)).not.toContain(c);
});

test('a transfer is created and edited with its target depot', () => {
  history.apply([
    { type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: null },
    { type: 'saveDepot', depotId: 2, name: 'Bank B', bankAccountId: null },
    security(1, 'Welt ETF'),
    ...saves(db, trade('open', '2026-01-01', 10, 300_00, { depotId: 1 })),
  ]);
  const { id } = createTrade(db, history, {
    ...fields('2026-02-05', 3 * S, null), kind: 'transfer', security: { id: 1 }, depot: { id: 1 }, toDepot: { id: 2 },
  }, TODAY);
  expect(getTrade(db, id)).toMatchObject({ kind: 'transfer', depotId: 1, toDepotId: 2, quantity: 3 * S });
  updateTrade(db, history, id, { ...fields('2026-02-06', 4 * S, null), depot: { id: 1 }, toDepot: null }, TODAY);
  expect(getTrade(db, id)).toMatchObject({ kind: 'transfer', toDepotId: null, quantity: 4 * S });
});

test('a transfer into a new depot creates it in the same undo step', () => {
  history.apply([
    { type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: null },
    security(1, 'Welt ETF'),
    ...saves(db, trade('open', '2026-01-01', 10, 300_00, { depotId: 1 })),
  ]);
  const { id } = createTrade(db, history, {
    ...fields('2026-02-05', 3 * S, null), kind: 'transfer', security: { id: 1 }, depot: { id: 1 }, toDepot: { create: { name: 'Bank B' } },
  }, TODAY);
  const target = listDepots(db).find((d) => d.name === 'Bank B')!;
  expect(getTrade(db, id)).toMatchObject({ depotId: 1, toDepotId: target.id });
  history.undo();
  expect(listDepots(db).map((d) => d.name)).toEqual(['Bank A']);
});

test('a depot is created, archived and restored; undo brings the old state back', () => {
  const id = createDepot(db, history, { name: 'Bank A', bankAccountId: null });
  expect(listDepots(db)).toEqual([{ id, name: 'Bank A', bankAccountId: null, archived: false }]);
  updateDepot(db, history, id, { archived: true });
  updateDepot(db, history, id, { name: 'Bank B' });
  expect(listDepots(db)).toEqual([{ id, name: 'Bank B', bankAccountId: null, archived: true }]);
  history.undo();
  history.undo();
  expect(listDepots(db)).toEqual([{ id, name: 'Bank A', bankAccountId: null, archived: false }]);
  removeDepot(db, history, id);
  expect(listDepots(db)).toEqual([]);
});

test('removing a security removes its trades and prices and keeps the bookings', () => {
  const b = booking(-500_00);
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-06-04', 10, 500_00, { transactionId: b })), price(1, '2026-06', 50)]);
  removeSecurity(db, history, 1);
  const count = (table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  expect([count('trades'), count('security_prices'), count('transactions')]).toEqual([0, 0, 1]);
});

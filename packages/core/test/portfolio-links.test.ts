import { beforeEach, expect, test } from 'vitest';
import { createBankAccount, mergeBankAccounts } from '../src/balances';
import type { Db } from '../src/db/database';
import { combineTransactions } from '../src/ledger/combineActions';
import { duplicateCheck, mergeDuplicate } from '../src/ledger/duplicateActions';
import type { LedgerHistory } from '../src/ledger/history';
import { InvalidTradeError } from '../src/errors';
import { updateTrade, getTrade, listDepots, listSecurities, setTradeLink, suggestTradeBookings, type PortfolioOp } from '../src/portfolio';
import { saves, security, setup, trade } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
beforeEach(() => { ({ db, history } = setup()); });

const booking = (cents: number, date = '2026-06-05'): number =>
  history.apply([{ type: 'create', input: { date, accountId: 1, text: 'Wertpapier', lines: [{ amountCents: cents, categoryId: null }] } }]).created[0]!;
const depot = (depotId: number, name: string): PortfolioOp => ({ type: 'saveDepot', depotId, name, bankAccountId: null });

test('bank accounts may vanish between a depot change and its undo', () => {
  const [from, into] = ['Verrechnung', 'Giro neu'].map((name) => createBankAccount(db, { name, kind: 'giro' }).id) as [number, number];
  history.apply([{ type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: from }]);
  history.apply([depot(1, 'Bank B')]);
  history.undo();
  mergeBankAccounts(db, from, into);
  expect(listDepots(db)).toEqual([{ id: 1, name: 'Bank A', bankAccountId: into, archived: false }]);
  history.redo();
  history.undo();
  expect(listDepots(db)).toEqual([{ id: 1, name: 'Bank A', bankAccountId: null, archived: false }]);
});

test('combining bookings moves all trades to the remaining one', () => {
  const a = booking(-500_00);
  const b = booking(-100_00);
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-06-04', 10, 500_00, { transactionId: a }), trade('buy', '2026-06-04', 2, 100_00, { transactionId: b }))]);
  combineTransactions(db, history, [a, b]);
  const links = [getTrade(db, 1).transactionId, getTrade(db, 2).transactionId];
  expect(links[0]).not.toBeNull();
  expect(links[1]).toBe(links[0]);
  history.undo();
  expect([getTrade(db, 1).transactionId, getTrade(db, 2).transactionId]).toEqual([a, b]);
});

test('merging a duplicate moves the trades of the removed booking to the remaining one', () => {
  const a = booking(-500_00);
  const b = booking(-500_00, '2026-06-06');
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-06-04', 10, 500_00, { transactionId: b }))]);
  const result = mergeDuplicate(db, history, [a, b], duplicateCheck(db, [a, b]).preset);
  expect(result.deleted).toEqual([b]);
  expect(getTrade(db, 1).transactionId).toBe(a);
  history.undo();
  expect(getTrade(db, 1).transactionId).toBe(b);
  history.redo();
  expect(getTrade(db, 1).transactionId).toBe(a);
});

test('suggestions need the same signed amount, five days and a free booking', () => {
  const near = booking(-500_00, '2026-06-06');
  const exact = booking(-500_00, '2026-06-04');
  booking(500_00, '2026-06-04');
  booking(-500_00, '2026-06-10');
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-06-04', 10, 500_00), trade('buy', '2026-06-04', 1, 500_00), trade('open', '2026-01-01', 1, 500_00))]);
  expect(suggestTradeBookings(db, 1).map((c) => c.transactionId)).toEqual([exact, near]);
  history.apply([{ type: 'linkTrade', tradeId: 2, transactionId: exact }]);
  expect(suggestTradeBookings(db, 1).map((c) => c.transactionId)).toEqual([near]);
  expect(suggestTradeBookings(db, 2)).toEqual([]);
  expect(suggestTradeBookings(db, 3)).toEqual([]);
});

test('aligning an estimated buy takes amount and date from the booking and keeps the quantity, in one step', () => {
  const id = booking(-500_00, '2026-06-05');
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-06-30', 10, 514_00, { estimated: true }))]);
  setTradeLink(db, history, 1, id, true);
  expect(getTrade(db, 1)).toMatchObject({ amountCents: 500_00, date: '2026-06-05', priceMicro: 50_000_000, estimated: false, transactionId: id, quantity: 1_000_000_000 });
  history.undo();
  expect(getTrade(db, 1)).toMatchObject({ amountCents: 514_00, date: '2026-06-30', estimated: true, transactionId: null });
});

test('an income cannot be taken as the amount of a buy', () => {
  const id = booking(500_00);
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-06-04', 10, 514_00, { estimated: true }))]);
  expect(() => setTradeLink(db, history, 1, id, true)).toThrow();
  expect(getTrade(db, 1).transactionId).toBeNull();
});

test('a buy turned into a free credit loses its booking', () => {
  const b = booking(-500_00);
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-06-04', 10, 500_00, { transactionId: b }))]);
  updateTrade(db, history, 1, { depot: null, date: '2026-06-04', quantity: getTrade(db, 1).quantity, amountCents: 0, feeCents: 0, priceMicro: null, split: null }, '2026-12-29');
  expect(getTrade(db, 1)).toMatchObject({ amountCents: 0, transactionId: null });
});

test('a transfer takes no booking and no suggestion', () => {
  history.apply([
    depot(1, 'Bank A'), depot(2, 'Bank B'), security(1, 'Welt ETF'),
    ...saves(db, trade('open', '2026-01-01', 10, 300_00, { depotId: 1 }), trade('transfer', '2026-02-05', 3, null, { depotId: 1, toDepotId: 2 })),
  ]);
  const id = listSecurities(db)[0]!.trades.find((t) => t.kind === 'transfer')!.id;
  expect(() => setTradeLink(db, history, id, booking(300_00))).toThrow(InvalidTradeError);
  expect(suggestTradeBookings(db, id)).toEqual([]);
});

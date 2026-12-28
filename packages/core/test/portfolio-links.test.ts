import { beforeEach, expect, test } from 'vitest';
import { createBankAccount, mergeBankAccounts } from '../src/balances';
import type { Db } from '../src/db/database';
import { combineTransactions } from '../src/ledger/combineActions';
import { duplicateCheck, mergeDuplicate } from '../src/ledger/duplicateActions';
import type { LedgerHistory } from '../src/ledger/history';
import { getTrade, listDepots, suggestTradeBookings, type PortfolioOp } from '../src/portfolio';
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
  expect(listDepots(db)).toEqual([{ id: 1, name: 'Bank A', bankAccountId: into }]);
  history.redo();
  history.undo();
  expect(listDepots(db)).toEqual([{ id: 1, name: 'Bank A', bankAccountId: null }]);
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

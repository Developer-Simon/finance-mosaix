import { beforeEach, expect, test } from 'vitest';
import { createBankAccount } from '../src/balances/bankAccounts';
import { setBalance } from '../src/balances/actions';
import type { Db } from '../src/db/database';
import { savingsToDeposit } from '../src/deposits/convert';
import type { LedgerHistory } from '../src/ledger/history';
import { findSecurity, getSecurity, getTrade, listDepots, listSecurities, type PortfolioOp } from '../src/portfolio';
import { price, saves, security, setup, split, trade } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
beforeEach(() => { ({ db, history } = setup()); });

const state = (): unknown => ({ securities: listSecurities(db), depots: listDepots(db), aliases: db.prepare('SELECT * FROM security_aliases ORDER BY source_name').all() });
const booking = (cents: number, date = '2026-06-05'): number =>
  history.apply([{ type: 'create', input: { date, accountId: 1, text: 'Wertpapier', lines: [{ amountCents: cents, categoryId: null }] } }]).created[0]!;
const depot = (depotId: number, name: string): PortfolioOp => ({ type: 'saveDepot', depotId, name, bankAccountId: null });

test('every operation is one undo step', () => {
  history.apply([depot(1, 'Bank A'), security(1, 'Welt ETF', { isin: 'ie00b4l5y983', excelCode: 'A1' }), security(2, 'Muster AG')]);
  history.apply([...saves(db, trade('buy', '2026-01-05', 10, 500_00, { depotId: 1 }), trade('buy', '2026-01-06', 1, 5_00, { securityId: 2 })), price(1, '2026-01', 51), price(2, '2026-01', 5)]);
  expect(getSecurity(db, 1).security.isin).toBe('IE00B4L5Y983');
  const steps: PortfolioOp[][] = [
    [security(1, 'Welt neu', { isin: 'IE00B4L5Y983' })], [{ type: 'deleteSecurity', securityId: 1 }], [{ type: 'mergeSecurity', fromId: 2, intoId: 1 }],
    [depot(1, 'Bank B')], [depot(2, 'Neu')], saves(db, trade('sell', '2026-02-01', 3, 200_00)), saves(db, split('2026-02-01', 2, 1)),
    saves(db, trade('dividend', '2026-02-01', 0, 2_00)), [{ type: 'deleteTrade', tradeId: 1 }], [price(1, '2026-01', 60)], [price(1, '2026-02', 60)],
    [{ type: 'saveTrade', tradeId: 1, trade: trade('buy', '2026-01-05', 10, 500_00, { securityId: 2 }) }],
  ];
  for (const ops of steps) {
    const before = state();
    history.apply(ops);
    const after = state();
    expect(after).not.toEqual(before);
    history.undo();
    expect(state()).toEqual(before);
    history.redo();
    expect(state()).toEqual(after);
    history.undo();
  }
});

test('a sale without enough pieces rejects the whole batch and names the sale', () => {
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-01-05', 10, 500_00), trade('sell', '2026-03-01', 8, 480_00))]);
  const before = state();
  expect(() => history.apply([price(1, '2026-01', 50), ...saves(db, trade('sell', '2026-04-01', 3, 100_00))])).toThrow(expect.objectContaining({ code: 'oversold', date: '2026-04-01' }));
  expect(() => history.apply([{ type: 'deleteTrade', tradeId: 1 }])).toThrow(expect.objectContaining({ code: 'oversold', date: '2026-03-01' }));
  expect(() => history.apply([{ type: 'saveTrade', tradeId: 1, trade: trade('buy', '2026-01-05', 7, 500_00) }])).toThrow(expect.objectContaining({ code: 'oversold' }));
  expect(state()).toEqual(before);
});

test('invalid input is rejected', () => {
  history.apply([depot(1, 'Bank A'), security(1, 'Welt ETF', { isin: 'IE00B4L5Y983' }), ...saves(db, trade('buy', '2026-01-05', 1, 1_00, { depotId: 1 }))]);
  const code = (expected: string, ...ops: PortfolioOp[]): void => expect(() => history.apply(ops)).toThrow(expect.objectContaining({ code: expected }));
  code('duplicate_name', security(2, 'welt etf'));
  code('duplicate_name', security(2, 'Anders', { isin: 'IE00B4L5Y983' }));
  code('duplicate_name', depot(2, 'BANK A'));
  code('invalid_trade', security(2, 'Anders', { isin: 'IE123' }));
  code('invalid_trade', { type: 'deleteDepot', depotId: 1 });
  code('invalid_trade', { type: 'mergeSecurity', fromId: 1, intoId: 1 });
  code('invalid_trade', price(1, '2026-13', 5));
  code('invalid_trade', price(1, '2026-01', 0));
  for (const bad of [
    trade('buy', '2026-02-30', 1, 1_00), trade('buy', '2026-02-01', 0, 1_00), trade('buy', '2026-02-01', 1, null), trade('sell', '2026-02-01', 1, -1),
    trade('dividend', '2026-02-01', 1, 1_00), split('2026-02-01', 1, 1), split('2026-02-01', 0, 1), trade('split', '2026-02-01', 0, null),
  ]) code('invalid_trade', ...saves(db, bad));
  code('not_found', ...saves(db, trade('buy', '2026-02-01', 1, 1_00, { securityId: 9 })));
  code('not_found', ...saves(db, trade('buy', '2026-02-01', 1, 1_00, { depotId: 9 })));
});

test('renaming and merging keep old names findable, target prices win', () => {
  history.apply([security(1, 'Welt ETF', { excelCode: 'A1' }), security(2, 'Welt', { isin: 'IE00B4L5Y983', excelCode: 'A2' }),
    ...saves(db, trade('buy', '2026-01-05', 1, 10_00), trade('buy', '2026-01-06', 2, 20_00, { securityId: 2 })),
    price(1, '2026-01', 10), price(2, '2026-01', 11), price(2, '2026-02', 12)]);
  history.apply([security(1, 'Welt Index', { excelCode: 'A1' })]);
  expect(findSecurity(db, { name: 'welt etf', code: 'A1' })?.id).toBe(1);
  history.apply([{ type: 'mergeSecurity', fromId: 2, intoId: 1 }]);
  const merged = getSecurity(db, 1);
  expect(merged.security).toMatchObject({ name: 'Welt Index', isin: 'IE00B4L5Y983', excelCode: 'A1' });
  expect(merged.trades.map((t) => t.id)).toEqual([1, 2]);
  expect(merged.prices.map((p) => p.value?.micro)).toEqual([10_000_000, 12_000_000]);
  expect(findSecurity(db, { name: 'Welt', code: 'A2' })?.id).toBe(1);
  expect(findSecurity(db, { name: 'egal', isin: 'IE00B4L5Y983' })?.id).toBe(1);
  expect(findSecurity(db, { name: 'fremd' })).toBeNull();
});

test('a new security may take over a former name; undo gives the alias back', () => {
  history.apply([security(1, 'Alt')]);
  history.apply([security(1, 'Neu')]);
  const before = state();
  history.apply([security(2, 'Alt')]);
  expect(findSecurity(db, { name: 'Alt' })?.id).toBe(2);
  history.undo();
  expect(state()).toEqual(before);
});

test('setting a price keeps the Excel value; clearing both removes the row', () => {
  history.apply([security(1, 'Welt ETF'), { ...price(1, '2026-01', 10), excel: { micro: 9_000_000, expression: '=9' } } as PortfolioOp]);
  history.apply([price(1, '2026-01', 11)]);
  expect(getSecurity(db, 1).prices).toMatchObject([{ value: { micro: 11_000_000 }, excel: { micro: 9_000_000, expression: '=9' } }]);
  const clear = { ...price(1, '2026-01', 1), value: null } as PortfolioOp;
  history.apply([clear]);
  expect(getSecurity(db, 1).prices).toMatchObject([{ value: null, excel: { micro: 9_000_000 } }]);
  history.apply([{ ...clear, excel: null } as PortfolioOp]);
  expect(getSecurity(db, 1).prices).toEqual([]);
});

test('deleting a booking drops only the link, undo brings it back', () => {
  const id = booking(-500_00);
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-06-04', 10, 500_00, { transactionId: id }))]);
  history.apply([{ type: 'delete', id }]);
  expect(getTrade(db, 1).transactionId).toBeNull();
  history.undo();
  expect(getTrade(db, 1).transactionId).toBe(id);
  history.apply([{ type: 'linkTrade', tradeId: 1, transactionId: null }]);
  expect(getTrade(db, 1).transactionId).toBeNull();
});

test('a savings account that becomes a deposit drops the depot link; undo gives it back', () => {
  const bank = createBankAccount(db, { name: 'Tagesgeld', kind: 'savings', rateMilli: 2500 });
  setBalance(db, history, bank.id, '2026-01', '200');
  history.apply([{ type: 'saveDepot', depotId: 1, name: 'Bank A', bankAccountId: bank.id }]);
  savingsToDeposit(db, history, bank.id);
  expect(listDepots(db)[0]!.bankAccountId).toBeNull();
  history.undo();
  expect(listDepots(db)[0]!.bankAccountId).toBe(bank.id);
});

test('left quantities belong to the undo step and follow a merge', () => {
  history.apply([security(1, 'Welt ETF'), security(2, 'Welt ETF alt'),
    { type: 'setExcelMark', securityId: 2, month: '2026-02', kind: 'quantity', quantity: 14 }]);
  expect(getSecurity(db, 2).marks).toEqual([{ month: '2026-02', kind: 'quantity', quantity: 14 }]);
  history.apply([{ type: 'mergeSecurity', fromId: 2, intoId: 1 }]);
  expect(getSecurity(db, 1).marks).toHaveLength(1);
  history.undo();
  expect(getSecurity(db, 2).marks).toHaveLength(1);
  history.apply([{ type: 'setExcelMark', securityId: 2, month: '2026-02', kind: 'quantity', quantity: null }]);
  expect(getSecurity(db, 2).marks).toEqual([]);
  history.undo();
  history.undo();
  expect(listSecurities(db)).toEqual([]);
});

test('a trade links to a booking of the same batch, aliases are undone', () => {
  const booking = (cents: number) => ({ type: 'create' as const, input: { date: '2026-06-01', accountId: 1, text: 'x', lines: [{ amountCents: cents, categoryId: null }] } });
  const { created } = history.apply([booking(-1), booking(-500_00), security(1, 'Welt ETF'),
    { type: 'setSecurityAlias', securityId: 1, name: 'World ETF', code: 'W1' },
    ...saves(db, trade('buy', '2026-06-01', 5, 500_00)), { type: 'linkNewTrade', tradeId: 1, create: 1 }]);
  expect(getTrade(db, 1).transactionId).toBe(created[1]);
  expect(findSecurity(db, { name: 'World ETF', code: 'W1' })?.id).toBe(1);
  history.undo();
  expect(findSecurity(db, { name: 'World ETF', code: 'W1' })).toBeNull();
  history.redo();
  expect(getTrade(db, 1).transactionId).toBe(created[1]);
});

test('a transfer is stored, undone and redone', () => {
  history.apply([depot(1, 'Bank A'), depot(2, 'Bank B'), security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-01-05', 10, 500_00, { depotId: 1 }))]);
  const before = state();
  history.apply(saves(db, trade('transfer', '2026-02-01', 4, null, { depotId: 1, toDepotId: 2 })));
  expect(getTrade(db, 2)).toMatchObject({ kind: 'transfer', depotId: 1, toDepotId: 2, amountCents: null, transactionId: null });
  const after = state();
  history.undo();
  expect(state()).toEqual(before);
  history.redo();
  expect(state()).toEqual(after);
});

test('a depot used only as a target cannot be deleted', () => {
  history.apply([depot(1, 'Bank A'), depot(2, 'Bank B'), security(1, 'Welt ETF'),
    ...saves(db, trade('buy', '2026-01-05', 10, 500_00, { depotId: 1 }), trade('transfer', '2026-02-01', 4, null, { depotId: 1, toDepotId: 2 }))]);
  expect(() => history.apply([{ type: 'deleteDepot', depotId: 2 }])).toThrow(expect.objectContaining({ code: 'invalid_trade' }));
});

test('a transfer to its own depot is refused, and only a transfer has a target depot', () => {
  history.apply([depot(1, 'Bank A'), depot(2, 'Bank B'), security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-01-05', 10, 500_00, { depotId: 1 }))]);
  expect(() => history.apply(saves(db, trade('transfer', '2026-02-01', 4, null, { depotId: 1, toDepotId: 1 }))))
    .toThrow(expect.objectContaining({ code: 'invalid_trade' }));
  expect(() => history.apply(saves(db, trade('buy', '2026-02-01', 4, 200_00, { depotId: 1, toDepotId: 2 }))))
    .toThrow(expect.objectContaining({ code: 'invalid_trade' }));
});

test('saving a trade again releases its excel mark', () => {
  history.apply([security(1, 'Welt ETF'), ...saves(db, trade('buy', '2026-01-05', 10, 500_00))]);
  history.apply([{ type: 'setExcelMark', securityId: 1, month: '2026-01', kind: 'bridge', quantity: 10, tradeId: 1 }]);
  expect(getSecurity(db, 1).marks).toMatchObject([{ kind: 'bridge', tradeId: 1 }]);
  history.apply([{ type: 'saveTrade', tradeId: 1, trade: trade('buy', '2026-01-05', 10, 501_00) }]);
  expect(getSecurity(db, 1).marks).toMatchObject([{ kind: 'bridge', tradeId: null }]);
  expect(getTrade(db, 1).amountCents).toBe(501_00);
});

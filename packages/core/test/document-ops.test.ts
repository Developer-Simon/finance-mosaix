import { beforeEach, expect, test } from 'vitest';
import { createBankAccount, deleteBankAccount } from '../src/balances';
import type { Db } from '../src/db/database';
import type { LedgerHistory } from '../src/ledger/history';
import type { LedgerOp } from '../src/ledger/types';
import { loadDocumentMemory, nextPortfolioId, type PortfolioOp } from '../src/portfolio';
import { S, security, setup, trade } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
beforeEach(() => { ({ db, history } = setup()); });

const depot = (depotId: number, name: string): PortfolioOp => ({ type: 'saveDepot', depotId, name, bankAccountId: null });
const ORIGIN = { broker: 'trade_republic', fingerprint: 'fp-1', part: 0, valueDate: '2026-01-07' } as const;

/** Zeilen der fünf Tabellen, sortiert, damit die Reihenfolge der Einfügung keine Rolle spielt. */
const dump = (): Record<string, string[]> => Object.fromEntries(
  ['trade_sources', 'skipped_documents', 'depot_numbers', 'depot_quantity_marks', 'bank_rate_changes'].map((table) => [
    table, (db.prepare(`SELECT * FROM ${table}`).all() as object[]).map((row) => JSON.stringify(row)).sort(),
  ]),
);

test('every document op survives undo and redo', () => {
  const bank = createBankAccount(db, { name: 'Tagesgeld', kind: 'savings' }).id;
  const tradeId = nextPortfolioId(db, 'trades');
  const ops: LedgerOp[] = [
    depot(1, 'Bank A'), security(1, 'Welt ETF', { isin: 'IE00BSPL0011' }),
    { type: 'saveTrade', tradeId, trade: trade('buy', '2026-01-05', 10, 500_00, { depotId: 1 }) },
    { type: 'setTradeOrigin', tradeId, origin: ORIGIN },
    { type: 'skipDocument', broker: 'scalable', fingerprint: 'fp-2', facts: 'Storno 2026-01-08', kind: 'storno', on: true },
    { type: 'setDepotNumber', broker: 'trade_republic', number: '1234567890', depotId: 1 },
    { type: 'setQuantityMark', depotId: 1, securityId: 1, difference: 2 * S },
    { type: 'setRateChanges', bankAccountId: bank, changes: [{ from: '2026-01-01', rateMilli: 2750 }] },
  ];
  const before = dump();
  history.apply(ops);
  const after = dump();
  expect(after).not.toEqual(before);
  expect(after.trade_sources).toHaveLength(1);
  expect(after.skipped_documents).toHaveLength(1);
  expect(after.depot_numbers).toHaveLength(1);
  expect(after.depot_quantity_marks).toHaveLength(1);
  expect(after.bank_rate_changes).toHaveLength(1);

  history.undo();
  expect(dump()).toEqual(before);
  history.redo();
  expect(dump()).toEqual(after);
});

test('undoing an unrelated trade keeps marks and origins', () => {
  const tradeId = nextPortfolioId(db, 'trades');
  history.apply([
    depot(1, 'Bank A'), security(1, 'Welt ETF'),
    { type: 'saveTrade', tradeId, trade: trade('buy', '2026-01-05', 10, 500_00, { depotId: 1 }) },
    { type: 'setTradeOrigin', tradeId, origin: ORIGIN },
    { type: 'setQuantityMark', depotId: 1, securityId: 1, difference: 2 * S },
  ]);
  const before = loadDocumentMemory(db);
  expect(before.origins).toEqual([{ ...ORIGIN, tradeId }]);

  history.apply([security(2, 'Muster AG'), { type: 'saveTrade', tradeId: nextPortfolioId(db, 'trades'), trade: trade('buy', '2026-02-01', 1, 5_00, { securityId: 2 }) }]);
  expect(loadDocumentMemory(db)).toEqual(before);
  history.undo();
  expect(loadDocumentMemory(db)).toEqual(before);
});

test('editing a trade by hand keeps its origin', () => {
  const tradeId = nextPortfolioId(db, 'trades');
  history.apply([
    depot(1, 'Bank A'), security(1, 'Welt ETF'),
    { type: 'saveTrade', tradeId, trade: trade('buy', '2026-01-05', 10, 500_00, { depotId: 1 }) },
    { type: 'setTradeOrigin', tradeId, origin: ORIGIN },
  ]);
  history.apply([{ type: 'saveTrade', tradeId, trade: trade('buy', '2026-01-05', 12, 600_00, { depotId: 1 }) }]);
  expect(loadDocumentMemory(db).origins).toEqual([{ ...ORIGIN, tradeId }]);
});

test('deleting a trade forgets its origin', () => {
  const tradeId = nextPortfolioId(db, 'trades');
  history.apply([
    depot(1, 'Bank A'), security(1, 'Welt ETF'),
    { type: 'saveTrade', tradeId, trade: trade('buy', '2026-01-05', 10, 500_00, { depotId: 1 }) },
    { type: 'setTradeOrigin', tradeId, origin: ORIGIN },
  ]);
  history.apply([{ type: 'deleteTrade', tradeId }]);
  expect(loadDocumentMemory(db).origins).toEqual([]);
});

test('undoing a deleted depot brings its numbers back', () => {
  history.apply([depot(2, 'Bank B'), { type: 'setDepotNumber', broker: 'scalable', number: '2345678901', depotId: 2 }]);
  const before = loadDocumentMemory(db);
  expect(before.numbers).toEqual([{ broker: 'scalable', number: '2345678901', depotId: 2 }]);

  history.apply([{ type: 'deleteDepot', depotId: 2 }]);
  expect(loadDocumentMemory(db).numbers).toEqual([]);
  history.undo();
  expect(loadDocumentMemory(db)).toEqual(before);
});

test('merging securities moves quantity marks and keeps the target mark in the same depot', () => {
  history.apply([
    depot(1, 'Bank A'), depot(2, 'Bank B'), security(1, 'Welt ETF'), security(2, 'Welt ETF alt'),
    { type: 'setQuantityMark', depotId: 1, securityId: 2, difference: 3 * S },
    { type: 'setQuantityMark', depotId: 1, securityId: 1, difference: 7 * S },
    { type: 'setQuantityMark', depotId: 2, securityId: 2, difference: 4 * S },
  ]);
  history.apply([{ type: 'mergeSecurity', fromId: 2, intoId: 1 }]);
  expect(loadDocumentMemory(db).marks).toEqual([
    { depotId: 1, securityId: 1, difference: 7 * S },
    { depotId: 2, securityId: 1, difference: 4 * S },
  ]);
});

test('rate changes of a bank account removed meanwhile are skipped on undo', () => {
  const bank = createBankAccount(db, { name: 'Tagesgeld', kind: 'savings' }).id;
  history.apply([{ type: 'setRateChanges', bankAccountId: bank, changes: [{ from: '2026-01-01', rateMilli: 2750 }, { from: '2026-06-01', rateMilli: 2000 }] }]);
  deleteBankAccount(db, bank);
  expect(() => history.undo()).not.toThrow();
  expect((db.prepare('SELECT COUNT(*) AS n FROM bank_rate_changes WHERE bank_account_id = ?').get(bank) as { n: number }).n).toBe(0);
});

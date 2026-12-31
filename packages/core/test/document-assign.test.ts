import { beforeEach, expect, test } from 'vitest';
import { createBankAccount } from '../src/balances';
import type { Db } from '../src/db/database';
import { assignSecurities, depotKey, proposeDepots, securityKey } from '../src/documents';
import type { LedgerHistory } from '../src/ledger/history';
import { security, setup } from './portfolio-helpers';
import { doc, EXAMPLE, file, IBAN_A, IBAN_B, OTHER } from './document-helpers';

let db: Db;
let history: LedgerHistory;
beforeEach(() => { ({ db, history } = setup()); });

const depot = (depotId: number, name: string, bankAccountId: number | null = null) =>
  ({ type: 'saveDepot', depotId, name, bankAccountId }) as const;

// proposeDepots

test('proposeDepots: a known depot number is settled and points at its depot', () => {
  history.apply([depot(1, 'Bank A'), { type: 'setDepotNumber', broker: 'scalable', number: '2345678901', depotId: 1 }]);
  const out = proposeDepots(db, [file(doc.buy('2026-01-05', 10, 500_00))], []);
  expect(out.depots).toEqual([{
    key: 'scalable|2345678901', broker: 'scalable', number: '2345678901', depotId: 1, suggestion: { id: 1 }, bankAccountId: null, settled: true,
  }]);
});

test('proposeDepots: a new number suggests the depot whose bank account has the document IBAN', () => {
  const bank = createBankAccount(db, { name: 'Verrechnung', iban: IBAN_A }).id;
  history.apply([depot(1, 'Bank A', bank)]);
  const out = proposeDepots(db, [file(doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A }))], []);
  expect(out.depots).toEqual([{
    key: 'scalable|2345678901', broker: 'scalable', number: '2345678901', depotId: null, suggestion: { id: 1 }, bankAccountId: bank, settled: false,
  }]);
});

test('proposeDepots: a new number without a matching bank account suggests a new depot named after the broker', () => {
  const out = proposeDepots(db, [file(doc.buy('2026-01-05', 10, 500_00)), file(doc.buy('2026-01-06', 1, 50_00, { depot: { broker: 'trade_republic', number: '1234567890' } }))], []);
  expect(out.depots.map((d) => [d.key, d.suggestion, d.settled])).toEqual([
    ['scalable|2345678901', { create: { name: 'Scalable' } }, false],
    ['trade_republic|1234567890', { create: { name: 'Trade Republic' } }, false],
  ]);
});

test('proposeDepots: a taken name gets the last four digits of the number', () => {
  history.apply([depot(1, 'Scalable')]);
  const out = proposeDepots(db, [file(doc.buy('2026-01-05', 10, 500_00))], []);
  expect(out.depots[0]?.suggestion).toEqual({ create: { name: 'Scalable 8901' } });
});

test('proposeDepots: two new numbers of Scalable suggest the same new name', () => {
  const out = proposeDepots(db, [
    file(doc.buy('2026-01-05', 10, 500_00)),
    file(doc.buy('2026-01-06', 1, 50_00, { depot: { broker: 'scalable', number: '2345678902' } })),
  ], []);
  expect(out.depots).toHaveLength(2);
  expect(out.depots.map((d) => d.suggestion)).toEqual([{ create: { name: 'Scalable' } }, { create: { name: 'Scalable' } }]);
});

test('proposeDepots: a dividend without depot number creates no entry', () => {
  const out = proposeDepots(db, [file(doc.dividend('2026-03-20', 5, 3_00, { depot: { broker: 'scalable', number: null } }))], []);
  expect(out.depots).toEqual([]);
});

test('proposeDepots: an interest IBAN is settled by a bank account or by a statement of the same import', () => {
  const bank = createBankAccount(db, { name: 'Verrechnung', iban: IBAN_A }).id;
  const out = proposeDepots(db, [
    file(doc.interest(IBAN_A, '2026-04-01', 12_00)),
    file(doc.interest(IBAN_B, '2026-04-01', 8_00)),
  ], []);
  expect(out.interest).toEqual([
    { iban: IBAN_A, bankAccountId: bank, settled: true },
    { iban: IBAN_B, bankAccountId: null, settled: false },
  ]);
  const withStatement = proposeDepots(db, [file(doc.interest(IBAN_B, '2026-04-01', 8_00))], [IBAN_B]);
  expect(withStatement.interest).toEqual([{ iban: IBAN_B, bankAccountId: null, settled: true }]);
});

// assignSecurities

test('assignSecurities: ISIN, then symbol, then alias, then name decide the match', () => {
  history.apply([
    security(1, 'Welt ETF', { isin: 'IE00B0000001', symbol: 'WLT' }),
    security(2, 'Gold ETC', { symbol: 'GLD' }),
    security(3, 'Muster AG'),
    { type: 'setSecurityAlias', securityId: 3, name: 'Muster Alias', code: null },
  ]);
  const out = assignSecurities(db, [
    { name: 'Anderer Name', isin: 'IE00B0000001', symbol: null },
    { name: 'Irgendwas', isin: null, symbol: 'GLD' },
    { name: 'Muster Alias', isin: null, symbol: null },
    { name: 'welt etf', isin: null, symbol: null },
  ], undefined);
  expect(out.map((s) => [s.key, s.target, s.known])).toEqual([
    ['isin:ie00b0000001', { id: 1 }, true],
    ['symbol:gld', { id: 2 }, true],
    ['name:muster alias', { id: 3 }, true],
    ['name:welt etf', { id: 1 }, true],
  ]);
});

test('assignSecurities: a name hit with another ISIN does not count', () => {
  history.apply([security(1, 'Welt ETF', { isin: 'IE00B0000001' })]);
  const out = assignSecurities(db, [{ name: 'Welt ETF', isin: 'IE00B0000009', symbol: null }], undefined);
  expect(out).toEqual([{
    key: 'isin:ie00b0000009', ref: { name: 'Welt ETF', isin: 'IE00B0000009', symbol: null },
    target: { create: { name: 'Welt ETF (IE00B0000009)' } }, known: false,
  }]);
});

test('assignSecurities: without a hit the name of the document is created, with the ISIN behind a taken name', () => {
  history.apply([security(1, 'Welt ETF', { isin: 'IE00B0000001' })]);
  const out = assignSecurities(db, [
    { name: 'Neu AG', isin: null, symbol: null },
    { name: 'Welt ETF', isin: 'IE00B0000009', symbol: null },
  ], undefined);
  expect(out.map((s) => [s.target, s.known])).toEqual([
    [{ create: { name: 'Neu AG' } }, false],
    [{ create: { name: 'Welt ETF (IE00B0000009)' } }, false],
  ]);
});

test('assignSecurities: one ISIN written in two spellings gives one entry', () => {
  const out = assignSecurities(db, [
    { name: 'Beispiel ETF', isin: 'IE00B0000001', symbol: null },
    { name: 'BEISPIEL ETF', isin: 'ie00b0000001', symbol: null },
  ], undefined);
  expect(out).toHaveLength(1);
  expect(securityKey(EXAMPLE)).toBe('isin:ie00b0000001');
});

test('assignSecurities: a decision by key overrides the automatic match', () => {
  history.apply([security(1, 'Welt ETF', { isin: 'IE00B0000001' }), security(2, 'Muster AG')]);
  const out = assignSecurities(db, [{ ...EXAMPLE }, { ...OTHER }], {
    'isin:ie00b0000001': { id: 2 },
    'isin:ie00b0000002': { create: { name: 'Eigener Name' } },
  });
  expect(out.map((s) => [s.key, s.target, s.known])).toEqual([
    ['isin:ie00b0000001', { id: 2 }, true],
    ['isin:ie00b0000002', { create: { name: 'Eigener Name' } }, false],
  ]);
});

test('depotKey joins broker and number', () => {
  expect(depotKey({ broker: 'scalable', number: '2345678901' })).toBe('scalable|2345678901');
});

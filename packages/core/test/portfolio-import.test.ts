import { beforeEach, expect, test } from 'vitest';
import type { Db } from '../src/db/database';
import { DuplicateNameError, NotFoundError } from '../src/errors';
import type { LedgerHistory } from '../src/ledger/history';
import { previewPortfolio, proposePositions } from '../src/import/portfolioImport';
import type { PositionTarget } from '../src/import/portfolioImport';
import type { CommitRequest } from '../src/import/commit';
import type { ParsedPosition, ParsedSheet } from '../src/import/types';
import { saves, security, setup, trade, S } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
beforeEach(() => { ({ db, history } = setup()); });

const pos = (name: string, code: string | null, quantity: number, micro: number | null = null): ParsedPosition =>
  ({ name, code, sheetRow: 1, quantity: Math.round(quantity * S), previousMicro: null, micro, sold: false });
const sheet = (month: string, portfolio: ParsedPosition[] | null): ParsedSheet => ({
  name: month, month, hidden: false, columns: [], rows: [], opening: null, issues: [],
  balances: null, deposits: null, portfolio,
});
const booking = (cents: number, date: string, text = 'Wertpapier'): number =>
  history.apply([{ type: 'create', input: { date, accountId: 1, text, lines: [{ amountCents: cents, categoryId: null }] } }]).created[0]!;

/** Vorschau über ausgewählte Blätter; ohne Spalten und Zuordnungen, nur Depot-Blöcke. */
const preview = (sheets: ParsedSheet[], extra: Partial<CommitRequest> & { positions?: Record<string, PositionTarget> } = {}) =>
  previewPortfolio(db, {
    workbook: { sheets, skipped: [], sha256: 'x' }, sheets: sheets.map((s) => ({ name: s.name, month: s.month! })),
    columns: {}, accounts: {}, decisions: {}, ...extra,
  });

test('a new position proposes a new security without depot', () => {
  const [proposal] = proposePositions(db, [sheet('2026-01', [pos('Gold', null, 10)])]);
  expect(proposal).toEqual({
    key: 'gold|', name: 'Gold', code: null, sheets: ['2026-01'], target: { create: { name: 'Gold', depot: null } }, source: 'new',
  });
});

test('a saved alias or a name match proposes the existing security', () => {
  history.apply([security(1, 'Fonds A'), { type: 'setSecurityAlias', securityId: 1, name: 'Fonds Alt', code: 'X1' }]);
  const [byAlias] = proposePositions(db, [sheet('2026-01', [pos('Fonds Alt', 'X1', 10)])]);
  expect(byAlias).toMatchObject({ target: { securityId: 1 }, source: 'saved' });
  const [byName] = proposePositions(db, [sheet('2026-01', [pos('fonds a', null, 10)])]);
  expect(byName).toMatchObject({ target: { securityId: 1 }, source: 'name' });
});

test('same name with two codes creates two securities, the first keeps its name', () => {
  const sheets = [sheet('2026-01', [pos('Gold', 'G1', 10), pos('Gold', 'G2', 5)])];
  const proposals = proposePositions(db, sheets);
  expect(proposals.map((p) => [p.name, p.target])).toEqual([
    ['Gold', { create: { name: 'Gold', depot: null } }],
    ['Gold (G2)', { create: { name: 'Gold (G2)', depot: null } }],
  ]);
  const review = preview(sheets);
  expect(review.positions.map((p) => p.name)).toEqual(['Gold', 'Gold (G2)']);
});

test('two rows of one sheet cannot share a security', () => {
  history.apply([security(1, 'Fonds A')]);
  const sheets = [sheet('2026-01', [pos('Fonds A', null, 10), pos('Fonds B', null, 5)])];
  expect(() => preview(sheets, { positions: { 'fonds b|': { securityId: 1 } } })).toThrow(DuplicateNameError);
});

test('an unknown security is not found', () => {
  const sheets = [sheet('2026-01', [pos('Fonds A', null, 10)])];
  expect(() => preview(sheets, { positions: { 'fonds a|': { securityId: 99 } } })).toThrow(NotFoundError);
});

test('a new security name that already exists is a duplicate', () => {
  history.apply([security(1, 'Fonds A')]);
  const sheets = [sheet('2026-01', [pos('Fonds Neu', null, 10)])];
  expect(() => preview(sheets, { positions: { 'fonds neu|': { create: { name: 'Fonds A', depot: null } } } }))
    .toThrow(DuplicateNameError);
});

test('an existing booking of the same month is evidence for a buy', () => {
  history.apply([security(1, 'Fonds A')]);
  const id = booking(-20100, '2026-02-10');
  const review = preview([
    sheet('2026-01', [pos('Fonds A', null, 10, 100_000_000)]),
    sheet('2026-02', [pos('Fonds A', null, 12, 100_000_000)]),
  ]);
  const [position] = review.positions;
  const buy = position!.quantities.find((row) => row.side === 'buy')!;
  expect(buy.rest).toBe(2 * S);
  expect(buy.evidence).toEqual([{ ref: id, date: '2026-02-10', text: 'Wertpapier', cents: -20100 }]);
});

test('a booking linked to a trade is no evidence, even when a kept diff row points at it', () => {
  history.apply([security(1, 'Fonds A'), security(2, 'Fonds B')]);
  const id = booking(-20100, '2026-02-10');
  // Die Buchung stammt aus einer früheren Excel-Datei, daher hat sie eine Zeile im Abgleich (Vorgabe: behalten).
  db.prepare("INSERT INTO import_sources (transaction_id, file_name, sheet_name, month, excel_nr, last_imported, imported_at) VALUES (?, 'f.xlsx', '2026-02', '2026-02', 1, ?, 'x')")
    .run(id, JSON.stringify({ text: 'Wertpapier', account: 1, totalCents: -20100, lines: [{ category: null, cents: -20100, expression: null, link: null }] }));
  history.apply(saves(db, trade('buy', '2026-02-10', 2, 20100, { securityId: 2, transactionId: id })));
  const sheets = [
    sheet('2026-01', [pos('Fonds A', null, 10, 100_000_000)]),
    sheet('2026-02', [pos('Fonds A', null, 12, 100_000_000)]),
  ];
  const review = preview(sheets, { decisions: { [`tx:${id}`]: 'keep' } });
  const buy = review.positions[0]!.quantities.find((row) => row.side === 'buy')!;
  expect(buy.evidence).toEqual([]);
});

import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import type { Db } from '../src/db/database';
import { DuplicateNameError, NotFoundError, UnresolvedConflictsError } from '../src/errors';
import type { LedgerHistory } from '../src/ledger/history';
import { listTransactions } from '../src/ledger/transactions';
import { balanceReport } from '../src/balances/report';
import { listDeposits } from '../src/deposits/store';
import { holdingAt } from '../src/portfolio/calc';
import { getSecurity, listDepots, listSecurities } from '../src/portfolio/store';
import { portfolioReport } from '../src/portfolio/report';
import { commitImport, parseWorkbook } from '../src/import';
import { previewPortfolio, proposePositions } from '../src/import/portfolioImport';
import type { PositionTarget } from '../src/import/portfolioImport';
import type { CommitRequest } from '../src/import/commit';
import type { ParsedPosition, ParsedSheet } from '../src/import/types';
import { saves, security, setup, trade, S } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
let backupCalls = 0;
beforeEach(() => { ({ db, history } = setup()); backupCalls = 0; });
const backup = () => { backupCalls++; return 'backup.db'; };

const LABEL = 'Ausgaben/Lebensmittel';
const pos = (name: string, code: string | null, quantity: number, micro: number | null = null): ParsedPosition =>
  ({ name, code, sheetRow: 1, quantity: Math.round(quantity * S), previousMicro: null, micro, sold: false });
/** Blatt mit Depot-Block; mit `lines` zusätzlich Excel-Buchungen auf das Konto „Giro“. */
const sheet = (month: string, portfolio: ParsedPosition[] | null, lines: { nr: number; text: string; cents: number }[] = []): ParsedSheet => ({
  name: month, month, hidden: false,
  columns: lines.length > 0 ? [{ col: 1, letter: 'B', main: 'Ausgaben', sub: 'Lebensmittel', label: LABEL }] : [],
  rows: lines.map((l, i) => ({
    sheetRow: i + 2, excelNr: l.nr, text: l.text, account: 'Giro', totalCents: null, remainderCol: null,
    cells: [{ col: 1, cents: l.cents, kind: 'value', expression: null, linkTo: null, warning: null }],
  })),
  opening: null, issues: [], balances: null, deposits: null, portfolio,
});
/** Import über ausgewählte Blätter, wie der Import der Oberfläche; Standardzuordnung für Konten und Spalten. */
const commit = (sheets: ParsedSheet[], extra: Partial<CommitRequest> = {}) => commitImport(db, history, backup, {
  fileName: 'test.xlsx', data: new Uint8Array(), workbook: { sheets, skipped: [], sha256: 'x' },
  sheets: sheets.map((s) => ({ name: s.name, month: s.month! })), columns: {}, accounts: {}, decisions: {}, ...extra,
});
const sampleBytes = () => new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'SampleDE.xlsx')));
const buyOf = (review: ReturnType<typeof previewPortfolio>, index = 0) =>
  review.positions[index]!.quantities.find((row) => row.side === 'buy')!;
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

test('the sample opens 19 positions', async () => {
  const data = sampleBytes();
  const workbook = await parseWorkbook(data);
  const sheets = [{ name: workbook.sheets[0]!.name, month: '2026-06' }];
  commitImport(db, history, backup, { fileName: 'SampleDE.xlsx', data, workbook, sheets, columns: {}, accounts: {}, decisions: {} });
  const report = portfolioReport(db, { month: '2026-06', through: '2026-06' });
  expect(report.positions).toHaveLength(19);
  expect(report.positions.reduce((sum, p) => sum + p.valueCents, 0)).toBe(210_945_20);
  expect(report.withoutInvest).toHaveLength(19);
  const review = previewPortfolio(db, { workbook, sheets, columns: {}, accounts: {}, decisions: {} });
  expect(review.trades).toBe(0);
  expect(review.prices).toBe(0);
  expect(review.positions.flatMap((p) => p.quantities).filter((row) => row.defaultAction === null)).toEqual([]);
});

test('a buy takes amount, date and link from a booking of the same file', () => {
  const sheets = [
    sheet('2026-01', [pos('Fonds A', null, 10, 100_000_000)]),
    sheet('2026-02', [pos('Fonds A', null, 12, 100_000_000)], [{ nr: 1, text: 'Wertpapier', cents: -20100 }]),
  ];
  commit(sheets);
  const bookingId = (db.prepare("SELECT id FROM transactions WHERE text = 'Wertpapier'").get() as { id: number }).id;
  const [fonds] = listSecurities(db);
  const buy = getSecurity(db, fonds!.security.id).trades.find((t) => t.kind === 'buy')!;
  expect(buy).toMatchObject({ quantity: 2 * S, amountCents: 201_00, estimated: false, transactionId: bookingId });

  history.undo();
  expect(listTransactions(db, {})).toHaveLength(0);
  expect(listSecurities(db)).toHaveLength(0);
  expect(listDepots(db)).toHaveLength(0);

  history.redo();
  const redone = getSecurity(db, listSecurities(db)[0]!.security.id).trades.find((t) => t.kind === 'buy')!;
  expect(redone.transactionId).toBe((db.prepare("SELECT id FROM transactions WHERE text = 'Wertpapier'").get() as { id: number }).id);
});

test('a skipped booking is no evidence', () => {
  const sheets = [
    sheet('2026-01', [pos('Fonds A', null, 10, 100_000_000)]),
    sheet('2026-02', [pos('Fonds A', null, 12, 100_000_000)], [{ nr: 1, text: 'Wertpapier', cents: -20100 }]),
  ];
  const buyKey = 'pf:new:fonds a#2026-02#buy';
  const portfolioDecisions = { [buyKey]: 'booking:row:2026-02#1' as const };
  const review = previewPortfolio(db, {
    workbook: { sheets, skipped: [], sha256: 'x' }, sheets: sheets.map((s) => ({ name: s.name, month: s.month! })),
    columns: {}, accounts: {}, decisions: { '2026-02#1': 'skip' }, portfolioDecisions,
  });
  expect(buyOf(review).defaultAction).toBeNull();
  expect(() => commit(sheets, { decisions: { '2026-02#1': 'skip' }, portfolioDecisions }))
    .toThrow(UnresolvedConflictsError);
  expect(backupCalls).toBe(0);
});

test('a booking already in the book counts, a linked one does not', () => {
  const bookingId = booking(-20100, '2026-02-10');
  const sheets = [
    sheet('2026-01', [pos('Fonds A', null, 10, 100_000_000)]),
    sheet('2026-02', [pos('Fonds A', null, 12, 100_000_000)]),
  ];
  const free = previewPortfolio(db, {
    workbook: { sheets, skipped: [], sha256: 'x' }, sheets: sheets.map((s) => ({ name: s.name, month: s.month! })),
    columns: {}, accounts: {}, decisions: {},
  });
  expect(buyOf(free)).toMatchObject({ defaultAction: `booking:${bookingId}`, evidence: [{ ref: bookingId }] });

  history.apply([security(2, 'Fonds B'), ...saves(db, trade('buy', '2026-02-10', 2, 20100, { securityId: 2, transactionId: bookingId }))]);
  const linked = previewPortfolio(db, {
    workbook: { sheets, skipped: [], sha256: 'x' }, sheets: sheets.map((s) => ({ name: s.name, month: s.month! })),
    columns: {}, accounts: {}, decisions: {},
  });
  expect(buyOf(linked).evidence).toEqual([]);
});

test('the older file moves the opening', () => {
  commit([sheet('2026-01', [pos('Fonds A', null, 10, 100_000_000)])]);
  const securityId = listSecurities(db)[0]!.security.id;
  commit([sheet('2025-01', [pos('Fonds A', null, 5, 90_000_000)])]);
  const data = getSecurity(db, securityId);
  const opens = data.trades.filter((t) => t.kind === 'open');
  expect(opens).toHaveLength(1);
  expect(opens[0]!.date).toBe('2025-01-01');
  expect(holdingAt(data.trades, data.prices, '2026-01').quantity).toBe(10 * S);
});

test('same name with two codes creates two securities', () => {
  const sheets = [sheet('2026-01', [pos('Gold', 'G1', 10, 100_000_000), pos('Gold', 'G2', 5, 100_000_000)])];
  commit(sheets);
  expect(listSecurities(db).map((s) => s.security.name).sort()).toEqual(['Gold', 'Gold (G2)']);
  const again = previewPortfolio(db, { workbook: { sheets, skipped: [], sha256: 'x' }, sheets: [{ name: '2026-01', month: '2026-01' }], columns: {}, accounts: {}, decisions: {} });
  expect(again.positions.flatMap((p) => p.quantities)).toEqual([]);
  commit(sheets);
  expect(listSecurities(db)).toHaveLength(2);
});

test('a new depot is created once', () => {
  commit([sheet('2026-01', [pos('Fonds A', null, 10), pos('Fonds B', null, 5)])], {
    positions: {
      'fonds a|': { create: { name: 'Fonds A', depot: 'new:Bank A' } },
      'fonds b|': { create: { name: 'Fonds B', depot: 'new:Bank A' } },
    },
  });
  const depots = listDepots(db);
  expect(depots.map((d) => d.name)).toEqual(['Bank A']);
  expect(listSecurities(db).flatMap((s) => s.trades.map((t) => t.depotId))).toEqual([depots[0]!.id, depots[0]!.id]);
});

test('bookings, balances and deposits do not depend on the block', async () => {
  const data = sampleBytes();
  const workbook = await parseWorkbook(data);
  const sheets = [{ name: workbook.sheets[0]!.name, month: '2026-06' }];
  const run = (withBlock: boolean) => {
    const env = setup();
    commitImport(env.db, env.history, backup, {
      fileName: 'SampleDE.xlsx', data,
      workbook: { ...workbook, sheets: workbook.sheets.map((s) => (withBlock ? s : { ...s, portfolio: null })) },
      sheets, columns: {}, accounts: {}, decisions: {},
    });
    return { balances: balanceReport(env.db, '2026-06'), deposits: listDeposits(env.db), transactions: listTransactions(env.db, {}) };
  };
  expect(run(true)).toEqual(run(false));
});

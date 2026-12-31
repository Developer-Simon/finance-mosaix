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
import { commitImport, parseWorkbook, previewImport } from '../src/import';
import { previewPortfolio, proposePositions } from '../src/import/portfolioImport';
import type { PositionTarget } from '../src/import/portfolioImport';
import type { CommitRequest } from '../src/import/commit';
import type { PortfolioAction } from '../src/import/portfolioReconcile';
import type { ParsedPosition, ParsedSheet } from '../src/import/types';
import { price, saves, security, setup, trade, S } from './portfolio-helpers';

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
  // Die Buchung kommt aus einer früheren Excel-Datei; ihre Zeile im Abgleich zeigt auf sie.
  commit([sheet('2026-02', null, [{ nr: 1, text: 'Wertpapier', cents: -20100 }])]);
  const bookingId = (db.prepare("SELECT id FROM transactions WHERE text = 'Wertpapier'").get() as { id: number }).id;
  history.apply([security(2, 'Fonds B'), ...saves(db, trade('buy', '2026-02-10', 2, 20100, { securityId: 2, transactionId: bookingId }))]);
  const workbook = {
    sheets: [
      sheet('2026-01', [pos('Fonds A', null, 10, 100_000_000)]),
      sheet('2026-02', [pos('Fonds A', null, 12, 100_000_000)], [{ nr: 1, text: 'Wertpapier', cents: -20100 }]),
    ],
    skipped: [], sha256: 'x',
  };
  const request = { workbook, sheets: workbook.sheets.map((s) => ({ name: s.name, month: s.month! })), columns: {}, accounts: {}, decisions: {} };
  // Der Abgleich hat für die Zeile wirklich einen Eintrag mit der verknüpften Buchung.
  const diffRow = previewImport(db, request).find((d) => d.sheet === '2026-02')!.rows.find((r) => r.key === '2026-02#1');
  expect(diffRow).toBeDefined();
  expect(diffRow!.transactionId).toBe(bookingId);
  const buy = buyOf(previewPortfolio(db, request));
  expect(buy.evidence).toEqual([]);
  expect(buy.defaultAction).toBeNull();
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
  // Dieselbe Depot-Entscheidung ohne skip: die Buchung ist Beleg, der Import gelingt.
  commit(sheets, { portfolioDecisions });
  expect(backupCalls).toBe(1);
  const bookingId = (db.prepare("SELECT id FROM transactions WHERE text = 'Wertpapier'").get() as { id: number }).id;
  const buy = listSecurities(db).flatMap((s) => s.trades).find((t) => t.kind === 'buy')!;
  expect(buy).toMatchObject({ amountCents: 201_00, estimated: false, transactionId: bookingId });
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
  // Der fehlende Teil bis zum Bestand 2026 ist eine Schätzung.
  commit([sheet('2025-01', [pos('Fonds A', null, 5, 90_000_000)])], {
    portfolioDecisions: { [`pf:id:${securityId}#2026-01#bridge`]: 'estimate' },
  });
  const data = getSecurity(db, securityId);
  const opens = data.trades.filter((t) => t.kind === 'open');
  expect(opens).toHaveLength(1);
  expect(opens[0]!.date).toBe('2025-01-01');
  expect(holdingAt(data.trades, data.prices, '2026-01').quantity).toBe(10 * S);
  const bridge = data.trades.find((t) => t.kind === 'buy')!;
  expect(bridge).toMatchObject({ date: '2026-01-01', quantity: 5 * S, estimated: true, transactionId: null });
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

test('a name hit already taken by an earlier row of the sheet is proposed as new', () => {
  history.apply([security(1, 'Gold')]);
  const sheets = [sheet('2026-01', [pos('Gold', 'G1', 10), pos('Gold', 'G2', 5)])];
  expect(proposePositions(db, sheets).map((p) => p.target)).toEqual([
    { securityId: 1 }, { create: { name: 'Gold (G2)', depot: null } },
  ]);
  expect(() => preview(sheets)).not.toThrow();
});

test('an alias hit keeps its security before a name hit', () => {
  history.apply([security(1, 'Gold'), security(2, 'Gold Alt'), { type: 'setSecurityAlias', securityId: 2, name: 'Gold', code: 'G2' }]);
  const sheets = [sheet('2026-01', [pos('Gold', 'G1', 10), pos('Gold', 'G2', 5)])];
  expect(proposePositions(db, sheets).map((p) => p.target)).toEqual([{ securityId: 1 }, { securityId: 2 }]);
  expect(() => preview(sheets)).not.toThrow();
});

test('only priced writes count in the preview', () => {
  history.apply([
    security(1, 'Fonds A'),
    { type: 'setPrice', securityId: 1, month: '2026-01', value: { micro: 90_000_000, expression: null }, date: null, source: 'manual', provider: null, excel: { micro: 95_000_000, expression: null } },
  ]);
  const sheets = [sheet('2026-01', [pos('Fonds A', null, 10, 100_000_000)])];
  const request = (portfolioDecisions: Record<string, PortfolioAction>) => ({
    workbook: { sheets, skipped: [], sha256: 'x' }, sheets: [{ name: '2026-01', month: '2026-01' }],
    columns: {}, accounts: {}, decisions: {}, portfolioDecisions,
  });
  // keep_app schreibt nur den Excel-Stand ohne Wert; das zählt nicht.
  expect(previewPortfolio(db, request({ 'pf-price:id:1#2026-01': 'keep_app' })).prices).toBe(0);
  expect(previewPortfolio(db, request({ 'pf-price:id:1#2026-01': 'take_excel' })).prices).toBe(1);
});

test('a stored price that the Excel row confirms stays as it is', () => {
  history.apply([security(1, 'Fonds A'), price(1, '2026-01', 100)]);
  const sheets = [sheet('2026-01', [pos('Fonds A', null, 10, 100_000_000)])];
  const review = preview(sheets);
  expect(review.prices).toBe(0);
  expect(commit(sheets).prices).toBe(0);
  const stored = getSecurity(db, 1).prices.find((x) => x.month === '2026-01')!;
  expect(stored).toMatchObject({ value: { micro: 100_000_000, expression: null }, source: 'manual', date: null, excel: { micro: 100_000_000, expression: null } });
});

test('an Excel name over 60 characters proposes, previews and commits, and a second import finds the same security', () => {
  const long = `${'A'.repeat(40)} ${'B'.repeat(39)}`;
  const sheets = [sheet('2026-01', [pos(long, 'LX1', 10, 100_000_000)])];
  const [proposal] = proposePositions(db, sheets);
  expect(proposal!.name.length).toBeLessThanOrEqual(60);
  expect(() => preview(sheets)).not.toThrow();
  commit(sheets);
  const [created] = listSecurities(db);
  expect(listSecurities(db)).toHaveLength(1);
  expect(created!.security.name.length).toBeLessThanOrEqual(60);
  expect(proposePositions(db, sheets)[0]).toMatchObject({ target: { securityId: created!.security.id } });
  commit(sheets);
  expect(listSecurities(db)).toHaveLength(1);
});

test('two long names with codes keep their codes within 60 characters and import again without duplicates', () => {
  const long = `${'Fonds '.repeat(9)}Gesamt`;
  const sheets = [sheet('2026-01', [pos(long, 'G1', 10, 100_000_000), pos(long, 'G2', 5, 100_000_000)])];
  const proposals = proposePositions(db, sheets);
  expect(proposals.map((p) => p.name)).toHaveLength(2);
  for (const p of proposals) expect(p.name.length).toBeLessThanOrEqual(60);
  expect(proposals[1]!.name.endsWith(' (G2)')).toBe(true);
  commit(sheets);
  expect(listSecurities(db)).toHaveLength(2);
  commit(sheets);
  expect(listSecurities(db)).toHaveLength(2);
});

const year = (y: string, shares: (month: number) => number): ParsedSheet[] =>
  [1, 2, 3, 12].map((m) => sheet(`${y}-${String(m).padStart(2, '0')}`, [{ ...pos('Fonds A', null, shares(m), 100_000_000), previousMicro: 100_000_000 }]));
/** Import mit „Alle ergänzen“. */
const commitAll = (sheets: ParsedSheet[]) => {
  const rows = preview(sheets).positions.flatMap((p) => p.quantities).filter((r) => r.defaultAction === null);
  return commit(sheets, { portfolioDecisions: Object.fromEntries(rows.map((r) => [r.key, 'estimate' as const])) });
};
const fonds = () => listSecurities(db)[0]!;
const heldAt = (month: string) => holdingAt(fonds().trades, fonds().prices, month).quantity / S;

test('a third file replaces the bridge, undo and redo bring both states back', () => {
  commitAll(year('2026', () => 15));
  commitAll(year('2024', () => 10));
  const before = fonds();
  const bridge = before.trades.find((t) => t.kind === 'buy')!;
  expect(before.marks).toContainEqual({ month: '2026-01', kind: 'bridge', quantity: 15 * S, tradeId: bridge.id });

  commitAll(year('2025', (m) => (m < 3 ? 10 : 15)));
  const after = fonds();
  expect(after.trades.map((t) => [t.kind, t.date])).toEqual([['open', '2024-01-01'], ['buy', '2025-03-31']]);
  expect([heldAt('2025-02'), heldAt('2025-12'), heldAt('2026-01')]).toEqual([10, 15, 15]);
  history.undo();
  expect(fonds()).toEqual(before);
  history.redo();
  expect(fonds()).toEqual(after);
  for (const y of ['2024', '2025', '2026']) {
    const review = preview(year(y, (m) => (y === '2024' || (y === '2025' && m < 3) ? 10 : 15)));
    expect([review.trades, review.prices, review.positions.flatMap((p) => p.quantities)]).toEqual([0, 0, []]);
  }
});

test('a gap between two files closes later without doubling the change', () => {
  commitAll(year('2024', () => 10));
  commitAll(year('2026', () => 15));
  expect(fonds().trades).toHaveLength(2);
  commitAll(year('2025', (m) => (m < 3 ? 10 : 15)));
  expect([fonds().trades.length, heldAt('2025-03'), heldAt('2026-01'), heldAt('2026-12')]).toEqual([2, 15, 15, 15]);
});

test('a bridge saved or deleted by hand is never touched again', () => {
  commitAll(year('2026', () => 15));
  commitAll(year('2024', () => 10));
  const bridge = fonds().trades.find((t) => t.kind === 'buy')!;
  const { id, ...input } = bridge;
  history.apply([{ type: 'saveTrade', tradeId: id, trade: { ...input, amountCents: 1_234_56 } }]);
  expect(fonds().marks.find((m) => m.kind === 'bridge')).toMatchObject({ tradeId: null });
  commitAll(year('2025', (m) => (m < 3 ? 10 : 15)));
  expect(fonds().trades.find((t) => t.id === id)).toMatchObject({ amountCents: 1_234_56, date: '2026-01-01' });
  expect(heldAt('2026-01')).toBe(15);
  history.undo();
  history.undo();
  expect(fonds().marks.find((m) => m.kind === 'bridge')).toMatchObject({ tradeId: id });

  history.apply([{ type: 'deleteTrade', tradeId: id }]);
  expect(fonds().marks.find((m) => m.kind === 'bridge')).toMatchObject({ tradeId: null });
  commitAll(year('2024', () => 10));
  expect(heldAt('2026-01')).toBe(10);
});

test('a merge keeps the bridge with its trade', () => {
  commitAll(year('2026', () => 15));
  commitAll(year('2024', () => 10));
  const from = fonds().security.id;
  const bridge = fonds().trades.find((t) => t.kind === 'buy')!;
  history.apply([security(from + 1, 'Fonds Ziel'), { type: 'setExcelMark', securityId: from + 1, month: '2026-01', kind: 'bridge', quantity: 0 }]);
  history.apply([{ type: 'mergeSecurity', fromId: from, intoId: from + 1 }]);
  expect(getSecurity(db, from + 1).marks.find((m) => m.kind === 'bridge')).toMatchObject({ month: '2026-01', tradeId: bridge.id });
  commitAll(year('2025', (m) => (m < 3 ? 10 : 15)));
  expect([heldAt('2025-03'), heldAt('2026-01')]).toEqual([15, 15]);
  history.undo();
  history.undo();
  expect(getSecurity(db, from).marks.find((m) => m.kind === 'bridge')).toMatchObject({ tradeId: bridge.id });
});

/** 2025 mit den Wertpapieren A und B; danach eine 2026er Datei, die nur A oder die angegebenen Zeilen nennt. */
const yearOne = (): ParsedSheet[] => [sheet('2025-01', [pos('Fonds A', null, 10, 100_000_000), pos('Fonds B', null, 5, 100_000_000)])];
const yearTwo = (rows: ParsedPosition[] = [pos('Fonds A', null, 10, 100_000_000)]): ParsedSheet[] => [sheet('2026-01', rows)];
const idOf = (name: string): number => listSecurities(db).find((s) => s.security.name === name)!.security.id;

test('a position missing from the newer file proposes its sale, which estimate writes', () => {
  commit(yearOne());
  const bId = idOf('Fonds B');
  const row = preview(yearTwo()).positions.find((p) => p.name === 'Fonds B')!.quantities.find((r) => r.side === 'sell')!;
  expect(row).toMatchObject({ month: '2025-12', rest: 5 * S, defaultAction: null });
  commit(yearTwo(), { portfolioDecisions: { [row.key]: 'estimate' } });
  expect(getSecurity(db, bId).trades.find((t) => t.kind === 'sell')).toMatchObject({ quantity: 5 * S, estimated: true, transactionId: null });
});

test('leave keeps the missing sale marked, and a second import does not ask again', () => {
  commit(yearOne());
  const bId = idOf('Fonds B');
  const row = preview(yearTwo()).positions.find((p) => p.name === 'Fonds B')!.quantities.find((r) => r.side === 'sell')!;
  commit(yearTwo(), { portfolioDecisions: { [row.key]: 'leave' } });
  expect(getSecurity(db, bId).trades.filter((t) => t.kind === 'sell')).toEqual([]);
  expect(getSecurity(db, bId).marks).toContainEqual(expect.objectContaining({ month: '2025-12', kind: 'sold', quantity: 5 * S }));
  expect(preview(yearTwo()).positions.flatMap((p) => p.quantities).filter((r) => r.defaultAction === null)).toEqual([]);
  commit(yearTwo());
  expect(getSecurity(db, bId).trades.filter((t) => t.kind === 'sell')).toEqual([]);
});

test('a row skipped in the newer file proposes no sale for its security', () => {
  commit(yearOne());
  const sheets = yearTwo([pos('Fonds A', null, 10, 100_000_000), pos('Fonds B', null, 5, 100_000_000)]);
  const review = preview(sheets, { positions: { 'fonds b|': { skip: true } } });
  expect(review.positions.map((p) => p.name)).not.toContain('Fonds B');
  expect(review.positions.flatMap((p) => p.quantities).filter((r) => r.defaultAction === null)).toEqual([]);
});

test('a security entered by hand without Excel origin proposes no sale', () => {
  commit(yearOne());
  history.apply([security(9, 'Fonds C'), ...saves(db, trade('buy', '2025-06-02', 3, 30_000, { securityId: 9 }))]);
  const review = preview(yearTwo());
  expect(review.positions.map((p) => p.name)).not.toContain('Fonds C');
  // Fonds B aus Excel fehlt in der Datei und hat seinen Verkauf; nur dieser darf offen sein.
  expect(review.positions.filter((p) => p.name !== 'Fonds B').flatMap((p) => p.quantities).filter((r) => r.defaultAction === null)).toEqual([]);
});

/** Blätter mit Z in jedem Monat und B laut `shares`; alle Abweichungen ergänzt. */
const withB = (months: string[], shares: Record<string, number>): ParsedSheet[] => months.map((m) =>
  sheet(m, [pos('Z', null, 1, 100_000_000), ...(shares[m] ? [pos('B', null, shares[m], 100_000_000)] : [])]));
const span = (y: string, from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, i) => `${y}-${String(from + i).padStart(2, '0')}`);
const same = (months: string[], shares: number): Record<string, number> => Object.fromEntries(months.map((m) => [m, shares]));
const tradesB = () => listSecurities(db).find((s) => s.security.name === 'B')!.trades.map((t) => `${t.kind} ${t.date} ${t.quantity / S}`);
const asks = (sheets: ParsedSheet[]) => preview(sheets).positions.flatMap((p) => p.quantities).filter((r) => r.defaultAction === null || r.note === 'bridge');

test('a sale the sheets have shown stays in its month when an older file follows', () => {
  const shares = { ...same([...span('2023', 1, 12), ...span('2024', 1, 8)], 4), '2024-10': 7 };
  const files = [span('2025', 1, 12), span('2024', 1, 8), span('2024', 1, 12), span('2023', 1, 12)];
  for (const months of files) commitAll(withB(months, shares));
  expect(tradesB()).toEqual(['open 2023-01-01 4', 'sell 2024-08-31 4', 'buy 2024-10-31 7', 'sell 2024-10-31 7']);
  for (const months of files) expect(asks(withB(months, shares))).toEqual([]);
});

test('a balancing sale at the end of a month does not count at its start', () => {
  const shares = same([...span('2023', 1, 12), '2024-01'], 5);
  const files = [span('2025', 1, 12), ['2024-01'], span('2023', 1, 12)];
  for (const months of [...files, ['2024-01']]) commitAll(withB(months, shares));
  expect(tradesB()).toEqual(['open 2023-01-01 5', 'sell 2024-01-31 5']);
  for (const months of files) expect(asks(withB(months, shares))).toEqual([]);
});

test('single sheets around a booked buy import without an invalid mark', () => {
  const shares = { '2025-01': 9, '2025-02': 9, '2025-03': 11 };
  booking(-20000, '2025-03-11');
  for (const months of [span('2025', 8, 10), ['2025-01'], ['2025-03'], ['2025-02']]) commitAll(withB(months, shares));
  expect(tradesB()).toEqual(['open 2025-01-01 9', 'buy 2025-03-11 2', 'sell 2025-03-31 11']);
});

test('the code of the Excel row becomes the symbol of a new security', () => {
  commit([sheet('2026-01', [pos('Fonds A', 'A0RPWH', 10, 5_000_000)])]);
  expect(listSecurities(db)[0]!.security).toMatchObject({ symbol: 'A0RPWH', excelCode: 'A0RPWH' });
});

test('an export of a hand-made book with a later opening and an invest changes nothing', () => {
  history.apply([security(1, 'Fonds A'), ...saves(db, trade('buy', '2026-01-05', 10, 500_00, { securityId: 1 }), trade('open', '2026-02-15', 3, 150_00, { securityId: 1 }))]);
  const before = fonds().trades.map(({ kind, date, quantity, amountCents }) => ({ kind, date, quantity, amountCents }));
  const sheets = [sheet('2026-01', [pos('Fonds A', null, 10, 50_000_000)]), sheet('2026-02', [pos('Fonds A', null, 13, 50_000_000)])];
  const review = preview(sheets).positions;
  expect(review.flatMap((p) => p.quantities)).toEqual([]);
  expect(review.every((p) => p.openingMove === null)).toBe(true);
  commit(sheets);
  expect(fonds().trades.map(({ kind, date, quantity, amountCents }) => ({ kind, date, quantity, amountCents }))).toEqual(before);
});

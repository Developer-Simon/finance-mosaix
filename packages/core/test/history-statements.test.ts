import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { createBankAccount } from '../src/balances/bankAccounts';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import type { BookingRef, LedgerOp, StatementLineInput } from '../src/ledger/types';
import { fingerprintOf } from '../src/statements/store';
import { InvalidTransactionError } from '../src/errors';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-histst-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const setup = () => {
  const db = freshDb();
  const bankAccountId = createBankAccount(db, { name: 'Giro' }).id;
  db.prepare("INSERT INTO import_files (file_name, sha256, imported_at, content) VALUES ('a.pdf', 'x', '2026-06-30', X'00')").run();
  return { db, h: new LedgerHistory(db), bankAccountId, fileId: 1 };
};

const line = (date: string, cents: number, text: string, booking: BookingRef, skipped = false): StatementLineInput => ({
  bookingDate: date, valueDate: date, cents, counterparty: null, counterpartyIban: null,
  operation: 'Lastschrift', purpose: text, rawText: text,
  fingerprint: fingerprintOf({ bookingDate: date, cents, rawText: text }), occurrence: 1, skipped, booking,
});

const create = (text: string, cents: number, date = '2026-06-05'): LedgerOp => ({
  type: 'create', input: { date, accountId: 1, text, lines: [{ categoryId: null, amountCents: cents }] },
});

const statementInput = (bankAccountId: number, fileId: number, lines: StatementLineInput[]) => ({
  bankAccountId, from: '2026-06-01', to: '2026-06-30', openingCents: 0, closingCents: 0, fileId, lines,
});

const sourceRows = (db: ReturnType<typeof freshDb>) =>
  db.prepare('SELECT id, transaction_id, transfer_source_id, line_id FROM statement_sources ORDER BY id').all() as Record<string, unknown>[];

test('undo removes statements, lines, pairs and bookings; redo restores them with the same ids', () => {
  const { db, h, bankAccountId, fileId } = setup();
  h.apply([
    create('A', -100), create('B', 100),
    { type: 'importStatements', rebook: [], pairs: [[{ statement: 0, line: 0 }, { statement: 0, line: 1 }]],
      statements: [statementInput(bankAccountId, fileId, [
        line('2026-06-05', -100, 'A', { create: 0 }),
        line('2026-06-06', 100, 'B', { create: 1 }),
      ])] },
  ]);
  const before = sourceRows(db);
  expect(before).toHaveLength(2);
  h.undo();
  expect(db.prepare('SELECT COUNT(*) AS n FROM statements').get()).toEqual({ n: 0 });
  expect(sourceRows(db)).toEqual([]);
  expect(db.prepare('SELECT COUNT(*) AS n FROM transactions').get()).toEqual({ n: 0 });
  h.redo();
  expect(sourceRows(db)).toEqual(before);
});

test('deleting a statement booking keeps its line, undo restores the origin', () => {
  const { db, h, bankAccountId, fileId } = setup();
  h.apply([
    create('A', -100),
    { type: 'importStatements', rebook: [], pairs: [],
      statements: [statementInput(bankAccountId, fileId, [line('2026-06-05', -100, 'A', { create: 0 })])] },
  ]);
  const txId = (db.prepare('SELECT id FROM transactions').get() as { id: number }).id;
  h.apply([{ type: 'delete', id: txId }]);
  expect(sourceRows(db)[0]).toMatchObject({ transaction_id: null });
  h.undo();
  expect(sourceRows(db)[0]).toMatchObject({ transaction_id: txId });
});

test('editing a statement booking keeps the origin through undo and redo', () => {
  const { db, h, bankAccountId, fileId } = setup();
  h.apply([
    create('A', -100),
    { type: 'importStatements', rebook: [], pairs: [],
      statements: [statementInput(bankAccountId, fileId, [line('2026-06-05', -100, 'A', { create: 0 })])] },
  ]);
  const txId = (db.prepare('SELECT id FROM transactions').get() as { id: number }).id;
  h.apply([{ type: 'update', id: txId, input: { date: '2026-06-05', accountId: 1, text: 'Neu', lines: [{ categoryId: null, amountCents: -100 }] } }]);
  expect(sourceRows(db)[0]).toMatchObject({ transaction_id: txId });
  h.undo();
  expect(sourceRows(db)[0]).toMatchObject({ transaction_id: txId });
  h.redo();
  expect(sourceRows(db)[0]).toMatchObject({ transaction_id: txId });
  expect(db.prepare('SELECT text FROM transactions WHERE id = ?').get(txId)).toEqual({ text: 'Neu' });
});

test('undo of an unrelated step on a linked partner keeps both origins', () => {
  const { db, h, bankAccountId, fileId } = setup();
  h.apply([
    create('A', -100), create('B', 100),
    { type: 'importStatements', rebook: [], pairs: [[{ statement: 0, line: 0 }, { statement: 0, line: 1 }]],
      statements: [statementInput(bankAccountId, fileId, [
        line('2026-06-05', -100, 'A', { create: 0 }),
        line('2026-06-06', 100, 'B', { create: 1 }),
      ])] },
  ]);
  const [a, b] = db.prepare('SELECT id FROM transactions ORDER BY id').all() as { id: number }[];
  h.apply([{ type: 'update', id: a!.id, input: { date: '2026-06-05', accountId: 1, text: 'A2', lines: [{ categoryId: null, amountCents: -100 }] } }]);
  h.undo();
  const rows = sourceRows(db);
  expect(rows.map((r) => r.transaction_id)).toEqual([a!.id, b!.id]);
  expect(rows.every((r) => r.transfer_source_id !== null)).toBe(true);
});

test('rebook attaches an earlier deleted line to a new booking, undo detaches it', () => {
  const { db, h, bankAccountId, fileId } = setup();
  h.apply([{ type: 'importStatements', rebook: [], pairs: [],
    statements: [statementInput(bankAccountId, fileId, [line('2026-06-05', -100, 'A', null)])] }]);
  const sourceId = (db.prepare('SELECT id FROM statement_sources').get() as { id: number }).id;
  h.apply([create('A', -100), { type: 'importStatements', statements: [], pairs: [],
    rebook: [{ sourceId, booking: { create: 0 }, skipped: false }] }]);
  const txId = (db.prepare('SELECT id FROM transactions').get() as { id: number }).id;
  expect(sourceRows(db)[0]).toMatchObject({ transaction_id: txId });
  h.undo();
  expect(sourceRows(db)[0]).toMatchObject({ transaction_id: null });
  expect(db.prepare('SELECT COUNT(*) AS n FROM transactions').get()).toEqual({ n: 0 });
});

test('a pair links the booking lines when both are plain', () => {
  const { db, h, bankAccountId, fileId } = setup();
  h.apply([
    create('A', -100), create('B', 100),
    { type: 'importStatements', rebook: [], pairs: [[{ statement: 0, line: 0 }, { statement: 0, line: 1 }]],
      statements: [statementInput(bankAccountId, fileId, [
        line('2026-06-05', -100, 'A', { create: 0 }),
        line('2026-06-06', 100, 'B', { create: 1 }),
      ])] },
  ]);
  const lines = db.prepare('SELECT amount_cents, linked_line_id FROM transaction_lines ORDER BY id').all() as
    { amount_cents: number; linked_line_id: number | null }[];
  expect(lines.map((l) => l.amount_cents)).toEqual([-100, 100]);
  expect(lines.filter((l) => l.linked_line_id !== null)).toHaveLength(1);
});

test('a pair does not link split, linked or Excel bookings', () => {
  const { db, h, bankAccountId, fileId } = setup();
  const excel = { fileName: 'x.xlsx', sheetName: 'Mai', month: '2026-05', excelNr: 7, lastImported: '2026-05-31' };
  const splitA: LedgerOp = { type: 'create', input: { date: '2026-06-05', accountId: 1, text: 'Split', totalCents: -100,
    lines: [{ categoryId: null, amountCents: -60 }, { categoryId: null, amountCents: -40 }] } };
  const excelC: LedgerOp = { ...create('C', -50), source: excel } as LedgerOp;
  h.apply([
    splitA, create('B', 100), excelC, create('D', 50),
    { type: 'importStatements', rebook: [], pairs: [
      [{ statement: 0, line: 0 }, { statement: 0, line: 1 }],
      [{ statement: 0, line: 2 }, { statement: 0, line: 3 }],
    ],
    statements: [statementInput(bankAccountId, fileId, [
      line('2026-06-05', -100, 'Split', { create: 0 }),
      line('2026-06-06', 100, 'B', { create: 1 }),
      line('2026-06-07', -50, 'C', { create: 2 }),
      line('2026-06-08', 50, 'D', { create: 3 }),
    ])] },
  ]);
  const rows = sourceRows(db);
  expect(rows.every((r) => r.transfer_source_id !== null)).toBe(true);
  expect(db.prepare('SELECT COUNT(*) AS n FROM transaction_lines WHERE linked_line_id IS NOT NULL').get()).toEqual({ n: 0 });
});

test('a statement with the same period is stored once', () => {
  const { db, h, bankAccountId, fileId } = setup();
  const lines = [line('2026-06-05', -100, 'A', null), line('2026-06-06', -200, 'B', null)];
  h.apply([{ type: 'importStatements', rebook: [], pairs: [], statements: [statementInput(bankAccountId, fileId, lines)] }]);
  h.apply([{ type: 'importStatements', rebook: [], pairs: [], statements: [statementInput(bankAccountId, fileId, lines)] }]);
  expect(db.prepare('SELECT COUNT(*) AS n FROM statements').get()).toEqual({ n: 1 });
  expect(db.prepare('SELECT COUNT(*) AS n FROM statement_sources').get()).toEqual({ n: 2 });
});

const splitBooking = (): LedgerOp => ({
  type: 'create', input: { date: '2026-06-05', accountId: 1, text: 'Tagesgeld', totalCents: -100,
    lines: [{ categoryId: null, amountCents: -60 }, { categoryId: null, amountCents: -40 }] },
});

test('several lines can point to parts of one booking, undo and redo keep them', () => {
  const { db, h, bankAccountId, fileId } = setup();
  h.apply([
    splitBooking(),
    { type: 'importStatements', rebook: [], pairs: [],
      statements: [statementInput(bankAccountId, fileId, [
        { ...line('2026-06-05', -60, 'Zinsen', { create: 0 }), line: 0 },
        { ...line('2026-06-06', -40, 'Steuer', { create: 0 }), line: 1 },
      ])] },
  ]);
  const lineIds = (db.prepare('SELECT id FROM transaction_lines ORDER BY position').all() as { id: number }[]).map((r) => r.id);
  expect(sourceRows(db).map((r) => r.line_id)).toEqual(lineIds);
  h.undo();
  expect(sourceRows(db)).toEqual([]);
  h.redo();
  expect(sourceRows(db).map((r) => r.line_id)).toEqual(lineIds);
});

test('an unrelated edit and its undo keep the line of each source', () => {
  const { db, h, bankAccountId, fileId } = setup();
  h.apply([
    splitBooking(),
    { type: 'importStatements', rebook: [], pairs: [],
      statements: [statementInput(bankAccountId, fileId, [
        { ...line('2026-06-05', -60, 'Zinsen', { create: 0 }), line: 0 },
        { ...line('2026-06-06', -40, 'Steuer', { create: 0 }), line: 1 },
      ])] },
  ]);
  const txId = (db.prepare('SELECT id FROM transactions').get() as { id: number }).id;
  const before = sourceRows(db);
  const lines = db.prepare('SELECT id, amount_cents FROM transaction_lines WHERE transaction_id = ? ORDER BY position').all(txId) as { id: number; amount_cents: number }[];
  h.apply([{ type: 'update', id: txId, input: { date: '2026-06-05', accountId: 1, text: 'Tagesgeld neu', totalCents: -100,
    lines: lines.map((l) => ({ id: l.id, categoryId: null, amountCents: l.amount_cents })) } }]);
  h.undo();
  expect(sourceRows(db)).toEqual(before);
  expect(db.prepare('SELECT text FROM transactions WHERE id = ?').get(txId)).toEqual({ text: 'Tagesgeld' });
});

test('a line position without a line is rejected', () => {
  const { h, bankAccountId, fileId } = setup();
  h.apply([create('A', -100)]);
  expect(() => h.apply([{ type: 'importStatements', rebook: [], pairs: [],
    statements: [statementInput(bankAccountId, fileId, [{ ...line('2026-06-05', -100, 'A', { create: 0 }), line: 5 }])] }]))
    .toThrow(InvalidTransactionError);
});

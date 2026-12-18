import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { InvalidLinkError } from '../src/errors';
import { seedDefaults } from '../src/ledger/defaults';
import { LedgerHistory } from '../src/ledger/history';
import { getTransaction, listTransactions } from '../src/ledger/transactions';

const freshDb = () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-imp-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const cat = (db: ReturnType<typeof freshDb>, name: string) =>
  (db.prepare('SELECT id FROM categories WHERE name = ? AND parent_id IS NOT NULL').get(name) as { id: number }).id;

test('creates with source and resolves link refs inside one batch', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  const darlehn = cat(db, 'Darlehn');
  const einr = cat(db, 'Einrichtung');
  const src = (excelNr: number) => ({ fileName: 'a.xlsx', sheetName: 'Juni 2026', month: '2026-06', excelNr, lastImported: '{}' });
  const r = h.apply([
    { type: 'create', source: src(20), input: { date: '2026-06-01', dateIsEstimated: true, accountId: 1, text: 'Expense 20', totalCents: -89347,
      lines: [{ categoryId: einr }, { categoryId: darlehn, linkRef: { month: '2026-06', excelNr: 27, categoryId: darlehn } }] } },
    { type: 'create', source: src(27), input: { date: '2026-06-01', dateIsEstimated: true, accountId: 1, text: 'Expense 27', lines: [{ categoryId: darlehn, amountCents: 85099 }] } },
  ]);
  const t20 = getTransaction(db, r.created[0]!);
  const t27 = getTransaction(db, r.created[1]!);
  expect(t20.excelNr).toBe(20);
  expect(t20.lines.map((l) => l.amountCents)).toEqual([-4248, -85099]);
  expect(t20.lines[1]!.linkedLineId).toBe(t27.lines[0]!.id);
  h.undo();
  expect(listTransactions(db, { month: '2026-06' })).toEqual([]);
});

test('an unresolvable link ref rolls back the batch', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  expect(() => h.apply([{ type: 'create', input: { date: '2026-06-01', accountId: 1, text: 'x',
    lines: [{ categoryId: null, linkRef: { month: '2026-06', excelNr: 99, categoryId: cat(db, 'Darlehn') } }] } }])).toThrow(InvalidLinkError);
  expect(listTransactions(db, { month: '2026-06' })).toEqual([]);
});

test('deleting an imported booking leaves a tombstone; re-creating with the same source removes it', () => {
  const db = freshDb();
  const h = new LedgerHistory(db);
  const source = { fileName: 'a.xlsx', sheetName: 'Juni 2026', month: '2026-06', excelNr: 7, lastImported: '{"x":1}' };
  const [id] = h.apply([{ type: 'create', source, input: { date: '2026-06-01', accountId: 1, text: 'A', lines: [{ categoryId: null, amountCents: -1 }] } }]).created;
  h.apply([{ type: 'delete', id: id! }]);
  expect(db.prepare('SELECT month, excel_nr, last_imported FROM import_tombstones').all()).toEqual([{ month: '2026-06', excel_nr: 7, last_imported: '{"x":1}' }]);
  h.apply([{ type: 'create', source, input: { date: '2026-06-01', accountId: 1, text: 'A', lines: [{ categoryId: null, amountCents: -1 }] } }]);
  expect(db.prepare('SELECT count(*) AS n FROM import_tombstones').get()).toEqual({ n: 0 });
  h.apply([{ type: 'tombstone', month: '2026-06', excelNr: 8, lastImported: '{}' }]);
  expect(db.prepare('SELECT excel_nr FROM import_tombstones').all()).toEqual([{ excel_nr: 8 }]);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount } from '../src/ledger/accounts';
import { createCategory, listCategories } from '../src/ledger/categories';
import { createTransaction } from '../src/ledger/transactions';
import { exportYear } from '../src/export';
import { LedgerHistory } from '../src/ledger/history';
import { deleteTransaction } from '../src/ledger/transactions';
import type { LedgerOp, TransactionInput } from '../src/ledger/types';
import { parseWorkbook, proposeAccounts, proposeColumns } from '../src/import';
import type { AccountTarget, CategoryTarget, ParsedSheet } from '../src/import';
import { canonFromSheetRow, canonKey } from '../src/import/canon';
import type { CanonRow, MappingContext } from '../src/import/canon';
import { reconcileSheet } from '../src/import/reconcile';

const MONTH = '2026-06';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-rec-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

const loadSample = async (): Promise<ParsedSheet> => {
  const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'SampleDE.xlsx')));
  return (await parseWorkbook(bytes)).sheets[0]!;
};

const rowOf = (sheet: ParsedSheet, nr: number) => sheet.rows.find((r) => r.excelNr === nr)!;
const txIdOf = (db: Db, nr: number): number =>
  (db.prepare('SELECT transaction_id AS id FROM import_sources WHERE month = ? AND excel_nr = ?').get(MONTH, nr) as { id: number }).id;

/** Legt fehlende Kategorien und Konten an und liefert einen Abbildungskontext mit lauter Ids. */
function buildContext(db: Db, sheet: ParsedSheet): MappingContext {
  const columns = new Map<string, CategoryTarget>();
  for (const p of proposeColumns(db, [sheet])) {
    if ('create' in p.target) {
      const { main, sub, kind } = p.target.create;
      const top = listCategories(db).find((node) => node.name === main);
      const parentId = top?.id ?? createCategory(db, { name: main, parentId: null, kind }).id;
      columns.set(p.label, { categoryId: createCategory(db, { name: sub, parentId, kind }).id });
    } else {
      columns.set(p.label, p.target);
    }
  }
  const accounts = new Map<string | null, AccountTarget>();
  for (const p of proposeAccounts(db, [sheet])) {
    accounts.set(p.name, 'create' in p.target ? { accountId: createAccount(db, p.target.create.name).id } : p.target);
  }
  return { columns, accounts };
}

/** Kanonische Zeile in eine Buchungseingabe übersetzen; Verweise werden zu linkRef. */
function toInput(canon: CanonRow): TransactionInput {
  return {
    date: `${MONTH}-01`,
    dateIsEstimated: true,
    accountId: canon.account as number,
    text: canon.text,
    totalCents: canon.totalCents,
    lines: canon.lines.map((line) => {
      const [month, nr, categoryId] = (line.link ?? '').split('#');
      return {
        categoryId: line.category as number | null,
        amountCents: line.cents,
        expression: line.expression,
        ...(line.link ? { linkRef: { month: month!, excelNr: Number(nr), categoryId: Number(categoryId) } } : {}),
      };
    }),
  };
}

/** Legt alle Zeilen eines Blatts als Buchungen mit Herkunft an (ein LedgerHistory-Schritt). */
function importDirect(db: Db, sheet: ParsedSheet, ctx: MappingContext): void {
  const ops: LedgerOp[] = sheet.rows.map((row) => {
    const canon = canonFromSheetRow(row, sheet, ctx);
    return {
      type: 'create',
      input: toInput(canon),
      source: { fileName: 'SampleDE.xlsx', sheetName: sheet.name, month: MONTH, excelNr: row.excelNr, lastImported: canonKey(canon) },
    };
  });
  new LedgerHistory(db).apply(ops);
}

const emptyCounts = { new: 0, unchanged: 0, excel_changed: 0, app_changed: 0, conflict: 0, missing_in_excel: 0, ignored: 0 };

test('first import: everything is new', async () => {
  const db = freshDb();
  const sheet = await loadSample();
  const diff = reconcileSheet(db, sheet, MONTH, buildContext(db, sheet));
  expect(diff.rows).toHaveLength(62);
  expect(diff.rows.every((r) => r.status === 'new' && r.defaultAction === 'add')).toBe(true);
  expect(diff.counts).toEqual({ ...emptyCounts, new: 62 });
});

test('identical re-import: everything unchanged', async () => {
  const db = freshDb();
  const sheet = await loadSample();
  const ctx = buildContext(db, sheet);
  importDirect(db, sheet, ctx);
  const diff = reconcileSheet(db, sheet, MONTH, ctx);
  expect(diff.counts).toEqual({ ...emptyCounts, unchanged: 62 });
  expect(diff.rows.every((r) => r.defaultAction === 'take_excel' && r.allowed.join() === 'take_excel')).toBe(true);
});

test('excel changed one amount, app changed another text, both changed a third', async () => {
  const db = freshDb();
  const sheet = await loadSample();
  const ctx = buildContext(db, sheet);
  importDirect(db, sheet, ctx);

  const excel = structuredClone(sheet);
  rowOf(excel, 7).cells[0]!.cents = -9530; // Excel-Betrag −95,30
  rowOf(excel, 4).cells[0]!.expression = '=-145-600';
  rowOf(excel, 4).cells[0]!.cents = -74500;
  db.prepare('UPDATE transactions SET text = ? WHERE id = ?').run('REWE', txIdOf(db, 1));
  db.prepare('UPDATE transactions SET text = ? WHERE id = ?').run('Tanken', txIdOf(db, 4));

  const diff = reconcileSheet(db, excel, MONTH, ctx);
  const nr7 = diff.rows.find((r) => r.excelNr === 7)!;
  expect(nr7).toMatchObject({ status: 'excel_changed', defaultAction: 'take_excel', allowed: ['take_excel', 'keep_app'] });
  const nr1 = diff.rows.find((r) => r.excelNr === 1)!;
  expect(nr1).toMatchObject({ status: 'app_changed', defaultAction: 'keep_app', allowed: ['keep_app', 'take_excel'] });
  const nr4 = diff.rows.find((r) => r.excelNr === 4)!;
  expect(nr4).toMatchObject({ status: 'conflict', defaultAction: null, allowed: ['take_excel', 'keep_app'] });
  expect(diff.counts).toMatchObject({ excel_changed: 1, app_changed: 1, conflict: 1, unchanged: 59 });
});

test('a row missing in excel is kept by default; a renumbered row is matched by text and amount', async () => {
  const db = freshDb();
  const sheet = await loadSample();
  const ctx = buildContext(db, sheet);
  importDirect(db, sheet, ctx);

  const excel = structuredClone(sheet);
  excel.rows = excel.rows.filter((r) => r.excelNr !== 49);
  rowOf(excel, 5).excelNr = 69;

  const diff = reconcileSheet(db, excel, MONTH, ctx);
  expect(diff.rows.find((r) => r.excelNr === 49)).toMatchObject({ status: 'missing_in_excel', defaultAction: 'keep', allowed: ['keep', 'delete'] });
  expect(diff.rows.find((r) => r.excelNr === 69)).toMatchObject({ status: 'unchanged', renumbered: true });
  expect(diff.counts).toMatchObject({ unchanged: 61, new: 0, missing_in_excel: 1 });
});

test('tombstones hide unchanged deleted rows and resurface changed ones', async () => {
  const db = freshDb();
  const sheet = await loadSample();
  const ctx = buildContext(db, sheet);
  importDirect(db, sheet, ctx);
  deleteTransaction(db, txIdOf(db, 7));

  const unchanged = reconcileSheet(db, sheet, MONTH, ctx);
  expect(unchanged.counts).toMatchObject({ ignored: 1, unchanged: 61 });
  expect(unchanged.rows.find((r) => r.excelNr === 7)).toBeUndefined();

  const excel = structuredClone(sheet);
  rowOf(excel, 7).cells[0]!.cents = -9530;
  const changed = reconcileSheet(db, excel, MONTH, ctx);
  expect(changed.rows.find((r) => r.excelNr === 7)).toMatchObject({
    status: 'new', previouslyDeleted: true, defaultAction: 'skip', allowed: ['add', 'skip', 'ignore'],
  });
});

test('links are part of the comparison', async () => {
  const db = freshDb();
  const sheet = await loadSample();
  const ctx = buildContext(db, sheet);
  importDirect(db, sheet, ctx);

  const excel = structuredClone(sheet);
  const linkCell = rowOf(excel, 20).cells.find((c) => c.kind === 'link')!;
  linkCell.linkTo = { sheetRow: rowOf(excel, 28).sheetRow, col: linkCell.linkTo!.col };

  const diff = reconcileSheet(db, excel, MONTH, ctx);
  expect(diff.rows.find((r) => r.excelNr === 20)).toMatchObject({ status: 'excel_changed', defaultAction: 'take_excel' });
});

test('two app bookings that are counter-bookings of each other (Nr. 70 and 71) are both adopted', async () => {
  const db = freshDb();
  const accountId = createAccount(db, 'Bank').id;
  const lebensmittel = (db.prepare('SELECT id FROM categories WHERE name = ? AND parent_id IS NOT NULL').get('Lebensmittel') as { id: number }).id;
  // Ein Commit für alle Buchungen: einzeln läuft das unter Windows ins Timeout.
  db.transaction(() => {
    for (let i = 0; i < 69; i++) {
      createTransaction(db, { date: '2026-06-01', accountId, text: `Vorab ${i}`, lines: [{ categoryId: lebensmittel, amountCents: -100 }] });
    }
  })();
  const first = createTransaction(db, { date: '2026-06-30', accountId, text: 'Ausgleich Hin', lines: [{ categoryId: lebensmittel, amountCents: -5000 }] });
  createTransaction(db, {
    date: '2026-06-30', accountId, text: 'Ausgleich Her',
    lines: [{ categoryId: lebensmittel, amountCents: 5000, linkedLineId: first.lines[0]!.id }],
  });

  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const sheet = (await parseWorkbook(data)).sheets.find((s) => s.month === MONTH)!;
  const diff = reconcileSheet(db, sheet, MONTH, buildContext(db, sheet));
  expect(diff.rows.find((r) => r.excelNr === 70)).toMatchObject({ status: 'unchanged', adopted: true });
  expect(diff.rows.find((r) => r.excelNr === 71)).toMatchObject({ status: 'unchanged', adopted: true });
  expect(diff.rows.filter((r) => r.status === 'new')).toHaveLength(0);
});

import { expect, test } from 'vitest';
import { createAccount } from '../src/ledger/accounts.ts';
import { seedDefaults } from '../src/ledger/defaults.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { createTransaction, getTransaction } from '../src/ledger/transactions.ts';
import { commitImport, previewImport, type CommitRequest } from '../src/import/commit.ts';
import type { ParsedSheet } from '../src/import/types.ts';
import { UnresolvedConflictsError } from '../src/errors.ts';
import { proposeStatementAccounts, type AccountChoices, type LedgerTarget, type StatementFile } from '../src/statements/accounts.ts';
import { commitStatements } from '../src/statements/commit.ts';
import { fixtureFile, freshDb } from './statement-helpers.ts';

type Db = ReturnType<typeof freshDb>;

const MARCH = 'finanzreport-2025-03-ok.pdf';
const MONTH = '2025-03';
const LABEL = 'Ausgaben/Lebensmittel';
const backup = () => 'backup.db';

// Auszüge übernehmen; eine Auswahl je unbekannter IBAN.
async function importStatements(db: Db, names: string[] = [MARCH]): Promise<void> {
  const files: StatementFile[] = [];
  for (const name of names) files.push(await fixtureFile(name));
  const choices: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) {
    if (p.settled) continue;
    choices[p.iban] = { bank: p.bank, account: p.account ?? ('new:Bank' as LedgerTarget) };
  }
  commitStatements(db, new LedgerHistory(db), backup, { files, accounts: choices, decisions: {} });
}

const bookingId = (db: Db, text: string): number =>
  (db.prepare('SELECT id FROM transactions WHERE text = ?').get(text) as { id: number }).id;
const accountOf = (db: Db, id: number): number =>
  (db.prepare('SELECT account_id AS id FROM transactions WHERE id = ?').get(id) as { id: number }).id;
const lebensmittel = (db: Db): number =>
  (db.prepare("SELECT id FROM categories WHERE name = 'Lebensmittel' AND parent_id IS NOT NULL").get() as { id: number }).id;
const count = (db: Db, sql: string): number => (db.prepare(sql).get() as { n: number }).n;

interface ExcelLine { nr: number; text: string; cents: number }

// Excel-Blatt mit einer Spalte „Lebensmittel“ und einem Konto „Giro“.
function sheetOf(lines: ExcelLine[]): ParsedSheet {
  return {
    name: 'März 2025', month: MONTH, hidden: false,
    columns: [{ col: 1, letter: 'B', main: 'Ausgaben', sub: 'Lebensmittel', label: LABEL }],
    rows: lines.map((line, i) => ({
      sheetRow: i + 2, excelNr: line.nr, text: line.text, account: 'Giro', totalCents: null, remainderCol: null,
      cells: [{ col: 1, cents: line.cents, kind: 'value', expression: null, linkTo: null, warning: null }],
    })),
    opening: null, issues: [], balances: null, deposits: null, portfolio: null,
  };
}

function requestOf(db: Db, sheet: ParsedSheet, accountId: number, decisions: CommitRequest['decisions'] = {}): CommitRequest {
  return {
    fileName: 'Excel.xlsx', data: new Uint8Array([1]),
    workbook: { sheets: [sheet], skipped: [], sha256: 'excel' },
    sheets: [{ name: sheet.name, month: MONTH }],
    columns: { [LABEL]: { categoryId: lebensmittel(db) } },
    accounts: { Giro: { accountId } },
    decisions,
  };
}

const previewOf = (db: Db, req: CommitRequest) => {
  const { decisions: _decisions, data: _data, fileName: _fileName, ...selection } = req;
  return previewImport(db, selection)[0]!;
};

test('an Excel row with another text finds the statement booking', async () => {
  const db = freshDb();
  seedDefaults(db);
  await importStatements(db);
  const id = bookingId(db, 'Stadtwerke Musterhaus');
  const req = requestOf(db, sheetOf([{ nr: 1, text: 'Strom', cents: -6430 }]), accountOf(db, id));

  const row = previewOf(db, req).rows[0]!;
  expect(row).toMatchObject({ status: 'conflict', defaultAction: `link:${id}`, transactionId: id, allowed: ['add', 'skip', 'ignore'] });
  expect(row.links).toEqual([expect.objectContaining({ transactionId: id, text: 'Stadtwerke Musterhaus', correction: false })]);

  const result = commitImport(db, new LedgerHistory(db), backup, req);
  expect(result).toMatchObject({ created: 0, updated: 1 });
  const tx = getTransaction(db, id);
  expect(tx).toMatchObject({ text: 'Strom', date: '2025-03-03', dateIsEstimated: false });
  expect(tx.lines[0]!.categoryId).toBe(lebensmittel(db));
  expect(tx.note).not.toBe('');
  expect(count(db, `SELECT COUNT(*) AS n FROM import_sources WHERE transaction_id = ${id}`)).toBe(1);
  expect(count(db, `SELECT COUNT(*) AS n FROM statement_sources WHERE transaction_id = ${id}`)).toBe(1);
});

test('two equal amounts need a decision, choosing the same booking twice is rejected', async () => {
  const db = freshDb();
  seedDefaults(db);
  await importStatements(db);
  const id = bookingId(db, 'Stadtwerke Musterhaus');
  const req = requestOf(db, sheetOf([{ nr: 1, text: 'Strom', cents: -6430 }, { nr: 2, text: 'Strom 2', cents: -6430 }]), accountOf(db, id));

  const rows = previewOf(db, req).rows;
  expect(rows.map((r) => r.defaultAction)).toEqual([null, null]);
  expect(rows.map((r) => r.links?.length)).toEqual([1, 1]);

  const before = count(db, 'SELECT COUNT(*) AS n FROM transactions');
  const twice = { ...req, decisions: { [`${MONTH}#1`]: `link:${id}` as const, [`${MONTH}#2`]: `link:${id}` as const } };
  expect(() => commitImport(db, new LedgerHistory(db), backup, twice)).toThrow(UnresolvedConflictsError);
  expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(before);

  const once = { ...req, decisions: { [`${MONTH}#1`]: `link:${id}` as const, [`${MONTH}#2`]: 'add' as const } };
  expect(commitImport(db, new LedgerHistory(db), backup, once)).toMatchObject({ created: 1, updated: 1 });
});

test('a correction and a statement booking together are ambiguous', async () => {
  const db = freshDb();
  seedDefaults(db);
  await importStatements(db);
  const bookingAccount = accountOf(db, bookingId(db, 'Stadtwerke Musterhaus'));
  const correction = createTransaction(db, {
    date: '2025-03-15', accountId: bookingAccount, text: 'Korrektur', isCorrection: true,
    lines: [{ categoryId: lebensmittel(db), amountCents: -6430 }],
  });
  const req = requestOf(db, sheetOf([{ nr: 1, text: 'Strom', cents: -6430 }]), bookingAccount);

  const row = previewOf(db, req).rows[0]!;
  expect(row.defaultAction).toBeNull();
  expect(row.links?.map((l) => l.correction).sort()).toEqual([false, true]);

  const linked = { ...req, decisions: { [`${MONTH}#1`]: `link:${correction.id}` as const } };
  expect(commitImport(db, new LedgerHistory(db), backup, linked)).toMatchObject({ created: 0, updated: 1 });
  expect(count(db, `SELECT COUNT(*) AS n FROM import_sources WHERE transaction_id = ${correction.id}`)).toBe(1);
});

test('a lone correction behaves as before', () => {
  const db = freshDb();
  seedDefaults(db);
  const accountId = createAccount(db, 'Bank').id;
  const correction = createTransaction(db, {
    date: '2025-03-15', accountId, text: 'Korrektur', isCorrection: true,
    lines: [{ categoryId: lebensmittel(db), amountCents: -999 }],
  });
  const req = requestOf(db, sheetOf([{ nr: 1, text: 'Korrektur neu', cents: -999 }]), accountId);

  const row = previewOf(db, req).rows[0]!;
  expect(row).toMatchObject({ status: 'conflict', correction: true, transactionId: correction.id, defaultAction: null, allowed: ['take_excel', 'add'] });
  expect(row.links).toBeUndefined();
});

test('round trip: import PDF, export the year, change texts, import again', async () => {
  const db = freshDb();
  seedDefaults(db);
  await importStatements(db);
  const accountId = accountOf(db, bookingId(db, 'Stadtwerke Musterhaus'));
  const bookings = db.prepare(
    `SELECT t.id AS id, t.text AS text, (SELECT SUM(amount_cents) FROM transaction_lines l WHERE l.transaction_id = t.id) AS cents
       FROM transactions t WHERE t.account_id = ? AND t.date LIKE '2025-03-%' ORDER BY t.date, t.id`,
  ).all(accountId) as { id: number; text: string; cents: number }[];
  expect(bookings).toHaveLength(6);
  const totalBefore = count(db, 'SELECT COUNT(*) AS n FROM transactions');

  // Excel-Export mit geänderten Texten.
  const edited = sheetOf(bookings.map((b, i) => ({ nr: i + 1, text: `Geändert ${i}`, cents: b.cents })));
  const first = commitImport(db, new LedgerHistory(db), backup, requestOf(db, edited, accountId));
  expect(first).toMatchObject({ created: 0, updated: 6 });
  expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(totalBefore);

  // Ein dritter Import derselben Datei ändert nichts mehr.
  const third = previewOf(db, requestOf(db, edited, accountId));
  expect(third.counts).toMatchObject({ unchanged: 6, new: 0, conflict: 0, excel_changed: 0 });
});

test('taking Excel lines keeps the transfer pair', async () => {
  const db = freshDb();
  seedDefaults(db);
  await importStatements(db);
  const plus = bookingId(db, 'Erika Mustermann');
  const minus = db.prepare("SELECT id FROM transactions WHERE text = 'Erika Mustermann' AND id <> ?").get(plus) as { id: number };
  const partnerOf = (id: number) => (db.prepare(
    'SELECT s2.id AS id FROM statement_sources s1 JOIN statement_sources s2 ON s2.id = s1.transfer_source_id WHERE s1.transaction_id = ?',
  ).get(id) as { id: number } | undefined)?.id ?? null;
  const pairA = (db.prepare('SELECT id FROM statement_sources WHERE transaction_id = ?').get(plus) as { id: number }).id;
  const pairB = (db.prepare('SELECT id FROM statement_sources WHERE transaction_id = ?').get(minus.id) as { id: number }).id;
  db.prepare('UPDATE statement_sources SET transfer_source_id = ? WHERE id = ?').run(pairB, pairA);
  db.prepare('UPDATE statement_sources SET transfer_source_id = ? WHERE id = ?').run(pairA, pairB);

  const req = requestOf(db, sheetOf([{ nr: 1, text: 'Umbuchung', cents: 12500000 }]), accountOf(db, plus));
  expect(commitImport(db, new LedgerHistory(db), backup, req)).toMatchObject({ updated: 1 });
  expect(getTransaction(db, plus).text).toBe('Umbuchung');
  expect(partnerOf(plus)).toBe(pairB);
});

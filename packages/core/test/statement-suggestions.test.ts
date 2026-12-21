import { describe, expect, test } from 'vitest';
import { createAccount } from '../src/ledger/accounts.ts';
import { createCategory } from '../src/ledger/categories.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { createTransaction, listTransactions, setImportSource } from '../src/ledger/transactions.ts';
import { commitStatements, type RowDecision } from '../src/statements/commit.ts';
import { proposeStatementAccounts, type AccountChoices, type LedgerTarget, type StatementFile } from '../src/statements/accounts.ts';
import { planStatements, type PlannedStatement } from '../src/statements/plan.ts';
import { attachSuggestions } from '../src/statements/suggestions.ts';
import { partyKey } from '../src/suggestions/keywords.ts';
import { fixtureFile, freshDb } from './statement-helpers.ts';

type Db = ReturnType<typeof freshDb>;

const MARCH = 'finanzreport-2025-03-ok.pdf';
const APRIL = 'finanzreport-2025-04-ok.pdf';

// Eine Auswahl je unbekannter IBAN; ledger überschreibt das Buchungskonto.
function choicesFor(db: Db, files: StatementFile[], ledger?: LedgerTarget): AccountChoices {
  const choices: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) {
    if (p.settled) continue;
    choices[p.iban] = { bank: p.bank, account: ledger ?? p.account ?? 'new:Bank' };
  }
  return choices;
}

const rowsOf = (statements: PlannedStatement[]) => statements.flatMap((st) => st.rows);
const partyOf = (row: { counterparty: string | null; operation: string }): string => partyKey(row);
const category = (db: Db, name: string): number => createCategory(db, { name, parentId: null, kind: 'expense' }).id;

// Alle Zeilen eines Auszugs mit derselben Kategorie buchen (Entscheidung je Zeile wie in der Oberfläche).
function commitAll(db: Db, h: LedgerHistory, files: StatementFile[], categoryId: number | null): void {
  const accounts = choicesFor(db, files);
  const plan = planStatements(db, files, accounts);
  const decisions: Record<string, RowDecision> = {};
  for (const row of rowsOf(plan.statements)) {
    decisions[row.key] = {
      booking: row.booking ?? 'new',
      categoryId,
      ...(row.open.includes('partner') ? { partner: null } : {}),
    };
  }
  commitStatements(db, h, () => 'backup.db', { files, accounts, decisions });
}

// Excel-Buchung mit Text und Kategorie, wie sie aus einer alten Tabelle kommt.
function excelBooking(db: Db, text: string, categoryId: number): void {
  const giro = createAccount(db, 'Giro').id;
  const tx = createTransaction(db, { date: '2025-01-15', accountId: giro, text, lines: [{ categoryId, amountCents: -999 }] });
  setImportSource(db, tx.id, { fileName: 'alt.xlsx', sheetName: '03', month: '2025-03', excelNr: 7, lastImported: '2025-03-31' });
}

describe('Vorschläge in der Vorschau', () => {
  test('planStatements alone suggests nothing', async () => {
    const db = freshDb();
    const files = [await fixtureFile(MARCH)];
    const plan = planStatements(db, files, choicesFor(db, files));
    const rows = rowsOf(plan.statements);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.suggestion).toEqual({ text: row.text, textSource: null, categoryId: null, categorySource: null });
    }
  });

  test('rows get suggestions from Excel bookings that were there before', async () => {
    const db = freshDb();
    const food = category(db, 'Lebensmittel');
    excelBooking(db, 'Bäckerei Beispiel', food);
    const files = [await fixtureFile(MARCH)];
    const plan = await attachSuggestions(db, planStatements(db, files, choicesFor(db, files)));
    const bakery = rowsOf(plan.statements).find((row) => row.text.includes('Bäckerei'))!;
    expect(bakery.suggestion.text).toBe('Bäckerei Beispiel');
    expect(bakery.suggestion.textSource).toEqual({ kind: 'excel', text: 'Bäckerei Beispiel' });
    expect(bakery.suggestion.categoryId).toBe(food);
    expect(bakery.suggestion.categorySource).toEqual({ kind: 'excel', text: 'Bäckerei Beispiel' });
  });

  test('importing March teaches April', async () => {
    const db = freshDb();
    const h = new LedgerHistory(db);
    const work = category(db, 'Gehalt');
    const march = [await fixtureFile(MARCH)];
    const marchParties = new Set(rowsOf(planStatements(db, march, choicesFor(db, march)).statements).map(partyOf));
    commitAll(db, h, march, work);
    const april = [await fixtureFile(APRIL)];
    const plan = await attachSuggestions(db, planStatements(db, april, choicesFor(db, april)));
    const shared = rowsOf(plan.statements).filter((row) => marchParties.has(partyOf(row)));
    expect(shared.length).toBeGreaterThan(0);
    for (const row of shared) {
      expect(row.suggestion.categoryId).toBe(work);
      expect(row.suggestion.categorySource).toEqual({ kind: 'learned', count: expect.any(Number) });
    }
  });

  test('undo of the import forgets what it taught', async () => {
    const db = freshDb();
    const h = new LedgerHistory(db);
    const work = category(db, 'Gehalt');
    const march = [await fixtureFile(MARCH)];
    commitAll(db, h, march, work);
    h.undo();
    const april = [await fixtureFile(APRIL)];
    const plan = await attachSuggestions(db, planStatements(db, april, choicesFor(db, april)));
    for (const row of rowsOf(plan.statements)) {
      expect(row.suggestion.categorySource?.kind).not.toBe('learned');
    }
  });

  test('linked, skipped and transfer rows carry a suggestion too', async () => {
    const db = freshDb();
    const food = category(db, 'Lebensmittel');
    excelBooking(db, 'Bäckerei Beispiel', food);
    const files = [await fixtureFile(MARCH)];
    const plan = planStatements(db, files, choicesFor(db, files));
    const [first, second] = rowsOf(plan.statements);
    first!.booking = 'skip';
    second!.ownTransfer = true;
    const done = await attachSuggestions(db, plan);
    const [skipped, transfer] = rowsOf(done.statements);
    for (const row of [skipped!, transfer!]) {
      expect(row.suggestion.text).toBeTruthy();
      expect(row.suggestion).toHaveProperty('categorySource');
    }
    const bakery = rowsOf(done.statements).find((row) => row.text.includes('Bäckerei'))!;
    expect(bakery.suggestion.categoryId).toBe(food);
  });

  test('an explicit null category is booked without a category', async () => {
    const db = freshDb();
    const h = new LedgerHistory(db);
    const food = category(db, 'Lebensmittel');
    excelBooking(db, 'Bäckerei Beispiel', food);
    const files = [await fixtureFile(MARCH)];
    const accounts = choicesFor(db, files);
    const plan = await attachSuggestions(db, planStatements(db, files, accounts));
    const bakery = rowsOf(plan.statements).find((row) => row.text.includes('Bäckerei'))!;
    expect(bakery.suggestion.categoryId).toBe(food);
    const decisions: Record<string, RowDecision> = {};
    for (const row of rowsOf(plan.statements)) {
      decisions[row.key] = {
        booking: 'new',
        ...(row.open.includes('partner') ? { partner: null } : {}),
        ...(row.key === bakery.key ? { text: 'Eigener Text', categoryId: null } : { categoryId: food }),
      };
    }
    commitStatements(db, h, () => 'backup.db', { files, accounts, decisions });
    const booked = listTransactions(db, { month: '2025-03' }).find((tx) => tx.text === 'Eigener Text');
    expect(booked).toBeDefined();
    expect(booked!.lines.every((line) => line.categoryId === null)).toBe(true);
  });
});

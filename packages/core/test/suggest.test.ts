import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { openDatabase, type Db as DbHandle } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { INIT_SQL } from '../src/db/schema/001-init';
import { SPLIT_TOTAL_SQL } from '../src/db/schema/002-split-total';
import { IMPORT_SQL } from '../src/db/schema/003-import';
import { BALANCES_SQL } from '../src/db/schema/004-balances';
import { STATEMENTS_SQL } from '../src/db/schema/005-statements';
import { ACCOUNT_ALIASES_SQL } from '../src/db/schema/006-account-aliases';
import { createAccount } from '../src/ledger/accounts.ts';
import { createCategory, mergeCategory } from '../src/ledger/categories.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { createTransaction, setImportSource } from '../src/ledger/transactions.ts';
import { commitStatements, type RowDecision } from '../src/statements/commit.ts';
import { proposeStatementAccounts, type AccountChoices, type StatementFile } from '../src/statements/accounts.ts';
import { planStatements } from '../src/statements/plan.ts';
import type { StatementLine } from '../src/statements/types.ts';
import { createSuggestionRule, disableParty } from '../src/suggestions/rules.ts';
import { suggestAll } from '../src/suggestions/suggest.ts';
import type { SuggestInput, Suggester } from '../src/suggestions/types.ts';
import { account, freshDb, statementFile } from './statement-helpers.ts';

type Db = ReturnType<typeof freshDb>;

const IBAN = 'DE89370400440532013000';

// Eingabe für einen Umsatz mit Testwerten; Vorgang „Kartenzahlung“ ist allgemein und nennt keine Gegenpartei.
const input = (over: Partial<SuggestInput> = {}): SuggestInput => ({
  counterparty: null, operation: 'Kartenzahlung', purpose: '', cents: -1000, ...over,
});

// Ein Auszug mit einer Zeile je Gegenpartei; jede Zeile bekommt die Kategorie aus dem Eintrag.
function commitParties(db: Db, ledgerId: number, parties: { name: string; cents: number; categoryId: number | null }[], month = '2025-03'): void {
  const date = `${month}-03`;
  const lines: StatementLine[] = parties.map((p, i) => ({
    bookingDate: date, valueDate: date, cents: p.cents, counterparty: p.name, counterpartyIban: null,
    operation: 'Kartenzahlung', purpose: '', rawText: `${p.name} ${month} ${i}`,
  }));
  const files: StatementFile[] = [statementFile('auszug.pdf', [account({ iban: IBAN, lines, from: `${month}-01`, to: `${month}-28` })])];
  const choices: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) choices[p.iban] = { bank: p.bank, account: ledgerId };
  const plan = planStatements(db, files, choices);
  const decisions: Record<string, RowDecision> = {};
  plan.statements.flatMap((st) => st.rows).forEach((row, i) => {
    decisions[row.key] = { categoryId: parties[i]!.categoryId };
  });
  commitStatements(db, new LedgerHistory(db), () => 'backup.db', { files, accounts: choices, decisions });
}

// Buchung von Hand mit einer Zeile und Kategorie.
function manual(db: Db, accountId: number, date: string, text: string, categoryId: number | null): void {
  createTransaction(db, { date, accountId, text, lines: [{ categoryId, amountCents: -1000 }] });
}

const category = (db: Db, name: string, parentId: number | null = null): number =>
  createCategory(db, { name, parentId, kind: 'expense' }).id;

// Id der Standardkategorie, die ein Name als Unterkategorie bezeichnet.
const defaultSub = (db: Db, name: string): number =>
  (db.prepare('SELECT id FROM categories WHERE parent_id IS NOT NULL AND name = ?').get(name) as { id: number }).id;

let db: Db;
let giro: number;
beforeEach(() => {
  db = freshDb();
  giro = createAccount(db, 'Giro').id;
});

describe('Vorschläge in Stufen', () => {
  test('text and category come from the first stage that has them', async () => {
    const food = category(db, 'Lebensmittel Test');
    commitParties(db, giro, [1, 2, 3].map(() => ({ name: 'REWE Markt GmbH 4711', cents: -1234, categoryId: food })));
    createSuggestionRule(db, { kind: 'contains', pattern: 'REWE', text: 'Wocheneinkauf', categoryId: null });

    const [result] = await suggestAll(db, [input({ counterparty: 'REWE Markt GmbH 4711' })]);
    expect(result).toEqual({
      text: 'Wocheneinkauf', textSource: { kind: 'rule' },
      categoryId: food, categorySource: { kind: 'learned', count: 3 },
    });
  });

  test('exact beats contains, the longer pattern beats the shorter, then the newer rule', async () => {
    const food = category(db, 'Lebensmittel Test');
    const shopping = { counterparty: 'REWE Markt' };
    createSuggestionRule(db, { kind: 'contains', pattern: 'REWE', text: 'Kurz', categoryId: null });
    createSuggestionRule(db, { kind: 'contains', pattern: 'REWE MARKT', text: 'Lang', categoryId: null });
    expect((await suggestAll(db, [input(shopping)]))[0]!.text).toBe('Lang');

    createSuggestionRule(db, { kind: 'exact', pattern: 'REWE Markt', text: 'Genau', categoryId: food });
    expect(await suggestAll(db, [input(shopping)])).toMatchObject([{ text: 'Genau', textSource: { kind: 'rule' }, categoryId: food }]);

    createSuggestionRule(db, { kind: 'contains', pattern: 'EDEKA', text: 'Alt', categoryId: null });
    createSuggestionRule(db, { kind: 'contains', pattern: 'NORMA', text: 'Neu', categoryId: null });
    expect((await suggestAll(db, [input({ counterparty: 'EDEKA NORMA' })]))[0]!.text).toBe('Neu');
  });

  test('a rule finds words in the purpose', async () => {
    createSuggestionRule(db, { kind: 'contains', pattern: 'Stadtwerke', text: 'Strom', categoryId: null });
    const [hit] = await suggestAll(db, [input({ counterparty: 'Beispiel Energie', purpose: 'Abschlag Stadtwerke 03/2025' })]);
    expect(hit).toMatchObject({ text: 'Strom', textSource: { kind: 'rule' } });

    const [miss] = await suggestAll(db, [input({ counterparty: 'Beispiel Energie', purpose: 'Stadtwerkex' })]);
    expect(miss!.textSource).toBeNull();
  });

  test('a learned party gives text, category and count', async () => {
    const food = category(db, 'Lebensmittel Test');
    commitParties(db, giro, [1, 2, 3].map(() => ({ name: 'REWE Markt', cents: -1234, categoryId: food })));

    const [result] = await suggestAll(db, [input({ counterparty: 'REWE Markt GmbH', cents: -500 })]);
    expect(result).toEqual({
      text: 'REWE Markt', textSource: { kind: 'learned', count: 3 },
      categoryId: food, categorySource: { kind: 'learned', count: 3 },
    });
  });

  test('a mixed party gives the text, the next stage the category', async () => {
    const food = category(db, 'Lebensmittel Test');
    const other = category(db, 'Haushalt Test');
    const alternating = Array.from({ length: 10 }, (_, i) => ({ name: 'REWE Markt', cents: -500, categoryId: i % 2 === 0 ? food : other }));
    commitParties(db, giro, alternating);
    const lebensmittel = defaultSub(db, 'Lebensmittel');

    const [result] = await suggestAll(db, [input({ counterparty: 'REWE Markt', cents: -500 })]);
    expect(result).toEqual({
      text: 'REWE Markt', textSource: { kind: 'learned', count: 10 },
      categoryId: lebensmittel, categorySource: { kind: 'keyword', word: 'REWE' },
    });
  });

  test('an Excel text matches as whole words', async () => {
    const food = category(db, 'Lebensmittel Test');
    const excel = createTransaction(db, { date: '2025-03-03', accountId: giro, text: 'REWE', lines: [{ categoryId: food, amountCents: -1234 }] });
    setImportSource(db, excel.id, { fileName: 'alt.xlsx', sheetName: '03', month: '2025-03', excelNr: 7, lastImported: '2025-03-31' });

    const [hit] = await suggestAll(db, [input({ counterparty: 'REWE Markt GmbH 4711' })]);
    expect(hit).toEqual({
      text: 'REWE', textSource: { kind: 'excel', text: 'REWE' },
      categoryId: food, categorySource: { kind: 'excel', text: 'REWE' },
    });

    const [brewer] = await suggestAll(db, [input({ counterparty: 'Brewer Bräu' })]);
    expect(brewer).toMatchObject({ text: 'Brewer Bräu', textSource: null, categoryId: null });
  });

  test('the longest text wins, then the one with more bookings', async () => {
    const food = category(db, 'Lebensmittel Test');
    const other = category(db, 'Haushalt Test');
    manual(db, giro, '2025-03-01', 'Stadtwerke', food);
    manual(db, giro, '2025-03-02', 'Stadtwerke Wasser', other);
    const [longest] = await suggestAll(db, [input({ counterparty: 'Stadtwerke Wasser Berlin' })]);
    expect(longest).toMatchObject({ text: 'Stadtwerke Wasser', textSource: { kind: 'booking', text: 'Stadtwerke Wasser' }, categoryId: other });

    manual(db, giro, '2025-03-03', 'Haus Strom', food);
    for (const day of ['04', '05', '06']) manual(db, giro, `2025-03-${day}`, 'Haus Wasser', other);
    const [tie] = await suggestAll(db, [input({ purpose: 'Haus Strom Haus Wasser' })]);
    expect(tie).toMatchObject({ text: 'Haus Wasser', textSource: { kind: 'booking', text: 'Haus Wasser' } });
  });

  test('a manual booking is named as booking', async () => {
    const food = category(db, 'Lebensmittel Test');
    manual(db, giro, '2025-03-05', 'Bäckerei Schmidt', food);

    const [result] = await suggestAll(db, [input({ counterparty: 'Bäckerei Schmidt' })]);
    expect(result).toEqual({
      text: 'Bäckerei Schmidt', textSource: { kind: 'booking', text: 'Bäckerei Schmidt' },
      categoryId: food, categorySource: { kind: 'booking', text: 'Bäckerei Schmidt' },
    });
  });

  test('a book from before the migration suggests right away', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-sug-'));
    const old = openDatabase(path.join(dir, 'alt.mosaix'), null) as DbHandle;
    old.exec(INIT_SQL + SPLIT_TOTAL_SQL + IMPORT_SQL + BALANCES_SQL + STATEMENTS_SQL + ACCOUNT_ALIASES_SQL);
    old.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '6')").run();
    old.prepare("INSERT INTO accounts (id, name) VALUES (1, 'Giro')").run();
    old.prepare("INSERT INTO categories (id, parent_id, name, kind, sort_order) VALUES (1, NULL, 'Lebensmittel Alt', 'expense', 0)").run();
    old.prepare("INSERT INTO transactions (id, date, account_id, text) VALUES (1, '2025-03-03', 1, 'REWE')").run();
    old.prepare("INSERT INTO transaction_lines (transaction_id, position, category_id, amount_cents) VALUES (1, 0, 1, -1234)").run();
    old.prepare("INSERT INTO import_sources (transaction_id, file_name, sheet_name, month, excel_nr, last_imported, imported_at) VALUES (1, 'alt.xlsx', '03', '2025-03', 7, '2025-03-31', '2025-03-31')").run();

    migrate(old);
    const [result] = await suggestAll(old, [input({ counterparty: 'REWE Markt GmbH 4711' })]);
    expect(result).toEqual({
      text: 'REWE', textSource: { kind: 'excel', text: 'REWE' },
      categoryId: 1, categorySource: { kind: 'excel', text: 'REWE' },
    });
    old.close();
  });

  test('keywords find sub categories before main categories', async () => {
    const main = category(db, 'Lebensmittel');
    const sub = defaultSub(db, 'Lebensmittel');
    expect(sub).not.toBe(main);

    const [result] = await suggestAll(db, [input({ counterparty: 'REWE', cents: -500 })]);
    expect(result).toMatchObject({ categoryId: sub, categorySource: { kind: 'keyword', word: 'REWE' } });
  });

  test('keywords skip missing and ambiguous categories and create none', async () => {
    // Zweite Unterkategorie „Lebensmittel“ neben der Standardkategorie: mehrdeutig, Food fehlt.
    const hobby = (db.prepare("SELECT id FROM categories WHERE parent_id IS NULL AND name = 'Hobby und Freizeit'").get() as { id: number }).id;
    category(db, 'Lebensmittel', hobby);
    // Hauptkategorie „Groceries“ existiert: der mehrdeutige Name beendet die Suche, sie kommt nicht zum Zug.
    category(db, 'Groceries');
    const before = (db.prepare('SELECT count(*) AS n FROM categories').get() as { n: number }).n;

    const [result] = await suggestAll(db, [input({ counterparty: 'REWE', cents: -500 })]);
    expect(result).toMatchObject({ categoryId: null, categorySource: null });
    expect((db.prepare('SELECT count(*) AS n FROM categories').get() as { n: number }).n).toBe(before);
  });

  test('a keyword in the party beats one in the purpose', async () => {
    const [result] = await suggestAll(db, [input({ counterparty: 'ALDI SUED', purpose: 'Tanken ARAL', cents: -500 })]);
    expect(result).toMatchObject({ categoryId: defaultSub(db, 'Lebensmittel'), categorySource: { kind: 'keyword', word: 'ALDI' } });
  });

  test('expense keywords ignore incoming money, learned ones do not', async () => {
    const [none] = await suggestAll(db, [input({ counterparty: 'REWE', cents: 500 })]);
    expect(none!.categoryId).toBeNull();

    const [salary] = await suggestAll(db, [input({ counterparty: 'Beispiel GmbH', purpose: 'Gehalt März', cents: 300000 })]);
    expect(salary).toMatchObject({ categoryId: defaultSub(db, 'Gehalt'), categorySource: { kind: 'keyword', word: 'GEHALT' } });

    const food = category(db, 'Lebensmittel Test');
    commitParties(db, giro, [{ name: 'REWE Markt', cents: 500, categoryId: food }]);
    const [learned] = await suggestAll(db, [input({ counterparty: 'REWE Markt', cents: 500 })]);
    expect(learned).toMatchObject({ categoryId: food, categorySource: { kind: 'learned', count: 1 } });
  });

  test('a disabled party only listens to rules', async () => {
    const food = category(db, 'Lebensmittel Test');
    commitParties(db, giro, [1, 2, 3].map(() => ({ name: 'REWE Markt', cents: -1234, categoryId: food })));
    disableParty(db, 'REWE Markt');

    const [plain] = await suggestAll(db, [input({ counterparty: 'REWE Markt GmbH', cents: -500 })]);
    expect(plain).toEqual({ text: 'REWE Markt', textSource: null, categoryId: null, categorySource: null });

    createSuggestionRule(db, { kind: 'contains', pattern: 'REWE', text: 'Einkauf', categoryId: null });
    const [ruled] = await suggestAll(db, [input({ counterparty: 'REWE Markt GmbH', cents: -500 })]);
    expect(ruled).toMatchObject({ text: 'Einkauf', textSource: { kind: 'rule' }, categoryId: null });
  });

  test('without a hit the text is the readable party', async () => {
    const [party] = await suggestAll(db, [input({ counterparty: 'Zeitschriften Verlag GmbH', cents: -500 })]);
    expect(party).toEqual({ text: 'Zeitschriften Verlag', textSource: null, categoryId: null, categorySource: null });

    const [operation] = await suggestAll(db, [input({ counterparty: null, operation: 'Entgelt Kontoführung' })]);
    expect(operation).toEqual({ text: 'Entgelt Kontoführung', textSource: null, categoryId: null, categorySource: null });
  });

  test('merging a category changes the next suggestion', async () => {
    const food = category(db, 'Lebensmittel Test');
    const target = category(db, 'Haushalt Test');
    commitParties(db, giro, [1, 2, 3].map(() => ({ name: 'REWE Markt', cents: -1234, categoryId: food })));
    const [before] = await suggestAll(db, [input({ counterparty: 'REWE Markt' })]);
    expect(before!.categoryId).toBe(food);

    mergeCategory(db, food, target);
    const [after] = await suggestAll(db, [input({ counterparty: 'REWE Markt' })]);
    expect(after).toMatchObject({ categoryId: target, categorySource: { kind: 'learned', count: 3 } });
  });

  test('a suggester may answer asynchronously', async () => {
    const late: Suggester = {
      id: 'late',
      manual: false,
      async suggest(inputs) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return inputs.map(() => ({ text: { value: 'Spät', source: { kind: 'booking' as const, text: 'Spät' } } }));
      },
    };
    const [result] = await suggestAll(db, [input({ counterparty: 'Irgendwer' })], [late]);
    expect(result).toEqual({
      text: 'Spät', textSource: { kind: 'booking', text: 'Spät' }, categoryId: null, categorySource: null,
    });
  });

  test('a purpose of 200 words is fine', async () => {
    const words = Array.from({ length: 200 }, (_, i) => (i === 150 ? 'REWE' : 'Posten'));
    const [result] = await suggestAll(db, [input({ purpose: words.join(' '), cents: -500 })]);
    expect(words).toHaveLength(200);
    expect(result).toMatchObject({ categoryId: defaultSub(db, 'Lebensmittel'), categorySource: { kind: 'keyword', word: 'REWE' } });
  });

  test('10000 bookings and 300 rows stay fast', async () => {
    const food = category(db, 'Lebensmittel Test');
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const insertTx = db.prepare('INSERT INTO transactions (date, account_id, text) VALUES (?, ?, ?)');
    const insertLine = db.prepare('INSERT INTO transaction_lines (transaction_id, position, category_id, amount_cents) VALUES (?, 0, ?, -1000)');
    const name = (i: number): string => `Laden ${letters[i % 26]}${letters[Math.floor(i / 26) % 26]}${letters[Math.floor(i / 676) % 26]}`;
    db.transaction(() => {
      for (let i = 0; i < 10000; i++) {
        const id = Number(insertTx.run('2025-03-01', giro, name(i)).lastInsertRowid);
        insertLine.run(id, food);
      }
    })();
    const inputs = Array.from({ length: 300 }, (_, i) => input({ counterparty: name(i * 31), purpose: 'Einkauf Nummer', cents: -500 }));

    const started = performance.now();
    const results = await suggestAll(db, inputs);
    const ms = performance.now() - started;
    expect(results).toHaveLength(300);
    expect(results[0]!.categoryId).toBe(food);
    expect(ms).toBeLessThan(2000);
  });
});

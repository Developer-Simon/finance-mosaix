import { describe, expect, test, beforeEach } from 'vitest';
import { createAccount } from '../src/ledger/accounts.ts';
import { createCategory } from '../src/ledger/categories.ts';
import { combineTransactions } from '../src/ledger/combineActions.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { rememberedCategory, TRANSFER_CATEGORY } from '../src/ledger/metaCategory.ts';
import { createTransaction, getTransaction, setImportSource, updateTransaction } from '../src/ledger/transactions.ts';
import { commitStatements, type RowDecision } from '../src/statements/commit.ts';
import { proposeStatementAccounts, type AccountChoices, type StatementFile } from '../src/statements/accounts.ts';
import { planStatements } from '../src/statements/plan.ts';
import type { StatementLine } from '../src/statements/types.ts';
import { buildLearnedIndex, latestText, majorityCategory, type LearnedBooking } from '../src/suggestions/learned.ts';
import { account, freshDb, statementFile } from './statement-helpers.ts';

type Db = ReturnType<typeof freshDb>;

const IBAN = 'DE89370400440532013000';

// Ein Kontoauszug mit den übergebenen Buchungen; Betrag und Vorgang sind Testwerte.
function line(over: { date: string; cents: number } & Partial<StatementLine>): StatementLine {
  return {
    bookingDate: over.date, valueDate: over.date, cents: over.cents, counterparty: over.counterparty ?? null,
    counterpartyIban: null, operation: over.operation ?? 'Kartenzahlung', purpose: '', rawText: `${over.date} ${over.cents}`,
  };
}

// Übernimmt die Zeilen in das Konto; jede Zeile bekommt die Kategorie aus `categories` (Reihenfolge der Zeilen).
function commitLines(db: Db, ledgerId: number, lines: StatementLine[], categories: (number | null)[], links: (number | null)[] = []): void {
  const files: StatementFile[] = [statementFile('auszug.pdf', [account({ iban: IBAN, lines, from: '2025-03-01', to: '2025-03-31' })])];
  const choices: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) {
    choices[p.iban] = { bank: p.bank, account: ledgerId };
  }
  const plan = planStatements(db, files, choices);
  const decisions: Record<string, RowDecision> = {};
  plan.statements.flatMap((st) => st.rows).forEach((row, i) => {
    const link = links[i] ?? null;
    decisions[row.key] = link === null ? { categoryId: categories[i] ?? null } : { booking: { link } };
  });
  commitStatements(db, new LedgerHistory(db), () => 'backup.db', { files, accounts: choices, decisions });
}

const ledger = (db: Db, name = 'Giro'): number => createAccount(db, name).id;
const category = (db: Db, name: string): number => createCategory(db, { name, parentId: null, kind: 'expense' }).id;

// Eine Buchung von Hand mit einer Teilzeile je Kategorie-Betrag; keine Kategorie bedeutet eine Zeile ohne Kategorie.
function manual(db: Db, accountId: number, date: string, text: string, categoryId: number | null, opts: { isCorrection?: boolean } = {}): number {
  return createTransaction(db, {
    date, accountId, text, lines: [{ categoryId, amountCents: -1000 }], isCorrection: opts.isCorrection,
  }).id;
}

const booking = (text: string, categoryId: number | null, fromExcel = false, date = '2025-03-03'): LearnedBooking => ({ text, categoryId, fromExcel, date });

let db: Db;
beforeEach(() => {
  db = freshDb();
});

describe('Vorschläge aus Buchungen', () => {
  test('statement bookings are grouped by party, others by text', () => {
    const giro = ledger(db);
    const rewe = category(db, 'Lebensmittel Test');
    commitLines(db, giro, [line({ date: '2025-03-03', cents: -1234, counterparty: 'REWE Markt' })], [rewe]);
    manual(db, giro, '2025-03-05', 'Bäckerei Schmidt', rewe);

    const index = buildLearnedIndex(db);
    expect(index.parties.get('REWE MARKT')).toEqual([booking('REWE Markt', rewe, false, '2025-03-03')]);
    expect(index.texts.has('REWE MARKT')).toBe(false);
    expect(index.texts.get('BAECKEREI SCHMIDT')).toEqual([booking('Bäckerei Schmidt', rewe, false, '2025-03-05')]);
    expect(index.parties.has('BAECKEREI SCHMIDT')).toBe(false);
  });

  test('a linked Excel row counts for the party with its Excel text', () => {
    const giro = ledger(db);
    const rewe = category(db, 'Lebensmittel Test');
    const excel = createTransaction(db, {
      date: '2025-03-03', accountId: giro, text: 'Wocheneinkauf Excel', lines: [{ categoryId: rewe, amountCents: -1234 }],
    });
    setImportSource(db, excel.id, { fileName: 'alt.xlsx', sheetName: '03', month: '2025-03', excelNr: 7, lastImported: '2025-03-31' });
    commitLines(db, giro, [line({ date: '2025-03-03', cents: -1234, counterparty: 'REWE Markt' })], [null], [excel.id]);

    const index = buildLearnedIndex(db);
    expect(index.parties.get('REWE MARKT')).toEqual([booking('Wocheneinkauf Excel', rewe, true)]);
    expect(index.texts.has('WOCHENEINKAUF EXCEL')).toBe(false);
  });

  test('the majority needs two thirds of the last ten', () => {
    const a = 1;
    const b = 2;
    const row = (n: number, other: number): LearnedBooking[] => [
      ...Array.from({ length: n }, () => booking('X', a)),
      ...Array.from({ length: 10 - n }, () => booking('X', other)),
    ];
    expect(majorityCategory([booking('X', a), booking('X', a), booking('X', b)])).toEqual({ categoryId: a, mixed: false });
    expect(majorityCategory(row(6, b))).toEqual({ categoryId: null, mixed: true });
    expect(majorityCategory(row(7, b))).toEqual({ categoryId: a, mixed: false });
  });

  test('an old habit loses against the last ten', () => {
    const a = 1;
    const b = 2;
    const bookings = [
      ...Array.from({ length: 10 }, () => booking('X', a)),
      ...Array.from({ length: 20 }, () => booking('X', b)),
    ];
    expect(majorityCategory(bookings)).toEqual({ categoryId: a, mixed: false });
  });

  test('one assignment is enough, none is not mixed', () => {
    expect(majorityCategory([])).toEqual({ categoryId: null, mixed: false });
    expect(majorityCategory([booking('X', null), booking('Y', null)])).toEqual({ categoryId: null, mixed: false });
    expect(majorityCategory([booking('X', 5)])).toEqual({ categoryId: 5, mixed: false });
  });

  test('the latest text wins, an empty one is skipped', () => {
    expect(latestText([booking('', 1), booking('  ', 1), booking('REWE 1', 1), booking('ALT', 1)])).toBe('REWE 1');
    expect(latestText([booking('', 1)])).toBeNull();
    expect(latestText([])).toBeNull();
  });

  test('split bookings and bookings without category teach only the text', () => {
    const giro = ledger(db);
    const food = category(db, 'Lebensmittel Test');
    const other = category(db, 'Haushalt Test');
    const split = createTransaction(db, {
      date: '2025-03-04', accountId: giro, text: 'Sammelzahlung Wocheneinkauf', totalCents: -2000,
      lines: [{ categoryId: food, amountCents: -1000 }, { categoryId: other, amountCents: -1000 }],
    });
    manual(db, giro, '2025-03-05', 'Geldautomat Hauptstr', null);

    const index = buildLearnedIndex(db);
    expect(index.texts.get('SAMMELZAHLUNG WOCHENEINKAUF')).toEqual([booking('Sammelzahlung Wocheneinkauf', null, false, '2025-03-04')]);
    expect(index.texts.get('GELDAUTOMAT HAUPTSTR')).toEqual([booking('Geldautomat Hauptstr', null, false, '2025-03-05')]);
    expect(getTransaction(db, split.id).lines).toHaveLength(2);
    expect([...index.parties.values()].flat()).toEqual([]);
  });

  test('pairs, the transfer category and corrections teach nothing', () => {
    const giro = ledger(db);
    const food = category(db, 'Lebensmittel Test');
    const transfer = rememberedCategory(db, TRANSFER_CATEGORY.key, TRANSFER_CATEGORY.name);
    manual(db, giro, '2025-03-05', 'Umbuchung Sparkonto', transfer);
    manual(db, giro, '2025-03-06', 'KORREKTUR Gehalt', food, { isCorrection: true });
    commitLines(db, giro, [
      line({ date: '2025-03-07', cents: -500, counterparty: 'PAAR EINS' }),
      line({ date: '2025-03-07', cents: 500, counterparty: 'PAAR ZWEI' }),
    ], [food, food]);
    const sides = db.prepare('SELECT id FROM statement_sources ORDER BY id').all() as { id: number }[];
    db.prepare('UPDATE statement_sources SET transfer_source_id = ? WHERE id = ?').run(sides[1]!.id, sides[0]!.id);
    db.prepare('UPDATE statement_sources SET transfer_source_id = ? WHERE id = ?').run(sides[0]!.id, sides[1]!.id);

    const index = buildLearnedIndex(db);
    expect(index.parties.size).toBe(0);
    expect(index.texts.has('UMBUCHUNG SPARKONTO')).toBe(false);
    expect(index.texts.has('KORREKTUR GEHALT')).toBe(false);
    expect(index.texts.has('PAAR EINS')).toBe(false);
    expect(index.texts.has('PAAR ZWEI')).toBe(false);
  });

  test('statement bookings without category or split still teach their party', () => {
    const giro = ledger(db);
    const food = category(db, 'Lebensmittel Test');
    const other = category(db, 'Haushalt Test');
    commitLines(db, giro, [
      line({ date: '2025-03-03', cents: -100, counterparty: 'KIOSK NORD' }),
      line({ date: '2025-03-04', cents: -200, counterparty: 'KIOSK NORD' }),
      line({ date: '2025-03-05', cents: -300, operation: 'Lastschrift' }),
    ], [null, food, null]);
    // Die zweite Buchung wird nachträglich geteilt und umbenannt; sie bleibt eine Auszugsbuchung.
    const newest = db.prepare("SELECT transaction_id AS id FROM statement_sources WHERE counterparty = 'KIOSK NORD' ORDER BY booking_date DESC LIMIT 1")
      .get() as { id: number };
    updateTransaction(db, newest.id, {
      date: '2025-03-04', accountId: giro, text: 'Kiosk Nord Filiale', totalCents: -200,
      lines: [{ categoryId: food, amountCents: -100 }, { categoryId: other, amountCents: -100 }],
    });

    const index = buildLearnedIndex(db);
    const bookings = index.parties.get('KIOSK NORD')!;
    expect(bookings).toEqual([booking('Kiosk Nord Filiale', null, false, '2025-03-04'), booking('KIOSK NORD', null, false, '2025-03-03')]);
    expect(latestText(bookings)).toBe('Kiosk Nord Filiale');
    expect([...index.parties.values()].flat()).toHaveLength(2);
    expect(index.texts.size).toBe(0);
  });

  test('the majority of real bookings counts the newest ten, not the insertion order', () => {
    const giro = ledger(db);
    const a = category(db, 'Kat A Test');
    const b = category(db, 'Kat B Test');
    const day = (i: number) => String(i).padStart(2, '0');
    // Zuerst die neueren mit A, danach die älteren mit B: die Reihenfolge der Anlage darf nicht zählen.
    for (let i = 1; i <= 10; i++) manual(db, giro, `2025-02-${day(i)}`, 'Bäckerei Mehrheit', a);
    for (let i = 1; i <= 20; i++) manual(db, giro, `2025-01-${day(i)}`, 'Bäckerei Mehrheit', b);
    const bookings = buildLearnedIndex(db).texts.get('BAECKEREI MEHRHEIT')!;
    expect(bookings).toHaveLength(30);
    expect(majorityCategory(bookings)).toEqual({ categoryId: a, mixed: false });
  });

  test('general and short texts are left out', () => {
    const giro = ledger(db);
    const food = category(db, 'Lebensmittel Test');
    manual(db, giro, '2025-03-05', 'Einkauf', food);
    manual(db, giro, '2025-03-06', 'AB', food);
    const index = buildLearnedIndex(db);
    expect(index.texts.has('EINKAUF')).toBe(false);
    expect(index.texts.has('AB')).toBe(false);
  });

  test('undo and changed bookings show up in the next index', () => {
    const giro = ledger(db);
    const food = category(db, 'Lebensmittel Test');
    const other = category(db, 'Haushalt Test');
    const history = new LedgerHistory(db);
    const created = history.apply([{
      type: 'create',
      input: { date: '2025-03-05', accountId: giro, text: 'Alte Bäckerei', lines: [{ categoryId: food, amountCents: -1000 }] },
    }]);
    expect(buildLearnedIndex(db).texts.has('ALTE BAECKEREI')).toBe(true);

    const tx = getTransaction(db, created.created[0]!);
    updateTransaction(db, tx.id, {
      date: '2025-03-05', accountId: giro, text: 'Neue Bäckerei',
      lines: [{ id: tx.lines[0]!.id, categoryId: other, amountCents: -1000 }],
    });
    const changed = buildLearnedIndex(db);
    expect(changed.texts.has('ALTE BAECKEREI')).toBe(false);
    expect(changed.texts.get('NEUE BAECKEREI')).toEqual([booking('Neue Bäckerei', other, false, '2025-03-05')]);

    history.undo();
    expect(buildLearnedIndex(db).texts.size).toBe(0);
  });

  test('each line of a combined booking teaches its own category but no text', () => {
    const giro = ledger(db);
    const food = category(db, 'Lebensmittel Test');
    const other = category(db, 'Haushalt Test');
    commitLines(db, giro, [
      line({ date: '2025-03-03', cents: 410, counterparty: 'ZINSEN' }),
      line({ date: '2025-03-05', cents: -108, counterparty: 'STEUER' }),
    ], [food, other]);
    const sources = db.prepare('SELECT transaction_id AS id FROM statement_sources ORDER BY id').all() as { id: number }[];
    const [kept] = combineTransactions(db, new LedgerHistory(db), sources.map((s) => s.id)).updated;
    const combined = getTransaction(db, kept!);

    // Die Zeilen der zusammengerechneten Buchung behalten je Umsatz ihre Kategorie; der Text wird nicht gelernt.
    const index = buildLearnedIndex(db);
    expect(index.parties.get('ZINSEN')).toEqual([booking('', food, false, combined.date)]);
    expect(index.parties.get('STEUER')).toEqual([booking('', other, false, combined.date)]);
    expect(index.texts.size).toBe(0);
  });

  test('a statement booking combined with one entered by hand teaches no text', () => {
    const giro = ledger(db);
    const food = category(db, 'Lebensmittel Test');
    const other = category(db, 'Haushalt Test');
    commitLines(db, giro, [line({ date: '2025-03-03', cents: -25000, counterparty: 'STADTWERKE' })], [other]);
    const statementTx = (db.prepare('SELECT transaction_id AS id FROM statement_sources').get() as { id: number }).id;
    const manualTx = createTransaction(db, {
      date: '2025-03-04', accountId: giro, text: 'Stadtwerke von Hand', lines: [{ categoryId: food, amountCents: -70000 }],
    }).id;
    const [kept] = combineTransactions(db, new LedgerHistory(db), [statementTx, manualTx]).updated;
    const combined = getTransaction(db, kept!);

    // Die zusammengerechnete Buchung lernt je Umsatz seine Kategorie, aber keinen Text.
    const index = buildLearnedIndex(db);
    expect(index.parties.get('STADTWERKE')).toEqual([booking('', other, false, combined.date)]);
  });
});

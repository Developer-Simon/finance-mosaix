import { describe, expect, test } from 'vitest';
import { combineCheck, combineTransactions, separateTransaction, sourceCategory } from '../src/ledger/combineActions.ts';
import { createAccount } from '../src/ledger/accounts.ts';
import { getDeposit } from '../src/deposits/store.ts';
import { seedDefaults } from '../src/ledger/defaults.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { createTransaction, getTransaction, setImportSource, updateTransaction } from '../src/ledger/transactions.ts';
import { exportYear } from '../src/export/index.ts';
import { CannotCombineError, NotFoundError } from '../src/errors.ts';
import { commitImport, inputFromTransaction, previewImport, type CommitRequest } from '../src/import/commit.ts';
import { parseWorkbook } from '../src/import/workbook.ts';
import type { ParsedSheet } from '../src/import/types.ts';
import { commitStatements, type RowDecision } from '../src/statements/commit.ts';
import { proposeStatementAccounts, type AccountChoices, type StatementFile } from '../src/statements/accounts.ts';
import type { StatementLine } from '../src/statements/types.ts';
import { fingerprintOf } from '../src/statements/store.ts';
import { account, freshDb, statementFile } from './statement-helpers.ts';

type Db = ReturnType<typeof freshDb>;

const GIRO = 'DE89370400440532013000';
const MONTH = '2025-03';
const LABEL = 'Ausgaben/Lebensmittel';
const backup = () => 'backup.db';

const count = (db: Db, sql: string): number => (db.prepare(sql).get() as { n: number }).n;
const idOf = (db: Db, text: string): number =>
  (db.prepare('SELECT id FROM transactions WHERE text = ?').get(text) as { id: number }).id;
const accountOf = (db: Db, id: number): number =>
  (db.prepare('SELECT account_id AS id FROM transactions WHERE id = ?').get(id) as { id: number }).id;
const otherCategory = (db: Db): number =>
  (db.prepare("SELECT id FROM categories WHERE name = 'Sonstiges' AND parent_id IS NOT NULL LIMIT 1").get() as { id: number }).id;
const lebensmittel = (db: Db): number =>
  (db.prepare("SELECT id FROM categories WHERE name = 'Lebensmittel' AND parent_id IS NOT NULL").get() as { id: number }).id;

// Summe je Konto, Monat und Kategorie; muss über Verbinden, Rückgängig, Wiederholen und Trennen gleich bleiben.
const sums = (db: Db) => db.prepare(
  `SELECT t.account_id AS account, substr(t.date, 1, 7) AS month, l.category_id AS category, SUM(l.amount_cents) AS cents
     FROM transactions t JOIN transaction_lines l ON l.transaction_id = t.id
    GROUP BY account, month, category ORDER BY account, month, category`,
).all();

function line(over: Partial<StatementLine> = {}): StatementLine {
  return {
    bookingDate: '2025-03-05', valueDate: '2025-03-05', cents: -350, counterparty: 'Bäckerei',
    counterpartyIban: null, operation: 'Kartenzahlung', purpose: 'Kaffee', rawText: 'KARTENZAHLUNG KAFFEE',
    ...over,
  };
}

// Importiert Auszugszeilen auf das Giro-Konto. Mit `categories` bekommt jede Zeile eine Kategorie (nach Text).
function commitFile(db: Db, history: LedgerHistory, fileName: string, lines: StatementLine[], categories: Record<string, number | null> = {}) {
  const files: StatementFile[] = [statementFile(fileName, [account({ iban: GIRO, lines })])];
  const accounts: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) {
    if (p.settled) continue;
    accounts[p.iban] = { bank: p.bank, account: p.account ?? 'new:Giro' };
  }
  const decisions: Record<string, RowDecision> = {};
  for (const l of lines) {
    const categoryId = categories[l.counterparty ?? ''];
    if (categoryId !== undefined) decisions[`${GIRO}|${fingerprintOf(l)}|1`] = { categoryId };
  }
  return commitStatements(db, history, backup, { files, accounts, decisions });
}

// Zwei Umsätze im März: Zinsen (+4,10) und Steuer (-1,08), beide Lebensmittel.
function zinsenUndSteuer(db: Db, history: LedgerHistory): [number, number] {
  commitFile(db, history, 'giro.pdf', [
    line({ bookingDate: '2025-03-03', valueDate: '2025-03-03', cents: 410, counterparty: 'Zinsen', rawText: 'ZINSEN' }),
    line({ bookingDate: '2025-03-05', valueDate: '2025-03-05', cents: -108, counterparty: 'Steuer', rawText: 'STEUER' }),
  ], { Zinsen: lebensmittel(db), Steuer: lebensmittel(db) });
  return [idOf(db, 'Zinsen'), idOf(db, 'Steuer')];
}

interface ExcelLine { nr: number; text: string; cents: number }

// Excel-Blatt mit einer Spalte „Lebensmittel“ und einem Konto „Giro“.
function sheetOf(lines: ExcelLine[]): ParsedSheet {
  return {
    name: 'März 2025', month: MONTH, hidden: false,
    columns: [{ col: 1, letter: 'B', main: 'Ausgaben', sub: 'Lebensmittel', label: LABEL }],
    rows: lines.map((l, i) => ({
      sheetRow: i + 2, excelNr: l.nr, text: l.text, account: 'Giro', totalCents: null, remainderCol: null,
      cells: [{ col: 1, cents: l.cents, kind: 'value', expression: null, linkTo: null, warning: null }],
    })),
    opening: null, issues: [], balances: null, deposits: null,
  };
}

function requestOf(db: Db, sheet: ParsedSheet, accountId: number): CommitRequest {
  return {
    fileName: 'Excel.xlsx', data: new Uint8Array([1]),
    workbook: { sheets: [sheet], skipped: [], sha256: 'excel' },
    sheets: [{ name: sheet.name, month: MONTH }],
    columns: { [LABEL]: { categoryId: lebensmittel(db) } },
    accounts: { Giro: { accountId } },
    decisions: {},
  };
}

// Vorschau ohne Entscheidungen, wie sie die Oberfläche zeigt.
const previewOf = (db: Db, req: CommitRequest) => {
  const { decisions: _decisions, data: _data, fileName: _fileName, ...selection } = req;
  return previewImport(db, selection)[0]!;
};

describe('combineTransactions', () => {
  test('combines statement bookings and keeps all sources', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const [zinsen, steuer] = zinsenUndSteuer(db, h);
    const result = combineTransactions(db, h, [zinsen, steuer]);
    expect(result.updated[0]).toBe(zinsen);
    expect(result.deleted).toEqual([steuer]);

    const tx = getTransaction(db, zinsen);
    expect(tx.lines).toHaveLength(1);
    expect(tx.lines[0]).toMatchObject({ amountCents: 302, expression: '=4,10-1,08' });
    const sources = db.prepare('SELECT transaction_id AS tx, line_id AS line FROM statement_sources ORDER BY id').all() as { tx: number; line: number | null }[];
    expect(sources).toHaveLength(2);
    expect(sources.every((s) => s.tx === zinsen && s.line !== null)).toBe(true);
  });

  test('sums per account, month and category stay the same through combine, undo, redo and separate', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const [zinsen, steuer] = zinsenUndSteuer(db, h);
    const before = sums(db);

    combineTransactions(db, h, [zinsen, steuer]);
    expect(sums(db)).toEqual(before);
    h.undo();
    expect(sums(db)).toEqual(before);
    h.redo();
    expect(sums(db)).toEqual(before);
    separateTransaction(db, h, zinsen);
    expect(sums(db)).toEqual(before);
  });

  test('the same statement imported again has only duplicates', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const [zinsen, steuer] = zinsenUndSteuer(db, h);
    combineTransactions(db, h, [zinsen, steuer]);
    const txBefore = count(db, 'SELECT COUNT(*) AS n FROM transactions');
    const sourcesBefore = count(db, 'SELECT COUNT(*) AS n FROM statement_sources');

    const again = commitFile(db, h, 'giro.pdf', [
      line({ bookingDate: '2025-03-03', valueDate: '2025-03-03', cents: 410, counterparty: 'Zinsen', rawText: 'ZINSEN' }),
      line({ bookingDate: '2025-03-05', valueDate: '2025-03-05', cents: -108, counterparty: 'Steuer', rawText: 'STEUER' }),
    ]);
    expect(again.created).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(txBefore);
    expect(count(db, 'SELECT COUNT(*) AS n FROM statement_sources')).toBe(sourcesBefore);
  });

  test('an overlapping statement does not bring the lines back', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const [zinsen, steuer] = zinsenUndSteuer(db, h);
    combineTransactions(db, h, [zinsen, steuer]);

    const overlap = commitFile(db, h, 'giro-overlap.pdf', [
      line({ bookingDate: '2025-03-03', valueDate: '2025-03-03', cents: 410, counterparty: 'Zinsen', rawText: 'ZINSEN' }),
      line({ bookingDate: '2025-03-05', valueDate: '2025-03-05', cents: -108, counterparty: 'Steuer', rawText: 'STEUER' }),
      line({ bookingDate: '2025-03-09', valueDate: '2025-03-09', cents: -500, counterparty: 'Kiosk', rawText: 'KIOSK' }),
    ]);
    expect(overlap.created).toBe(1);
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(2);
    expect(getTransaction(db, zinsen).lines[0]!.amountCents).toBe(302);
  });

  test('combining a combined booking with another keeps all three sources', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const [zinsen, steuer] = zinsenUndSteuer(db, h);
    combineTransactions(db, h, [zinsen, steuer]);
    commitFile(db, h, 'giro-kiosk.pdf', [
      line({ bookingDate: '2025-03-09', valueDate: '2025-03-09', cents: -500, counterparty: 'Kiosk', rawText: 'KIOSK' }),
    ], { Kiosk: lebensmittel(db) });
    const kiosk = idOf(db, 'Kiosk');

    // Der Kiosk-Umsatz ist mit 5,00 größer als die Buchung mit 3,02 und bleibt die Hauptbuchung.
    const result = combineTransactions(db, h, [zinsen, kiosk]);
    expect(result.updated[0]).toBe(kiosk);
    expect(count(db, `SELECT COUNT(*) AS n FROM statement_sources WHERE transaction_id = ${kiosk}`)).toBe(3);
    expect(count(db, `SELECT COUNT(*) AS n FROM transactions WHERE id = ${zinsen}`)).toBe(0);
  });

  test('combines bookings entered by hand', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const accountId = createAccount(db, 'Bank').id;
    const a = createTransaction(db, { date: '2025-03-02', accountId, text: 'Miete kalt', lines: [{ categoryId: lebensmittel(db), amountCents: -70000 }] });
    const b = createTransaction(db, { date: '2025-03-02', accountId, text: 'Nebenkosten', lines: [{ categoryId: lebensmittel(db), amountCents: -15000 }] });

    expect(combineCheck(db, [a.id, b.id])).toEqual({ combine: null, separate: 'hidden' });
    combineTransactions(db, h, [a.id, b.id]);
    expect(getTransaction(db, a.id).lines).toHaveLength(1);
    expect(getTransaction(db, a.id).lines[0]!.amountCents).toBe(-85000);
    expect(combineCheck(db, [a.id])).toEqual({ combine: 'too_few', separate: 'hidden' });
  });

  test('the Excel number stays and the others are ignored on import', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const accountId = createAccount(db, 'Giro').id;
    const sheet = sheetOf([{ nr: 1, text: 'Strom', cents: -6430 }, { nr: 2, text: 'Brot', cents: -1000 }]);
    const req = requestOf(db, sheet, accountId);
    commitImport(db, h, backup, req);
    const [strom, brot] = [idOf(db, 'Strom'), idOf(db, 'Brot')];

    combineTransactions(db, h, [strom, brot]);
    expect(count(db, `SELECT COUNT(*) AS n FROM import_sources WHERE transaction_id = ${strom} AND excel_nr = 1`)).toBe(1);

    // Dieselbe Datei: die Zusammenrechnung ist eine App-Änderung, die Zeile 2 kommt nicht zurück.
    const rows = previewOf(db, req).rows;
    expect(rows.filter((r) => r.status === 'app_changed').map((r) => r.defaultAction)).toEqual(['keep_app']);
    expect(rows.filter((r) => r.status === 'new')).toEqual([]);
    expect(previewOf(db, req).counts).toMatchObject({ app_changed: 1, ignored: 1, new: 0 });
    const result = commitImport(db, h, backup, { ...req, decisions: { [`${MONTH}#1`]: 'keep_app' } });
    expect(result).toMatchObject({ created: 0 });
  });

  test('a main booking without an Excel number takes over the number of the other', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const accountId = createAccount(db, 'Giro').id;
    commitImport(db, h, backup, requestOf(db, sheetOf([{ nr: 1, text: 'Strom', cents: -6430 }]), accountId));
    const strom = idOf(db, 'Strom');
    const manual = createTransaction(db, { date: '2025-03-04', accountId, text: 'Einkauf', lines: [{ categoryId: lebensmittel(db), amountCents: -20000 }] });

    combineTransactions(db, h, [manual.id, strom]);
    expect(getTransaction(db, manual.id).excelNr).toBe(1);
    expect(count(db, 'SELECT COUNT(*) AS n FROM import_sources')).toBe(1);
  });

  test('an exported and imported month shows no changes after combining', async () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const accountId = createAccount(db, 'Giro').id;
    commitImport(db, h, backup, requestOf(db, sheetOf([{ nr: 1, text: 'Strom', cents: -6430 }, { nr: 2, text: 'Brot', cents: -1000 }]), accountId));
    combineTransactions(db, h, [idOf(db, 'Strom'), idOf(db, 'Brot')]);

    // Export des Jahres und erneutes Einlesen in dasselbe Buch: der Monat bleibt unverändert.
    const { data } = await exportYear(db, { year: 2025, withBookings: true, language: 'de' });
    const workbook = await parseWorkbook(data);
    const march = workbook.sheets.find((s) => s.month === MONTH)!;
    const [diff] = previewImport(db, { workbook, sheets: [{ name: march.name, month: MONTH }], columns: {}, accounts: {} });
    expect(diff!.counts).toMatchObject({ unchanged: 1, new: 0, app_changed: 0, excel_changed: 0, conflict: 0 });
  });

  test('a source from another month blocks separating', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const [zinsen, steuer] = zinsenUndSteuer(db, h);
    const kept = combineTransactions(db, h, [zinsen, steuer]).updated[0]!;

    h.apply([{ type: 'update', id: kept, input: { ...inputFromTransaction(getTransaction(db, kept)), date: '2025-04-01' } }]);
    expect(combineCheck(db, [kept]).separate).toBe('blocked');
    expect(() => separateTransaction(db, h, kept)).toThrow(CannotCombineError);

    h.apply([{ type: 'update', id: kept, input: { ...inputFromTransaction(getTransaction(db, kept)), date: '2025-03-03' } }]);
    expect(combineCheck(db, [kept]).separate).toBe('ready');
  });

  test('separating restores one booking per line with its category', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const [zinsen, steuer] = zinsenUndSteuer(db, h);
    combineTransactions(db, h, [zinsen, steuer]);

    const result = separateTransaction(db, h, zinsen);
    expect(result.created).toHaveLength(1);
    const back = getTransaction(db, zinsen);
    expect(back.lines).toMatchObject([{ categoryId: lebensmittel(db), amountCents: 410 }]);
    const other = getTransaction(db, result.created[0]!);
    expect(other).toMatchObject({ text: 'Steuer', lines: [{ categoryId: lebensmittel(db), amountCents: -108 }] });
    expect(count(db, `SELECT COUNT(*) AS n FROM statement_sources WHERE transaction_id = ${zinsen}`)).toBe(1);
  });

  test('separating follows a category changed after combining', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const [zinsen, steuer] = zinsenUndSteuer(db, h);
    combineTransactions(db, h, [zinsen, steuer]);

    // Die eine Teilzeile der Buchung bekommt eine andere Kategorie; der Umsatz „Steuer“ folgt ihr beim Trennen.
    const other = (db.prepare('SELECT id FROM categories WHERE parent_id IS NOT NULL AND id <> ? ORDER BY id LIMIT 1')
      .get(lebensmittel(db)) as { id: number }).id;
    const combined = getTransaction(db, zinsen);
    updateTransaction(db, zinsen, {
      ...inputFromTransaction(combined),
      lines: combined.lines.map((l) => ({ id: l.id, categoryId: other, amountCents: l.amountCents, expression: l.expression })),
    });
    expect(sourceCategory(db, steuer)).toBe(other);
    separateTransaction(db, h, zinsen);
    expect(getTransaction(db, zinsen).lines[0]!.categoryId).toBe(other);
    expect(getTransaction(db, idOf(db, 'Steuer')).lines[0]!.categoryId).toBe(other);
  });

  test('a changed amount, an Excel number or a link blocks separating', () => {
    const scenarios: [string, (db: Db, zinsen: number, steuer: number) => void][] = [
      ['amount', (db, zinsen) => {
        const combined = getTransaction(db, zinsen);
        updateTransaction(db, zinsen, { ...inputFromTransaction(combined), lines: [{ id: combined.lines[0]!.id, categoryId: combined.lines[0]!.categoryId, amountCents: 411 }] });
      }],
      ['excel', (db, zinsen) => setImportSource(db, zinsen, { fileName: 'Excel.xlsx', sheetName: 'März', month: MONTH, excelNr: 9, lastImported: 'x' })],
      ['link', (db, zinsen) => {
        const target = getTransaction(db, zinsen).lines[0]!;
        const other = createAccount(db, 'Verknüpft').id;
        createTransaction(db, { date: '2025-03-06', accountId: other, text: 'Gegenbuchung', lines: [{ categoryId: null, amountCents: 0, linkedLineId: target.id }] });
      }],
    ];
    for (const [, block] of scenarios) {
      const db = freshDb();
      seedDefaults(db);
      const h = new LedgerHistory(db);
      const [zinsen, steuer] = zinsenUndSteuer(db, h);
      combineTransactions(db, h, [zinsen, steuer]);
      block(db, zinsen, steuer);
      expect(combineCheck(db, [zinsen]).separate).toBe('blocked');
      expect(() => separateTransaction(db, h, zinsen)).toThrow(CannotCombineError);
    }
  });

  test('unknown ids and blocked parts change nothing', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const [zinsen, steuer] = zinsenUndSteuer(db, h);
    const txBefore = count(db, 'SELECT COUNT(*) AS n FROM transactions');

    expect(() => combineTransactions(db, h, [zinsen, 99999])).toThrow(NotFoundError);
    expect(() => combineCheck(db, [zinsen, 99999])).toThrow(NotFoundError);
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(txBefore);

    // Verschiedene Konten sind kein Zusammenrechnen.
    const other = createAccount(db, 'Sparkonto').id;
    const single = createTransaction(db, { date: '2025-03-06', accountId: other, text: 'Fremd', lines: [{ categoryId: null, amountCents: -100 }] });
    expect(combineCheck(db, [zinsen, single.id]).combine).toBe('account');
    expect(() => combineTransactions(db, h, [zinsen, single.id])).toThrow(CannotCombineError);
    expect(() => separateTransaction(db, h, single.id)).toThrow(CannotCombineError);
    expect(() => separateTransaction(db, h, steuer)).toThrow(CannotCombineError);
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(txBefore + 1);
    expect(sourceCategory(db, 99999)).toBeNull();
  });
  test('a booking split by hand before combining cannot be separated', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const [zinsen, steuer] = zinsenUndSteuer(db, h);
    const other = otherCategory(db);
    // Der Umsatz „Zinsen“ wird von Hand auf zwei Kategorien aufgeteilt; danach wird zusammengerechnet.
    const split = getTransaction(db, zinsen);
    updateTransaction(db, zinsen, {
      ...inputFromTransaction(split),
      lines: [{ categoryId: lebensmittel(db), amountCents: 500 }, { categoryId: other, amountCents: -90 }],
    });
    combineTransactions(db, h, [zinsen, steuer]);

    const before = sums(db);
    expect(combineCheck(db, [zinsen]).separate).toBe('blocked');
    expect(() => separateTransaction(db, h, zinsen)).toThrow(CannotCombineError);
    expect(sums(db)).toEqual(before);
  });

  test('two categories separate into their own bookings', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    commitFile(db, h, 'giro.pdf', [
      line({ bookingDate: '2025-03-03', valueDate: '2025-03-03', cents: 410, counterparty: 'Zinsen', rawText: 'ZINSEN' }),
      line({ bookingDate: '2025-03-05', valueDate: '2025-03-05', cents: -108, counterparty: 'Steuer', rawText: 'STEUER' }),
    ], { Zinsen: lebensmittel(db), Steuer: otherCategory(db) });
    const [zinsen, steuer] = [idOf(db, 'Zinsen'), idOf(db, 'Steuer')];
    combineTransactions(db, h, [zinsen, steuer]);
    expect(getTransaction(db, zinsen).lines).toHaveLength(2);

    const before = sums(db);
    separateTransaction(db, h, zinsen);
    expect(getTransaction(db, zinsen).lines).toMatchObject([{ categoryId: lebensmittel(db), amountCents: 410 }]);
    expect(getTransaction(db, idOf(db, 'Steuer')).lines).toMatchObject([{ categoryId: otherCategory(db), amountCents: -108 }]);
    expect(sums(db)).toEqual(before);
  });

  test('undo gives every source back to its booking', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const [zinsen, steuer] = zinsenUndSteuer(db, h);
    const links = () => db.prepare('SELECT id, transaction_id AS tx, line_id AS line FROM statement_sources ORDER BY id').all();
    const before = links();
    combineTransactions(db, h, [zinsen, steuer]);
    h.undo();
    expect(links()).toEqual(before);
  });

  test('combining moves the deposit link to the remaining booking', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const accountId = createAccount(db, 'Giro').id;
    const small = createTransaction(db, { date: '2025-03-02', accountId, text: 'Klein', lines: [{ categoryId: null, amountCents: -1000 }] }).id;
    const large = createTransaction(db, { date: '2025-03-03', accountId, text: 'Groß', lines: [{ categoryId: null, amountCents: -5000 }] }).id;
    // kleine Buchung verknüpft, die große bleibt übrig
    h.apply([{ type: 'saveDeposit', depositId: 1, name: 'A', terms: null, closedOn: null }]);
    h.apply([{ type: 'linkDeposit', depositId: 1, transactionId: small, role: 'repayment' }]);
    combineTransactions(db, h, [small, large]);
    expect(getDeposit(db, 1).links).toMatchObject([{ transactionId: large, role: 'repayment' }]);
    h.undo();
    expect(getDeposit(db, 1).links).toMatchObject([{ transactionId: small, role: 'repayment' }]);
  });

  test('a whole link stays whole when only one of the combined bookings is linked', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const accountId = createAccount(db, 'Giro').id;
    const linked = createTransaction(db, { date: '2025-03-02', accountId, text: 'Verknüpft', lines: [{ categoryId: null, amountCents: -1000 }] }).id;
    const free = createTransaction(db, { date: '2025-03-03', accountId, text: 'Frei', lines: [{ categoryId: null, amountCents: -5000 }] }).id;
    h.apply([{ type: 'saveDeposit', depositId: 1, name: 'A', terms: null, closedOn: null }]);
    h.apply([{ type: 'linkDeposit', depositId: 1, transactionId: linked, role: 'open' }]);
    combineTransactions(db, h, [linked, free]);
    expect(getDeposit(db, 1).links).toMatchObject([{ cents: -6000, shared: false }]);
  });

  test('bookings of different deposits combine into shares', () => {
    const db = freshDb();
    seedDefaults(db);
    const h = new LedgerHistory(db);
    const accountId = createAccount(db, 'Giro').id;
    const small = createTransaction(db, { date: '2025-03-02', accountId, text: 'Klein', lines: [{ categoryId: null, amountCents: -1000 }] }).id;
    const large = createTransaction(db, { date: '2025-03-03', accountId, text: 'Groß', lines: [{ categoryId: null, amountCents: -5000 }] }).id;
    // small gehört zu Festgeld 1, large zu Festgeld 2, beide 'open'
    h.apply([
      { type: 'saveDeposit', depositId: 1, name: 'A', terms: null, closedOn: null },
      { type: 'saveDeposit', depositId: 2, name: 'B', terms: null, closedOn: null },
    ]);
    h.apply([{ type: 'linkDeposit', depositId: 1, transactionId: small, role: 'open' }]);
    h.apply([{ type: 'linkDeposit', depositId: 2, transactionId: large, role: 'open' }]);
    const cents = (id: number) => getDeposit(db, id).links.map((l) => l.cents);
    const before = [cents(1), cents(2)];
    expect(combineCheck(db, [small, large]).combine).toBeNull();
    combineTransactions(db, h, [small, large]);
    expect([cents(1), cents(2)]).toEqual(before);
    expect(getDeposit(db, 1).links[0]!.transactionId).toBe(getDeposit(db, 2).links[0]!.transactionId);
    h.undo();
    expect(getDeposit(db, 1).links[0]!.transactionId).toBe(small);
  });
});

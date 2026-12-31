import { describe, expect, test } from 'vitest';
import { createBankAccount, listBankAccounts } from '../src/balances/bankAccounts.ts';
import { exportYear } from '../src/export';
import { parseWorkbook, commitImport } from '../src/import';
import { fingerprintOf } from '../src/documents/entries.ts';
import { UnresolvedConflictsError } from '../src/errors.ts';
import type { DocumentDecisions, DocumentPlan } from '../src/documents/planTypes.ts';
import type { DocumentFile } from '../src/documents/types.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { proposeStatementAccounts, type AccountChoices, type StatementFile } from '../src/statements/accounts.ts';
import { commitStatements, type StatementCommitRequest } from '../src/statements/commit.ts';
import type { ConfirmationFile } from '../src/statements/confirmations.ts';
import { planStatements } from '../src/statements/plan.ts';
import { account, fixtureFile, statementFile } from './statement-helpers.ts';
import { line } from './ledger-helpers.ts';
import { doc, EXAMPLE_DEPOTS, file, IBAN_A, IBAN_B, plan } from './document-helpers.ts';
import { setup } from './portfolio-helpers.ts';

type Db = ReturnType<typeof setup>['db'];

// Zählt die Sicherungen; die Übernahme ruft sie genau einmal auf, bevor sie schreibt.
function spyBackup(): { backup: () => string; calls: () => number } {
  let calls = 0;
  return { backup: () => { calls += 1; return 'backup.db'; }, calls: () => calls };
}

// Alle Tabellen als sortierte Zeilen, ohne Metadaten, Dateien, Konten und Bankkonten.
const TABLES_SKIPPED = new Set(['meta', 'import_files', 'accounts', 'bank_accounts', 'sqlite_sequence']);
function dump(db: Db): Record<string, string[]> {
  const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
    .map((row) => row.name).filter((name) => !TABLES_SKIPPED.has(name) && !name.startsWith('sqlite_'));
  return Object.fromEntries(names.map((name) => [
    name, (db.prepare(`SELECT * FROM ${name}`).all() as object[]).map((row) => JSON.stringify(row)).sort(),
  ]));
}

// Das Buch ohne die Tabellen, die der Excel-Import selbst fortschreibt (gelernte Kategoriezuordnungen, Excel-Markierungen).
function book(db: Db): Record<string, string[]> {
  const all = dump(db);
  delete all['category_mappings'];
  delete all['security_excel_marks'];
  return all;
}

// Export des Jahres 2026 mit Buchungen und Import desselben Exports in dasselbe Buch.
async function reimportExport(db: Db, history: LedgerHistory): Promise<void> {
  const { data } = await exportYear(db, { year: 2026, withBookings: true, language: 'de' });
  const workbook = await parseWorkbook(data);
  commitImport(db, history, spyBackup().backup, {
    fileName: 'x.xlsx', data, workbook,
    sheets: workbook.sheets.filter((s) => s.month !== null).map((s) => ({ name: s.name, month: s.month! })),
    columns: {}, accounts: {}, decisions: {},
  });
}

// Auswahl für unbekannte IBANs wie in der Vorschau.
function choicesFor(db: Db, files: StatementFile[]): AccountChoices {
  const choices: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) {
    if (p.settled) continue;
    choices[p.iban] = { bank: p.bank, account: p.account ?? 'new:Giro' };
  }
  return choices;
}

// Entscheidet alles, was der Plan offen lässt: Vorgänge neu, Kurse übernehmen, Stückzahlen addieren, Sätze übernehmen.
function decideAll(p: DocumentPlan): DocumentDecisions {
  const decisions: DocumentDecisions = { entries: {}, prices: {}, quantities: {}, rates: {}, interest: {} };
  for (const entry of p.entries) {
    if (entry.choice !== null && entry.missing === 0) continue;
    decisions.entries![entry.key] = { choice: { as: 'new' }, ...(entry.form === 'transfer' ? { otherDepot: 'foreign' as const } : {}) };
  }
  for (const item of p.holdings) {
    for (const price of item.prices) decisions.prices![price.key] = 'take';
    for (const quantity of item.quantities) decisions.quantities![quantity.key] = 'add';
  }
  for (const item of p.interest) {
    for (const rate of item.rates) decisions.rates![rate.key] = 'take';
    decisions.interest![item.key] = true;
  }
  return decisions;
}

const docsOf = (files: DocumentFile[], decisions: DocumentDecisions, rows: string[] = []) => ({
  files, depots: EXAMPLE_DEPOTS, interestAccounts: {}, decisions, rows,
});

function commitDocs(
  db: Db, history: LedgerHistory, backup: () => string, files: DocumentFile[], decisions: DocumentDecisions = {},
  extra: Partial<StatementCommitRequest> = {},
) {
  return commitStatements(db, history, backup, {
    files: [], accounts: {}, decisions: {}, ...extra, documents: docsOf(files, decisions, extra.documents?.rows),
  });
}

// Ein Auszug mit einer Zeile auf dem Giro der IBAN des Beispiels.
function statementWith(cents: number, date: string): StatementFile {
  const lines = [line({ bookingDate: date, valueDate: date, cents, rawText: 'ETF SPARPLAN' })];
  return statementFile('auszug.pdf', [account({ iban: IBAN_A, kind: 'giro', from: date.slice(0, 8) + '01', to: date, lines, closingCents: cents })]);
}

describe('Übernahme der Dokumente', () => {
  test('a mixed import is one undo step', async () => {
    const { db, history } = setup();
    const spy = spyBackup();
    const cancelled = doc.buy('2026-01-20', 2, 10_000);
    const statement = await fixtureFile('finanzreport-2025-03-ok.pdf');
    const confirmation: ConfirmationFile = {
      sha256: 'conf-mixed',
      confirmation: { bank: 'Beispiel Bank', contractRef: 'FDA_MIX', principalCents: 1_000_000, rateMilli: 3100, months: 60, start: '2025-06-01', maturity: '2030-06-01' },
    };
    const files = [
      file(doc.buy('2026-01-05', 10, 50_000)),
      file(cancelled),
      file(doc.storno(cancelled)),
      file(doc.sell('2026-02-02', 4, 30_000)),
      file(doc.transfer('2026-02-15', 3, 'in')),
      file(doc.exchange('2026-02-20', 1)),
      file(doc.dividend('2026-02-10', 10, 1_200)),
      file(doc.holdings('2026-03-31', 6)),
      file(doc.interest(IBAN_A, '2026-04-01', 500)),
    ];
    createBankAccount(db, { name: 'Giro', kind: 'giro', accountId: null, rateMilli: null, iban: IBAN_A });
    const decisions = decideAll(plan(db, files));
    const before = dump(db);
    const result = commitStatements(db, history, spy.backup, {
      files: [statement], accounts: choicesFor(db, [statement]), decisions: {},
      confirmations: { files: [confirmation], decisions: { 'conf-mixed': { as: 'new', name: 'Festgeld Mix', mode: 'end' } } },
      documents: docsOf(files, decisions),
    });
    expect(spy.calls()).toBe(1);
    expect(result).toMatchObject({ trades: expect.any(Number), prices: expect.any(Number), deposits: 1 });
    expect(result.trades).toBeGreaterThan(0);
    expect(result.prices).toBeGreaterThan(0);
    expect(result.created).toBeGreaterThan(0);
    const after = dump(db);
    expect(after).not.toEqual(before);
    history.undo();
    expect(dump(db)).toEqual(before);
    history.redo();
    expect(dump(db)).toEqual(after);
  });

  test('bookings and balances stay the same without a statement', () => {
    const { db, history } = setup();
    const files = [file(doc.buy('2026-01-05', 10, 50_000))];
    const decisions = decideAll(plan(db, files));
    const spy = spyBackup();
    const result = commitDocs(db, history, spy.backup, files, decisions);
    expect(result.trades).toBeGreaterThan(0);
    const keep = ['transactions', 'transaction_lines', 'balance_checks'];
    const after = dump(db);
    for (const table of keep) expect(after[table]).toEqual([]);
    const linked = db.prepare('SELECT COUNT(*) AS n FROM trades WHERE transaction_id IS NOT NULL').get() as { n: number };
    expect(linked.n).toBe(0);
  });

  test('a purchase links to a booking created in the same import', () => {
    const { db, history } = setup();
    const statement = statementWith(-50_000, '2026-01-05');
    const accounts = choicesFor(db, [statement]);
    const rowKey = planStatements(db, [statement], accounts).statements[0]!.rows[0]!.key;
    const files = [file(doc.buy('2026-01-05', 10, 50_000, { iban: IBAN_A }))];
    const decisions = decideAll(plan(db, files));
    decisions.entries = { [plan(db, files).entries[0]!.key]: { choice: { as: 'new' }, booking: { row: rowKey } } };
    commitStatements(db, history, spyBackup().backup, {
      files: [statement], accounts, decisions: {}, documents: { files, depots: EXAMPLE_DEPOTS, interestAccounts: {}, decisions, rows: [rowKey] },
    });
    const linked = db.prepare('SELECT t.transaction_id AS tx FROM trades t WHERE t.transaction_id IS NOT NULL').get() as { tx: number } | undefined;
    // Der Import legt genau eine Buchung an; der Kauf zeigt auf sie.
    const bookings = db.prepare('SELECT id FROM transactions').all() as { id: number }[];
    expect(bookings).toHaveLength(1);
    expect(linked?.tx).toBe(bookings[0]!.id);
  });

  test('a row that is skipped or grouped cannot be linked', () => {
    // Zwei Zeilen: die erste wird übersprungen oder mit der zweiten gruppiert; das Dokument darf sie nicht verknüpfen.
    const cases: { name: string; decide: (keys: string[]) => Pick<StatementCommitRequest, 'decisions' | 'groups'> }[] = [
      { name: 'skipped', decide: (keys) => ({ decisions: { [keys[0]!]: { booking: 'skip' }, [keys[1]!]: { booking: 'new' } } }) },
      { name: 'grouped', decide: (keys) => ({
        decisions: { [keys[0]!]: { booking: 'new' }, [keys[1]!]: { booking: 'new' } },
        groups: [{ keys: [keys[0]!, keys[1]!], text: 'Gruppe', booking: 'new' }],
      }) },
    ];
    for (const { name, decide } of cases) {
      const { db, history } = setup();
      const second = account({ iban: IBAN_A, kind: 'giro', from: '2026-01-01', to: '2026-01-05', closingCents: -50_100, lines: [
        line({ bookingDate: '2026-01-05', valueDate: '2026-01-05', cents: -50_000, rawText: 'ETF SPARPLAN' }),
        line({ bookingDate: '2026-01-05', valueDate: '2026-01-05', cents: -100, rawText: 'GEBUEHR' }),
      ] });
      const two = statementFile('auszug.pdf', [second]);
      const accounts = choicesFor(db, [two]);
      const keys = planStatements(db, [two], accounts).statements[0]!.rows.map((row) => row.key);
      expect(keys, name).toHaveLength(2);
      const files = [file(doc.buy('2026-01-05', 10, 50_000, { iban: IBAN_A }))];
      const decisions = decideAll(plan(db, files));
      decisions.entries = { [plan(db, files).entries[0]!.key]: { choice: { as: 'new' }, booking: { row: keys[0]! } } };
      const spy = spyBackup();
      expect(() => commitStatements(db, history, spy.backup, {
        files: [two], accounts, ...decide(keys),
        documents: { files, depots: EXAMPLE_DEPOTS, interestAccounts: {}, decisions, rows: [keys[0]!] },
      }), name).toThrow('Diese Zeile lässt sich nicht mit einem Dokument verknüpfen.');
      expect(spy.calls(), name).toBe(0);
    }
  });

  test('an open decision stops before the backup', () => {
    const { db, history } = setup();
    const spy = spyBackup();
    // Der Depotauszug nennt 6 Stück, der Bestand ist leer: die Menge bleibt offen.
    const files = [file(doc.holdings('2026-03-31', 6))];
    expect(() => commitDocs(db, history, spy.backup, files, {})).toThrow(UnresolvedConflictsError);
    expect(spy.calls()).toBe(0);
  });

  test('a new depot gets its cash account', () => {
    const { db, history } = setup();
    const bank = createBankAccount(db, { name: 'Verrechnung', kind: 'giro', accountId: null, rateMilli: null, iban: IBAN_A }).id;
    const files = [file(doc.buy('2026-01-05', 10, 50_000, { iban: IBAN_A }))];
    commitDocs(db, history, spyBackup().backup, files, decideAll(plan(db, files)));
    const depot = db.prepare("SELECT bank_account_id AS bankId FROM depots WHERE name = 'Scalable'").get() as { bankId: number | null };
    expect(depot.bankId).toBe(bank);
  });

  test('export and re-import change nothing', async () => {
    const { db, history } = setup();
    createBankAccount(db, { name: 'Verrechnung', kind: 'giro', accountId: null, rateMilli: null, iban: IBAN_B });
    const files = [file(doc.buy('2026-01-05', 10, 50_000, { iban: IBAN_B })), file(doc.sell('2026-02-02', 4, 30_000, { iban: IBAN_B }))];
    commitDocs(db, history, spyBackup().backup, files, decideAll(plan(db, files)));
    const before = book(db);
    await reimportExport(db, history);
    expect(book(db)).toEqual(before);
  });

  // Ein Übertrag kommt beim Export als Bestand zurück; der Re-Import erklärt ihn durch die Vorgänge des Buchs.
  test('export and re-import change nothing with a transfer in the book', async () => {
    const { db, history } = setup();
    createBankAccount(db, { name: 'Verrechnung', kind: 'giro', accountId: null, rateMilli: null, iban: IBAN_B });
    const files = [file(doc.buy('2026-01-05', 10, 50_000, { iban: IBAN_B })), file(doc.transfer('2026-02-15', 3, 'in'))];
    commitDocs(db, history, spyBackup().backup, files, decideAll(plan(db, files)));
    const before = book(db);
    await reimportExport(db, history);
    expect(book(db)).toEqual(before);
  });

  test('a document whose bank account comes from this import keeps its plan', async () => {
    const { db, history } = setup();
    const statement = await fixtureFile('finanzreport-2025-03-ok.pdf');
    const iban = statement.statement.accounts[0]!.iban;
    const files = [file(doc.buy('2026-01-05', 10, 50_000, { iban }))];
    const before = plan(db, files);
    const decisions = decideAll(before);
    const spy = spyBackup();
    const result = commitStatements(db, history, spy.backup, {
      files: [statement], accounts: choicesFor(db, [statement]), decisions: {},
      documents: docsOf(files, decisions),
    });
    expect(spy.calls()).toBe(1);
    expect(result.trades).toBe(before.counts.trades);
    const bank = listBankAccounts(db).find((b) => b.iban === iban);
    expect(bank).toBeDefined();
    const depot = db.prepare("SELECT bank_account_id AS bankId FROM depots WHERE name = 'Scalable'").get() as { bankId: number | null };
    expect(depot.bankId).toBe(bank!.id);
  });

  test('an interest account with another IBAN stops before the backup', () => {
    const { db, history } = setup();
    const other = createBankAccount(db, { name: 'Tagesgeld', kind: 'giro', accountId: null, rateMilli: null, iban: IBAN_B }).id;
    const files = [file(doc.interest(IBAN_A, '2026-04-01', 500))];
    const spy = spyBackup();
    expect(() => commitStatements(db, history, spy.backup, {
      files: [], accounts: {}, decisions: {},
      documents: { ...docsOf(files, decideAll(plan(db, files))), interestAccounts: { [IBAN_A]: other } },
    })).toThrow(UnresolvedConflictsError);
    expect(spy.calls()).toBe(0);
  });

  test('an explicit booking the plan does not honor stops before the backup', () => {
    const { db, history } = setup();
    const spy = spyBackup();
    // Die Buchung 999 gibt es nicht und sie ist kein Kandidat der Abrechnung: die Wahl passt zu nichts.
    const buy = doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A });
    const decisions: DocumentDecisions = { entries: { [fingerprintOf(buy)]: { choice: { as: 'new' }, booking: { id: 999 } } } };
    expect(() => commitDocs(db, history, spy.backup, [file(buy)], decisions)).toThrow(UnresolvedConflictsError);
    expect(spy.calls()).toBe(0);
  });
});
